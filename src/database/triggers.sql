-- Function
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  insert into public.profiles (
    user_id,
    display_name,
    role,
    subscription_tier,
    subscription_status,
    created_at
  )
  values (
    new.id,
    coalesce(
      new.raw_user_meta_data->>'display_name',
      new.raw_user_meta_data->>'name',
      split_part(new.email, '@', 1)
    ),
    'user',
    'free trial',   -- <-- ensure this matches your CHECK exactly
    false,
    now()
  )
  on conflict (user_id) do nothing;

  return new;
exception
  when others then
    -- Log but don’t block signup
    raise log 'handle_new_user error for %: %', new.id, sqlerrm;
    return new;
end;
$$;

-- Trigger
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();

-- RLS
alter table public.profiles enable row level security;

-- Users can read and update their own row
create policy "Profiles: user can read own"
  on public.profiles
  for select
  to authenticated
  using (auth.uid() = user_id);

create policy "Profiles: user can update own"
  on public.profiles
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Admins can read all profiles (optional but handy)
create policy "Profiles: admin can read all"
  on public.profiles
  for select
  to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.user_id = auth.uid() and p.role in ('admin','superadmin')
    )
  );
