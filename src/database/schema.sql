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
    subscription_tier in ('free_trial', 'pro', 'pro_plus')
  ),
  subscription_status text check (
    subscription_status in ('active', 'cancelled', 'trial')
  ) default 'trial',
  override boolean default false,
  override_period_end timestamptz,
  created_at timestamptz default now()
);
