import { supabaseAdmin } from '../supabase/supabaseAdmin.js';

export interface UserLiveData {
  subscription: {
    tier: string;
    status: string;
    currentPeriodEnd: string | null;
    isOverride: boolean;
  };
  promptStats: {
    currentBillingCycle: number;
    lifetimeTotal: number;
    past7Days: number[];
    thumbsUpCount: number;
    thumbsDownCount: number;
    approvalRate: number;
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
    if (currentPeriodEnd) {
      // Calculate cycle start (30 days before period end)
      billingCycleStart = new Date(currentPeriodEnd);
      billingCycleStart.setDate(billingCycleStart.getDate() - 30);
    } else {
      // If no subscription, use account creation date
      const { data: profile } = await supabaseAdmin
        .from('profiles')
        .select('created_at')
        .eq('user_id', userId)
        .single();
      
      if (profile?.created_at) {
        billingCycleStart = new Date(profile.created_at);
      }
    }

    // Fetch prompt stats for current billing cycle
    const { data: currentCyclePrompts, error: currentError } = await supabaseAdmin
      .from('ai_interactions')
      .select('id')
      .eq('user_id', userId)
      .gte('created_at', billingCycleStart.toISOString());

    if (currentError) {
      console.error('Error fetching current cycle prompts:', currentError);
    }

    // Fetch lifetime prompt count
    const { count: lifetimeCount, error: lifetimeError } = await supabaseAdmin
      .from('ai_interactions')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', userId);

    if (lifetimeError) {
      console.error('Error fetching lifetime prompts:', lifetimeError);
    }

    // Fetch past 7 days data for chart
    const past7DaysData: number[] = [];
    for (let i = 6; i >= 0; i--) {
      const dayStart = new Date();
      dayStart.setDate(dayStart.getDate() - i);
      dayStart.setHours(0, 0, 0, 0);
      
      const dayEnd = new Date(dayStart);
      dayEnd.setHours(23, 59, 59, 999);

      const { count } = await supabaseAdmin
        .from('ai_interactions')
        .select('*', { count: 'exact', head: true })
        .eq('user_id', userId)
        .gte('created_at', dayStart.toISOString())
        .lte('created_at', dayEnd.toISOString());

      past7DaysData.push(count || 0);
    }

    // Fetch ratings (thumbs up/down)
    // Note: This assumes there's a feedback column or table
    // For now, returning placeholders since the schema doesn't show a ratings table
    const thumbsUpCount = 0;
    const thumbsDownCount = 0;
    const totalRatings = thumbsUpCount + thumbsDownCount;
    const approvalRate = totalRatings > 0 ? (thumbsUpCount / totalRatings) * 100 : 0;

    return {
      subscription: {
        tier: subscription?.subscription_tier || 'free_trial',
        status: subscription?.subscription_status || 'trial',
        currentPeriodEnd: subscription?.current_period_end || null,
        isOverride: subscription?.override || false
      },
      promptStats: {
        currentBillingCycle: currentCyclePrompts?.length || 0,
        lifetimeTotal: lifetimeCount || 0,
        past7Days: past7DaysData,
        thumbsUpCount,
        thumbsDownCount,
        approvalRate: Math.round(approvalRate)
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
    'free_trial': 'Free Trial',
    'pro': 'Pro',
    'pro_plus': 'Pro Plus'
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
