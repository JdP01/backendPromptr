import type { FastifyRequest, FastifyReply } from 'fastify';
import { isAdmin } from '../services/users/profileService.js';

/**
 * Middleware to check if the authenticated user has admin or superadmin role
 * Must be used after verifyToken middleware
 */
export async function requireAdmin(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  try {
    if (!request.userId) {
      reply.status(401).send({ error: 'Unauthorized - No user ID found' });
      return;
    }

    // Check if user has admin role
    const hasAdminRole = await isAdmin(request.userId);

    if (!hasAdminRole) {
      reply.status(403).send({ error: 'Forbidden - Admin access required' });
      return;
    }

    // User is authorized, continue to route handler
  } catch (error) {
    console.error('Error checking admin status:', error);
    reply.status(500).send({ error: 'Internal server error' });
  }
}
