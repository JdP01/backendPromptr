import { config } from '../../config.js';
import { logger } from '../../utils/logger.js';
import OpenAI from 'openai';

interface CompletionRequest {
  prompt: string;
  maxTokens?: number;
  temperature?: number;
  promptDepth?: number; // 120-600 words for prompt depth
}

interface MultipleChoiceQuestion {
  question: string;
  a: string;
  b: string;
  c: string;
  d: string;
}

interface StructuredAnalysisResponse {
  complexityScore: number;
  qualityScore: number;
  cognitiveLoad: number;
  questions: MultipleChoiceQuestion[];
}

interface CompletionResponse {
  text: string;
  structuredData?: StructuredAnalysisResponse | undefined;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    cachedTokens?: number;
    cacheHitRate?: string;
  } | undefined;
}

class AIClient {
  private provider: string;
  private openai?: OpenAI;

  constructor() {
    this.provider = config.aiProvider;
    if (this.provider === 'openai') {
      if (!config.openaiApiKey) {
        logger.warn('OPENAI_API_KEY not set; OpenAI calls will fail');
      }
      this.openai = new OpenAI({ apiKey: config.openaiApiKey });
    }
  }

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    logger.info(`Processing completion request with provider: ${this.provider}`);
    
    // Hardcoded prompt instruction
    const instruction = 'You are an expert prompt engineer. Analyze the following user prompt carefully. Consider its complexity, clarity, and the depth of response it would require. Based on your analysis, generate 2-8 multiple choice questions that will help refine and improve the prompt. The number of questions should scale with both the prompt\'s complexity and the user\'s desired prompt depth - simpler prompts with low depth (120-200 words) should get 2-4 questions, while complex prompts with high depth (500-600 words) should get 6-8 questions. Each question should focus on clarifying ambiguity, adding specificity, or exploring different angles of the topic.';
    
    const promptDepth = request.promptDepth || 300;
    const combinedPrompt = `${instruction}

User's prompt to analyze: ${request.prompt}

User's desired prompt depth: ${promptDepth} words (this indicates how detailed they want the refined prompt to be)

When generating questions, consider BOTH the complexity of the user's prompt AND their desired prompt depth. More complex prompts and higher depth requirements should result in more clarifying questions (2-8 total).`;
    
    const enhancedRequest = {
      ...request,
      prompt: combinedPrompt
    };

    switch (this.provider) {
      case 'openai':
        return this.openaiComplete(enhancedRequest);
      case 'anthropic':
        return this.anthropicComplete(enhancedRequest);
      default:
        throw new Error(`Unsupported AI provider: ${this.provider}`);
    }
  }

  private async openaiComplete(request: CompletionRequest): Promise<CompletionResponse> {
    if (!this.openai) throw new Error('OpenAI client not initialized');
    const model = 'gpt-5-mini'; // Use gpt-5-mini which supports structured outputs
    const temperature = 1; // GPT-5-mini only supports temperature of 1
    const max_completion_tokens = request.maxTokens ?? 2000;


    // Structured Response formatting 
    const cached_response_format = {
      type: 'json_schema' as const,
      json_schema: {
        name: 'prompt_analysis',
        strict: true,
        schema: {
          type: 'object',
          properties: {
            complexityScore: {
              type: 'number',
              description: 'Score from 0 to 10 reflecting the complexity of the prompt topic number of possible variables. More complexity and/or higher possible variables raises this score'
            },
            qualityScore: {
              type: 'number',
              description: 'Score from 0 to 10 rating the quality of the original prompt'
            },
            cognitiveLoad: { 
              type: 'number',
              description: 'Score from 0 to 10 which represents how much reasoning an AI model would need to generate a meaningful response; determined by factors such as the abstractness, depth, and multi-step logic required by the prompt — for example, simple factual questions yield low scores, while analytical, creative, or philosophical prompts yield higher ones.'
            },
            questions: {
              type: 'array',
              description: 'Between 2 and 8 multiple choice questions to the user to help refine the prompt. The number of questions should be determined by BOTH the complexityScore you assign AND the user\'s desired prompt depth mentioned in the input. Higher complexity scores and higher prompt depth values should result in more questions. For low complexity score prompts with low depth (120-200 words), ask 2-4 questions. For high complexity prompts with high depth (500-600 words), ask 6-8 questions. DO not ask questions regarding expected response length from the engineered prompt.',
              items: { type: 'object',
                properties: {
                  question: { type: 'string', description: 'The question to ask the user' },
                  a: { type: 'string', description: 'First answer option' },
                  b: { type: 'string', description: 'Second answer option' },
                  c: { type: 'string', description: 'Third answer option' },
                  d: { type: 'string', description: 'Fourth answer option' }
                },
                required: ['question', 'a', 'b', 'c', 'd'],
                additionalProperties: false
              }
            }
          },
          required: ['complexityScore', 'qualityScore', 'cognitiveLoad', 'questions'],
          additionalProperties: false
        }
      }
    };

    // Enable streaming
    const stream = await this.openai.chat.completions.create({
      model,
      messages: [{ role: 'user', content: request.prompt }],
      temperature,
      max_completion_tokens,
      response_format: cached_response_format,
      stream: true,
      stream_options: { include_usage: true }
    });

    let text = '';
    let usage: any = undefined;

    // Stream and accumulate response
    for await (const chunk of stream) {
      const content = chunk.choices?.[0]?.delta?.content ?? '';
      text += content;
      
      if (chunk.usage) {
        usage = chunk.usage;
      }
    }
    
    let structuredData: StructuredAnalysisResponse | undefined;
    if (text) {
      try {
        structuredData = JSON.parse(text) as StructuredAnalysisResponse;
        
        // Calculate cache metrics
        const cachedTokens = (usage as any)?.prompt_tokens_details?.cached_tokens ?? 0;
        const totalPromptTokens = usage?.prompt_tokens ?? 0;
        const cacheHitRate = totalPromptTokens > 0 
          ? ((cachedTokens / totalPromptTokens) * 100).toFixed(2) 
          : '0.00';
        
        logger.info('Successfully parsed structured response', { 
          complexityScore: structuredData.complexityScore,
          qualityScore: structuredData.qualityScore,
          cognitiveLoad: structuredData.cognitiveLoad,
          questionCount: structuredData.questions?.length,
          cachedTokens: cachedTokens,
          cacheHitRate: `${cacheHitRate}%`
        });
      } catch (error) {
        logger.warn('Failed to parse structured response as JSON', { 
          error: error instanceof Error ? error.message : String(error),
          responsePreview: text.substring(0, 200) 
        });
      }
    }

    // Calculate cache metrics for usage object
    const cachedTokens = (usage as any)?.prompt_tokens_details?.cached_tokens ?? 0;
    const totalPromptTokens = usage?.prompt_tokens ?? 0;
    const cacheHitRate = totalPromptTokens > 0 
      ? `${((cachedTokens / totalPromptTokens) * 100).toFixed(2)}%`
      : '0.00%';

    const usageData = usage
      ? {
          promptTokens: usage.prompt_tokens ?? 0,
          completionTokens: usage.completion_tokens ?? 0,
          totalTokens: usage.total_tokens ?? 0,
          cachedTokens: cachedTokens,
          cacheHitRate: cacheHitRate
        }
      : undefined;

    return { text, structuredData, usage: usageData };
  }

  private async anthropicComplete(request: CompletionRequest): Promise<CompletionResponse> {
    // Placeholder: echo for now
    return {
      text: `Anthropic response to: ${request.prompt}`,
      usage: {
        promptTokens: request.prompt.length,
        completionTokens: 20,
        totalTokens: request.prompt.length + 20,
      },
    };
  }
}

export { AIClient };
export type { CompletionRequest, CompletionResponse, StructuredAnalysisResponse, MultipleChoiceQuestion };
