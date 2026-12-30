create schema if not exists private;

create table public.families (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 60),
  code text not null unique default upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)),
  created_at timestamptz not null default now()
);

create table public.members (
  user_id uuid primary key references auth.users (id) on delete cascade,
  family_id uuid not null references public.families (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  joined_at timestamptz not null default now()
);
create index members_family on public.members (family_id);

create table public.dishes (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  meals text[] not null check (cardinality(meals) > 0 and meals <@ array['b','l','s','d'])
);
create index dishes_family on public.dishes (family_id);

create table public.weeks (
  family_id uuid not null references public.families (id) on delete cascade,
  week date not null,
  slots jsonb not null default '{}' check (jsonb_typeof(slots) = 'object' and pg_column_size(slots) < 20000),
  primary key (family_id, week)
);

create function private.my_family() returns uuid
language sql stable security definer set search_path = ''
as $$ select family_id from public.members where user_id = (select auth.uid()) $$;
revoke all on function private.my_family() from public;
grant usage on schema private to authenticated;
grant execute on function private.my_family() to authenticated;

alter table public.families enable row level security;
alter table public.members enable row level security;
alter table public.dishes enable row level security;
alter table public.weeks enable row level security;

create policy "see own family" on public.families for select to authenticated using (id = (select private.my_family()));
create policy "see own family members" on public.members for select to authenticated using (family_id = (select private.my_family()));
create policy "family dishes" on public.dishes for all to authenticated
  using (family_id = (select private.my_family())) with check (family_id = (select private.my_family()));
create policy "family weeks" on public.weeks for all to authenticated
  using (family_id = (select private.my_family())) with check (family_id = (select private.my_family()));

revoke all on public.families, public.members, public.dishes, public.weeks from anon, authenticated;
grant select on public.families, public.members to authenticated;
grant select, insert, update, delete on public.dishes, public.weeks to authenticated;

create function public.create_family(family_name text, member_name text) returns void
language plpgsql security definer set search_path = ''
as $$
declare f uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if exists (select 1 from public.members where user_id = auth.uid()) then raise exception 'You are already in a family'; end if;
  insert into public.families (name) values (trim(family_name)) returning id into f;
  insert into public.members (user_id, family_id, name) values (auth.uid(), f, trim(member_name));
end $$;

create function public.join_family(invite text, member_name text) returns boolean
language plpgsql security definer set search_path = ''
as $$
declare f uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if exists (select 1 from public.members where user_id = auth.uid()) then raise exception 'You are already in a family'; end if;
  select id into f from public.families where code = upper(regexp_replace(invite, '[^0-9a-zA-Z]', '', 'g'));
  if f is null then return false; end if;
  insert into public.members (user_id, family_id, name) values (auth.uid(), f, trim(member_name));
  return true;
end $$;

create function public.leave_family() returns void
language sql security definer set search_path = ''
as $$ delete from public.members where user_id = auth.uid() $$;

create function public.new_code() returns void
language sql security definer set search_path = ''
as $$ update public.families set code = upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 12)) where id = private.my_family() $$;

/* Changes only the meals given, so two people editing different days never overwrite each other */
create function public.patch_week(w date, changes jsonb) returns void
language sql security invoker set search_path = ''
as $$
  insert into public.weeks (family_id, week, slots) values (private.my_family(), w, changes)
  on conflict (family_id, week) do update set slots = public.weeks.slots || excluded.slots
$$;

revoke all on function public.create_family(text, text), public.join_family(text, text), public.leave_family(), public.new_code(), public.patch_week(date, jsonb) from public, anon;
grant execute on function public.create_family(text, text), public.join_family(text, text), public.leave_family(), public.new_code(), public.patch_week(date, jsonb) to authenticated;

alter publication supabase_realtime add table public.dishes, public.weeks;
