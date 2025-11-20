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
          reply.status(404).send({ error: 'User profile not found' });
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
   */
  fastify.delete(
    '/delete',
    {
      preHandler: [verifyToken]
    },
    async (request, reply) => {
      try {
        const userId = request.userId!;

        // Delete user from Supabase Auth (cascade will handle related data)
        const { supabaseAdmin } = await import('../../services/supabase/supabaseAdmin.js');
        const { error } = await supabaseAdmin.auth.admin.deleteUser(userId);

        if (error) {
          console.error('Error deleting user:', error);
          reply.status(500).send({ error: 'Failed to delete account' });
          return;
        }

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
   * Returns user analytics including token usage by model and purpose
   * Requires admin access
   */
  fastify.get(
    '/analytics',
    {
      preHandler: [verifyToken, requireAdmin]
    },
    async (request, reply) => {
      try {
        const userId = request.userId!;
        const { supabaseAdmin } = await import('../../services/supabase/supabaseAdmin.js');

        // Fetch all AI interactions for the user
        const { data: interactions, error } = await supabaseAdmin
          .from('ai_interactions')
          .select('*')
          .eq('user_id', userId);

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
}
