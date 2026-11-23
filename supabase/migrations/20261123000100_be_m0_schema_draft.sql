-- M0 schema draft (PRD v2.2 §7.8 data model). Written by the coordinator in M0; owned by WS-BE from M1.
-- Row-Level Security is ENABLED on every table with NO policies yet: deny-by-default.
-- WS-SEC adds policies in *_sec_* migrations (M1+). Never disable RLS to "make it work".
-- Status/label values mirror lib/contracts/status.ts; keep both in sync.

create extension if not exists pgcrypto;

-- ---------- Organizations and members ----------
create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 200),
  status text not null default 'active' check (status in ('active', 'cancelling', 'deleted')),
  caps jsonb not null default '{"rows_per_import":1000,"active_companies":5000,"research_runs_per_month":500,"pages_per_company":10,"drafts_per_month":200}'::jsonb,
  send_after_approval boolean not null default false, -- P1, founder switch F1; must stay false
  cancel_requested_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.memberships (
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  roles text[] not null check (array_length(roles, 1) >= 1 and roles <@ array['admin','researcher','reviewer']::text[]),
  status text not null default 'active' check (status in ('active', 'invited', 'removed')),
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);
-- FR-ORG-1: a user belongs to exactly one organization
create unique index memberships_one_org_per_user on public.memberships (user_id) where status <> 'removed';

-- ---------- ICP ----------
create table public.icp_versions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  version integer not null check (version >= 1),
  criteria jsonb not null,
  freshness_months integer not null default 12 check (freshness_months >= 1),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  unique (org_id, version)
);

-- ---------- Imports and companies ----------
create table public.import_jobs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  file_name text,
  attested_by uuid not null references auth.users(id),
  attested_at timestamptz not null,
  counts jsonb not null default '{}'::jsonb,
  status text not null default 'processing' check (status in ('processing', 'completed', 'failed')),
  created_at timestamptz not null default now()
);

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  domain_normalized text not null,
  company_number text,
  country char(2) not null,
  employees integer check (employees is null or employees >= 0),
  source_of_record text not null,
  collected_on date not null,
  status text not null default 'IMPORTED' check (status in (
    'IMPORTED','QUEUED','RESEARCHING','RESEARCHED','NO_EVIDENCE','RESTRICTED','UNREACHABLE',
    'NEEDS_RESOLUTION','ON_HOLD','SUPPRESSED','BLOCKED_EXISTING_CLIENT','DUPLICATE','CANCELLED','FAILED','CAP_REACHED')),
  hold_reason text check (hold_reason is null or hold_reason in ('PERSONAL_DATA_RISK','REGION_RULES_UNKNOWN','MANUAL')),
  icp_version integer,
  possible_duplicate_of uuid references public.companies(id),
  notes text, -- DATA, never instructions (FR-IMP-7)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, domain_normalized) -- FR-DUP-1
);
create unique index companies_org_company_number on public.companies (org_id, company_number) where company_number is not null; -- FR-DUP-3

create table public.import_rows (
  import_id uuid not null references public.import_jobs(id) on delete cascade,
  org_id uuid not null references public.organizations(id) on delete cascade,
  row_number integer not null,
  result text not null check (result in ('ACCEPTED','REJECTED_INVALID','DUPLICATE','SUPPRESSED','BLOCKED_EXISTING_CLIENT','ON_HOLD')),
  reason text,
  company_id uuid references public.companies(id) on delete set null,
  primary key (import_id, row_number)
);

-- Email format CHECK uses the canonical pattern from lib/contracts/email.ts (P-09).
create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  role text,
  email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  email_status text not null default 'UNCHECKED' check (email_status in ('UNCHECKED','INVALID_SYNTAX','FREEMAIL','DOMAIN_MISMATCH')),
  created_at timestamptz not null default now()
);

create table public.freemail_domains (
  domain text primary key check (domain = lower(domain))
);

-- ---------- Blocking lists and holds ----------
create table public.suppression_entries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  type text not null check (type in ('domain', 'email')),
  value text not null check (value = lower(value)),
  reason text,
  added_by uuid references auth.users(id),
  added_at timestamptz not null default now(),
  unique (org_id, type, value)
);

create table public.client_entries (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  domain text not null check (domain = lower(domain)),
  added_at timestamptz not null default now(),
  unique (org_id, domain)
);

create table public.holds (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  reason text not null check (reason in ('PERSONAL_DATA_RISK','REGION_RULES_UNKNOWN','MANUAL')),
  note text,
  placed_by uuid references auth.users(id),
  placed_at timestamptz not null default now(),
  released_by uuid references auth.users(id),
  released_at timestamptz
);

-- ---------- Research, findings, scores ----------
create table public.research_runs (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  status text not null default 'QUEUED' check (status in ('QUEUED','RESEARCHING','RESEARCHED','NO_EVIDENCE','RESTRICTED','UNREACHABLE','NEEDS_RESOLUTION','CANCELLED','FAILED')),
  pages_fetched integer not null default 0 check (pages_fetched between 0 and 10),
  attempts integer not null default 0 check (attempts between 0 and 3),
  cancel_requested boolean not null default false,
  started_at timestamptz,
  ended_at timestamptz,
  created_at timestamptz not null default now()
);
-- FR-DUP-5: one active run per company
create unique index research_runs_one_active on public.research_runs (company_id) where status in ('QUEUED', 'RESEARCHING');

create table public.run_log_entries (
  id bigint generated always as identity primary key,
  org_id uuid not null references public.organizations(id) on delete cascade,
  run_id uuid not null references public.research_runs(id) on delete cascade,
  at timestamptz not null default now(),
  event text not null,
  url text,
  http_status integer,
  robots_decision text check (robots_decision is null or robots_decision in ('allowed', 'disallowed', 'unavailable')),
  details jsonb not null default '{}'::jsonb -- never full page text or secrets (FR-LOG-5)
);

create table public.findings (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  run_id uuid references public.research_runs(id) on delete set null,
  claim text not null,
  field text,
  label text not null check (label in ('USER_SUPPLIED','VERIFIED_SOURCE','REGISTRY','AI_HYPOTHESIS','CONFLICTING','STALE')),
  source_url text,
  retrieved_at timestamptz,
  published_on date,
  snippet text check (snippet is null or length(snippet) <= 300), -- FR-RES-6
  signal_type text check (signal_type is null or signal_type in ('expansion','hiring','funding','website','other')),
  created_at timestamptz not null default now(),
  -- FR-PRV-2: verified findings carry URL, time and snippet
  constraint verified_has_provenance check (label <> 'VERIFIED_SOURCE' or (source_url is not null and retrieved_at is not null and snippet is not null))
);

create table public.scores (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  icp_version integer not null,
  criteria jsonb not null,
  summary jsonb not null,
  created_at timestamptz not null default now()
);

-- ---------- Drafts ----------
create table public.drafts (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  version integer not null check (version >= 1),
  subject text,
  segments jsonb not null,
  validator_result jsonb,
  state text not null default 'GENERATING' check (state in ('GENERATING','VALIDATING','REGENERATING','DRAFT_READY','EDITED','APPROVED','REJECTED','REVOKED','VOIDED','EXPORTED','SENT','NEEDS_RESOLUTION')),
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  consent_confirmed_by uuid references auth.users(id), -- FR-APR-5 (DE)
  rejection_reason text,
  created_at timestamptz not null default now(),
  unique (company_id, version)
);

-- ---------- Audit and usage ----------
create table public.audit_events (
  id bigint generated always as identity primary key,
  org_id uuid references public.organizations(id) on delete set null,
  actor uuid references auth.users(id) on delete set null,
  action text not null,
  target_type text,
  target_id text,
  at timestamptz not null default now(),
  details jsonb not null default '{}'::jsonb
);
-- Insert-only grants are applied by WS-SEC (FR-LOG-1).

create table public.usage_counters (
  org_id uuid not null references public.organizations(id) on delete cascade,
  period date not null,
  metric text not null check (metric in ('research_runs', 'drafts', 'import_rows')),
  used integer not null default 0 check (used >= 0),
  primary key (org_id, period, metric)
);

-- ---------- Deny-by-default ----------
alter table public.organizations enable row level security;
alter table public.memberships enable row level security;
alter table public.icp_versions enable row level security;
alter table public.import_jobs enable row level security;
alter table public.companies enable row level security;
alter table public.import_rows enable row level security;
alter table public.contacts enable row level security;
alter table public.freemail_domains enable row level security;
alter table public.suppression_entries enable row level security;
alter table public.client_entries enable row level security;
alter table public.holds enable row level security;
alter table public.research_runs enable row level security;
alter table public.run_log_entries enable row level security;
alter table public.findings enable row level security;
alter table public.scores enable row level security;
alter table public.drafts enable row level security;
alter table public.audit_events enable row level security;
alter table public.usage_counters enable row level security;
