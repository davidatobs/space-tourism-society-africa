create extension if not exists pgcrypto;

create table if not exists public.membership_applications (
  id uuid primary key default gen_random_uuid(),
  reference_code text not null unique,
  title text not null,
  full_name text not null,
  gender text not null,
  country text not null,
  email text not null,
  phone text not null,
  institution text not null,
  qualification text not null,
  position text not null,
  interest text not null,
  statement text not null,
  status text not null default 'new' check (status in ('new', 'reviewing', 'approved', 'rejected')),
  created_at timestamptz not null default now()
);

create index if not exists membership_applications_created_at_idx
  on public.membership_applications (created_at desc);

alter table public.membership_applications enable row level security;

revoke all on table public.membership_applications from anon, authenticated;
