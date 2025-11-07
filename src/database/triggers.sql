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

-- ============================================
-- AI INTERACTIONS TRIGGER FUNCTION
-- ============================================

-- Function to log AI interactions
-- This function is meant to be called from the application layer
-- but can also be triggered automatically if needed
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
