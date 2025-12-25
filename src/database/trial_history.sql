create table public.trial_history (
  id uuid not null default gen_random_uuid (),
  stripe_customer_id text null,
  card_fingerprint text null,
  email text null,
  supabase_user_id uuid null,
  trial_used boolean not null default false,
  trial_used_at timestamp with time zone null default now(),
  created_at timestamp with time zone null default now(),
  current_period_use integer null,
  constraint trial_history_pkey primary key (id),
  constraint trial_history_email_key unique (email),
  constraint unique_trial_per_user unique (supabase_user_id)
) TABLESPACE pg_default;
