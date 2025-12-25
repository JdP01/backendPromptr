create table public.user_subscriptions (
  user_id uuid not null,
  current_period_end timestamp with time zone null,
  subscription_tier text null,
  subscription_status text null default 'trial'::text,
  override boolean null default false,
  override_period_end timestamp with time zone null,
  created_at timestamp with time zone null default now(),
  stripe_subscription_id text null,
  stripe_price_id text null,
  constraint users_pkey primary key (user_id),
  constraint users_user_id_fkey foreign KEY (user_id) references auth.users (id) on delete CASCADE,
  constraint users_subscription_status_check check (
    (
      subscription_status = any (
        array[
          'active'::text,
          'cancelled'::text,
          'trial'::text,
          'ending'::text,
          'inactive'::text,
          'trial_ending'::text
        ]
      )
    )
  ),
  constraint users_subscription_tier_check check (
    (
      subscription_tier = any (
        array['free'::text, 'pro'::text, 'pro_plus'::text]
      )
    )
  )
) TABLESPACE pg_default;

create index IF not exists idx_subscriptions_stripe_subscription_id on public.user_subscriptions using btree (stripe_subscription_id) TABLESPACE pg_default;
