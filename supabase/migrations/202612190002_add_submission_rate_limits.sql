alter table public.membership_applications
  add column if not exists request_fingerprint text;

create index if not exists membership_applications_rate_limit_email_idx
  on public.membership_applications (lower(email), created_at desc);

create index if not exists membership_applications_rate_limit_fingerprint_idx
  on public.membership_applications (request_fingerprint, created_at desc);

grant select on table public.membership_applications to service_role;
