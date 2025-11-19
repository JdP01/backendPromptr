import type { FastifyInstance } from 'fastify';
import { verifyToken } from '../../middleware/verifyToken.js';
import { requireAdmin } from '../../middleware/requireAdmin.js';
import { getUserProfile } from '../../services/users/profileService.js';
import { supabaseAdmin } from '../../services/supabase/supabaseAdmin.js';

export async function adminRoutes(fastify: FastifyInstance) {
  
  /**
   * GET /admin/dashboard
   * Returns admin dashboard data
   * Requires authentication and admin role
   */
  fastify.get(
    '/dashboard',
    {
      preHandler: [verifyToken, requireAdmin]
    },
    async (request, reply) => {
      try {
        const userId = request.userId!;

        // Fetch user's profile
        const userProfile = await getUserProfile(userId);

        // Fetch admin dashboard data
        // Example: Get all users, stats, etc.
        const { data: allProfiles, error: profilesError } = await supabaseAdmin
          .from('profiles')
          .select('*')
          .order('created_at', { ascending: false });

        if (profilesError) {
          throw profilesError;
        }

        // Get active subscribers from user_subscriptions table
        const { data: activeSubscriptions, error: subsError } = await supabaseAdmin
          .from('user_subscriptions')
          .select('user_id')
          .eq('subscription_status', 'active');

        if (subsError) {
          console.error('Error fetching subscriptions:', subsError);
        }

        // Get user counts by role
        const userStats = {
          total: allProfiles?.length || 0,
          admins: allProfiles?.filter((p: any) => p.role === 'admin' || p.role === 'superadmin').length || 0,
          users: allProfiles?.filter((p: any) => p.role === 'user').length || 0,
          subscribers: activeSubscriptions?.length || 0
        };

        reply.send({
          success: true,
          dashboardType: 'admin',
          user: userProfile,
          stats: userStats,
          recentUsers: allProfiles?.slice(0, 10) || []
        });
      } catch (error) {
        console.error('Error fetching admin dashboard:', error);
        reply.status(500).send({ error: 'Failed to fetch admin dashboard data' });
      }
    }
  );

  /**
   * GET /admin/verify
   * Simple endpoint to verify if user is an admin
   */
  fastify.get(
    '/verify',
    {
      preHandler: [verifyToken, requireAdmin]
    },
    async (request, reply) => {
      try {
        const userId = request.userId!;
        const userProfile = await getUserProfile(userId);

        reply.send({
          success: true,
          isAdmin: true,
          role: userProfile?.role,
          userId: userId
        });
      } catch (error) {
        console.error('Error verifying admin:', error);
        reply.status(500).send({ error: 'Failed to verify admin status' });
      }
    }
  );
}
