-- CR-018 phase F2 (WS-BE-1): the Autopilot settings get the switches of the people search, the reply read and the answers, and the booking link; the day counters accept the new numbers. Contract:
-- lib/contracts/autopilot.ts (AutopilotSettingsInput, AutopilotSettingsView, AutopilotDayNumbers) and lib/contracts/meetings.ts (BOOKING_LINK_MAX_CHARS, normalizeBookingLink). Design:
-- project-docs/cr018-kickoff.md "F2 to F4 design addendum".
-- NOT APPLIED: the coordinator applies it only after the owner's separate yes (dry run first). It sorts after 20261217022000_be_cr018_claim_find_reply.sql. It only ADDS: four columns on
-- `autopilot_settings` (every switch off by default, no link), and it replaces ONE constraint of `autopilot_counters` (the list of metrics) by a longer one.
--
--   autopilot_settings.find_contacts   : the people step may queue a people search for researched companies without a contact. Off by default.
--   autopilot_settings.read_replies    : the reply step may queue a conversation read and classify what was read. Off by default.
--   autopilot_settings.answer_replies  : the answer step may write an answer to a reply. Off by default; needs read_replies (autopilot_settings_answer_needs_read_chk: a switch that answers what is never read is refused).
--   autopilot_settings.booking_link    : the Admin's own booking page (https only, host name with a dot, no address, no user name, no port, no fragment, no space, at most 300 characters, the same shape as
--                                        normalizeBookingLink). Null while none is saved. The server normalizes first and answers 422 for a link that does not normalize; the check is the second line.
--   autopilot_counters_metric_chk      : the thirteen numbers of AutopilotDayNumbers (it was seven): searches_queued, contacts_found, replies_read, answers_written, handed_over and meetings_booked are new.
--
-- NOT checked here (code only, lib/server/autopilot-settings-service.ts): the role of the caller (Admin writes); that answering needs a saved link (422 with a plain sentence); that no link text enters an
-- audit row (the audit lists the NAMES of the fields that changed). The booking link is the Admin's own public page, not personal data of a prospect.
-- ASSUMPTIONS (coordinator, please check): public.autopilot_settings and public.autopilot_counters exist as in 20261216030000_be_cr018_autopilot.sql; the take function public.autopilot_take accepts any metric
-- the table accepts. Idempotent: add column if not exists, drop constraint if exists.

alter table public.autopilot_settings add column if not exists find_contacts boolean not null default false;
alter table public.autopilot_settings add column if not exists read_replies boolean not null default false;
alter table public.autopilot_settings add column if not exists answer_replies boolean not null default false;
alter table public.autopilot_settings add column if not exists booking_link text null;

alter table public.autopilot_settings drop constraint if exists autopilot_settings_answer_needs_read_chk;
alter table public.autopilot_settings add constraint autopilot_settings_answer_needs_read_chk check (not answer_replies or read_replies);

-- BOOKING_LINK_MAX_CHARS is 300. The shape: https, a host name made of letters, digits and hyphens with at least one dot, an optional path and query without space, control character or fragment.
-- An address (four numbers) is refused on its own line.
alter table public.autopilot_settings drop constraint if exists autopilot_settings_booking_link_chk;
alter table public.autopilot_settings add constraint autopilot_settings_booking_link_chk check (
  booking_link is null
  or (
    char_length(booking_link) <= 300
    and booking_link ~ '^https://[a-z0-9-]+(\.[a-z0-9-]+)+(/[^[:space:][:cntrl:]#]*)?$'
    and booking_link !~ '^https://[0-9]{1,3}(\.[0-9]{1,3}){3}(/|$)'
  )
);

-- AutopilotDayNumbers in the contract.
alter table public.autopilot_counters drop constraint if exists autopilot_counters_metric_chk;
alter table public.autopilot_counters add constraint autopilot_counters_metric_chk check (
  metric in ('discovery_runs', 'companies_started', 'drafts_written', 'released', 'held', 'queued', 'follow_ups_requested', 'searches_queued', 'contacts_found', 'replies_read', 'answers_written', 'handed_over', 'meetings_booked')
);
