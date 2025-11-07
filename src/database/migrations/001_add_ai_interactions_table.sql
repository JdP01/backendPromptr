-- Migration: Add AI Interactions Table
-- Description: Creates a table to track AI interactions with user relationships,
--              trigger function, and RLS policies for secure access control
-- Date: 2025-11-06

-- ============================================
-- CREATE AI_INTERACTIONS TABLE
-- ============================================

create table if not exists public.ai_interactions (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  prompt_id text not null,
  model_used text not null,
  cognitive_score numeric(5,2),
  purpose_used text check (
    purpose_used in ('generate_questions', 'refine_prompt')
  ) not null,
  input_tokens integer not null check (input_tokens >= 0),
  output_tokens integer not null check (output_tokens >= 0),
  created_at timestamptz default now() not null
);

-- Create indexes for faster queries
create index if not exists idx_ai_interactions_user_id on public.ai_interactions(user_id);
create index if not exists idx_ai_interactions_created_at on public.ai_interactions(created_at desc);
create index if not exists idx_ai_interactions_prompt_id on public.ai_interactions(prompt_id);

-- ============================================
-- CREATE TRIGGER FUNCTION
-- ============================================

-- Function to log AI interactions
-- This function is called from the application layer to insert interaction records
create or replace function public.log_ai_interaction(
  p_user_id uuid,
  p_prompt_id text,
  p_model_used text,
  p_cognitive_score numeric,
  p_purpose_used text,
  p_input_tokens integer,
  p_output_tokens integer
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_interaction_id bigint;
begin
  -- Validate user exists
  if not exists (select 1 from auth.users where id = p_user_id) then
    raise exception 'User does not exist';
  end if;

  -- Validate purpose_used
  if p_purpose_used not in ('generate_questions', 'refine_prompt') then
    raise exception 'Invalid purpose_used value';
  end if;

  -- Validate token counts
  if p_input_tokens < 0 or p_output_tokens < 0 then
    raise exception 'Token counts must be non-negative';
  end if;

  -- Insert the interaction record
  insert into public.ai_interactions (
    user_id,
    prompt_id,
    model_used,
    cognitive_score,
    purpose_used,
    input_tokens,
    output_tokens,
    created_at
  )
  values (
    p_user_id,
    p_prompt_id,
    p_model_used,
    p_cognitive_score,
    p_purpose_used,
    p_input_tokens,
    p_output_tokens,
    now()
  )
  returning id into v_interaction_id;

  return v_interaction_id;
exception
  when others then
    raise log 'log_ai_interaction error for user %: %', p_user_id, sqlerrm;
    raise;
end;
$$;

-- ============================================
-- ENABLE ROW LEVEL SECURITY
-- ============================================

alter table public.ai_interactions enable row level security;

-- ============================================
-- CREATE RLS POLICIES
-- ============================================

-- Allow the service role to insert (for application-level logging)
create policy "Allow service role to insert ai_interactions"
  on public.ai_interactions
  for insert
  to service_role
  with check (true);

-- Allow authenticated users to insert their own interactions
-- This ensures users can only log interactions for themselves
create policy "Users can insert own ai_interactions"
  on public.ai_interactions
  for insert
  to authenticated
  with check (auth.uid() = user_id);

-- Allow users to view only their own AI interactions
create policy "Users can view own ai_interactions"
  on public.ai_interactions
  for select
  to authenticated
  using (auth.uid() = user_id);

-- Prevent users from updating or deleting their interactions
-- (data integrity - interactions should be immutable once logged)
-- No update or delete policies = denied by default

-- Allow superadmins and admins to view all AI interactions (for analytics)
create policy "Admins can view all ai_interactions"
  on public.ai_interactions
  for select
  to authenticated
  using (
    exists (
      select 1 from public.profiles
      where user_id = auth.uid()
      and role in ('superadmin', 'admin')
    )
  );

-- Allow superadmins to delete interactions if needed (e.g., GDPR compliance)
create policy "Superadmins can delete ai_interactions"
  on public.ai_interactions
  for delete
  to authenticated
  using (
    exists (
      select 1 from public.profiles
      where user_id = auth.uid()
      and role = 'superadmin'
    )
  );

-- ============================================
-- COMMENTS FOR DOCUMENTATION
-- ============================================

comment on table public.ai_interactions is 'Tracks AI interactions for analytics and usage monitoring';
comment on column public.ai_interactions.prompt_id is 'Unique identifier for the prompt/interaction session';
comment on column public.ai_interactions.model_used is 'Name of the AI model used (e.g., gpt-5-mini, gpt-5)';
comment on column public.ai_interactions.cognitive_score is 'Cognitive load score (0-10) for the interaction';
comment on column public.ai_interactions.purpose_used is 'Purpose of the interaction: generate_questions or refine_prompt';
comment on column public.ai_interactions.input_tokens is 'Number of input tokens used';
comment on column public.ai_interactions.output_tokens is 'Number of output tokens generated';
