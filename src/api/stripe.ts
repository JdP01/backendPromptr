import type { FastifyRequest, FastifyReply, FastifyInstance } from 'fastify';
import Stripe from 'stripe';
import { config } from '../config.js';
import { logger } from '../utils/logger.js';
import {
  createCheckoutSession,
  createPortalSession,
  getCustomerIdByUserId,
  handleWebhookEvent,
  stripe,
} from '../services/stripeService.js';
import { verifyToken } from '../middleware/verifyToken.js';

interface CreateCheckoutSessionBody {
  priceId?: string | undefined;
  lookupKey?: string | undefined;
}

interface CreatePortalSessionBody {
  returnUrl?: string | undefined;
}

/**
 * Create a Stripe Checkout Session
 * POST /api/stripe/create-checkout-session
 */
async function createCheckoutSessionHandler(
  request: FastifyRequest<{ Body: CreateCheckoutSessionBody }>,
  reply: FastifyReply
) {
  try {
    const { priceId, lookupKey } = request.body;
    const userId = (request as any).user?.id;

    if (!userId) {
      return reply.status(401).send({ success: false, error: 'Unauthorized' });
    }

    if (!priceId && !lookupKey) {
      return reply.status(400).send({
        success: false,
        error: 'Either priceId or lookupKey is required',
      });
    }

    // Get user's email from request
    const userEmail = (request as any).user?.email;

    // Check if user already has a Stripe customer ID
    const existingCustomerId = await getCustomerIdByUserId(userId);

    // Construct URLs
    const frontendUrl = config.frontendUrl;
    const successUrl = `${frontendUrl}/pages/checkout/success.html?session_id={CHECKOUT_SESSION_ID}`;
    const cancelUrl = `${frontendUrl}/pages/checkout/cancel.html`;

    const sessionParams: any = {
      userId,
      successUrl,
      cancelUrl,
    };

    if (priceId) {
      sessionParams.priceId = priceId;
    }
    if (lookupKey) {
      sessionParams.lookupKey = lookupKey;
    }
    if (existingCustomerId) {
      sessionParams.customerId = existingCustomerId;
    } else if (userEmail) {
      sessionParams.customerEmail = userEmail;
    }

    const session = await createCheckoutSession(sessionParams);

    return reply.send({
      success: true,
      sessionId: session.id,
      url: session.url,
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
 * Register Stripe routes
 */
export async function stripeRoutes(fastify: FastifyInstance) {
  // Protected routes (require authentication)
  fastify.post<{ Body: CreateCheckoutSessionBody }>(
    '/create-checkout-session',
    { preHandler: verifyToken },
    createCheckoutSessionHandler
  );

  fastify.post<{ Body: CreatePortalSessionBody }>(
    '/create-portal-session',
    { preHandler: verifyToken },
    createPortalSessionHandler
  );

  // Webhook route (no auth, verified by Stripe signature)
  fastify.post('/webhook', webhookHandler);
}
