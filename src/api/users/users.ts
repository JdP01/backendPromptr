import type { FastifyInstance } from 'fastify';
import { verifyToken } from '../../middleware/verifyToken.js';
import { requireAdmin } from '../../middleware/requireAdmin.js';
import { getUserProfile } from '../../services/users/profileService.js';
import { getUserLiveData } from '../../services/users/liveDataService.js';

export async function userRoutes(fastify: FastifyInstance) {
  
  /**
   * GET /dashboard
   * Returns regular user dashboard data
   * Requires authentication
   */
  fastify.get(
    '/dashboard',
    {
      preHandler: [verifyToken]
    },
    async (request, reply) => {
      try {
        const userId = request.userId!;

        // Fetch user's profile
        const userProfile = await getUserProfile(userId);

        if (!userProfile) {
          reply.status(404).send({ error: 'User profile not found' });
          return;
        }

        reply.send({
          success: true,
          dashboardType: 'user',
          user: userProfile
        });
      } catch (error) {
        console.error('Error fetching user dashboard:', error);
        reply.status(500).send({ error: 'Failed to fetch dashboard data' });
      }
    }
  );

  /**
   * GET /profile
   * Returns the authenticated user's profile
   */
  fastify.get(
    '/profile',
    {
      preHandler: [verifyToken]
    },
    async (request, reply) => {
      try {
        const userId = request.userId!;
        const userProfile = await getUserProfile(userId);

        if (!userProfile) {
          // Profile deleted but auth still exists (zombie account)
          reply.status(401).send({ 
            error: 'Account deleted',
            accountDeleted: true 
          });
          return;
        }

        reply.send({
          success: true,
          profile: userProfile
        });
      } catch (error) {
        console.error('Error fetching profile:', error);
        reply.status(500).send({ error: 'Failed to fetch profile' });
      }
    }
  );

  /**
   * PATCH /profile
   * Updates the authenticated user's profile
   */
  fastify.patch(
    '/profile',
    {
      preHandler: [verifyToken]
    },
    async (request, reply) => {
      try {
        const userId = request.userId!;
        const { display_name } = request.body as { display_name?: string };

        if (!display_name || display_name.trim().length === 0) {
          reply.status(400).send({ error: 'Display name is required' });
          return;
        }

        // Update profile in database
        const { supabaseAdmin } = await import('../../services/supabase/supabaseAdmin.js');
        const { data, error } = await supabaseAdmin
          .from('profiles')
          .update({ display_name: display_name.trim() })
          .eq('user_id', userId)
          .select()
          .single();

        if (error) {
          console.error('Error updating profile:', error);
          reply.status(500).send({ error: 'Failed to update profile' });
          return;
        }

        reply.send({
          success: true,
          profile: data
        });
      } catch (error) {
        console.error('Error updating profile:', error);
        reply.status(500).send({ error: 'Failed to update profile' });
      }
    }
  );

  /**
   * DELETE /delete
   * Deletes the authenticated user's account and all associated data
   * Also cancels any active Stripe subscriptions
   */
  fastify.delete(
    '/delete',
    {
      preHandler: [verifyToken]
    },
    async (request, reply) => {
      try {
        const userId = request.userId!;
        const { supabaseAdmin } = await import('../../services/supabase/supabaseAdmin.js');
        const { logger } = await import('../../utils/logger.js');

        logger.info('Starting account deletion process', { userId });

        // Get user's Stripe customer ID
        const { data: profile, error: profileError } = await supabaseAdmin
          .from('profiles')
          .select('stripe_customer_id')
          .eq('user_id', userId)
          .single();

        logger.info('Profile fetch result', { 
          userId, 
          hasProfile: !!profile,
          stripeCustomerId: profile?.stripe_customer_id,
          profileError: profileError?.message 
        });

        if (profileError && profileError.code !== 'PGRST116') {
          logger.error('Error fetching user profile for deletion', {
            userId,
            error: profileError
          });
        }

        // Cancel all active Stripe subscriptions if user has a customer ID
        if (profile?.stripe_customer_id) {
          logger.info('Found Stripe customer ID, checking for subscriptions', { 
            userId,
            customerId: profile.stripe_customer_id 
          });

          try {
            const { stripe } = await import('../../services/stripeService.js');
            
            // List ALL subscriptions for this customer (not just active ones)
            // This includes: active, trialing, past_due, unpaid, etc.
            const subscriptions = await stripe.subscriptions.list({
              customer: profile.stripe_customer_id,
              // Don't filter by status - get all subscriptions
            });

            logger.info('Subscriptions found', { 
              userId,
              customerId: profile.stripe_customer_id,
              count: subscriptions.data.length,
              statuses: subscriptions.data.map(s => s.status)
            });

            // Cancel all subscriptions (active, trialing, etc.)
            for (const subscription of subscriptions.data) {
              // Only cancel if not already canceled
              if (subscription.status !== 'canceled' && subscription.status !== 'incomplete_expired') {
                await stripe.subscriptions.cancel(subscription.id);
                logger.info('Cancelled subscription for deleted user', {
                  userId,
                  subscriptionId: subscription.id,
                  status: subscription.status,
                  customerId: profile.stripe_customer_id
                });
              } else {
                logger.info('Skipping already cancelled subscription', {
                  userId,
                  subscriptionId: subscription.id,
                  status: subscription.status
                });
              }
            }
          } catch (stripeError) {
            logger.error('Error cancelling Stripe subscription during account deletion', {
              userId,
              customerId: profile.stripe_customer_id,
              error: stripeError instanceof Error ? stripeError.message : String(stripeError)
            });
            // Continue with deletion even if Stripe cancellation fails
          }
        } else {
          logger.info('No Stripe customer ID found, skipping subscription cancellation', { userId });
        }

        // Delete user from Supabase Auth (cascade will handle related data)
        const { error: authDeleteError } = await supabaseAdmin.auth.admin.deleteUser(userId);

        if (authDeleteError) {
          logger.error('Error deleting user from auth', { userId, error: authDeleteError });
          reply.status(500).send({ 
            error: 'Failed to delete account from authentication system',
            details: authDeleteError.message 
          });
          return;
        }

        logger.info('User account deleted successfully', { userId });

        reply.send({
          success: true,
          message: 'Account deleted successfully'
        });
      } catch (error) {
        console.error('Error deleting account:', error);
        reply.status(500).send({ error: 'Failed to delete account' });
      }
    }
  );

  /**
   * GET /live-data
   * Returns live user data including subscription and prompt statistics
   */
  fastify.get(
    '/live-data',
    {
      preHandler: [verifyToken]
    },
    async (request, reply) => {
      try {
        const userId = request.userId!;
        
        // Check if profile exists first
        const profile = await getUserProfile(userId);
        if (!profile) {
          reply.status(401).send({ 
            error: 'Account deleted',
            accountDeleted: true 
          });
          return;
        }
        
        const liveData = await getUserLiveData(userId);

        if (!liveData) {
          reply.status(404).send({ error: 'User data not found' });
          return;
        }

        reply.send({
          success: true,
          data: liveData
        });
      } catch (error) {
        console.error('Error fetching live data:', error);
        reply.status(500).send({ error: 'Failed to fetch live data' });
      }
    }
  );

  /**
   * GET /analytics
   * Returns analytics for all users including token usage by model and purpose
   * Requires admin access
   */
  fastify.get(
    '/analytics',
    {
      preHandler: [verifyToken, requireAdmin]
    },
    async (request, reply) => {
      try {
        const { supabaseAdmin } = await import('../../services/supabase/supabaseAdmin.js');

        // Fetch all AI interactions across all users (admin view)
        const { data: interactions, error } = await supabaseAdmin
          .from('ai_interactions')
          .select('*');

        if (error) {
          console.error('Error fetching analytics:', error);
          reply.status(500).send({ error: 'Failed to fetch analytics' });
          return;
        }

        // Use calculations module
        const { calculateAnalytics } = await import('../tools/calculations.js');
        const analyticsData = calculateAnalytics(interactions || []);

        reply.send({
          success: true,
          data: analyticsData
        });
      } catch (error) {
        console.error('Error fetching analytics:', error);
        reply.status(500).send({ error: 'Failed to fetch analytics' });
      }
    }
  );

  /**
   * POST /redeem-promo
   * Redeem a promo code to upgrade to Pro trial
   * Requires authentication
   */
  fastify.post(
    '/redeem-promo',
    {
      preHandler: [verifyToken]
    },
    async (request, reply) => {
      try {
        const userId = request.userId!;
        const { promoCode } = request.body as { promoCode?: string };

        if (!promoCode || typeof promoCode !== 'string' || promoCode.trim().length === 0) {
          reply.status(400).send({ 
            success: false,
            error: 'Promo code is required' 
          });
          return;
        }

        const { applyPromoCode } = await import('../../services/users/promo.js');
        const result = await applyPromoCode(userId, promoCode);

        if (!result.success) {
          reply.status(result.alreadyRedeemed ? 409 : 400).send({
            success: false,
            error: result.message
          });
          return;
        }

        reply.send({
          success: true,
          message: result.message
        });
      } catch (error) {
        console.error('Error redeeming promo code:', error);
        reply.status(500).send({ 
          success: false,
          error: 'Failed to redeem promo code' 
        });
      }
    }
  );
}
