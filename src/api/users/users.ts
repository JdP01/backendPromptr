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

        if (!interactions || interactions.length === 0) {
          reply.send({
            success: true,
            data: {
              overall: {
                totalPrompts: 0,
                avgInputTokens: 0,
                avgOutputTokens: 0
              },
              byModel: [],
              byPurpose: []
            }
          });
          return;
        }

        // Pricing per model (per 1M tokens)
        const modelPricing: Record<string, { input: number; output: number }> = {
          'gpt-4o': { input: 2.50, output: 10.00 },
          'gpt-4o-mini': { input: 0.150, output: 0.600 },
          'o1': { input: 15.00, output: 60.00 },
          'o1-mini': { input: 3.00, output: 12.00 },
          'claude-3-5-sonnet-20241022': { input: 3.00, output: 15.00 },
          'claude-3-5-haiku-20241022': { input: 1.00, output: 5.00 }
        };

        // Count unique prompts
        const uniquePromptIds = new Set(interactions.map(i => i.prompt_id));
        const totalPrompts = uniquePromptIds.size;

        // Calculate overall averages
        const totalInputTokens = interactions.reduce((sum, i) => sum + i.input_tokens, 0);
        const totalOutputTokens = interactions.reduce((sum, i) => sum + i.output_tokens, 0);
        const avgInputTokens = totalInputTokens / interactions.length;
        const avgOutputTokens = totalOutputTokens / interactions.length;

        // Calculate overall cost
        const totalCost = interactions.reduce((sum, i) => {
          const pricing = modelPricing[i.model_used] || { input: 0, output: 0 };
          const inputCost = (i.input_tokens / 1000000) * pricing.input;
          const outputCost = (i.output_tokens / 1000000) * pricing.output;
          return sum + inputCost + outputCost;
        }, 0);

        // Group by model
        const byModel = Object.values(
          interactions.reduce((acc: any, interaction) => {
            const model = interaction.model_used;
            if (!acc[model]) {
              acc[model] = {
                model,
                count: 0,
                totalInputTokens: 0,
                totalOutputTokens: 0,
                totalCognitiveScore: 0,
                cognitiveScoreCount: 0,
                totalCost: 0
              };
            }
            acc[model].count++;
            acc[model].totalInputTokens += interaction.input_tokens;
            acc[model].totalOutputTokens += interaction.output_tokens;
            if (interaction.cognitive_score !== null) {
              acc[model].totalCognitiveScore += interaction.cognitive_score;
              acc[model].cognitiveScoreCount++;
            }
            // Calculate cost for this interaction
            const pricing = modelPricing[model] || { input: 0, output: 0 };
            const inputCost = (interaction.input_tokens / 1000000) * pricing.input;
            const outputCost = (interaction.output_tokens / 1000000) * pricing.output;
            acc[model].totalCost += inputCost + outputCost;
            return acc;
          }, {})
        ).map((model: any) => ({
          model: model.model,
          count: model.count,
          avgInputTokens: model.totalInputTokens / model.count,
          avgOutputTokens: model.totalOutputTokens / model.count,
          totalInputTokens: model.totalInputTokens,
          totalOutputTokens: model.totalOutputTokens,
          avgCognitiveScore: model.cognitiveScoreCount > 0 
            ? model.totalCognitiveScore / model.cognitiveScoreCount 
            : null,
          totalCost: model.totalCost,
          avgCostPerCall: model.totalCost / model.count
        }));

        // Group by purpose
        const byPurpose = Object.values(
          interactions.reduce((acc: any, interaction) => {
            const purpose = interaction.purpose_used;
            if (!acc[purpose]) {
              acc[purpose] = {
                purpose,
                count: 0,
                totalInputTokens: 0,
                totalOutputTokens: 0,
                totalCost: 0
              };
            }
            acc[purpose].count++;
            acc[purpose].totalInputTokens += interaction.input_tokens;
            acc[purpose].totalOutputTokens += interaction.output_tokens;
            // Calculate cost for this interaction
            const pricing = modelPricing[interaction.model_used] || { input: 0, output: 0 };
            const inputCost = (interaction.input_tokens / 1000000) * pricing.input;
            const outputCost = (interaction.output_tokens / 1000000) * pricing.output;
            acc[purpose].totalCost += inputCost + outputCost;
            return acc;
          }, {})
        ).map((purpose: any) => ({
          purpose: purpose.purpose,
          count: purpose.count,
          avgInputTokens: purpose.totalInputTokens / purpose.count,
          avgOutputTokens: purpose.totalOutputTokens / purpose.count,
          totalCost: purpose.totalCost,
          avgCostPerCall: purpose.totalCost / purpose.count
        }));

        reply.send({
          success: true,
          data: {
            overall: {
              totalPrompts,
              avgInputTokens,
              avgOutputTokens,
              totalCost
            },
            byModel,
            byPurpose
          }
        });
      } catch (error) {
        console.error('Error fetching analytics:', error);
        reply.status(500).send({ error: 'Failed to fetch analytics' });
      }
    }
  );
}
