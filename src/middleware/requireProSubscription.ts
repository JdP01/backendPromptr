import type { FastifyRequest, FastifyReply } from 'fastify';
import { getUserProfile } from '../services/users/profileService.js';

/**
 * Middleware to ensure user has at least a 'pro' subscription tier
 * and valid subscription status (active, trial, ending, trial_ending, inactive)
 * OR has a 'free' tier (which will be subject to prompt limits)
 * Must be used after `verifyToken` middleware which attaches `request.userId`
 * Note: All users are subject to prompt limits based on their subscription tier
 */
export async function requireProSubscription(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  try {
    if (!request.userId) {
      reply.status(401).send({ error: 'Unauthorized - No user ID found' });
      return;
    }

    const profile = await getUserProfile(request.userId);

    // If we couldn't fetch the profile, treat as unauthorized
    if (!profile) {
      reply.status(401).send({ error: 'Unauthorized - User profile not found' });
      return;
    }

    const tier = profile.subscription_tier;
    const status = profile.subscription_status;

    // Allow free tier users to proceed (they'll be subject to prompt limits)
    if (tier === 'free') {
      // Free tier users are allowed regardless of status
      return;
    }

    // For pro/pro_plus users, check if they have required tier
    if (tier !== 'pro' && tier !== 'pro_plus') {
      reply.status(402).send({
        success: false,
        error: 'Subscription required',
        message: 'You need an active Pro or Pro Plus subscription to use Promptr.',
        requiresSubscription: true
      });
      return;
    }

    // Check if subscription status is valid (active, trial, ending, trial_ending, inactive)
    // Inactive users are allowed but will be subject to tier-based prompt limits
    const validStatuses = ['active', 'trial', 'ending', 'trial_ending', 'inactive'];
    if (!status || !validStatuses.includes(status)) {
      reply.status(402).send({
        success: false,
        error: 'Invalid subscription status',
        message: 'Your subscription status is invalid. Please contact support.',
        requiresSubscription: true
      });
      return;
    }

    // User has required tier and valid status, continue
    // Prompt limits will be enforced based on subscription tier regardless of status
  } catch (error) {
    console.error('Error checking subscription tier:', error);
    reply.status(500).send({ error: 'Internal server error' });
  }
}
