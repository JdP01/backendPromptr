import Stripe from 'stripe';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import { supabaseAdmin } from './supabase/supabaseAdmin.js';
import { recordTrialUsage, getCardFingerprint, checkCardFingerprintEligibility } from './trialEligibility.js';

// Initialize Stripe
const stripe = new Stripe(config.stripeSecretKey, {
  apiVersion: '2025-10-29.clover',
});

export interface CreatePortalSessionParams {
  customerId: string;
  returnUrl: string;
}

/**
 * Create a Stripe Customer Portal Session for managing subscriptions
 */
export async function createPortalSession(params: CreatePortalSessionParams): Promise<Stripe.BillingPortal.Session> {
  try {
    const { customerId, returnUrl } = params;

    const portalSession = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: returnUrl,
    });

    logger.info('Stripe portal session created', {
      customerId: customerId,
    });

    return portalSession;
  } catch (error) {
    logger.error('Error creating portal session', { error });
    throw error;
  }
}

/**
 * Get customer ID by user ID from database
 */
export async function getCustomerIdByUserId(userId: string): Promise<string | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from('profiles')
      .select('stripe_customer_id')
      .eq('user_id', userId)
      .single();

    if (error) {
      logger.error('Error fetching customer ID', { error, userId });
      return null;
    }

    return data?.stripe_customer_id || null;
  } catch (error) {
    logger.error('Error in getCustomerIdByUserId', { error, userId });
    return null;
  }
}

/**
 * Update user's Stripe customer ID in database
 */
export async function updateUserStripeCustomerId(userId: string, customerId: string): Promise<void> {
  try {
    const { error } = await supabaseAdmin
      .from('profiles')
      .update({ stripe_customer_id: customerId })
      .eq('user_id', userId);

    if (error) {
      logger.error('Error updating customer ID', { error, userId, customerId });
      throw error;
    }

    logger.info('Updated user Stripe customer ID', { userId, customerId });
  } catch (error) {
    logger.error('Error in updateUserStripeCustomerId', { error, userId, customerId });
    throw error;
  }
}

/**
 * Update user's subscription status in database
 */
export async function updateUserSubscription(
  userId: string,
  subscriptionId: string,
  status: string,
  priceId?: string,
  currentPeriodEnd?: number,
  cancelAtPeriodEnd?: boolean,
  cancelAt?: number | null
): Promise<void> {
  try {
    // Map Stripe status to our subscription status
    let subscriptionStatus: 'active' | 'cancelled' | 'trial' | 'ending' | 'inactive' | 'trial_ending' = 'inactive';
    
    // Check if subscription is scheduled for cancellation (either cancel_at_period_end or cancel_at is set)
    const isScheduledForCancellation = cancelAtPeriodEnd || (cancelAt !== null && cancelAt !== undefined);
    
    // Check current subscription status in database to determine if it's a trial being cancelled
    let currentStatus: string | null = null;
    if (isScheduledForCancellation) {
      const { data: currentSub } = await supabaseAdmin
        .from('user_subscriptions')
        .select('subscription_status')
        .eq('user_id', userId)
        .single();
      currentStatus = currentSub?.subscription_status || null;
    }
    
    logger.info('Processing subscription update', {
      userId,
      subscriptionId,
      status,
      cancelAtPeriodEnd,
      cancelAt,
      isScheduledForCancellation,
      currentStatus
    });
    
    // If subscription is scheduled for cancellation, check if it's a trial or active subscription
    if (isScheduledForCancellation && (status === 'active' || status === 'trialing')) {
      // If current status is 'trial', set to 'trial_ending' instead of 'ending'
      if (currentStatus === 'trial') {
        subscriptionStatus = 'trial_ending';
      } else {
        subscriptionStatus = 'ending';
      }
    } else if (status === 'trialing') {
      // Stripe free trial - status is 'trial' (not 'active')
      subscriptionStatus = 'trial';
    } else if (status === 'active') {
      subscriptionStatus = 'active';
    } else if (status === 'canceled' || status === 'cancelled' || status === 'unpaid' || status === 'past_due') {
      // When subscription is cancelled, user goes back to inactive (not cancelled)
      subscriptionStatus = 'inactive';
    }

    // Determine subscription tier based on price ID and status
    let subscriptionTier: 'free' | 'pro' | 'pro_plus' | null = null;
    
    // If subscription is cancelled/inactive, reset to free
    if (subscriptionStatus === 'inactive') {
      subscriptionTier = 'free';
    } else if (priceId) {
      // Fetch price details to determine tier for active subscriptions
      const price = await stripe.prices.retrieve(priceId, { expand: ['product'] });
      const productName = (price.product as Stripe.Product)?.name?.toLowerCase() || '';
      
      // Check for 'pro_plus' or 'plus' first (more specific)
      if (productName.includes('pro_plus') || productName.includes('plus')) {
        subscriptionTier = 'pro_plus';
      } else if (productName.includes('pro')) {
        subscriptionTier = 'pro';
      } else {
        // If we can't determine a paid tier but status is 'active', something is wrong
        // This prevents invalid 'free' + 'active' state
        subscriptionTier = 'free';
        if (subscriptionStatus === 'active') {
          subscriptionStatus = 'inactive';
          logger.warn('Could not determine paid tier for active subscription, setting to inactive', { 
            priceId, 
            productName, 
            subscriptionId 
          });
        }
      }
    } else {
      // No priceId means no valid subscription - should be inactive
      subscriptionTier = 'free';
      if (subscriptionStatus === 'active') {
        subscriptionStatus = 'inactive';
        logger.warn('No priceId for active subscription, setting to inactive', { subscriptionId });
      }
    }

    const updateData: any = {
      stripe_subscription_id: subscriptionId,
      subscription_status: subscriptionStatus,
    };

    if (priceId) {
      updateData.stripe_price_id = priceId;
    }

    // Always update tier (especially important for cancellations)
    if (subscriptionTier) {
      updateData.subscription_tier = subscriptionTier;
    }

    if (currentPeriodEnd) {
      updateData.current_period_end = new Date(currentPeriodEnd * 1000).toISOString();
    }

    // Update or insert into user_subscriptions
    const { error } = await supabaseAdmin
      .from('user_subscriptions')
      .upsert({
        user_id: userId,
        ...updateData,
      }, {
        onConflict: 'user_id',
      });

    if (error) {
      logger.error('Error updating subscription', { error, userId, subscriptionId });
      throw error;
    }

    logger.info('Updated user subscription', { userId, subscriptionId, status: subscriptionStatus, tier: subscriptionTier });
  } catch (error) {
    logger.error('Error in updateUserSubscription', { error, userId, subscriptionId });
    throw error;
  }
}

/**
 * Handle Stripe webhook events
 */
export async function handleWebhookEvent(event: Stripe.Event): Promise<void> {
  try {
    logger.info('Processing Stripe webhook', { type: event.type, id: event.id });

    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as Stripe.Checkout.Session;
        await handleCheckoutSessionCompleted(session);
        break;
      }
      case 'customer.subscription.created': {
        const subscription = event.data.object as Stripe.Subscription;
        await handleSubscriptionCreated(subscription);
        break;
      }
      case 'customer.subscription.updated': {
        const subscription = event.data.object as Stripe.Subscription;
        await handleSubscriptionUpdated(subscription);
        break;
      }
      case 'customer.subscription.deleted': {
        const subscription = event.data.object as Stripe.Subscription;
        await handleSubscriptionDeleted(subscription);
        break;
      }
      case 'customer.subscription.trial_will_end': {
        const subscription = event.data.object as Stripe.Subscription;
        logger.info('Subscription trial ending soon', {
          subscriptionId: subscription.id,
          customerId: subscription.customer,
        });
        break;
      }
      case 'invoice.payment_succeeded': {
        const invoice = event.data.object as Stripe.Invoice;
        await handleInvoicePaymentSucceeded(invoice);
        break;
      }
      default:
        logger.info('Unhandled webhook event type', { type: event.type });
    }
  } catch (error) {
    logger.error('Error handling webhook event', { error, eventType: event.type });
    throw error;
  }
}

async function handleCheckoutSessionCompleted(session: Stripe.Checkout.Session): Promise<void> {
  // Check both metadata.userId and client_reference_id (pricing table uses client_reference_id)
  const userId = session.metadata?.userId || session.client_reference_id;
  const customerId = session.customer as string;
  const customerEmail = session.customer_details?.email || session.customer_email;

  // Debug: Log the entire session to see what data we're getting
  logger.info('Checkout session data', { 
    sessionId: session.id,
    metadata: session.metadata,
    clientReferenceId: session.client_reference_id,
    customerEmail,
    customer: customerId
  });

  if (!userId) {
    logger.warn('No userId in checkout session metadata or client_reference_id', { sessionId: session.id });
    return;
  }

  // Update customer ID in database
  if (customerId) {
    await updateUserStripeCustomerId(userId, customerId);
  }

  // If subscription was created, fetch full subscription details and update
  if (session.subscription) {
    const subscriptionId = session.subscription as string;
    const subscription = await stripe.subscriptions.retrieve(subscriptionId, {
      expand: ['default_payment_method']
    });
    const priceId = subscription.items.data[0]?.price.id;
    let currentPeriodEnd = (subscription as any).current_period_end;
    const cancelAtPeriodEnd = (subscription as any).cancel_at_period_end;
    const cancelAt = (subscription as any).cancel_at;
    
    // If it's a trial, set current_period_end to 7 days from trial start
    const isTrialing = subscription.status === 'trialing';
    if (isTrialing && (subscription as any).trial_start) {
      const trialStart = (subscription as any).trial_start;
      currentPeriodEnd = trialStart + (7 * 24 * 60 * 60); // 7 days in seconds
      logger.info('Setting trial period end', { trialStart, currentPeriodEnd, trialStartDate: new Date(trialStart * 1000), periodEndDate: new Date(currentPeriodEnd * 1000) });
    }
    
    await updateUserSubscription(userId, subscriptionId, subscription.status, priceId, currentPeriodEnd, cancelAtPeriodEnd, cancelAt);

    // Record trial usage in trial_history if this is a trial
    if (isTrialing && customerEmail) {
      try {
        // Get payment method details
        let cardFingerprint: string | null = null;
        const defaultPaymentMethod = subscription.default_payment_method;
        
        if (defaultPaymentMethod) {
          const paymentMethodId = typeof defaultPaymentMethod === 'string' 
            ? defaultPaymentMethod 
            : defaultPaymentMethod.id;
          cardFingerprint = await getCardFingerprint(paymentMethodId);

          // Double-check card fingerprint eligibility (in case someone bypassed the API)
          if (cardFingerprint) {
            const isEligible = await checkCardFingerprintEligibility(cardFingerprint);
            if (!isEligible) {
              logger.warn('Card fingerprint already used for trial - ending trial immediately', {
                userId,
                cardFingerprint,
                subscriptionId
              });
              // End trial immediately and start billing
              await stripe.subscriptions.update(subscriptionId, {
                trial_end: 'now'
              });
              return; // Don't record this trial since we're canceling it
            }
          }
        }

        // Record trial usage
        const trialUsageParams: any = {
          email: customerEmail,
          stripeCustomerId: customerId,
          supabaseUserId: userId
        };
        
        if (cardFingerprint) {
          trialUsageParams.cardFingerprint = cardFingerprint;
        }
        
        await recordTrialUsage(trialUsageParams);

        logger.info('Trial usage recorded successfully', { 
          userId, 
          email: customerEmail,
          cardFingerprint: cardFingerprint || 'none'
        });
      } catch (error) {
        logger.error('Error recording trial usage', { error, userId, customerEmail });
        // Don't throw - we don't want to fail the checkout if trial recording fails
      }
    }
  }

  logger.info('Checkout session completed', { userId, customerId, sessionId: session.id });
}

async function handleSubscriptionCreated(subscription: Stripe.Subscription): Promise<void> {
  const customerId = subscription.customer as string;
  const subscriptionId = subscription.id;
  const priceId = subscription.items.data[0]?.price.id;
  let currentPeriodEnd = (subscription as any).current_period_end;
  const cancelAtPeriodEnd = (subscription as any).cancel_at_period_end;
  const cancelAt = (subscription as any).cancel_at;
  
  // If it's a trial, set current_period_end to 7 days from trial start
  if (subscription.status === 'trialing' && (subscription as any).trial_start) {
    const trialStart = (subscription as any).trial_start;
    currentPeriodEnd = trialStart + (7 * 24 * 60 * 60); // 7 days in seconds
    logger.info('Setting trial period end in subscription created', { trialStart, currentPeriodEnd });
  }

  // Find user by customer ID
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('user_id')
    .eq('stripe_customer_id', customerId)
    .single();

  if (error || !data) {
    // Fallback: Try to get userId from the latest checkout session for this customer
    logger.info('Customer not linked yet, checking checkout sessions', { customerId });
    
    try {
      const sessions = await stripe.checkout.sessions.list({
        customer: customerId,
        limit: 1,
      });
      
      if (sessions.data.length > 0) {
        const session = sessions.data[0];
        const userId = session?.metadata?.userId || session?.client_reference_id;
        
        if (userId) {
          logger.info('Found userId from checkout session', { userId, customerId });
          // Link the customer ID to the user
          await updateUserStripeCustomerId(userId, customerId);
          // Now update the subscription
          await updateUserSubscription(userId, subscriptionId, subscription.status, priceId, currentPeriodEnd, cancelAtPeriodEnd, cancelAt);
          logger.info('Subscription created', { userId, subscriptionId, status: subscription.status, cancelAtPeriodEnd, cancelAt });
          return;
        }
      }
    } catch (fallbackError) {
      logger.error('Error in fallback checkout session lookup', { fallbackError, customerId });
    }
    
    logger.warn('No user found for customer', { customerId });
    return;
  }

  await updateUserSubscription(data.user_id, subscriptionId, subscription.status, priceId, currentPeriodEnd, cancelAtPeriodEnd, cancelAt);
  logger.info('Subscription created', { userId: data.user_id, subscriptionId, status: subscription.status, cancelAtPeriodEnd, cancelAt });
}

async function handleSubscriptionUpdated(subscription: Stripe.Subscription): Promise<void> {
  const customerId = subscription.customer as string;
  const subscriptionId = subscription.id;
  const priceId = subscription.items.data[0]?.price.id;
  let currentPeriodEnd = (subscription as any).current_period_end;
  const cancelAtPeriodEnd = (subscription as any).cancel_at_period_end;
  const cancelAt = (subscription as any).cancel_at;
  
  // If it's a trial, set current_period_end to 7 days from trial start
  if (subscription.status === 'trialing' && (subscription as any).trial_start) {
    const trialStart = (subscription as any).trial_start;
    currentPeriodEnd = trialStart + (7 * 24 * 60 * 60); // 7 days in seconds
    logger.info('Setting trial period end in subscription updated', { trialStart, currentPeriodEnd });
  }

  // Find user by customer ID
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('user_id')
    .eq('stripe_customer_id', customerId)
    .single();

  if (error || !data) {
    // Fallback: Try to get userId from the latest checkout session for this customer
    logger.info('Customer not linked yet, checking checkout sessions', { customerId });
    
    try {
      const sessions = await stripe.checkout.sessions.list({
        customer: customerId,
        limit: 1,
      });
      
      if (sessions.data.length > 0) {
        const session = sessions.data[0];
        const userId = session?.metadata?.userId || session?.client_reference_id;
        
        if (userId) {
          logger.info('Found userId from checkout session', { userId, customerId });
          // Link the customer ID to the user
          await updateUserStripeCustomerId(userId, customerId);
          // Now update the subscription
          await updateUserSubscription(userId, subscriptionId, subscription.status, priceId, currentPeriodEnd, cancelAtPeriodEnd, cancelAt);
          logger.info('Subscription updated', { userId, subscriptionId, status: subscription.status, cancelAtPeriodEnd, cancelAt });
          return;
        }
      }
    } catch (fallbackError) {
      logger.error('Error in fallback checkout session lookup', { fallbackError, customerId });
    }
    
    logger.warn('No user found for customer', { customerId });
    return;
  }

  await updateUserSubscription(data.user_id, subscriptionId, subscription.status, priceId, currentPeriodEnd, cancelAtPeriodEnd, cancelAt);
  logger.info('Subscription updated', { userId: data.user_id, subscriptionId, status: subscription.status, cancelAtPeriodEnd, cancelAt });
}

async function handleSubscriptionDeleted(subscription: Stripe.Subscription): Promise<void> {
  const customerId = subscription.customer as string;
  const subscriptionId = subscription.id;
  const priceId = subscription.items.data[0]?.price.id;

  // Find user by customer ID
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('user_id')
    .eq('stripe_customer_id', customerId)
    .single();

  if (error || !data) {
    // Fallback: Try to get userId from the latest checkout session for this customer
    logger.info('Customer not linked yet, checking checkout sessions', { customerId });
    
    try {
      const sessions = await stripe.checkout.sessions.list({
        customer: customerId,
        limit: 1,
      });
      
      if (sessions.data.length > 0) {
        const session = sessions.data[0];
        const userId = session?.metadata?.userId || session?.client_reference_id;
        
        if (userId) {
          logger.info('Found userId from checkout session', { userId, customerId });
          // Link the customer ID to the user (if not already linked)
          await updateUserStripeCustomerId(userId, customerId);
          // Update the subscription to canceled/free
          await updateUserSubscription(userId, subscriptionId, 'canceled', priceId, undefined, true);
          logger.info('Subscription deleted/canceled', { userId, subscriptionId, newTier: 'free' });
          return;
        }
      }
    } catch (fallbackError) {
      logger.error('Error in fallback checkout session lookup', { fallbackError, customerId });
    }
    
    logger.warn('No user found for customer', { customerId });
    return;
  }

  // Pass priceId and set cancelAtPeriodEnd to true so tier gets updated to free
  await updateUserSubscription(data.user_id, subscriptionId, 'canceled', priceId, undefined, true);
  logger.info('Subscription deleted/canceled', { userId: data.user_id, subscriptionId, newTier: 'free' });
}

async function handleInvoicePaymentSucceeded(invoice: Stripe.Invoice): Promise<void> {
  const customerId = invoice.customer as string;
  const invoiceSubscription = (invoice as any).subscription;
  const subscriptionId = typeof invoiceSubscription === 'string' ? invoiceSubscription : invoiceSubscription?.id;

  if (!subscriptionId) {
    logger.info('Invoice payment succeeded but no subscription attached', { invoiceId: invoice.id });
    return;
  }

  // Find user by customer ID
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('user_id')
    .eq('stripe_customer_id', customerId)
    .single();

  if (error || !data) {
    logger.warn('No user found for customer on invoice payment', { customerId, invoiceId: invoice.id });
    return;
  }

  // Calculate new current_period_end (30 days from now)
  const newPeriodEnd = Math.floor(Date.now() / 1000) + (30 * 24 * 60 * 60);

  // Fetch the subscription to get price and status
  const subscription = await stripe.subscriptions.retrieve(subscriptionId);
  const priceId = subscription.items.data[0]?.price.id;

  // Update the subscription with new period end
  await updateUserSubscription(
    data.user_id,
    subscriptionId,
    subscription.status,
    priceId,
    newPeriodEnd,
    subscription.cancel_at_period_end
  );

  logger.info('Invoice payment succeeded, billing cycle reset', {
    userId: data.user_id,
    subscriptionId,
    invoiceId: invoice.id,
    newPeriodEnd: new Date(newPeriodEnd * 1000).toISOString()
  });
}

export { stripe };
