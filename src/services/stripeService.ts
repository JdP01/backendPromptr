import Stripe from 'stripe';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import { supabaseAdmin } from './supabase/supabaseAdmin.js';

// Initialize Stripe
const stripe = new Stripe(config.stripeSecretKey, {
  apiVersion: '2025-10-29.clover',
});

export interface CreateCheckoutSessionParams {
  priceId?: string;
  lookupKey?: string;
  customerId?: string;
  customerEmail?: string;
  userId: string;
  successUrl: string;
  cancelUrl: string;
}

export interface CreatePortalSessionParams {
  customerId: string;
  returnUrl: string;
}

/**
 * Create a Stripe Checkout Session for subscription
 */
export async function createCheckoutSession(params: CreateCheckoutSessionParams): Promise<Stripe.Checkout.Session> {
  try {
    const {
      priceId,
      lookupKey,
      customerId,
      customerEmail,
      userId,
      successUrl,
      cancelUrl,
    } = params;

    // Determine price to use
    let priceToUse = priceId;
    
    // If no priceId but lookupKey provided, fetch the price
    if (!priceToUse && lookupKey) {
      const prices = await stripe.prices.list({
        lookup_keys: [lookupKey],
        expand: ['data.product'],
      });
      if (prices.data.length > 0 && prices.data[0]) {
        priceToUse = prices.data[0].id;
      } else {
        throw new Error(`No price found for lookup key: ${lookupKey}`);
      }
    }

    if (!priceToUse) {
      throw new Error('Either priceId or lookupKey must be provided');
    }

    const sessionParams: Stripe.Checkout.SessionCreateParams = {
      billing_address_collection: 'auto',
      line_items: [
        {
          price: priceToUse,
          quantity: 1,
        },
      ],
      mode: 'subscription',
      success_url: successUrl,
      cancel_url: cancelUrl,
      metadata: {
        userId: userId,
      },
    };

    // Add customer or customer email
    if (customerId) {
      sessionParams.customer = customerId;
    } else if (customerEmail) {
      sessionParams.customer_email = customerEmail;
    }

    const session = await stripe.checkout.sessions.create(sessionParams);
    
    logger.info('Stripe checkout session created', {
      sessionId: session.id,
      userId: userId,
    });

    return session;
  } catch (error) {
    logger.error('Error creating checkout session', { error });
    throw error;
  }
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
 * Map Stripe status to DB status
 */
function mapStripeStatusToDbStatus(status: string): string {
  switch (status) {
    case 'active':
    case 'past_due':
    case 'unpaid':
      return 'active';
    case 'trialing':
      return 'trial';
    case 'canceled':
    case 'incomplete':
    case 'incomplete_expired':
    case 'paused':
      return 'cancelled';
    default:
      return 'cancelled';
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
  currentPeriodEnd?: Date
): Promise<void> {
  try {
    const dbStatus = mapStripeStatusToDbStatus(status);
    
    const updateData: any = {
      subscription_status: dbStatus,
    };

    if (currentPeriodEnd) {
      updateData.current_period_end = currentPeriodEnd.toISOString();
    }

    // We are not updating subscription_tier here as we don't have the mapping yet
    // and user_subscriptions table doesn't have stripe_subscription_id or stripe_price_id

    const { error } = await supabaseAdmin
      .from('user_subscriptions')
      .update(updateData)
      .eq('user_id', userId);

    if (error) {
      logger.error('Error updating subscription', { error, userId, subscriptionId });
      throw error;
    }

    logger.info('Updated user subscription', { userId, subscriptionId, status: dbStatus });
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
      default:
        logger.info('Unhandled webhook event type', { type: event.type });
    }
  } catch (error) {
    logger.error('Error handling webhook event', { error, eventType: event.type });
    throw error;
  }
}

async function handleCheckoutSessionCompleted(session: Stripe.Checkout.Session): Promise<void> {
  const userId = session.metadata?.userId;
  const customerId = session.customer as string;

  if (!userId) {
    logger.warn('No userId in checkout session metadata', { sessionId: session.id });
    return;
  }

  // Update customer ID in database
  if (customerId) {
    await updateUserStripeCustomerId(userId, customerId);
  }

  // If subscription was created, update subscription info
  if (session.subscription) {
    const subscriptionId = typeof session.subscription === 'string' 
      ? session.subscription 
      : session.subscription.id;
      
    // We rely on customer.subscription.created/updated for full details including current_period_end
    // But we set active here just in case
    await updateUserSubscription(userId, subscriptionId, 'active');
  }

  logger.info('Checkout session completed', { userId, customerId, sessionId: session.id });
}

async function handleSubscriptionCreated(subscription: Stripe.Subscription): Promise<void> {
  const customerId = subscription.customer as string;
  const subscriptionId = subscription.id;
  const priceId = subscription.items.data[0]?.price.id;
  const currentPeriodEnd = new Date((subscription as any).current_period_end * 1000);

  // Find user by customer ID
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('user_id')
    .eq('stripe_customer_id', customerId)
    .single();

  if (error || !data) {
    logger.warn('No user found for customer', { customerId });
    return;
  }

  await updateUserSubscription(data.user_id, subscriptionId, subscription.status, priceId, currentPeriodEnd);
  logger.info('Subscription created', { userId: data.user_id, subscriptionId, status: subscription.status });
}

async function handleSubscriptionUpdated(subscription: Stripe.Subscription): Promise<void> {
  const customerId = subscription.customer as string;
  const subscriptionId = subscription.id;
  const priceId = subscription.items.data[0]?.price.id;
  const currentPeriodEnd = new Date((subscription as any).current_period_end * 1000);

  // Find user by customer ID
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('user_id')
    .eq('stripe_customer_id', customerId)
    .single();

  if (error || !data) {
    logger.warn('No user found for customer', { customerId });
    return;
  }

  await updateUserSubscription(data.user_id, subscriptionId, subscription.status, priceId, currentPeriodEnd);
  logger.info('Subscription updated', { userId: data.user_id, subscriptionId, status: subscription.status });
}

async function handleSubscriptionDeleted(subscription: Stripe.Subscription): Promise<void> {
  const customerId = subscription.customer as string;
  const subscriptionId = subscription.id;
  const currentPeriodEnd = new Date((subscription as any).current_period_end * 1000);

  // Find user by customer ID
  const { data, error } = await supabaseAdmin
    .from('profiles')
    .select('user_id')
    .eq('stripe_customer_id', customerId)
    .single();

  if (error || !data) {
    logger.warn('No user found for customer', { customerId });
    return;
  }

  await updateUserSubscription(data.user_id, subscriptionId, 'canceled', undefined, currentPeriodEnd);
  logger.info('Subscription deleted', { userId: data.user_id, subscriptionId });
}

export { stripe };
