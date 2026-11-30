-- Failures to check: what was done about each failure on a report (the "N
-- failures to check" on the Reports list), from the report's Internal tab.
--
-- failure_notes maps a failure's key (the computer and the failure's text, as
-- in data.failures; see dashboard/src/lib/failures.ts) to what you decided:
--   { "status": "fixed" | "ok", "note": "Reran it by hand.", "at": "2026-11-30T23:10:00Z" }
-- "fixed" shows as Fixed, "ok" as Not a problem. A failure with no entry is
-- still open. This is internal only: it never reaches the client's PDF or
-- email, so it can change at any time, even after the report is sent (the
-- guard trigger only locks what the client gets).

create function public.failure_notes_ok(n jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(n) = 'object'
    and pg_column_size(n) <= 200000
    and (select count(*) from jsonb_object_keys(n)) <= 300
    and not exists (
      select 1 from jsonb_each(n) e
      where char_length(e.key) not between 1 and 1000
         or jsonb_typeof(e.value) <> 'object'
         or coalesce(e.value ->> 'status', '') not in ('fixed', 'ok')
         or (e.value ? 'note' and (jsonb_typeof(e.value -> 'note') <> 'string' or char_length(e.value ->> 'note') > 2000))
         or (e.value ? 'at' and (jsonb_typeof(e.value -> 'at') <> 'string' or char_length(e.value ->> 'at') > 40))
    );
$$;
revoke all on function public.failure_notes_ok(jsonb) from public, anon;
grant execute on function public.failure_notes_ok(jsonb) to authenticated;

alter table public.reports
  add column failure_notes jsonb not null default '{}' check (public.failure_notes_ok(failure_notes));

-- The admin (allowlisted, MFA, through the reports_admin policy) may change it.
grant update (failure_notes) on public.reports to authenticated;
