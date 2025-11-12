import OpenAI from 'openai';
import { config } from '../../config.js';
import { logger } from '../../utils/logger.js';
import type { MultipleChoiceQuestion } from './aiClient.js';

export interface RefinePromptRequest {
  originalPrompt: string;
  questions: MultipleChoiceQuestion[];
  answers: Record<number, string>; // value is 'a'|'b'|'c'|'d' or 'other: <text>'
  cognitiveLoad: number; // 0-10
  promptDepth?: number; // 120-600 words for prompt length
  responseLength?: number; // 100-1500+ words for expected response length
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
  const responseLength = req.responseLength || 500;
  const qa = buildQuestionsAndAnswers(req);
  
  return `You are an expert prompt engineer. Transform the user's original prompt into a clear, actionable directive using their answers.
    Core requirements:
    - Output ONLY the refined prompt (no meta-commentary)
    - Be specific and concrete: replace vague terms with precise instructions
    - Include relevant context from Q&A directly in the prompt
    - Describe inputs directly rather than using placeholder syntax like {{variable}}
    - For code requests: specify language, key functions, error handling, and expected output format
    - For visual requests: describe visual requirements directly with concrete details
    - Structure naturally—use sections/headings only if helpful

    Instructions:
    1. Read the original prompt below
    2. Incorporate the user's clarifications
    3. Output a single, refined prompt that can be used directly
    ---
    TARGET PROMPT LENGTH: ~${promptDepth} words
    TARGET RESPONSE LENGTH: ~${responseLength} words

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
  const model = req.cognitiveLoad < 4 ? 'gpt-5-mini' : 'gpt-5';
  logger.info('RefinePrompt: selecting model', { model, cognitiveLoad: req.cognitiveLoad });

  const prompt = buildRefinementInstruction(req);

  logger.info('RefinePrompt: sending request', { 
    model, 
    promptLength: prompt.length,
    temperature: 1,
    max_completion_tokens: 4000
  });

  const resp = await openai.chat.completions.create({
    model,
    messages: [{ role: 'user', content: prompt }],
    temperature: 1, // GPT-5-mini only supports temperature of 1
    max_completion_tokens: 4000, // Increased from 1000 to allow for longer responses
  });

  // Calculate cache metrics
  const cachedTokens = (resp.usage as any)?.prompt_tokens_details?.cached_tokens ?? 0;
  const totalPromptTokens = resp.usage?.prompt_tokens ?? 0;
  const cacheHitRate = totalPromptTokens > 0 
    ? ((cachedTokens / totalPromptTokens) * 100).toFixed(2) 
    : '0.00';

  logger.info('RefinePrompt: received response', {
    finishReason: resp.choices?.[0]?.finish_reason,
    hasContent: !!resp.choices?.[0]?.message?.content,
    contentLength: resp.choices?.[0]?.message?.content?.length ?? 0,
    model: resp.model,
    cachedTokens: cachedTokens,
    cacheHitRate: `${cacheHitRate}%`
  });

  const refinedPrompt = resp.choices?.[0]?.message?.content ?? '';
  const usage = resp.usage
    ? {
        promptTokens: resp.usage.prompt_tokens ?? 0,
        completionTokens: resp.usage.completion_tokens ?? 0,
        totalTokens: resp.usage.total_tokens ?? 0,
        cachedTokens: cachedTokens,
        cacheHitRate: `${cacheHitRate}%`
      }
    : undefined;

  if (!refinedPrompt) {
    logger.warn('RefinePrompt: Empty response received', {
      finishReason: resp.choices?.[0]?.finish_reason,
      refusal: resp.choices?.[0]?.message?.refusal,
      model: resp.model
    });
  }

  logger.info('RefinePrompt: completed', {
    refinedLength: refinedPrompt.length,
    modelUsed: model,
  });

  return { refinedPrompt, usage };
}
