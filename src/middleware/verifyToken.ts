import type { FastifyRequest, FastifyReply } from 'fastify';
import { supabaseAdmin } from '../services/supabase/supabaseAdmin.js';

// Extend FastifyRequest to include userId and user
declare module 'fastify' {
  interface FastifyRequest {
    userId?: string;
    user?: {
      id: string;
      email?: string;
    };
  }
}

/**
 * Middleware to verify Supabase JWT token from Authorization header
 * Attaches userId to the request object if valid
 */
export async function verifyToken(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  try {
    const authHeader = request.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      reply.status(401).send({ error: 'Missing or invalid authorization header' });
      return;
    }

    const token = authHeader.substring(7); // Remove 'Bearer ' prefix

    // Verify the JWT with Supabase
    const { data: { user }, error } = await supabaseAdmin.auth.getUser(token);

    if (error || !user) {
      reply.status(401).send({ error: 'Invalid or expired token' });
      return;
    }

    // Attach user ID and user object to request for downstream middleware/handlers
    request.userId = user.id;
    request.user = {
      id: user.id,
      ...(user.email && { email: user.email }),
    };
  } catch (error) {
    console.error('Error verifying token:', error);
    reply.status(500).send({ error: 'Internal server error' });
  }
}
