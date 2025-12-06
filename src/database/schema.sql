--Create tables storing users profiles
create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  role text check (role in ('user','superadmin','admin','moderator')) default 'user',
  created_at timestamptz default now()
);

--Create tables storing subscription status
create table public.user_subscriptions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  current_period_end timestamptz,
  subscription_tier text check (
    subscription_tier in ('free', 'pro', 'pro_plus')
  ),
  subscription_status text check (
    subscription_status in ('active', 'cancelled', 'trial', 'ending', 'inactive', 'trial_ending')
  ) default 'inactive',
  override boolean default false,
  override_period_end timestamptz,
  created_at timestamptz default now()
);

--Create table storing AI interaction analytics
create table public.ai_interactions (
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

-- Create index for faster queries by user_id and created_at
create index idx_ai_interactions_user_id on public.ai_interactions(user_id);
create index idx_ai_interactions_created_at on public.ai_interactions(created_at desc);
create index idx_ai_interactions_prompt_id on public.ai_interactions(prompt_id);
