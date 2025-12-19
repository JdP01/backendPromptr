import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { logger } from '../utils/logger.js';
import { supabaseAdmin } from './supabase/supabaseAdmin.js';
import { incrementTrialHistoryUsage } from './trialEligibility.js';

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
 * Also increments trial_history usage counter for free tier users (once per unique promptID)
 */
async function logTokenUsageToDatabase(data: TokenUsageData): Promise<void> {
  if (!data.userId) {
    return;
  }

  try {
    // Prepare values for new columns
    const totalTokens = data.inputTokens + data.outputTokens;
    
    const cachedTokens = data.cachedTokens;
    // cacheHitRate may be string like "45.67%" or number; store as number (0-100)
    let cacheHitRateNum: number | null = null;
    if (typeof data.cacheHitRate === 'string') {
      cacheHitRateNum = parseFloat(data.cacheHitRate.replace('%', ''));
    } else if (typeof data.cacheHitRate === 'number') {
      cacheHitRateNum = data.cacheHitRate;
    }

    const { data: result, error } = await supabaseAdmin.rpc('log_ai_interaction', {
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
    });

    if (error) {
      logger.error('Failed to log token usage to database', {
        error: error.message,
        promptID: data.promptID,
        userId: data.userId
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

    // For free tier users, increment trial_history counter
    // Only increment when prompt refinement is complete (not during question generation)
    // This ensures we only count completed workflows, not abandoned ones
    if (data.purposeUsed === 'refine_prompt') {
      // Check user's tier
      const { data: subscription } = await supabaseAdmin
        .from('user_subscriptions')
        .select('subscription_tier')
        .eq('user_id', data.userId)
        .single();

      const tier = subscription?.subscription_tier || 'free';
      
      if (tier === 'free') {
        // Get user email
        const { data: { user } } = await supabaseAdmin.auth.admin.getUserById(data.userId);
        
        if (user?.email) {
          const success = await incrementTrialHistoryUsage({
            userId: data.userId,
            email: user.email
          });

          if (success) {
            logger.info('Incremented trial_history usage for free tier user', {
              userId: data.userId,
              email: user.email,
              promptID: data.promptID
            });
          }
        }
      }
    }
  } catch (error) {
    logger.error('Failed to log token usage to database', {
      error: error instanceof Error ? error.message : String(error),
      promptID: data.promptID,
      userId: data.userId
    });
  }
}
