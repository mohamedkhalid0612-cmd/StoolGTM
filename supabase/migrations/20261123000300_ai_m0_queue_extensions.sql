-- M0: enable Supabase Queues (pgmq) and pg_cron for background jobs (PRD v2.2 §7.4).
-- Written by the coordinator in M0 for spike SP-03; owned by WS-AI from M1.
-- Queues themselves (research_jobs, draft_jobs) and cron schedules are created in M3 migrations.
create extension if not exists pgmq;
create extension if not exists pg_cron;
