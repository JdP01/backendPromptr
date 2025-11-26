import type { FastifyRequest, FastifyReply } from 'fastify';
import { supabaseAdmin } from '../services/supabase/supabaseAdmin.js';
import { logger } from '../utils/logger.js';

/**
 * Get public statistics for the landing page
 * - Total number of users
 * - Total number of unique prompts enhanced
 */
export const getPublicStats = async (request: FastifyRequest, reply: FastifyReply) => {
  try {
    // Get total user count from profiles table
    const { count: userCount, error: userError } = await supabaseAdmin
      .from('profiles')
      .select('*', { count: 'exact', head: true });

    if (userError) {
      logger.error('Error fetching user count', { error: userError });
      throw userError;
    }

    // Get unique prompt count from ai_interactions table
    // Count distinct prompt_ids to avoid counting duplicates
    const { data: promptData, error: promptError } = await supabaseAdmin
      .from('ai_interactions')
      .select('prompt_id');

    if (promptError) {
      logger.error('Error fetching prompt count', { error: promptError });
      throw promptError;
    }

    // Count unique prompt_ids
    const uniquePromptIds = new Set(promptData?.map(row => row.prompt_id) || []);
    const promptCount = uniquePromptIds.size;

    logger.info('Public stats fetched', { userCount, promptCount });

    reply.status(200).send({
      success: true,
      data: {
        totalUsers: userCount || 0,
        totalPrompts: promptCount || 0
      }
    });
  } catch (error) {
    logger.error('Error in getPublicStats', { error });
    reply.status(500).send({
      success: false,
      error: 'Failed to fetch statistics'
    });
  }
};