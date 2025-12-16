import type { FastifyRequest, FastifyReply, FastifyInstance } from 'fastify';
import Stripe from 'stripe';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import {
  createPortalSession,
  getCustomerIdByUserId,
  handleWebhookEvent,
  stripe,
} from '../services/stripeService.js';
import { verifyToken } from '../middleware/verifyToken.js';
import { checkTrialEligibility } from '../services/trialEligibility.js';

interface CreatePortalSessionBody {
  returnUrl?: string | undefined;
}

interface CreateCheckoutSessionBody {
  priceId: string;
}

/**
 * Create a Stripe Customer Portal Session
 * POST /api/stripe/create-portal-session
 */
async function createPortalSessionHandler(
  request: FastifyRequest<{ Body: CreatePortalSessionBody }>,
  reply: FastifyReply
) {
  try {
    const userId = (request as any).user?.id;

    if (!userId) {
      return reply.status(401).send({ success: false, error: 'Unauthorized' });
    }

    // Get customer ID from database
    const customerId = await getCustomerIdByUserId(userId);

    if (!customerId) {
      return reply.status(404).send({
        success: false,
        error: 'No Stripe customer found. Please subscribe first.',
      });
    }

    // Use provided returnUrl or default to frontend settings page
    const returnUrl = request.body.returnUrl || `${config.frontendUrl}/pages/dashboard/settings.html`;

    const portalSession = await createPortalSession({
      customerId,
      returnUrl,
    });

    return reply.send({
      success: true,
      url: portalSession.url,
    });
  } catch (error: any) {
    logger.error('Error in createPortalSessionHandler', { error });
    return reply.status(500).send({
      success: false,
      error: error.message || 'Failed to create portal session',
    });
  }
}

/**
 * Handle Stripe Webhooks
 * POST /api/stripe/webhook
 */
async function webhookHandler(
  request: FastifyRequest,
  reply: FastifyReply
) {
  try {
    const signature = request.headers['stripe-signature'];

    if (!signature) {
      return reply.status(400).send({
        success: false,
        error: 'Missing stripe-signature header',
      });
    }

    // Get raw body
    const rawBody = (request as any).rawBody;

    if (!rawBody) {
      logger.error('No raw body available for webhook verification');
      return reply.status(400).send({
        success: false,
        error: 'Invalid request body',
      });
    }

    // Verify webhook signature
    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(
        rawBody,
        signature,
        config.stripeWebhookSecret
      );
    } catch (err: any) {
      logger.error('Webhook signature verification failed', { error: err.message });
      return reply.status(400).send({
        success: false,
        error: `Webhook signature verification failed: ${err.message}`,
      });
    }

    // Handle the event
    await handleWebhookEvent(event);

    return reply.send({ success: true, received: true });
  } catch (error: any) {
    logger.error('Error in webhookHandler', { error });
    return reply.status(500).send({
      success: false,
      error: error.message || 'Webhook handler failed',
    });
  }
}

/**
 * Create a Stripe Checkout Session with dynamic trial eligibility
 * POST /api/stripe/create-checkout-session
 */
async function createCheckoutSessionHandler(
  request: FastifyRequest<{ Body: CreateCheckoutSessionBody }>,
  reply: FastifyReply
) {
  try {
    const userId = (request as any).user?.id;
    const userEmail = (request as any).user?.email;

    if (!userId || !userEmail) {
      return reply.status(401).send({ success: false, error: 'Unauthorized' });
    }

    const { priceId } = request.body;

    if (!priceId) {
      return reply.status(400).send({ success: false, error: 'Price ID is required' });
    }

    // Check if user already has an existing Stripe customer
    const existingCustomerId = await getCustomerIdByUserId(userId);

    // Check trial eligibility
    const eligibility = await checkTrialEligibility(userEmail, existingCustomerId || undefined);

    logger.info('Trial eligibility check result', { 
      userId, 
      email: userEmail, 
      eligible: eligibility.eligible,
      reason: eligibility.reason
    });

    // Build checkout session config
    const sessionConfig: Stripe.Checkout.SessionCreateParams = {
      customer_email: existingCustomerId ? undefined : userEmail, // Don't set email if customer exists
      client_reference_id: userId,
      mode: 'subscription',
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${config.frontendUrl}/pages/checkout/success.html?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${config.frontendUrl}/pages/checkout/cancel.html`,
      payment_method_collection: 'always', // Always require payment method
      metadata: {
        userId,
        trialEligible: eligibility.eligible.toString()
      }
    };

    // Add customer if exists
    if (existingCustomerId) {
      sessionConfig.customer = existingCustomerId;
    }

    // Conditionally add trial based on eligibility
    if (eligibility.eligible) {
      sessionConfig.subscription_data = {
        trial_period_days: 7,
        metadata: {
          userId,
          hadTrial: 'true'
        }
      };
    } else {
      // No trial - immediate billing (don't set trial_period_days at all)
      sessionConfig.subscription_data = {
        metadata: {
          userId,
          hadTrial: 'false'
        }
      };
    }

    const session = await stripe.checkout.sessions.create(sessionConfig);

    logger.info('Checkout session created', { 
      userId, 
      sessionId: session.id,
      hasTrial: eligibility.eligible 
    });

    return reply.send({
      success: true,
      url: session.url,
      hasTrial: eligibility.eligible,
      message: eligibility.eligible 
        ? '7-day free trial included!' 
        : eligibility.reason || 'Starting paid subscription'
    });
  } catch (error: any) {
    logger.error('Error in createCheckoutSessionHandler', { error });
    return reply.status(500).send({
      success: false,
      error: error.message || 'Failed to create checkout session',
    });
  }
}

/**
 * Register Stripe routes
 */
export async function stripeRoutes(fastify: FastifyInstance) {
  // Protected routes (require authentication)
  fastify.post<{ Body: CreatePortalSessionBody }>(
    '/create-portal-session',
    { preHandler: verifyToken },
    createPortalSessionHandler
  );

  fastify.post<{ Body: CreateCheckoutSessionBody }>(
    '/create-checkout-session',
    { preHandler: verifyToken },
    createCheckoutSessionHandler
  );

  // Webhook route (no auth, verified by Stripe signature)
  fastify.post('/webhook', webhookHandler);
}
