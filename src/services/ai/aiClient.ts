import { config } from '../../config.js';
import { logger } from '../../utils/logger.js';
import OpenAI from 'openai';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface CompletionRequest {
  prompt: string;
  maxTokens?: number;
  temperature?: number;
}

interface MultipleChoiceQuestion {
  category?: string;
  question: string;
  a: string;
  b: string;
  c: string;
  d: string;
}

interface StructuredAnalysisResponse {
  category: 'writing' | 'coding' | 'analytics' | 'creative' | 'research' | 'general';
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
    const instruction = 'You are an expert prompt engineer. Analyze the following user prompt carefully. First, categorize the prompt into one of these categories: writing, coding, analytics, creative, research, or general. Then consider its complexity, clarity, and the depth of response it would require. Based on your analysis, generate 2-8 multiple choice questions that will help refine and improve the prompt. The number of questions should scale with the prompt\'s complexity - simpler prompts should get 2-4 questions, while complex prompts should get 6-8 questions. Each question should focus on clarifying ambiguity, adding specificity, or exploring different angles of the topic. Do not ask about the expected format such as MLA,APA, IEEE, or others and do not ask about length of the users final output such as essay or paper length just questions regarding the topic.';
    
    const combinedPrompt = `${instruction}

User's prompt to analyze: ${request.prompt}

When generating questions, consider the complexity of the user's prompt. More complex prompts should result in more clarifying questions (2-8 total).`;
    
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
    const maxOutputTokens = request.maxTokens ?? 2000;


    // Structured Response formatting 
    const cached_response_format = {
      type: 'json_schema' as const,
      name: 'prompt_analysis',
      strict: true,
      schema: {
        type: 'object',
        properties: {
          category: {
            type: 'string',
            enum: ['writing', 'coding', 'analytics', 'creative', 'research', 'general'],
            description: 'The primary category of the prompt: writing (essays, papers, content), coding (programming, development), analytics (data analysis, statistics), creative (art, design, brainstorming), research (academic, investigation), or general (everything else)'
          },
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
            description: 'Between 2 and 8 multiple choice questions to the user to help refine the prompt. The number of questions should be determined by the complexityScore you assign. Higher complexity scores should result in more questions. For low complexity prompts, ask 2-4 questions. For high complexity prompts, ask 6-8 questions. DO not ask questions regarding expected response length from the engineered prompt.',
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
        required: ['category', 'complexityScore', 'qualityScore', 'cognitiveLoad', 'questions'],
        additionalProperties: false
      }
    };

    // Request a structured response from the Responses API
    const response = await this.openai.responses.create({
      model,
      input: request.prompt,
      temperature,
      max_output_tokens: maxOutputTokens,
      text: {
        format: cached_response_format
      }
    });

    const text = response.output_text ?? '';
    let structuredData: StructuredAnalysisResponse | undefined;

    if (text) {
      try {
        structuredData = JSON.parse(text) as StructuredAnalysisResponse;

        // Load and append topic questions from topicQuestions.json
        try {
          const topicQuestionsPath = path.join(__dirname, 'topicQuestions.json');
          const topicQuestionsRaw = readFileSync(topicQuestionsPath, 'utf-8');
          const allTopicQuestions = JSON.parse(topicQuestionsRaw) as MultipleChoiceQuestion[];
          
          // Filter topic questions to only include those matching the detected category
          const matchingTopicQuestions = allTopicQuestions.filter(
            q => q.category === structuredData?.category
          );
          
          // Prepend matching topic questions to the start of the questions array
          if (structuredData.questions && Array.isArray(matchingTopicQuestions) && matchingTopicQuestions.length > 0) {
            structuredData.questions.unshift(...matchingTopicQuestions);
            logger.info('Appended category-matched topic questions to structured data', {
              detectedCategory: structuredData.category,
              topicQuestionsCount: matchingTopicQuestions.length,
              totalQuestions: structuredData.questions.length
            });
          } else {
            logger.info('No matching topic questions found for category', {
              detectedCategory: structuredData.category,
              availableCategories: [...new Set(allTopicQuestions.map(q => q.category))]
            });
          }
        } catch (fileError) {
          logger.error('Failed to load or append topic questions', {
            error: fileError instanceof Error ? fileError.message : String(fileError)
          });
        }

        const cachedTokens = response.usage?.input_tokens_details?.cached_tokens ?? 0;
        const totalPromptTokens = response.usage?.input_tokens ?? 0;
        const cacheHitRate = totalPromptTokens > 0
          ? ((cachedTokens / totalPromptTokens) * 100).toFixed(2)
          : '0.00';

        logger.info('Successfully parsed structured response', {
          category: structuredData.category,
          complexityScore: structuredData.complexityScore,
          qualityScore: structuredData.qualityScore,
          cognitiveLoad: structuredData.cognitiveLoad,
          questionCount: structuredData.questions?.length,
          cachedTokens,
          cacheHitRate: `${cacheHitRate}%`
        });
      } catch (error) {
        logger.warn('Failed to parse structured response as JSON', {
          error: error instanceof Error ? error.message : String(error),
          responsePreview: text.substring(0, 200)
        });
      }
    }

    const cachedTokens = response.usage?.input_tokens_details?.cached_tokens ?? 0;
    const totalPromptTokens = response.usage?.input_tokens ?? 0;
    const cacheHitRate = totalPromptTokens > 0
      ? `${((cachedTokens / totalPromptTokens) * 100).toFixed(2)}%`
      : '0.00%';

    const usageData = response.usage
      ? {
          promptTokens: response.usage.input_tokens ?? 0,
          completionTokens: response.usage.output_tokens ?? 0,
          totalTokens: response.usage.total_tokens ?? 0,
          cachedTokens,
          cacheHitRate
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
