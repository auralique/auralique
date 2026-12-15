create type public.app_role as enum ('admin');

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  role public.app_role not null,
  unique (user_id, role)
);
grant select on public.user_roles to authenticated;
grant all on public.user_roles to service_role;
alter table public.user_roles enable row level security;
create policy "Users can read their own roles" on public.user_roles
  for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.user_roles where user_id = _user_id and role = _role) $$;
revoke execute on function public.has_role(uuid, public.app_role) from public, anon;
grant execute on function public.has_role(uuid, public.app_role) to authenticated, service_role;

-- Emails allowed to become an owner. Server-only.
create table public.admin_emails (email text primary key);
grant all on public.admin_emails to service_role;
alter table public.admin_emails enable row level security;
insert into public.admin_emails (email) values ('hello@auralique.agency');

-- Gives owner access to a verified account whose email is on the list. Never blocks sign-up.
create or replace function public.grant_owner_role()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  begin
    if new.email_confirmed_at is not null
      and exists (select 1 from public.admin_emails where lower(email) = lower(new.email)) then
      insert into public.user_roles (user_id, role) values (new.id, 'admin')
      on conflict (user_id, role) do nothing;
    end if;
  exception when others then
    raise warning 'grant_owner_role failed: %', sqlerrm;
  end;
  return new;
end $$;
revoke execute on function public.grant_owner_role() from public, anon, authenticated;

create trigger grant_owner_role_on_user
  after insert or update of email, email_confirmed_at on auth.users
  for each row execute function public.grant_owner_role();