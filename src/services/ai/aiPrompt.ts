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
  const qa = buildQuestionsAndAnswers(req);
  
  // Set length constraints based on user settings
  const promptDepth = req.promptDepth || 300;
  const responseLength = req.responseLength || 500;
  
  const lengthInstruction = `Length: Keep the refined prompt to approximately ${promptDepth} words. The prompt should be designed to generate responses of approximately ${responseLength} words.`;
  
  return `You are an expert prompt engineer. Refine and substantially improve the user's original prompt using their answers. The output must be a single, self-contained prompt the next model can follow to deliver an excellent result.

Original Prompt:
${req.originalPrompt}

Clarifying Q&A:
${qa}

Requirements for the refined prompt (follow all):
- Output ONLY the refined prompt text (no preamble, no notes).
- ${lengthInstruction}
- Structure the prompt with clear sections using headings exactly as follows (include all even if brief):
  1) Role & Objective
  2) Context (what matters and why)
  3) Inputs (with concrete variables like {{input_1}} that are filled from Q&A when possible)
  4) Constraints & Non-Goals (what to avoid; performance, budgets, time, scope, licensing, privacy)
  5) Required Output Format (precise schema, file names, API shapes, or Markdown sections)
  6) Method / Steps (specific approach, algorithms, criteria—not generic “analyze/optimize”)
  7) Quality Checks & Acceptance Criteria (measurable success tests)
  8) Edge Cases & Assumptions (state assumptions made due to missing info)
  9) Tone & Style (audience, reading level, voice)
- Replace any placeholder with values from the Q&A when available; otherwise leave a clear {{placeholder}}.
- Convert vague goals into concrete actions (e.g., “analyze” → “compute X using Y; report Z metrics”).
- If code is requested, specify language, runtime, versions, file structure, function signatures, error handling, test cases, and complexity/perf targets.
- If visuals or data are requested, specify chart/table types, columns/fields, sorting/grouping, units, and example row(s).
- Avoid fluffy phrases (“help me”, “make it better”). Be directive and unambiguous.
- Do not include any commentary about how you refined the prompt.

Return ONLY the refined prompt text that adheres to the sections above, nothing else.

Refined Prompt:`;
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

  logger.info('RefinePrompt: received response', {
    finishReason: resp.choices?.[0]?.finish_reason,
    hasContent: !!resp.choices?.[0]?.message?.content,
    contentLength: resp.choices?.[0]?.message?.content?.length ?? 0,
    model: resp.model,
  });

  const refinedPrompt = resp.choices?.[0]?.message?.content ?? '';
  const usage = resp.usage
    ? {
        promptTokens: resp.usage.prompt_tokens ?? 0,
        completionTokens: resp.usage.completion_tokens ?? 0,
        totalTokens: resp.usage.total_tokens ?? 0,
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
