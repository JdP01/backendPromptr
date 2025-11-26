import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rawBody from 'fastify-raw-body';
import fastifyStatic from '@fastify/static';
import { fileURLToPath } from 'url';
import path from 'path';
import { existsSync } from 'fs';
import { config } from './config.js';
import { logger } from './utils/logger.js';
import rateLimitPlugin from './middleware/rateLimit.js';
import { verifyToken } from './middleware/verifyToken.js';
import { requireProSubscription } from './middleware/requireProSubscription.js';
import { healthCheck } from './api/health.js';
import { complete } from './api/tools/complete.js';
import { refine } from './api/tools/refine.js';
import { adminRoutes } from './api/admin/admin.js';
import { userRoutes } from './api/users/users.js';
import { stripeRoutes } from './api/stripe.js';
import { getPublicStats } from './api/stats.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const fastify = Fastify({
  logger: false // Using winston instead
});

async function start() {
  try {
    // Register CORS - allow multiple origins for dev and production
    const allowedOrigins = [
      'http://localhost:5173',
      'http://127.0.0.1:5173',
      'https://promptrlabs.com',
      'https://www.promptrlabs.com'
    ];
    
    await fastify.register(cors, {
      origin: (origin, cb) => {
        // Allow requests with no origin (like mobile apps, curl, etc)
        if (!origin || allowedOrigins.includes(origin)) {
          cb(null, true);
          return;
        }
        // Allow Chrome extension origins (chrome-extension://*)
        if (origin && origin.startsWith('chrome-extension://')) {
          cb(null, true);
          return;
        }
        // Also allow if matches configured frontend URL
        if (origin === config.frontendUrl) {
          cb(null, true);
          return;
        }
        cb(new Error('Not allowed by CORS'), false);
      },
      credentials: true
    });

    // Register Helmet for security headers
    await fastify.register(helmet, {
      contentSecurityPolicy: false
    });

    // Register raw body plugin for Stripe webhooks
    await fastify.register(rawBody, {
      field: 'rawBody',
      global: false,
      encoding: 'utf8',
      runFirst: true,
      routes: ['/api/stripe/webhook']
    });

    // Register rate limiting
    await fastify.register(rateLimitPlugin, {
      windowMs: config.rateLimitWindowMs,
      maxRequests: config.rateLimitMaxRequests
    });

    // Request/Response logging hook
    fastify.addHook('onRequest', async (request, reply) => {
      // Skip health check logging
      if (request.url.endsWith('/health')) {
        return;
      }

      // Log incoming request
      const requestData: any = {
        method: request.method,
        path: request.url,
      };

      if (request.url.endsWith('/complete') && request.body) {
        const body = request.body as any;
        requestData.promptLength = body.prompt?.length ?? 0;
        requestData.maxTokens = body.maxTokens ?? 2000;
      } else if (request.url.endsWith('/refine') && request.body) {
        const body = request.body as any;
        requestData.originalPromptLength = body.originalPrompt?.length ?? 0;
        requestData.questionCount = body.questions?.length ?? 0;
        requestData.cognitiveLoad = body.cognitiveLoad ?? 0;
      }

      logger.info('API Request', requestData);
    });

    // Response logging hook
    fastify.addHook('onResponse', async (request, reply) => {
      // Skip health check logging
      if (request.url.endsWith('/health')) {
        return;
      }

      const responseData: any = {
        method: request.method,
        path: request.url,
        status: reply.statusCode,
      };

      if (reply.statusCode >= 400) {
        logger.error('API Error Response', responseData);
      } else {
        logger.info('API Response', responseData);
      }
    });

    // Health check endpoint at root (keep for compatibility)
    fastify.get('/health', healthCheck);

    // Group all API endpoints under /api
    await fastify.register(async (app) => {
      // Health
      app.get('/health', healthCheck);

      // Public stats (no auth required)
      app.get('/stats', getPublicStats);

      // AI Tools - Protected with auth and subscription check
      app.post('/complete', { preHandler: [verifyToken, requireProSubscription] }, complete);
      app.post('/refine', { preHandler: [verifyToken, requireProSubscription] }, refine);

      // Sub-routers
      await app.register(adminRoutes, { prefix: '/admin' });
      await app.register(userRoutes, { prefix: '/users' });
      await app.register(stripeRoutes, { prefix: '/stripe' });
    }, { prefix: '/api' });

    // Legacy routes for backwards compatibility (tool extension expects root paths)
    // Also protected with auth and subscription check
    fastify.post('/complete', { preHandler: [verifyToken, requireProSubscription] }, complete);
    fastify.post('/refine', { preHandler: [verifyToken, requireProSubscription] }, refine);

    // Serve static frontend assets (including images like /images/frog_promptr.png) if build exists
    const staticRoot = path.resolve(__dirname, '../../siteFrontend/dist');
    if (existsSync(staticRoot)) {
      await fastify.register(fastifyStatic, {
        root: staticRoot,
        prefix: '/',
        decorateReply: false,
        cacheControl: true,
        maxAge: '1d'
      });
      logger.info('Serving static assets', { staticRoot });
    } else {
      logger.warn('Static assets directory not found, skipping static hosting', { staticRoot });
    }

    // 404 handler
    fastify.setNotFoundHandler((request, reply) => {
      reply.status(404).send({ success: false, error: 'Route not found' });
    });

    // Error handler
    fastify.setErrorHandler((error, request, reply) => {
      logger.error('Unhandled error', { error: error.message, stack: error.stack });
      reply.status(500).send({ success: false, error: 'Internal server error' });
    });

    // Start server
    await fastify.listen({ port: config.port, host: config.host });
    
    logger.info(`Server running on http://${config.host}:${config.port}`);
    logger.info(`Environment: ${config.nodeEnv}`);
    logger.info(`AI Provider: ${config.aiProvider}`);
    logger.info(`Frontend URL: ${config.frontendUrl}`);
  } catch (err) {
    logger.error('Failed to start server', { error: err });
    process.exit(1);
  }
}

// Start the server (ES module check)
start();


export { fastify, start };
