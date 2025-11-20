/**
 * Pricing and cost calculation utilities for AI analytics
 */

// Pricing per model (per 1M tokens)
export const MODEL_PRICING: Record<string, { input: number; output: number }> = {
  'gpt-5': { input: 2.50, output: 10.00 },
  'gpt-5-mini': { input: 0.150, output: 0.600 }
};

/**
 * Calculate cost for a single interaction
 */
export function calculateInteractionCost(
  inputTokens: number,
  outputTokens: number,
  modelUsed: string
): number {
  const pricing = MODEL_PRICING[modelUsed] || { input: 0, output: 0 };
  const inputCost = (inputTokens / 1000000) * pricing.input;
  const outputCost = (outputTokens / 1000000) * pricing.output;
  return inputCost + outputCost;
}

/**
 * Analyze model distribution for refine_prompt purpose
 */
export function analyzeRefinePromptDistribution(interactions: any[]): {
  gpt5Percentage: number;
  gpt5MiniPercentage: number;
  gpt5Count: number;
  gpt5MiniCount: number;
  totalRefinePrompts: number;
} {
  const refinePrompts = interactions.filter(i => i.purpose_used === 'refine_prompt');
  const totalRefinePrompts = refinePrompts.length;
  
  if (totalRefinePrompts === 0) {
    return {
      gpt5Percentage: 0,
      gpt5MiniPercentage: 0,
      gpt5Count: 0,
      gpt5MiniCount: 0,
      totalRefinePrompts: 0
    };
  }

  const gpt5Count = refinePrompts.filter(i => i.model_used === 'gpt-5').length;
  const gpt5MiniCount = refinePrompts.filter(i => i.model_used === 'gpt-5-mini').length;

  return {
    gpt5Percentage: (gpt5Count / totalRefinePrompts) * 100,
    gpt5MiniPercentage: (gpt5MiniCount / totalRefinePrompts) * 100,
    gpt5Count,
    gpt5MiniCount,
    totalRefinePrompts
  };
}

/**
 * Calculate complete use cost (1 generate_questions + 1 refine_prompt)
 */
export function calculateCompleteUseCost(
  generateQuestionsInteractions: any[],
  refinePromptInteractions: any[]
): {
  avgGenerateQuestionsCost: number;
  avgRefinePromptCost: number;
  avgCompleteUseCost: number;
  refinePromptDistribution: ReturnType<typeof analyzeRefinePromptDistribution>;
} {
  // Calculate average cost for generate_questions (always gpt-5-mini)
  const totalGenerateCost = generateQuestionsInteractions.reduce((sum, i) => 
    sum + calculateInteractionCost(i.input_tokens, i.output_tokens, i.model_used), 0
  );
  const avgGenerateQuestionsCost = generateQuestionsInteractions.length > 0 
    ? totalGenerateCost / generateQuestionsInteractions.length 
    : 0;

  // Calculate average cost for refine_prompt (mixed gpt-5 and gpt-5-mini)
  const totalRefineCost = refinePromptInteractions.reduce((sum, i) => 
    sum + calculateInteractionCost(i.input_tokens, i.output_tokens, i.model_used), 0
  );
  const avgRefinePromptCost = refinePromptInteractions.length > 0 
    ? totalRefineCost / refinePromptInteractions.length 
    : 0;

  // Get distribution of models used in refine_prompt
  const allInteractions = [...generateQuestionsInteractions, ...refinePromptInteractions];
  const refinePromptDistribution = analyzeRefinePromptDistribution(allInteractions);

  // Calculate complete use cost (1 generate + 1 refine)
  const avgCompleteUseCost = avgGenerateQuestionsCost + avgRefinePromptCost;

  return {
    avgGenerateQuestionsCost,
    avgRefinePromptCost,
    avgCompleteUseCost,
    refinePromptDistribution
  };
}

/**
 * Calculate analytics data with pricing
 */
export function calculateAnalytics(interactions: any[]) {
  if (interactions.length === 0) {
    return {
      overall: {
        totalPrompts: 0,
        avgInputTokens: 0,
        avgOutputTokens: 0,
        totalCost: 0
      },
      byModel: [],
      byPurpose: [],
      completeUseAnalysis: {
        avgGenerateQuestionsCost: 0,
        avgRefinePromptCost: 0,
        avgCompleteUseCost: 0,
        refinePromptDistribution: {
          gpt5Percentage: 0,
          gpt5MiniPercentage: 0,
          gpt5Count: 0,
          gpt5MiniCount: 0,
          totalRefinePrompts: 0
        }
      }
    };
  }

  // Count unique prompts
  const uniquePromptIds = new Set(interactions.map(i => i.prompt_id));
  const totalPrompts = uniquePromptIds.size;

  // Calculate overall averages
  const totalInputTokens = interactions.reduce((sum, i) => sum + i.input_tokens, 0);
  const totalOutputTokens = interactions.reduce((sum, i) => sum + i.output_tokens, 0);
  const avgInputTokens = totalInputTokens / interactions.length;
  const avgOutputTokens = totalOutputTokens / interactions.length;

  // Calculate overall cost
  const totalCost = interactions.reduce((sum, i) => 
    sum + calculateInteractionCost(i.input_tokens, i.output_tokens, i.model_used), 0
  );

  // Group by model
  const byModel = Object.values(
    interactions.reduce((acc: any, interaction) => {
      const model = interaction.model_used;
      if (!acc[model]) {
        acc[model] = {
          model,
          count: 0,
          totalInputTokens: 0,
          totalOutputTokens: 0,
          totalCognitiveScore: 0,
          cognitiveScoreCount: 0,
          totalCost: 0
        };
      }
      acc[model].count++;
      acc[model].totalInputTokens += interaction.input_tokens;
      acc[model].totalOutputTokens += interaction.output_tokens;
      if (interaction.cognitive_score !== null) {
        acc[model].totalCognitiveScore += interaction.cognitive_score;
        acc[model].cognitiveScoreCount++;
      }
      acc[model].totalCost += calculateInteractionCost(
        interaction.input_tokens, 
        interaction.output_tokens, 
        model
      );
      return acc;
    }, {})
  ).map((model: any) => ({
    model: model.model,
    count: model.count,
    avgInputTokens: model.totalInputTokens / model.count,
    avgOutputTokens: model.totalOutputTokens / model.count,
    totalInputTokens: model.totalInputTokens,
    totalOutputTokens: model.totalOutputTokens,
    avgCognitiveScore: model.cognitiveScoreCount > 0 
      ? model.totalCognitiveScore / model.cognitiveScoreCount 
      : null,
    totalCost: model.totalCost,
    avgCostPerCall: model.totalCost / model.count
  }));

  // Group by purpose
  const byPurpose = Object.values(
    interactions.reduce((acc: any, interaction) => {
      const purpose = interaction.purpose_used;
      if (!acc[purpose]) {
        acc[purpose] = {
          purpose,
          count: 0,
          totalInputTokens: 0,
          totalOutputTokens: 0,
          totalCost: 0
        };
      }
      acc[purpose].count++;
      acc[purpose].totalInputTokens += interaction.input_tokens;
      acc[purpose].totalOutputTokens += interaction.output_tokens;
      acc[purpose].totalCost += calculateInteractionCost(
        interaction.input_tokens,
        interaction.output_tokens,
        interaction.model_used
      );
      return acc;
    }, {})
  ).map((purpose: any) => ({
    purpose: purpose.purpose,
    count: purpose.count,
    avgInputTokens: purpose.totalInputTokens / purpose.count,
    avgOutputTokens: purpose.totalOutputTokens / purpose.count,
    totalCost: purpose.totalCost,
    avgCostPerCall: purpose.totalCost / purpose.count
  }));

  // Calculate complete use analysis
  const generateQuestionsInteractions = interactions.filter(i => i.purpose_used === 'generate_questions');
  const refinePromptInteractions = interactions.filter(i => i.purpose_used === 'refine_prompt');
  const completeUseAnalysis = calculateCompleteUseCost(
    generateQuestionsInteractions,
    refinePromptInteractions
  );

  return {
    overall: {
      totalPrompts,
      avgInputTokens,
      avgOutputTokens,
      totalCost
    },
    byModel,
    byPurpose,
    completeUseAnalysis
  };
}
