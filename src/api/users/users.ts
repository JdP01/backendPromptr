import type { FastifyInstance } from 'fastify';
import { verifyToken } from '../../middleware/verifyToken.js';
import { getUserProfile } from '../../services/users/profileService.js';
import { getUserLiveData } from '../../services/users/liveDataService.js';

export async function userRoutes(fastify: FastifyInstance) {
  
  /**
   * GET /users/dashboard
   * Returns regular user dashboard data
   * Requires authentication
   */
  fastify.get(
    '/users/dashboard',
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
   * GET /users/profile
   * Returns the authenticated user's profile
   */
  fastify.get(
    '/users/profile',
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
   * GET /users/live-data
   * Returns live user data including subscription and prompt statistics
   */
  fastify.get(
    '/users/live-data',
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
}
