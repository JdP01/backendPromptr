-- ============================================
-- PROFILES TABLE RLS
-- ============================================

-- Enable RLS if not already enabled
alter table public.profiles enable row level security;

-- Allow the service role to insert (for the trigger)
create policy "Allow service role to insert profiles"
  on public.profiles
  for insert
  to service_role
  with check (true);

-- Allow users to read their own profile
create policy "Users can view own profile"
  on public.profiles
  for select
  using (auth.uid() = user_id);

-- Allow users to update their own profile (but not their role)
create policy "Users can update own profile"
  on public.profiles
  for update
  using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id 
    and role = (select role from public.profiles where user_id = auth.uid())
  );

-- Allow superadmins and admins to view all profiles
create policy "Admins can view all profiles"
  on public.profiles
  for select
  using (
    exists (
      select 1 from public.profiles
      where user_id = auth.uid()
      and role in ('superadmin', 'admin')
    )
  );

-- Allow superadmins to update any profile
create policy "Superadmins can update any profile"
  on public.profiles
  for update
  using (
    exists (
      select 1 from public.profiles
      where user_id = auth.uid()
      and role = 'superadmin'
    )
  );

-- ============================================
-- USER_SUBSCRIPTIONS TABLE RLS
-- ============================================

-- Enable RLS
alter table public.user_subscriptions enable row level security;

-- Allow the service role to insert/update (for webhooks and triggers)
create policy "Allow service role full access to subscriptions"
  on public.user_subscriptions
  for all
  to service_role
  using (true)
  with check (true);

-- Allow users to read their own subscription
create policy "Users can view own subscription"
  on public.user_subscriptions
  for select
  using (auth.uid() = user_id);

-- Allow superadmins and admins to view all subscriptions
create policy "Admins can view all subscriptions"
  on public.user_subscriptions
  for select
  using (
    exists (
      select 1 from public.profiles
      where user_id = auth.uid()
      and role in ('superadmin', 'admin')
    )
  );

-- Allow superadmins to update any subscription (for manual overrides)
create policy "Superadmins can update any subscription"
  on public.user_subscriptions
  for update
  using (
    exists (
      select 1 from public.profiles
      where user_id = auth.uid()
      and role = 'superadmin'
    )
  );

-- Prevent users from modifying their own subscription
-- (only service role and superadmins can modify)