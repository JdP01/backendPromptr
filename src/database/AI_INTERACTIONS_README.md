# AI Interactions Table Documentation

## Overview

The `ai_interactions` table tracks all AI interactions initiated by users, storing token usage, cognitive scores, and other analytics data. This replaces the CSV-based logging system with a proper database solution while maintaining backward compatibility.

## Database Schema

### Table: `public.ai_interactions`

| Column | Type | Description |
|--------|------|-------------|
| `id` | bigserial | Primary key, auto-incrementing |
| `user_id` | uuid | Foreign key to `auth.users(id)`, cascade delete |
| `prompt_id` | text | Unique identifier for the prompt session |
| `model_used` | text | AI model used (e.g., 'gpt-5-mini', 'gpt-5') |
| `cognitive_score` | numeric(5,2) | Cognitive load score (0-10) |
| `purpose_used` | text | Purpose: 'generate_questions' or 'refine_prompt' |
| `input_tokens` | integer | Number of input tokens (must be >= 0) |
| `output_tokens` | integer | Number of output tokens (must be >= 0) |
| `created_at` | timestamptz | Timestamp of interaction (auto-set) |

### Indexes

- `idx_ai_interactions_user_id` - Fast lookup by user
- `idx_ai_interactions_created_at` - Fast sorting by date (descending)
- `idx_ai_interactions_prompt_id` - Fast lookup by prompt ID

## Trigger Function

### `log_ai_interaction()`

A secure function to insert AI interaction records with validation.

**Parameters:**
- `p_user_id` (uuid) - User ID
- `p_prompt_id` (text) - Prompt ID
- `p_model_used` (text) - Model name
- `p_cognitive_score` (numeric) - Cognitive score
- `p_purpose_used` (text) - Purpose type
- `p_input_tokens` (integer) - Input token count
- `p_output_tokens` (integer) - Output token count

**Returns:** `bigint` - The ID of the inserted interaction record

**Usage:**
```sql
SELECT log_ai_interaction(
  'user-uuid-here',
  'prompt_123456',
  'gpt-5-mini',
  3.5,
  'generate_questions',
  100,
  500
);
```

## Row Level Security (RLS) Policies

### Insert Policies
- **Service Role**: Can insert any interaction (for backend services)
- **Authenticated Users**: Can only insert interactions for themselves (`auth.uid() = user_id`)

### Select Policies
- **Users**: Can view only their own interactions
- **Admins/Superadmins**: Can view all interactions (for analytics)

### Update Policies
- **None**: Interactions are immutable once created (data integrity)

### Delete Policies
- **Superadmins Only**: Can delete interactions (e.g., GDPR compliance)

## Application Integration

### TypeScript Interface

```typescript
export interface TokenUsageData {
  promptID: string;
  modelUsed: string;
  cognitiveScore: number;
  purposeUsed: 'generate_questions' | 'refine_prompt';
  inputTokens: number;
  outputTokens: number;
  userId?: string; // Optional for backward compatibility
}
```

### Logging Function

The `logTokenUsage()` function in `dataCollection.ts` now:
1. Logs to CSV file (legacy support)
2. Logs to database (if `userId` is provided)

```typescript
await logTokenUsage({
  promptID: 'prompt_123456',
  modelUsed: 'gpt-5-mini',
  cognitiveScore: 3.5,
  purposeUsed: 'generate_questions',
  inputTokens: 100,
  outputTokens: 500,
  userId: request.userId // From verifyToken middleware
});
```

## Migration Instructions

### 1. Apply the Migration

Run the migration file in your Supabase SQL editor:

```bash
# File: backend/src/database/migrations/001_add_ai_interactions_table.sql
```

Or apply via Supabase CLI:
```bash
supabase db push
```

### 2. Verify Installation

Check that the table exists:
```sql
SELECT * FROM public.ai_interactions LIMIT 1;
```

Check that the function exists:
```sql
SELECT proname FROM pg_proc WHERE proname = 'log_ai_interaction';
```

### 3. Test the Function

```sql
-- Test insertion (replace with real user UUID)
SELECT log_ai_interaction(
  (SELECT id FROM auth.users LIMIT 1),
  'test_prompt_id',
  'gpt-5-mini',
  5.0,
  'generate_questions',
  100,
  200
);

-- View the result
SELECT * FROM public.ai_interactions ORDER BY created_at DESC LIMIT 1;
```

## Analytics Queries

### User's Total Token Usage
```sql
SELECT 
  user_id,
  COUNT(*) as interaction_count,
  SUM(input_tokens + output_tokens) as total_tokens,
  AVG(cognitive_score) as avg_cognitive_score
FROM public.ai_interactions
WHERE user_id = 'user-uuid-here'
GROUP BY user_id;
```

### Daily Usage Statistics
```sql
SELECT 
  DATE(created_at) as date,
  COUNT(*) as interactions,
  SUM(input_tokens) as total_input_tokens,
  SUM(output_tokens) as total_output_tokens,
  AVG(cognitive_score) as avg_cognitive_score
FROM public.ai_interactions
WHERE created_at >= NOW() - INTERVAL '30 days'
GROUP BY DATE(created_at)
ORDER BY date DESC;
```

### Model Usage Breakdown
```sql
SELECT 
  model_used,
  purpose_used,
  COUNT(*) as count,
  SUM(input_tokens + output_tokens) as total_tokens
FROM public.ai_interactions
GROUP BY model_used, purpose_used
ORDER BY count DESC;
```

## Security Features

1. **Immutable Records**: Once created, interactions cannot be modified (no update policy)
2. **User Isolation**: Users can only see their own interactions
3. **Admin Analytics**: Admins can view all interactions for analytics
4. **Cascade Delete**: User deletion automatically removes their interactions
5. **Validation**: Token counts must be non-negative, valid purpose types enforced
6. **GDPR Compliance**: Superadmins can delete interactions if needed

## Backward Compatibility

- CSV logging continues to work for systems not providing `userId`
- Existing API endpoints work without changes
- Optional `userId` parameter allows gradual migration

## Future Enhancements

Potential additions to consider:
- Add `cost` column for tracking API costs
- Add `response_time` column for performance monitoring
- Add `error` column for tracking failed interactions
- Create materialized views for faster analytics
- Add partitioning for better performance at scale
