-- Isolated notification tables. No catalog changes.
begin;
create table if not exists public.club_push_config (
  id boolean primary key default true check (id),
  public_key text not null,
  private_key text not null,
  created_at timestamptz not null default now()
);
create table if not exists public.club_push_subscriptions (
  endpoint text primary key check (length(endpoint) between 20 and 2048),
  p256dh text not null,
  auth text not null,
  token_hash text not null check (length(token_hash)=64),
  created_at timestamptz not null default now()
);
create table if not exists public.club_push_campaigns (
  id uuid primary key,
  admin_id uuid not null,
  audience text not null check (audience in ('all','test')),
  title text not null check (length(title) between 1 and 70),
  body text not null check (length(body) between 1 and 240),
  destination text not null,
  slot bigint not null,
  status text not null default 'sending' check (status in ('sending','finished','interrupted')),
  targets integer not null default 0,
  accepted integer not null default 0,
  failed integer not null default 0,
  expired integer not null default 0,
  created_at timestamptz not null default now()
);
-- One broadcast per five-minute bucket, including concurrent admin requests.
create unique index if not exists club_push_campaign_slot on public.club_push_campaigns(slot) where audience = 'all';
create index if not exists club_push_campaign_date on public.club_push_campaigns(created_at desc);
alter table public.club_push_config enable row level security;
alter table public.club_push_subscriptions enable row level security;
alter table public.club_push_campaigns enable row level security;
revoke all on public.club_push_config,public.club_push_subscriptions,public.club_push_campaigns from public,anon,authenticated;
grant select,insert,update,delete on public.club_push_config,public.club_push_subscriptions,public.club_push_campaigns to service_role;
commit;
