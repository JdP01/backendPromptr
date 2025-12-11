import { supabaseAdmin } from '../supabase/supabaseAdmin.js';
import { logger } from '../../utils/logger.js';
import { config } from '../../config.js';

export interface PromoCodeResult {
  success: boolean;
  message: string;
  alreadyRedeemed?: boolean;
}

/**
 * Validate if a promo code is valid
 */
export function isValidPromoCode(code: string): boolean {
  const validCodes = config.promoCodes || [];
  return validCodes.includes(code.trim().toUpperCase());
}

/**
 * Check if user has already redeemed a promo code
 */
export async function hasRedeemedPromo(userId: string): Promise<boolean> {
  try {
    const { data: subscription, error } = await supabaseAdmin
      .from('user_subscriptions')
      .select('override')
      .eq('user_id', userId)
      .single();

    if (error && error.code !== 'PGRST116') {
      logger.error('Error checking promo redemption status', { userId, error });
      return false;
    }

    return subscription?.override === true;
  } catch (error) {
    logger.error('Error in hasRedeemedPromo', { userId, error });
    return false;
  }
}

/**
 * Apply promo code to user's subscription
 * Sets: tier = 'pro', status = 'trial', override = true
 */
export async function applyPromoCode(userId: string, promoCode: string): Promise<PromoCodeResult> {
  try {
    // Validate promo code
    if (!isValidPromoCode(promoCode)) {
      logger.warn('Invalid promo code attempted', { userId, promoCode });
      return {
        success: false,
        message: 'Invalid promo code'
      };
    }

    // Check if already redeemed
    const alreadyRedeemed = await hasRedeemedPromo(userId);
    if (alreadyRedeemed) {
      logger.info('User attempted to redeem promo code again', { userId });
      return {
        success: false,
        message: 'You have already redeemed a promo code',
        alreadyRedeemed: true
      };
    }

    // Check if subscription record exists
    const { data: existingSubscription, error: fetchError } = await supabaseAdmin
      .from('user_subscriptions')
      .select('user_id')
      .eq('user_id', userId)
      .single();

    if (fetchError && fetchError.code !== 'PGRST116') {
      logger.error('Error fetching subscription', { userId, error: fetchError });
      return {
        success: false,
        message: 'Error checking subscription status'
      };
    }

    // Set trial period end to 30 days from now
    const trialEndDate = new Date();
    trialEndDate.setDate(trialEndDate.getDate() + 30);

    const subscriptionData = {
      subscription_tier: 'pro',
      subscription_status: 'trial',
      override: true,
      current_period_end: trialEndDate.toISOString()
    };

    let error;

    if (existingSubscription) {
      // Update existing subscription
      const { error: updateError } = await supabaseAdmin
        .from('user_subscriptions')
        .update(subscriptionData)
        .eq('user_id', userId);
      
      error = updateError;
    } else {
      // Insert new subscription record
      const { error: insertError } = await supabaseAdmin
        .from('user_subscriptions')
        .insert({
          user_id: userId,
          ...subscriptionData
        });
      
      error = insertError;
    }

    if (error) {
      logger.error('Error applying promo code', { userId, error });
      return {
        success: false,
        message: 'Error applying promo code. Please try again.'
      };
    }

    logger.info('Promo code applied successfully', { 
      userId, 
      promoCode,
      tier: 'pro',
      status: 'trial',
      trialEnd: trialEndDate.toISOString()
    });

    return {
      success: true,
      message: 'Promo code applied! You now have Pro access for 30 days.'
    };
  } catch (error) {
    logger.error('Exception in applyPromoCode', { userId, error });
    return {
      success: false,
      message: 'An unexpected error occurred'
    };
  }
}
