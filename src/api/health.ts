import type { FastifyRequest, FastifyReply } from 'fastify';
import { logger } from '../utils/logger.js';

export const healthCheck = async (request: FastifyRequest, reply: FastifyReply) => {
  logger.info('Health check requested');
  
  reply.status(200).send({
    status: 'ok',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    service: 'promptrlabs-backend'
  });
};
