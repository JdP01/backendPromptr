import { supabaseAdmin } from '../supabase/supabaseAdmin.js';
import { logger } from '../../utils/logger.js';

// Define prompt limits per tier
const PROMPT_LIMITS: Record<string, number> = {
  'free_trial': 10,
  'pro': 150,
  'pro_plus': 500
};

export interface PromptLimitCheck {
  allowed: boolean;
  currentCount: number;
  limit: number;
  tier: string;
  message?: string;
}

/**
 * Count unique prompts for a user within their current billing cycle
 */
export async function countPromptsInBillingCycle(userId: string): Promise<number> {
  try {
    // Fetch subscription data to get current_period_end
    const { data: subscription, error: subError } = await supabaseAdmin
      .from('user_subscriptions')
      .select('current_period_end')
      .eq('user_id', userId)
      .single();

    if (subError && subError.code !== 'PGRST116') {
      logger.error('Error fetching subscription for prompt count', { userId, error: subError });
      return 0;
    }

    // Calculate billing cycle start date (30 days before current_period_end)
    let billingCycleStart = new Date();
    if (subscription?.current_period_end) {
      const periodEnd = new Date(subscription.current_period_end);
      billingCycleStart = new Date(periodEnd);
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

    // Fetch all prompt_ids for user within billing cycle
    const { data: prompts, error: promptError } = await supabaseAdmin
      .from('ai_interactions')
      .select('prompt_id')
      .eq('user_id', userId)
      .gte('created_at', billingCycleStart.toISOString());

    if (promptError) {
      logger.error('Error fetching prompts for billing cycle', { userId, error: promptError });
      return 0;
    }

    // Count unique prompt_ids (same promptID from same user = 1 prompt)
    const uniquePrompts = new Set(prompts?.map(p => p.prompt_id) || []);
    return uniquePrompts.size;
  } catch (error) {
    logger.error('Error counting prompts in billing cycle', { userId, error });
    return 0;
  }
}

/**
 * Check if user can create a new prompt based on their tier limits
 */
export async function checkPromptLimit(userId: string): Promise<PromptLimitCheck> {
  try {
    // Fetch user's subscription tier
    const { data: subscription, error: subError } = await supabaseAdmin
      .from('user_subscriptions')
      .select('subscription_tier, override')
      .eq('user_id', userId)
      .single();

    if (subError && subError.code !== 'PGRST116') {
      logger.error('Error fetching subscription for limit check', { userId, error: subError });
      return {
        allowed: false,
        currentCount: 0,
        limit: 0,
        tier: 'unknown',
        message: 'Error checking subscription status'
      };
    }

    const tier = subscription?.subscription_tier || 'free_trial';
    const isOverride = subscription?.override || false;

    // If override is enabled, bypass limits
    if (isOverride) {
      return {
        allowed: true,
        currentCount: 0,
        limit: Infinity,
        tier,
        message: 'Unlimited access (override enabled)'
      };
    }

    const limit = PROMPT_LIMITS[tier] ?? PROMPT_LIMITS['free_trial'] ?? 10;
    const currentCount = await countPromptsInBillingCycle(userId);

    const allowed = currentCount < limit;

    return {
      allowed,
      currentCount,
      limit,
      tier,
      ...(allowed ? {} : { message: `Prompt limit reached. You've used ${currentCount} of ${limit} prompts in your current billing cycle.` })
    };
  } catch (error) {
    logger.error('Error checking prompt limit', { userId, error });
    return {
      allowed: false,
      currentCount: 0,
      limit: 0,
      tier: 'unknown',
      message: 'Error checking prompt limits'
    };
  }
}

/**
 * Get prompt limit for a specific tier
 */
export function getPromptLimitForTier(tier: string): number {
  return PROMPT_LIMITS[tier] ?? PROMPT_LIMITS['free_trial'] ?? 10;
}

export { PROMPT_LIMITS };
