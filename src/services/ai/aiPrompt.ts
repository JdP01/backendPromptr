import OpenAI from 'openai';
import { config } from '../../config.js';
import { logger } from '../../utils/logger.js';
import type { MultipleChoiceQuestion } from './aiClient.js';
import { getRefinementPrompt } from './prompts.js';

export interface RefinePromptRequest {
  originalPrompt: string;
  questions: MultipleChoiceQuestion[];
  answers: Record<number, string>; // value is 'a'|'b'|'c'|'d' or 'other: <text>'
  cognitiveLoad: number; // 0-10
  promptDepth: number; // 100-300 words for prompt length (controlled by loading question answer)
  responseLength?: number; // 100-1500+ words for expected response length (only used for writing category)
  category?: 'writing' | 'coding' | 'analytics' | 'creative' | 'research' | 'general';
}

export interface RefinePromptResponse {
  refinedPrompt: string;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    cachedTokens?: number;
    cacheHitRate?: string;
  } | undefined;
}

function buildQuestionsAndAnswers(req: RefinePromptRequest): string {
  return req.questions
    .map((q, idx) => {
      const raw = req.answers[idx];
      let chosen: string = 'Not answered';
      if (raw) {
        if (raw.startsWith('other:')) {
          chosen = raw.replace(/^other:\s*/i, '').trim();
        } else {
          // Map key to option text
          const key = raw as keyof MultipleChoiceQuestion;
          chosen = String(q[key] ?? raw);
        }
      }
      return `Q${idx + 1}: ${q.question}\nAnswer: ${chosen}`;
    })
    .join('\n\n');
}

function buildRefinementInstruction(req: RefinePromptRequest): string {
  const promptDepth = req.promptDepth || 300;
  const category = req.category || 'general';
  const qa = buildQuestionsAndAnswers(req);
  
  // Get category-specific base instruction
  const baseInstruction = getRefinementPrompt(category);
  
  // Only include response length for writing category
  const responseLengthInstruction = category === 'writing' && req.responseLength
    ? `TARGET RESPONSE LENGTH: ~${req.responseLength} words\n`
    : '';
  
  return `${baseInstruction}

    Transform the user's original prompt into a clear, actionable directive using their answers.
    Core requirements:
    - Output ONLY the refined prompt (no meta-commentary)
    - Be specific and concrete: replace vague terms with precise instructions
    - Include relevant context from Q&A directly in the prompt
    - Describe inputs directly rather than using placeholder syntax like {{variable}}
    - Structure naturally—use sections/headings only if helpful

    Instructions:
    1. Read the original prompt below
    2. Incorporate the user's clarifications
    3. Output a single, refined prompt that can be used directly
    ---
    TARGET PROMPT LENGTH: ~${promptDepth} words
    ${responseLengthInstruction}
    ORIGINAL PROMPT:
    ${req.originalPrompt}

    USER'S CLARIFICATIONS:
    ${qa} `;
}

export async function refinePrompt(req: RefinePromptRequest): Promise<RefinePromptResponse> {
  if (config.aiProvider !== 'openai') {
    throw new Error(`Unsupported provider for refine: ${config.aiProvider}`);
  }
  if (!config.openaiApiKey) {
    logger.warn('OPENAI_API_KEY not set; refine calls will fail');
  }
  const openai = new OpenAI({ apiKey: config.openaiApiKey });

  // Choose model by cognitive load (<4 => mini, else full)
  const model = req.cognitiveLoad < 5 ? 'gpt-5-mini' : 'gpt-5';
  logger.info('RefinePrompt: selecting model', { model, cognitiveLoad: req.cognitiveLoad });

  const prompt = buildRefinementInstruction(req);

  logger.info('RefinePrompt: sending request', { 
    model, 
    promptLength: prompt.length,
    temperature: 1,
    max_output_tokens: 4000
  });

  const response = await openai.responses.create({
    model,
    input: prompt,
    temperature: 1,
    max_output_tokens: 4000
  });

  const refinedPrompt = response.output_text ?? '';

  const cachedTokens = response.usage?.input_tokens_details?.cached_tokens ?? 0;
  const totalPromptTokens = response.usage?.input_tokens ?? 0;
  const cacheHitRate = totalPromptTokens > 0
    ? ((cachedTokens / totalPromptTokens) * 100).toFixed(2)
    : '0.00';

  logger.info('RefinePrompt: received response', {
    hasContent: !!refinedPrompt,
    contentLength: refinedPrompt.length,
    model: model,
    cachedTokens,
    cacheHitRate: `${cacheHitRate}%`
  });

  const usageData = response.usage
    ? {
        promptTokens: response.usage.input_tokens ?? 0,
        completionTokens: response.usage.output_tokens ?? 0,
        totalTokens: response.usage.total_tokens ?? 0,
        cachedTokens,
        cacheHitRate: `${cacheHitRate}%`
      }
    : undefined;

  if (!refinedPrompt) {
    logger.warn('RefinePrompt: Empty response received', {
      model: model
    });
  }

  logger.info('RefinePrompt: completed', {
    refinedLength: refinedPrompt.length,
    modelUsed: model,
  });

  return { refinedPrompt, usage: usageData };
}
