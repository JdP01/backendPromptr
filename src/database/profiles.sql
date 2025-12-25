create table public.profiles (
  user_id uuid not null,
  display_name text null,
  role text null default 'user'::text,
  created_at timestamp with time zone null default now(),
  stripe_customer_id text null,
  constraint profiles_pkey primary key (user_id),
  constraint profiles_stripe_customer_id_unique unique (stripe_customer_id),
  constraint profiles_user_id_fkey foreign KEY (user_id) references auth.users (id) on delete CASCADE,
  constraint profiles_role_check check (
    (
      role = any (
        array[
          'user'::text,
          'superadmin'::text,
          'admin'::text,
          'moderator'::text
        ]
      )
    )
  )
) TABLESPACE pg_default;

create index IF not exists idx_profiles_stripe_customer_id on public.profiles using btree (stripe_customer_id) TABLESPACE pg_default;
