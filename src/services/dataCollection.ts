import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { logger } from '../utils/logger.js';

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
}

/**
 * Generates a unique prompt ID
 */
export function generatePromptID(): string {
  return `prompt_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
}

/**
 * Appends token usage data to the CSV file
 */
export function logTokenUsage(data: TokenUsageData): void {
  try {
    // Format: promptID, modelUsed,cognitiveScore, purposeUsed, inputTokens, outputTokens
    const csvLine = `${data.promptID}, ${data.modelUsed},${data.cognitiveScore}, ${data.purposeUsed}, ${data.inputTokens}, ${data.outputTokens}\n`;
    
    // Append to file (creates file if it doesn't exist)
    fs.appendFileSync(CSV_FILE_PATH, csvLine, 'utf8');
    
    logger.info('Token usage logged to CSV', {
      promptID: data.promptID,
      model: data.modelUsed,
      purpose: data.purposeUsed,
      totalTokens: data.inputTokens + data.outputTokens
    });
  } catch (error) {
    logger.error('Failed to log token usage to CSV', {
      error: error instanceof Error ? error.message : String(error),
      filePath: CSV_FILE_PATH
    });
  }
}
