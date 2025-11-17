import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { logger } from '../utils/logger.js';
import { supabaseAdmin } from './supabase/supabaseAdmin.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const CSV_FILE_PATH = path.join(__dirname, '../../tokens.csv');

export type PurposeType = 'generate_questions' | 'refine_prompt';

export interface TokenUsageData {
  promptID: string;
  modelUsed: string;
  cognitiveScore: number;
  purposeUsed: PurposeType;
  inputTokens: number;
  outputTokens: number;
  userId?: string; // Optional for backward compatibility
  cachedTokens?: number; // Tokens served from cache
  cacheHitRate?: string; // Cache hit rate percentage
}

function parseCacheHitRate(value?: string | number): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === 'string') {
    const parsed = parseFloat(value.replace('%', ''));
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

/**
 * Generates a unique prompt ID
 */
export function generatePromptID(): string {
  return `prompt_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
}

/**
 * Logs token usage to both CSV file and database
 * @param data - Token usage data to log
 */
export async function logTokenUsage(data: TokenUsageData): Promise<void> {
  // Log to CSV file (legacy)
  logTokenUsageToCSV(data);
  
  // Log to database if userId is provided
  if (data.userId) {
    await logTokenUsageToDatabase(data);
  } else {
    logger.warn('Token usage not logged to database: userId missing', {
      promptID: data.promptID
    });
  }
}

/**
 * Appends token usage data to the CSV file (legacy)
 */
function logTokenUsageToCSV(data: TokenUsageData): void {
  try {
    // Format: promptID, modelUsed, cognitiveScore, purposeUsed, inputTokens, outputTokens, cachedTokens, cacheHitRate
    const cachedTokens = data.cachedTokens ?? 0;
    const cacheHitRate = data.cacheHitRate ?? '0.00%';
    const csvLine = `${data.promptID}, ${data.modelUsed}, ${data.cognitiveScore}, ${data.purposeUsed}, ${data.inputTokens}, ${data.outputTokens}, ${cachedTokens}, ${cacheHitRate}\n`;
    
    // Append to file (creates file if it doesn't exist)
    fs.appendFileSync(CSV_FILE_PATH, csvLine, 'utf8');
    
    logger.info('Token usage logged to CSV', {
      promptID: data.promptID,
      model: data.modelUsed,
      purpose: data.purposeUsed,
      totalTokens: data.inputTokens + data.outputTokens,
      cachedTokens: cachedTokens,
      cacheHitRate: cacheHitRate
    });
  } catch (error) {
    logger.error('Failed to log token usage to CSV', {
      error: error instanceof Error ? error.message : String(error),
      filePath: CSV_FILE_PATH
    });
  }
}

/**
 * Logs token usage to the database using the stored function
 */
async function logTokenUsageToDatabase(data: TokenUsageData): Promise<void> {
  if (!data.userId) {
    return;
  }

  try {
    // Prepare values for new columns
    const totalTokens = data.inputTokens + data.outputTokens;

    const cachedTokens = data.cachedTokens ?? 0;
    const cacheHitRateNum = parseCacheHitRate(data.cacheHitRate);

    const rpcPayload = {
      p_user_id: data.userId,
      p_prompt_id: data.promptID,
      p_model_used: data.modelUsed,
      p_cognitive_score: data.cognitiveScore,
      p_purpose_used: data.purposeUsed,
      p_input_tokens: data.inputTokens,
      p_output_tokens: data.outputTokens,
      p_total_tokens: totalTokens,
      p_cached_tokens: cachedTokens,
      p_cache_hit_rate: cacheHitRateNum
    };

    const insertPayload = {
      user_id: data.userId,
      prompt_id: data.promptID,
      model_used: data.modelUsed,
      cognitive_score: data.cognitiveScore,
      purpose_used: data.purposeUsed,
      input_tokens: data.inputTokens,
      output_tokens: data.outputTokens,
      total_tokens: totalTokens,
      cached_tokens: cachedTokens,
      cache_hit_rate: cacheHitRateNum
    };

    const { data: result, error } = await supabaseAdmin.rpc('log_ai_interaction', rpcPayload);

    if (error) {
      const functionMissing = error.message?.includes('Could not find the function public.log_ai_interaction');

      if (!functionMissing) {
        logger.error('Failed to log token usage to database', {
          error: error.message,
          promptID: data.promptID,
          userId: data.userId
        });
        return;
      }

      const { data: fallbackResult, error: fallbackError } = await supabaseAdmin
        .from('ai_interactions')
        .insert([insertPayload])
        .select('id')
        .single();

      if (fallbackError) {
        logger.error('Failed to log token usage via fallback insert', {
          error: fallbackError.message,
          promptID: data.promptID,
          userId: data.userId
        });
        return;
      }

      logger.info('Token usage logged to database via fallback insert', {
        interactionId: fallbackResult?.id,
        promptID: data.promptID,
        userId: data.userId,
        model: data.modelUsed,
        purpose: data.purposeUsed,
        totalTokens,
        cachedTokens,
        cacheHitRate: cacheHitRateNum
      });
      return;
    }

    logger.info('Token usage logged to database', {
      interactionId: result,
      promptID: data.promptID,
      userId: data.userId,
      model: data.modelUsed,
      purpose: data.purposeUsed,
      totalTokens,
      cachedTokens,
      cacheHitRate: cacheHitRateNum
    });
  } catch (error) {
    logger.error('Failed to log token usage to database', {
      error: error instanceof Error ? error.message : String(error),
      promptID: data.promptID,
      userId: data.userId
    });
  }
}
