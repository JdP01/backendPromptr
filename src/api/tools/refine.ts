import type { FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { refinePrompt } from '../../services/ai/aiPrompt.js';
import { logger } from '../../utils/logger.js';
import { logTokenUsage, generatePromptID } from '../../services/dataCollection.js';
import { questionsCache } from '../../services/questionsCache.js';

const questionSchema = z.object({
  question: z.string(),
  a: z.string(),
  b: z.string(),
  c: z.string(),
  d: z.string(),
});

const refineSchema = z.object({
  originalPrompt: z.string().min(1),
  answers: z.record(z.string()),
  cognitiveLoad: z.number().min(0).max(10),
  promptID: z.string(),
  loadingAnswer: z.enum(['a', 'b', 'c', 'd']).optional(), // Loading question answer
  responseLength: z.number().min(100).max(1500).optional().default(300), // Expected response length
});

// Map loading question answers to promptDepth values
const LOADING_ANSWER_TO_PROMPT_DEPTH: Record<string, number> = {
  'a': 100,
  'b': 150,
  'c': 200,
  'd': 300
};

// No AIClient instance needed; use aiPrompt module directly

export const refine = async (request: FastifyRequest, reply: FastifyReply) => {
  try {
    const validatedRequest = refineSchema.parse(request.body);

    logger.info('Received refine request', { 
      promptID: validatedRequest.promptID,
      userId: request.userId 
    });

    // Fetch the original questions from cache using promptID
    const storedQuestions = questionsCache.get(validatedRequest.promptID);

    if (!storedQuestions) {
      logger.error('Questions not found in cache', {
        promptID: validatedRequest.promptID
      });
      return reply.status(400).send({
        success: false,
        error: 'Session expired or invalid promptID. Please start a new session.'
      });
    }

    logger.info('Using stored questions from cache', {
      promptID: validatedRequest.promptID,
      questionCount: storedQuestions.length
    });

    // Store loading answer in cache if provided
    if (validatedRequest.loadingAnswer) {
      questionsCache.setLoadingAnswer(validatedRequest.promptID, validatedRequest.loadingAnswer);
    }

    // Get loading answer and map to promptDepth (source of truth in backend)
    const loadingAnswer = questionsCache.getLoadingAnswer(validatedRequest.promptID);
    const promptDepth: number = loadingAnswer ? (LOADING_ANSWER_TO_PROMPT_DEPTH[loadingAnswer] ?? 100) : 100; // Default to 150
    
    // Get the category from the cache
    const category = questionsCache.getCategory(validatedRequest.promptID);
    
    logger.info('Mapped loading answer to promptDepth and retrieved category', {
      promptID: validatedRequest.promptID,
      loadingAnswer,
      promptDepth,
      category
    });

    // Pass stored questions to refinePrompt with backend-determined promptDepth and category
    const result = await refinePrompt({
      originalPrompt: validatedRequest.originalPrompt,
      answers: validatedRequest.answers,
      cognitiveLoad: validatedRequest.cognitiveLoad,
      responseLength: validatedRequest.responseLength,
      questions: storedQuestions,
      promptDepth, // Use backend-mapped value, ignore any client-sent value
      category: category as any // Pass the category from the cache
    });
    
    // Clean up cache after successful refinement
    questionsCache.delete(validatedRequest.promptID);
    logger.info('Cleaned up questions from cache', { promptID: validatedRequest.promptID });
    
    // Log token usage to CSV and database
    if (result.usage) {
      const modelUsed = validatedRequest.cognitiveLoad < 4 ? 'gpt-5-mini' : 'gpt-5';
      const promptID = validatedRequest.promptID;
      
      logger.info('Using promptID for token logging', { promptID, wasProvided: !!validatedRequest.promptID });
      
      await logTokenUsage({
        promptID,
        modelUsed,
        cognitiveScore: validatedRequest.cognitiveLoad,
        purposeUsed: 'refine_prompt',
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
        refinedPrompt: result.refinedPrompt,
        usage: result.usage
      }
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error('Error processing refine request', { error: message });
    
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

