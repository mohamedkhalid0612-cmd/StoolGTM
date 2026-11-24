-- M2 data intake support (WS-BE). Additive only; RLS policies and grants for these tables belong to the `sec` migrations.
-- Contracts: lib/contracts/company.ts (ImportRow.flags), PRD v2.2 FR-REC-3 (free-mail), FR-SUP-4 (holds).

-- Extra facts shown next to an import row (POSSIBLE_DUPLICATE, DOMAIN_MISMATCH, EMAIL_INVALID_SYNTAX, EMAIL_FREEMAIL, SOLE_TRADER_NOTE).
alter table public.import_rows add column if not exists flags text[] not null default '{}';

-- The status a company had before a hold, so releasing the hold restores it.
alter table public.holds add column if not exists prior_status text;

-- One OPEN hold per company (FR-SUP-4); released holds stay as history.
create unique index if not exists holds_one_open_per_company on public.holds (company_id) where released_at is null;

-- Company list filter by status, newest first.
create index if not exists companies_org_status_created on public.companies (org_id, status, created_at desc);

-- Free-mail domains (FR-REC-3: a free-mail contact puts the company on hold). Lower-case, reference data, no org_id.
-- `freemail.example` is the synthetic domain used by the S13 test row (PRD 13.12); it can never be a real address.
insert into public.freemail_domains (domain) values
  ('gmail.com'), ('googlemail.com'), ('yahoo.com'), ('yahoo.co.uk'), ('yahoo.de'), ('yahoo.fr'), ('ymail.com'),
  ('outlook.com'), ('outlook.de'), ('hotmail.com'), ('hotmail.co.uk'), ('hotmail.de'), ('hotmail.fr'), ('live.com'), ('live.co.uk'), ('msn.com'),
  ('icloud.com'), ('me.com'), ('mac.com'), ('aol.com'), ('aol.co.uk'),
  ('proton.me'), ('protonmail.com'), ('pm.me'), ('tutanota.com'), ('tuta.com'), ('fastmail.com'), ('zoho.com'),
  ('gmx.com'), ('gmx.de'), ('gmx.net'), ('gmx.co.uk'), ('web.de'), ('t-online.de'), ('freenet.de'), ('mail.com'), ('mail.ru'), ('yandex.com'), ('yandex.ru'),
  ('btinternet.com'), ('btopenworld.com'), ('sky.com'), ('virginmedia.com'), ('talktalk.net'), ('ntlworld.com'), ('blueyonder.co.uk'), ('orange.fr'), ('free.fr'), ('wanadoo.fr'),
  ('freemail.example')
on conflict (domain) do nothing;
