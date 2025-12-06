/**
 * Category-specific prompts for refining user prompts based on their use case
 * Each category has specialized instructions that focus on relevant aspects
 */

export type PromptCategory = 'writing' | 'coding' | 'analytics' | 'image_gen' | 'video_gen' | 'research' | 'general';

interface CategoryPromptConfig {
  instructions: string;
  outputGuidance: string;
  excludedMetrics: string[];
}

const CATEGORY_PROMPTS: Record<PromptCategory, CategoryPromptConfig> = {
  writing: {
    instructions: `You are an expert prompt engineer specializing in writing tasks. Transform the user's original prompt into a clear, actionable directive for content creation.`,
    outputGuidance: `For writing requests:
- Specify tone, style, and voice (e.g., formal, conversational, persuasive)
- Define target audience and their level of expertise
- Clarify structure requirements (e.g., sections, paragraphs, format)
- Include relevant context and background information
- Specify any stylistic preferences or constraints`,
    excludedMetrics: []
  },

  coding: {
    instructions: `You are an expert prompt engineer specializing in software development and programming tasks. Transform the user's original prompt into precise technical specifications.`,
    outputGuidance: `For coding requests:
- Specify programming language(s) and version(s)
- Define key functions, classes, and interfaces needed
- Describe error handling and edge case requirements
- Specify expected input/output formats and data structures
- Include performance considerations and constraints
- Mention testing or documentation requirements if relevant`,
    excludedMetrics: ['responseLength']
  },

  analytics: {
    instructions: `You are an expert prompt engineer specializing in data analysis and analytical tasks. Transform the user's original prompt into structured analytical requirements.`,
    outputGuidance: `For analytics requests:
- Define the data sources and formats to be analyzed
- Specify analytical methods or statistical approaches
- Clarify what metrics, patterns, or insights to focus on
- Define how results should be presented (charts, tables, summaries)
- Include any constraints on tools or methodologies`,
    excludedMetrics: ['responseLength']
  },

  image_gen: {
    instructions: `You are an expert prompt engineer specializing in visual content generation. Transform the user's original prompt into detailed visual specifications.`,
    outputGuidance: `For image generation requests:
- Describe the main subject and composition in concrete detail
- Specify visual style, art style, or aesthetic (e.g., photorealistic, watercolor, minimalist)
- Define color palette, lighting, and mood
- Describe setting, background, and environmental details
- Specify perspective, framing, and aspect ratio if relevant
- Include any technical requirements (resolution, format, etc.)`,
    excludedMetrics: ['responseLength', 'promptDepth']
  },

  video_gen: {
    instructions: `You are an expert prompt engineer specializing in video content generation. Transform the user's original prompt into detailed video specifications.`,
    outputGuidance: `For video generation requests:
- Describe the sequence of scenes or shots in concrete detail
- Specify visual style, cinematography, and movement
- Define pacing, transitions, and duration
- Describe audio elements (music, sound effects, narration)
- Specify camera angles, movements, and framing
- Include any technical requirements (resolution, format, frame rate)`,
    excludedMetrics: ['responseLength', 'promptDepth']
  },

  research: {
    instructions: `You are an expert prompt engineer specializing in research and investigation tasks. Transform the user's original prompt into comprehensive research requirements.`,
    outputGuidance: `For research requests:
- Define the research scope and key questions to investigate
- Specify what types of sources are preferred (academic, industry, news, etc.)
- Clarify the depth of analysis required
- Define how findings should be synthesized and presented
- Include any constraints on time periods, geography, or domains`,
    excludedMetrics: []
  },

  general: {
    instructions: `You are an expert prompt engineer. Transform the user's original prompt into a clear, actionable directive.`,
    outputGuidance: `For general requests:
- Replace vague terms with precise instructions
- Include relevant context from the user's clarifications
- Structure the prompt logically and clearly
- Describe requirements in concrete, actionable terms`,
    excludedMetrics: []
  }
};

/**
 * Get the category-specific prompt configuration
 */
export function getCategoryPrompt(category: PromptCategory): CategoryPromptConfig {
  return CATEGORY_PROMPTS[category] || CATEGORY_PROMPTS.general;
}

/**
 * Build the complete refinement instruction based on category
 */
export function buildCategoryRefinementInstruction(
  category: PromptCategory,
  originalPrompt: string,
  questionsAndAnswers: string,
  promptDepth: number,
  responseLength?: number
): string {
  const config = getCategoryPrompt(category);
  const excludeResponseLength = config.excludedMetrics.includes('responseLength');
  const excludePromptDepth = config.excludedMetrics.includes('promptDepth');

  let instruction = `${config.instructions}

Core requirements:
- Output ONLY the refined prompt (no meta-commentary)
- Be specific and concrete: replace vague terms with precise instructions
- Include relevant context from Q&A directly in the prompt
- Describe inputs directly rather than using placeholder syntax like {{variable}}
- Structure naturally—use sections/headings only if helpful

${config.outputGuidance}

Instructions:
1. Read the original prompt below
2. Incorporate the user's clarifications
3. Output a single, refined prompt that can be used directly
---`;

  // Add metrics only if not excluded for this category
  if (!excludePromptDepth) {
    instruction += `\nTARGET PROMPT LENGTH: ~${promptDepth} words`;
  }
  
  if (!excludeResponseLength && responseLength !== undefined) {
    instruction += `\nTARGET RESPONSE LENGTH: ~${responseLength} words`;
  }

  instruction += `

ORIGINAL PROMPT:
${originalPrompt}

USER'S CLARIFICATIONS:
${questionsAndAnswers}`;

  return instruction;
}
