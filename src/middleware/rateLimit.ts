import type { FastifyRequest, FastifyReply } from 'fastify';
import fp from 'fastify-plugin';

interface RateLimitStore {
  [key: string]: {
    count: number;
    resetTime: number;
  };
}

class RateLimitManager {
  private store: RateLimitStore = {};
  private windowMs: number;
  private maxRequests: number;

  constructor(windowMs: number, maxRequests: number) {
    this.windowMs = windowMs;
    this.maxRequests = maxRequests;
  }

  check(key: string): { allowed: boolean; retryAfter?: number } {
    const now = Date.now();
    
    if (!this.store[key] || now > this.store[key].resetTime) {
      this.store[key] = {
        count: 1,
        resetTime: now + this.windowMs
      };
      return { allowed: true };
    } else {
      this.store[key].count++;
    }

    if (this.store[key].count > this.maxRequests) {
      return {
        allowed: false,
        retryAfter: Math.ceil((this.store[key].resetTime - now) / 1000)
      };
    }

    return { allowed: true };
  }
}

export function createRateLimitHook(windowMs: number, maxRequests: number) {
  const manager = new RateLimitManager(windowMs, maxRequests);

  return async (request: FastifyRequest, reply: FastifyReply) => {
    const key = request.ip || 'unknown';
    const result = manager.check(key);

    if (!result.allowed) {
      reply.status(429).send({
        error: 'Too many requests',
        retryAfter: result.retryAfter
      });
    }
  };
}

// Export as Fastify plugin
export default fp(async (fastify, opts: { windowMs: number; maxRequests: number }) => {
  const rateLimitHook = createRateLimitHook(opts.windowMs, opts.maxRequests);
  fastify.addHook('onRequest', rateLimitHook);
});
