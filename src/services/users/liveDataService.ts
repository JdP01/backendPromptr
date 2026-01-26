import { supabaseAdmin } from '../supabase/supabaseAdmin.js';
import { getPromptLimitForTier } from './promptLimits.js';

export interface UserLiveData {
  subscription: {
    tier: string;
    status: string;
    currentPeriodEnd: string | null;
    stripePriceId: string | null;
  };
  promptStats: {
    currentBillingCycle: number;
    lifetimeTotal: number;
    past7Days: number[];
    thumbsUpCount: number;
    thumbsDownCount: number;
    approvalRate: number;
    limit: number;
    remaining: number;
  };
}

/**
 * Get live user data including subscription and prompt statistics
 */
export async function getUserLiveData(userId: string): Promise<UserLiveData | null> {
  try {
    // Fetch subscription data
    const { data: subscription, error: subError } = await supabaseAdmin
      .from('user_subscriptions')
      .select('*')
      .eq('user_id', userId)
      .single();

    if (subError && subError.code !== 'PGRST116') { // PGRST116 = no rows returned
      console.error('Error fetching subscription:', subError);
    }

    // Calculate current billing cycle start date
    const currentPeriodEnd = subscription?.current_period_end 
      ? new Date(subscription.current_period_end) 
      : null;
    
    let billingCycleStart = new Date();
    const now = new Date();
    
    if (currentPeriodEnd) {
      // Check if we're past the current period end (billing cycle has rolled over)
      if (now > currentPeriodEnd) {
        // We're in a new billing cycle that hasn't been recorded yet in the database
        // Calculate the new cycle start date based on the old period end
        billingCycleStart = new Date(currentPeriodEnd);
        // The new cycle starts the day after the old one ended
        billingCycleStart.setDate(billingCycleStart.getDate() + 1);
        billingCycleStart.setHours(0, 0, 0, 0);
      } else {
        // We're still in the current billing cycle
        // Calculate cycle start (30 days before period end)
        billingCycleStart = new Date(currentPeriodEnd);
        billingCycleStart.setDate(billingCycleStart.getDate() - 30);
      }
    } else {
      // If no subscription or current_period_end, use a rolling 30-day window
      // This ensures free tier users get proper billing cycle stats
      billingCycleStart = new Date();
      billingCycleStart.setDate(billingCycleStart.getDate() - 30);
    }

    // Fetch prompt stats for current billing cycle (count unique prompt_ids)
    const { data: currentCyclePrompts, error: currentError } = await supabaseAdmin
      .from('ai_interactions')
      .select('prompt_id')
      .eq('user_id', userId)
      .gte('created_at', billingCycleStart.toISOString());

    if (currentError) {
      console.error('Error fetching current cycle prompts:', currentError);
    }

    // Count unique prompt IDs for current cycle
    const uniqueCurrentCyclePrompts = currentCyclePrompts 
      ? new Set(currentCyclePrompts.map(p => p.prompt_id)).size 
      : 0;

    // Fetch lifetime prompts (all prompt_ids)
    const { data: lifetimePrompts, error: lifetimeError } = await supabaseAdmin
      .from('ai_interactions')
      .select('prompt_id')
      .eq('user_id', userId);

    if (lifetimeError) {
      console.error('Error fetching lifetime prompts:', lifetimeError);
    }

    // Count unique prompt IDs for lifetime
    const uniqueLifetimePrompts = lifetimePrompts 
      ? new Set(lifetimePrompts.map(p => p.prompt_id)).size 
      : 0;

    // Fetch past 7 days data for chart (count unique prompt_ids per day)
    const past7DaysData: number[] = [];
    for (let i = 6; i >= 0; i--) {
      const dayStart = new Date();
      dayStart.setDate(dayStart.getDate() - i);
      dayStart.setHours(0, 0, 0, 0);
      
      const dayEnd = new Date(dayStart);
      dayEnd.setHours(23, 59, 59, 999);

      const { data: dayPrompts } = await supabaseAdmin
        .from('ai_interactions')
        .select('prompt_id')
        .eq('user_id', userId)
        .gte('created_at', dayStart.toISOString())
        .lte('created_at', dayEnd.toISOString());

      const uniquePromptsForDay = dayPrompts 
        ? new Set(dayPrompts.map(p => p.prompt_id)).size 
        : 0;
      
      past7DaysData.push(uniquePromptsForDay);
    }

    // Fetch ratings (thumbs up/down)
    // Note: This assumes there's a feedback column or table
    // For now, returning placeholders since the schema doesn't show a ratings table
    const thumbsUpCount = 0;
    const thumbsDownCount = 0;
    const totalRatings = thumbsUpCount + thumbsDownCount;
    const approvalRate = totalRatings > 0 ? (thumbsUpCount / totalRatings) * 100 : 0;

    // Calculate prompt limits
    const tier = subscription?.subscription_tier || 'free';
    const promptLimit = getPromptLimitForTier(tier);
    const remaining = Math.max(0, promptLimit - uniqueCurrentCyclePrompts);

    // Calculate the correct current_period_end for display
    // If the stored period_end is in the past, calculate the next billing date
    let displayPeriodEnd = subscription?.current_period_end || null;
    if (displayPeriodEnd && currentPeriodEnd) {
      const now = new Date();
      if (now > currentPeriodEnd) {
        // The stored period has passed, calculate the next period end
        // For monthly subscriptions, add 30 days to the old period end
        const nextPeriodEnd = new Date(currentPeriodEnd);
        nextPeriodEnd.setDate(nextPeriodEnd.getDate() + 30);
        displayPeriodEnd = nextPeriodEnd.toISOString();
        
        console.log('Billing cycle has rolled over:', {
          storedPeriodEnd: subscription.current_period_end,
          calculatedNextPeriodEnd: displayPeriodEnd,
          now: now.toISOString()
        });
      }
    }

    return {
      subscription: {
        tier: subscription?.subscription_tier || 'free',
        status: subscription?.subscription_status || 'inactive',
        currentPeriodEnd: displayPeriodEnd,
        stripePriceId: subscription?.stripe_price_id || null
      },
      promptStats: {
        currentBillingCycle: uniqueCurrentCyclePrompts,
        lifetimeTotal: uniqueLifetimePrompts,
        past7Days: past7DaysData,
        thumbsUpCount,
        thumbsDownCount,
        approvalRate: Math.round(approvalRate),
        limit: promptLimit,
        remaining
      }
    };
  } catch (error) {
    console.error('Error fetching user live data:', error);
    return null;
  }
}

/**
 * Get formatted subscription tier display name
 */
export function formatSubscriptionTier(tier: string): string {
  const tierMap: Record<string, string> = {
    'free': 'Free',
    'pro': 'Pro',
    'pro_plus': 'Pro+'
  };
  return tierMap[tier] || tier;
}

/**
 * Get formatted subscription status
 */
export function formatSubscriptionStatus(status: string): string {
  const statusMap: Record<string, string> = {
    'active': 'Active',
    'cancelled': 'Cancelled',
    'trial': 'Trial'
  };
  return statusMap[status] || status;
}
