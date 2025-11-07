import type { FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { AIClient, type CompletionRequest } from '../../services/ai/aiClient.js';
import { logger } from '../../utils/logger.js';
import { logTokenUsage, generatePromptID } from '../../services/dataCollection.js';

const completionSchema = z.object({
  prompt: z.string().min(1),
  maxTokens: z.number().optional().default(2000),
  temperature: z.number().min(0).max(2).optional().default(0.7),
  promptDepth: z.number().min(120).max(600).optional().default(300)
});

const aiClient = new AIClient();

export const complete = async (request: FastifyRequest, reply: FastifyReply) => {
  try {
    const validatedRequest = completionSchema.parse(request.body);

    const result = await aiClient.complete(validatedRequest as CompletionRequest);
    
    // Generate a unique prompt ID for this session
    const promptID = generatePromptID();
    
    logger.info('Generated promptID for this session', { promptID });
    
    // Log token usage to CSV and database
    if (result.usage && result.structuredData) {
      await logTokenUsage({
        promptID,
        modelUsed: 'gpt-5-mini',
        cognitiveScore: result.structuredData.cognitiveLoad ?? 0,
        purposeUsed: 'generate_questions',
        inputTokens: result.usage.promptTokens,
        outputTokens: result.usage.completionTokens,
        ...(request.userId && { userId: request.userId }), // Only include userId if it exists
      });
    }
    
    reply.status(200).send({
      success: true,
      data: {
        ...result,
        promptID, // Return the promptID to the client
      }
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error('Error processing completion request', { error: message });
    
    if (error instanceof z.ZodError) {
      return reply.status(400).send({
        success: false,
        error: 'Invalid request format',
        details: error.errors
      });
    }
    
    reply.status(500).send({
      success: false,
      error: message || 'Internal server error'
    });
  }
};
