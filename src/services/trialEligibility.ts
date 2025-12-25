import { supabaseAdmin } from './supabase/supabaseAdmin.js';
import { logger } from '../utils/logger.js';
import Stripe from 'stripe';
import { stripe } from './stripeService.js';

export interface TrialEligibilityResult {
  eligible: boolean;
  reason?: string;
}

/**
 * Check if user is eligible for a free trial based on:
 * 1. Stripe customer ID (if they've subscribed before)
 * 2. Card fingerprint (if same payment method was used)
 * 3. Email address (if email was used for trial)
 */
export async function checkTrialEligibility(
  email: string,
  stripeCustomerId?: string
): Promise<TrialEligibilityResult> {
  try {
    logger.info('Checking trial eligibility', { email, stripeCustomerId });

    // Build query conditions
    const conditions = [];
    
    if (stripeCustomerId) {
      conditions.push(`stripe_customer_id.eq.${stripeCustomerId}`);
    }
    
    conditions.push(`email.eq.${email}`);

    // Check trial_history for any matching records where trial was used
    const { data: trialRecords, error } = await supabaseAdmin
      .from('trial_history')
      .select('*')
      .or(conditions.join(','))
      .eq('trial_used', true)
      .limit(1);

    if (error) {
      logger.error('Error checking trial history', { error, email });
      // On error, default to not eligible to be safe
      return { eligible: false, reason: 'Error checking trial history' };
    }

    if (trialRecords && trialRecords.length > 0) {
      logger.info('Trial already used', { email, record: trialRecords[0] });
      return { eligible: false, reason: 'Trial already used with this account or payment method' };
    }

    logger.info('User is eligible for trial', { email });
    return { eligible: true };
  } catch (error) {
    logger.error('Error in checkTrialEligibility', { error, email });
    return { eligible: false, reason: 'Error checking eligibility' };
  }
}

/**
 * Check card fingerprint eligibility when payment method is available
 */
export async function checkCardFingerprintEligibility(
  cardFingerprint: string
): Promise<boolean> {
  try {
    const { data: trialRecord, error } = await supabaseAdmin
      .from('trial_history')
      .select('trial_used')
      .eq('card_fingerprint', cardFingerprint)
      .eq('trial_used', true)
      .limit(1)
      .single();

    if (error && error.code !== 'PGRST116') {
      logger.error('Error checking card fingerprint', { error, cardFingerprint });
      return false; // Not eligible on error to be safe
    }

    return !trialRecord; // Eligible if no record found
  } catch (error) {
    logger.error('Error in checkCardFingerprintEligibility', { error, cardFingerprint });
    return false;
  }
}

/**
 * Record trial usage in trial_history
 * Uses upsert to handle resubscriptions where Stripe creates a new customer_id
 */
export async function recordTrialUsage(params: {
  email: string;
  stripeCustomerId?: string;
  cardFingerprint?: string;
  supabaseUserId?: string;
}): Promise<void> {
  try {
    const { error } = await supabaseAdmin
      .from('trial_history')
      .upsert({
        email: params.email,
        stripe_customer_id: params.stripeCustomerId,
        card_fingerprint: params.cardFingerprint,
        supabase_user_id: params.supabaseUserId,
        trial_used: true,
        trial_used_at: new Date().toISOString(),
        current_period_use: 0 // Initialize prompt counter
      }, {
        onConflict: 'email',
        ignoreDuplicates: false
      });

    if (error) {
      logger.error('Error recording trial usage', { error, params });
      throw error;
    }

    logger.info('Trial usage recorded', params);
  } catch (error) {
    logger.error('Error in recordTrialUsage', { error, params });
    throw error;
  }
}

/**
 * Get card fingerprint from payment method ID
 */
export async function getCardFingerprint(paymentMethodId: string): Promise<string | null> {
  try {
    const paymentMethod = await stripe.paymentMethods.retrieve(paymentMethodId);
    return paymentMethod.card?.fingerprint || null;
  } catch (error) {
    logger.error('Error retrieving payment method', { error, paymentMethodId });
    return null;
  }
}
/**
 * Get or create trial_history record for a user
 * This is the source of truth for prompt usage to prevent fraud
 * Works for both Stripe users and free tier users (no Stripe required)
 * Creates a record automatically on first use if it doesn't exist
 */
export async function getOrCreateTrialHistory(params: {
  userId: string;
  email: string;
}): Promise<{ id: string; current_period_use: number } | null> {
  try {
    // Try to find existing record by user_id or email
    const { data: existingRecords, error: fetchError } = await supabaseAdmin
      .from('trial_history')
      .select('id, current_period_use')
      .or(`supabase_user_id.eq.${params.userId},email.eq.${params.email}`)
      .limit(1);

    if (fetchError) {
      logger.error('Error fetching trial history', { error: fetchError, params });
      return null;
    }

    // If record exists, return it
    if (existingRecords && existingRecords.length > 0) {
      const record = existingRecords[0];
      if (!record) {
        logger.error('Record is null despite array having length');
        return null;
      }
      logger.info('Found existing trial history', { 
        id: record.id, 
        currentUse: record.current_period_use,
        userId: params.userId 
      });
      return {
        id: record.id,
        current_period_use: record.current_period_use || 0
      };
    }

    // Create new record if doesn't exist (works for free tier users without Stripe)
    const { data: newRecord, error: insertError } = await supabaseAdmin
      .from('trial_history')
      .insert({
        supabase_user_id: params.userId,
        email: params.email,
        trial_used: false,
        current_period_use: 0
        // Note: stripe_customer_id and card_fingerprint are null for free users
      })
      .select('id, current_period_use')
      .single();

    if (insertError) {
      logger.error('Error creating trial history', { error: insertError, params });
      return null;
    }

    logger.info('Created new trial history record', { 
      id: newRecord.id, 
      userId: params.userId,
      isStripeUser: false // Free tier users get auto-created records
    });
    
    return {
      id: newRecord.id,
      current_period_use: 0
    };
  } catch (error) {
    logger.error('Error in getOrCreateTrialHistory', { error, params });
    return null;
  }
}

/**
 * Increment prompt usage counter in trial_history
 * This is the source of truth that persists even if account is deleted
 */
export async function incrementTrialHistoryUsage(params: {
  userId: string;
  email: string;
}): Promise<boolean> {
  try {
    // Get or create the trial history record
    const record = await getOrCreateTrialHistory(params);
    
    if (!record) {
      logger.error('Failed to get/create trial history for usage increment', params);
      return false;
    }

    // Increment the counter
    const { error } = await supabaseAdmin
      .from('trial_history')
      .update({ 
        current_period_use: (record.current_period_use || 0) + 1,
        supabase_user_id: params.userId // Update user_id in case it changed
      })
      .eq('id', record.id);

    if (error) {
      logger.error('Error incrementing trial history usage', { error, params, recordId: record.id });
      return false;
    }

    logger.info('Incremented trial history usage', { 
      recordId: record.id,
      newCount: (record.current_period_use || 0) + 1,
      userId: params.userId 
    });
    
    return true;
  } catch (error) {
    logger.error('Error in incrementTrialHistoryUsage', { error, params });
    return false;
  }
}

/**
 * Get current prompt usage from trial_history
 */
export async function getTrialHistoryUsage(params: {
  userId: string;
  email: string;
}): Promise<number> {
  try {
    const record = await getOrCreateTrialHistory(params);
    return record?.current_period_use || 0;
  } catch (error) {
    logger.error('Error in getTrialHistoryUsage', { error, params });
    return 0;
  }
}