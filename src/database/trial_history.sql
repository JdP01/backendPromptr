create table trial_history (
  id uuid primary key default gen_random_uuid(),

  -- Stripe-level identity (strong)
  stripe_customer_id text,
  card_fingerprint text,

  -- Soft identity
  email text,

  -- App-level identity (for audit / linkage only)
  supabase_user_id uuid,

  trial_used boolean not null default false,
  trial_used_at timestamptz default now(),

  created_at timestamptz default now()
);
