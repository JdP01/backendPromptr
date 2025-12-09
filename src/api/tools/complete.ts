import type { FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { AIClient, type CompletionRequest } from '../../services/ai/aiClient.js';
import { logger } from '../../utils/logger.js';
import { logTokenUsage, generatePromptID } from '../../services/dataCollection.js';
import { questionsCache } from '../../services/questionsCache.js';
import { checkPromptLimit } from '../../services/users/promptLimits.js';

const completionSchema = z.object({
  prompt: z.string().min(1),
  maxTokens: z.number().optional().default(2000),
  temperature: z.number().min(0).max(2).optional().default(0.7),
  promptDepth: z.number().min(120).max(600).optional().default(150),
  stream: z.boolean().optional().default(false)
});

const aiClient = new AIClient();

export const complete = async (request: FastifyRequest, reply: FastifyReply) => {
  try {
    logger.info('Received completion request', {
      bodyType: typeof request.body,
      body: request.body,
      headers: request.headers
    });
    
    const validatedRequest = completionSchema.parse(request.body);
    
    logger.info('Request validated successfully', { 
      promptLength: validatedRequest.prompt.length,
      maxTokens: validatedRequest.maxTokens,
      promptDepth: validatedRequest.promptDepth
    });

    // Check prompt limits if user is authenticated
    if (request.userId) {
      const limitCheck = await checkPromptLimit(request.userId);
      
      if (!limitCheck.allowed) {
        logger.warn('Prompt limit exceeded', {
          userId: request.userId,
          currentCount: limitCheck.currentCount,
          limit: limitCheck.limit,
          tier: limitCheck.tier
        });
        
        const remaining = limitCheck.limit - limitCheck.currentCount;
        const tierName = limitCheck.tier === 'pro_plus' ? 'Pro Plus' : 
                        limitCheck.tier === 'pro' ? 'Pro' : 'Free';
        
        return reply.status(429).send({
          success: false,
          error: 'Prompt limit reached',
          message: `You've reached your monthly limit of ${limitCheck.limit} prompts for ${tierName}. Your limit will reset at the start of your next billing cycle.`,
          isLimitError: true,
          limitInfo: {
            currentCount: limitCheck.currentCount,
            limit: limitCheck.limit,
            tier: limitCheck.tier,
            remaining: Math.max(0, remaining)
          }
        });
      }

      logger.info('Prompt limit check passed', {
        userId: request.userId,
        currentCount: limitCheck.currentCount,
        limit: limitCheck.limit,
        tier: limitCheck.tier
      });
    }

    const result = await aiClient.complete(validatedRequest as CompletionRequest);
    
    logger.info('AI completion successful', {
      hasStructuredData: !!result.structuredData,
      hasUsage: !!result.usage
    });
    
    // Generate a unique prompt ID for this session
    const promptID = generatePromptID();
    
    logger.info('Generated promptID for this session', { promptID });
    
    // Store questions in memory cache for validation in /refine
    if (result.structuredData?.questions) {
      questionsCache.set(
        promptID, 
        result.structuredData.questions, 
        request.userId,
        result.structuredData.category // Store the category
      );
      logger.info('Stored questions in cache', { 
        promptID, 
        questionCount: result.structuredData.questions.length,
        category: result.structuredData.category
      });
    }
    
    // Log token usage to CSV and database (without questions data)
    if (result.usage && result.structuredData) {
      await logTokenUsage({
        promptID,
        modelUsed: 'gpt-5-mini',
        cognitiveScore: result.structuredData.cognitiveLoad ?? 0,
        purposeUsed: 'generate_questions',
        inputTokens: result.usage.promptTokens,
        outputTokens: result.usage.completionTokens,
        ...(result.usage.cachedTokens !== undefined && { cachedTokens: result.usage.cachedTokens }),
        ...(result.usage.cacheHitRate !== undefined && { cacheHitRate: result.usage.cacheHitRate }),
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
    const stack = error instanceof Error ? error.stack : undefined;
    
    logger.error('Error processing completion request', { 
      error: message,
      stack: stack,
      errorType: error?.constructor?.name,
      fullError: error
    });
    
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
