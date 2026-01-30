begin
  -- Insert into profiles table
  insert into public.profiles (
    user_id,
    email,  -- ✅ Added
    display_name,
    role,
    created_at
  )
  values (
    new.id,
    new.email,  -- ✅ Added
    coalesce(
      new.raw_user_meta_data->>'display_name',
      new.raw_user_meta_data->>'name',
      split_part(new.email, '@', 1)
    ),
    'user',
    now()
  )
  on conflict (user_id) do nothing;
  -- Insert into user_subscriptions table
  insert into public.user_subscriptions (
    user_id,
    subscription_tier,
    subscription_status,
    current_period_end,
    created_at
  )
  values (
    new.id,
    'free',
    'inactive',
    null,
    now()
  )
  on conflict (user_id) do nothing;

  -- ✅ Insert into trial_history table
  insert into public.trial_history (
    supabase_user_id,
    email,
    trial_used,
    created_at
  )
  values (
    new.id,
    new.email,
    false,
    now()
  )
  on conflict (email) 
  do update set
    supabase_user_id = excluded.supabase_user_id,
    trial_used = trial_history.trial_used;

  return new;

exception
  when others then
    raise log 'handle_new_user error for %: %', new.id, sqlerrm;
    return new;
end;