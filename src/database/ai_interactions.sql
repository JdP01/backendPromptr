create table public.ai_interactions (
  id bigserial not null,
  user_id uuid null,
  prompt_id text not null,
  model_used text not null,
  cognitive_score numeric(5, 2) null,
  purpose_used text not null,
  input_tokens integer not null,
  output_tokens integer not null,
  created_at timestamp with time zone not null default now(),
  total_tokens integer null,
  cached_tokens integer null default 0,
  cache_hit_rate numeric(5, 2) null,
  constraint ai_interactions_pkey primary key (id),
  constraint ai_interactions_user_id_fkey foreign KEY (user_id) references auth.users (id) on delete set null,
  constraint ai_interactions_input_tokens_check check ((input_tokens >= 0)),
  constraint ai_interactions_output_tokens_check check ((output_tokens >= 0)),
  constraint ai_interactions_cached_tokens_check check ((cached_tokens >= 0)),
  constraint ai_interactions_purpose_used_check check (
    (
      purpose_used = any (
        array['generate_questions'::text, 'refine_prompt'::text]
      )
    )
  ),
  constraint ai_interactions_total_tokens_check check ((total_tokens >= 0)),
  constraint ai_interactions_cache_hit_rate_check check (
    (
      (cache_hit_rate >= (0)::numeric)
      and (cache_hit_rate <= (100)::numeric)
    )
  )
) TABLESPACE pg_default;

create index IF not exists idx_ai_interactions_user_id on public.ai_interactions using btree (user_id) TABLESPACE pg_default;

create index IF not exists idx_ai_interactions_created_at on public.ai_interactions using btree (created_at desc) TABLESPACE pg_default;

create index IF not exists idx_ai_interactions_prompt_id on public.ai_interactions using btree (prompt_id) TABLESPACE pg_default;
