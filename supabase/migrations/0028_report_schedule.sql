-- Patch reports on time, and an email to Henry when they aren't.
--
-- The Sunday (Generate reports) and Monday (Send reports) runs used to be
-- started by GitHub's own timers. GitHub starts those hours late or skips
-- them, and nothing noticed: the failure emails only go out when a run starts
-- and then fails. A report set for 8:00 AM was leaving around noon.
--
-- Now the database keeps the time (pg_cron, like the quotes in 0020):
--   * reporting.tick runs every minute. When something is due it wakes the
--     report-cron Edge Function, which starts the workflow in the reports repo.
--   * Send: started the minute a scheduled report's send time passes, and
--     again every 10 minutes while one is still waiting.
--   * Generate: started on Sunday at the generate time (Pacific), and again
--     every 30 minutes (four times at most) while a client's report is missing.
--   * Alerts to Henry, once each: a report still waiting 15 minutes after its
--     send time; Sunday's reports still missing an hour after the generate
--     time; GitHub refusing a start; the GitHub token close to its end date.
--     report-cron sends them by starting the reports repo's Alert Henry
--     workflow, which emails Henry (only Henry) from the reports mailbox.
--   * Once a day at 7:00 AM Pacific report-cron checks that GitHub still
--     accepts the token, so a dead token is known before Monday's send.
--   * The watchdog. If GitHub refuses the token, report-cron can't start
--     Alert Henry either. So the reports repo's Watchdog workflow, on GitHub's
--     own timer, calls reporting.watchdog a few times a day and emails Henry
--     when the schedule stopped checking in, when one of its alerts couldn't
--     be delivered, or when a report is late and nobody was told. Each side
--     watches the other, so neither can fail without a word.
-- GitHub's timers stay in the Generate and Send workflow files as a backup.
--
-- report-cron logs in as quote_intake (the role the other Edge Functions use)
-- and can call only the three reporting.cron_* functions below. Each one
-- checks the key pg_cron keeps in Vault, so the key exists only in the database.

begin;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'report_cron_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'report_cron_key',
      'Sent by pg_cron to the report-cron Edge Function as x-cron-key; the function checks it with reporting.cron_plan.');
  end if;
end $$;

-- What the schedule has started and which alerts have gone out, so nothing is
-- started twice in a row and no alert repeats.
--   start_send, start_generate   ref: Pacific date and minute
--   check                        ref: Pacific date
--   alert_late                   ref: report id
--   alert_generate               ref: Pacific date
--   alert_github, alert_token    ref: chosen by report-cron
--   alert_wait                   ref: UTC minute; an alert couldn't be delivered, wait 10 minutes
--   alert_watchdog               ref: Pacific date; the watchdog told Henry that day
create table reporting.schedule_events (
  id    bigint generated always as identity primary key,
  kind  text not null check (kind in ('start_send', 'start_generate', 'check', 'alert_late', 'alert_generate', 'alert_github', 'alert_token', 'alert_wait', 'alert_watchdog')),
  ref   text not null check (char_length(ref) between 1 and 100),
  at    timestamptz not null default now(),
  unique (kind, ref)
);
create index schedule_events_at_idx on reporting.schedule_events (at);
alter table reporting.schedule_events enable row level security;
revoke all on reporting.schedule_events from public, anon, authenticated;

-- What needs doing right now: workflows to start, alerts to send, and whether
-- today's GitHub check is still to do. Reads only. p_now is there so a Sunday
-- or a late Monday can be tried out on any day: select reporting.schedule_work('2026-12-20 21:30+00');
create function reporting.schedule_work(p_now timestamptz default now())
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_local   timestamp := p_now at time zone 'America/Los_Angeles';
  v_ymd     text := to_char(v_local, 'YYYY-MM-DD');
  v_week    text := to_char(v_local, 'IYYY"-W"IW');
  -- Last month's report is made on the first Sunday of a month.
  v_month   text := case when extract(day from v_local) <= 7 then to_char(v_local - interval '1 month', 'YYYY-MM') end;
  v_gen     time;
  v_start   text[] := '{}';
  v_alerts  jsonb := '[]'::jsonb;
  v_missing jsonb;
begin
  select s.generate_time into v_gen from public.report_settings s where s.id = 1;

  -- Send: something is due and no run was started for it in the last 10 minutes.
  if reporting.due_count() > 0
     and not exists (select 1 from reporting.schedule_events e where e.kind = 'start_send' and e.at > p_now - interval '10 minutes') then
    v_start := array_append(v_start, 'send');
  end if;

  -- Generate: Sunday, past the generate time, and a client's report is missing.
  if extract(dow from v_local) = 0 and v_gen is not null and v_local::time >= v_gen then
    select coalesce(jsonb_agg(x.label order by x.label), '[]'::jsonb) into v_missing
    from (
      select coalesce(nullif(btrim(c.company), ''), c.contact_name) || ', ' || p.period as label
      from public.clients c
      cross join lateral (values ('weekly', v_week), ('monthly', v_month)) as p (period, key)
      where c.reports_enabled and c.status <> 'former' and p.key is not null
        and not exists (select 1 from public.reports r
                        where r.client_id = c.id and r.period = p.period and r.period_key = p.key and not r.is_test)
    ) x;
    if jsonb_array_length(v_missing) > 0 then
      if not exists (select 1 from reporting.schedule_events e where e.kind = 'start_generate' and e.at > p_now - interval '30 minutes')
         and (select count(*) from reporting.schedule_events e where e.kind = 'start_generate' and e.ref like v_ymd || '%') < 4 then
        v_start := array_append(v_start, 'generate');
      end if;
      if v_local >= v_local::date + v_gen + interval '60 minutes'
         and not exists (select 1 from reporting.schedule_events e where e.kind = 'alert_generate' and e.ref = v_ymd) then
        v_alerts := v_alerts || jsonb_build_object('kind', 'alert_generate', 'ref', v_ymd, 'missing', v_missing, 'generate_time', to_char(v_gen, 'HH24:MI'));
      end if;
    end if;
  end if;

  -- Late: still scheduled 15 minutes after the send time (the run never started
  -- or never claimed it). After 24 hours the schedule gives up, so the alert does too.
  v_alerts := v_alerts || coalesce((
    select jsonb_agg(jsonb_build_object(
             'kind', 'alert_late', 'ref', r.id::text,
             'client', (select coalesce(nullif(btrim(c.company), ''), c.contact_name) from public.clients c where c.id = r.client_id),
             'period', r.period, 'period_key', r.period_key, 'send_at', r.send_at) order by r.send_at, r.created_at)
    from public.reports r
    where r.status = 'scheduled' and not r.is_test
      and r.send_at <= p_now - interval '15 minutes' and r.send_at > p_now - interval '24 hours'
      and not exists (select 1 from reporting.schedule_events e where e.kind = 'alert_late' and e.ref = r.id::text)), '[]'::jsonb);

  -- An alert that couldn't be delivered waits 10 minutes before the next try.
  if exists (select 1 from reporting.schedule_events e where e.kind = 'alert_wait' and e.at > p_now - interval '10 minutes') then
    v_alerts := '[]'::jsonb;
  end if;

  return jsonb_build_object(
    'ymd', v_ymd,
    'start', to_jsonb(v_start),
    'alerts', v_alerts,
    'check', v_local::time >= time '07:00'
             and not exists (select 1 from reporting.schedule_events e where e.kind = 'check' and e.ref = v_ymd));
end;
$$;

create function reporting.cron_key_ok(p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_key is not null and p_key ~ '^[0-9a-f]{64}$'
     and exists (select 1 from vault.decrypted_secrets s where s.name = 'report_cron_key' and s.decrypted_secret = p_key);
$$;

-- For report-cron: the work to do now, or null for a wrong key. Starts and the
-- daily check are recorded here, before they happen, so a start that fails is
-- tried again after its wait and never every minute. Alerts are recorded by
-- cron_alerted once the email has gone, so one that fails to send is retried.
create function reporting.cron_plan(p_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  w       jsonb;
  v_local timestamp := now() at time zone 'America/Los_Angeles';
  v_job   text;
begin
  if not reporting.cron_key_ok(p_key) then
    return null;
  end if;
  w := reporting.schedule_work();
  for v_job in select jsonb_array_elements_text(w -> 'start') loop
    insert into reporting.schedule_events (kind, ref) values ('start_' || v_job, to_char(v_local, 'YYYY-MM-DD"T"HH24:MI'))
    on conflict (kind, ref) do nothing;
  end loop;
  if (w ->> 'check')::boolean then
    insert into reporting.schedule_events (kind, ref) values ('check', w ->> 'ymd') on conflict (kind, ref) do nothing;
  end if;
  delete from reporting.schedule_events where at < now() - interval '120 days';
  return w || jsonb_build_object('notify', 'henry@cyberx.la');
end;
$$;

-- For report-cron: has this alert gone out already? (GitHub refusals and the
-- token's end date, which only report-cron can see.)
create function reporting.cron_is_new(p_key text, p_kind text, p_ref text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select reporting.cron_key_ok(p_key) and p_kind in ('alert_github', 'alert_token')
     and not exists (select 1 from reporting.schedule_events e where e.kind = p_kind and e.ref = p_ref);
$$;

-- For report-cron: these alerts were handed to Alert Henry, [{ "kind": ..., "ref": ... }].
-- An alert_wait row instead means delivery failed: hold alerts for 10 minutes.
create function reporting.cron_alerted(p_key text, p_alerts jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  n integer;
begin
  if not reporting.cron_key_ok(p_key) or jsonb_typeof(p_alerts) <> 'array' then
    return 0;
  end if;
  insert into reporting.schedule_events (kind, ref)
  select a ->> 'kind', left(a ->> 'ref', 100)
  from jsonb_array_elements(p_alerts) a
  where a ->> 'kind' in ('alert_late', 'alert_generate', 'alert_github', 'alert_token', 'alert_wait') and coalesce(a ->> 'ref', '') <> ''
  on conflict (kind, ref) do nothing;
  get diagnostics n = row_count;
  return n;
end;
$$;

-- For the reports repo's Watchdog workflow (as report_writer): what is wrong
-- with the schedule that it couldn't report itself, or [] when all is well.
-- Anything it returns is emailed to Henry, so it answers at most once a
-- Pacific day.
--   quiet        no daily check in 36 hours: pg_cron or report-cron stopped
--   undelivered  report-cron had an alert in the last 24 hours and GitHub
--                refused it (most likely an expired token)
--   late         a report still scheduled 30 minutes after its send time that
--                no alert went out for
create function reporting.watchdog()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ymd   text := to_char(now() at time zone 'America/Los_Angeles', 'YYYY-MM-DD');
  v_check timestamptz;
  v_wait  timestamptz;
  v_late  jsonb;
  v       jsonb := '[]'::jsonb;
  n       integer;
begin
  select max(e.at) into v_check from reporting.schedule_events e where e.kind = 'check';
  select max(e.at) into v_wait from reporting.schedule_events e where e.kind = 'alert_wait' and e.at > now() - interval '24 hours';
  if v_check is null or v_check < now() - interval '36 hours' then
    v := v || jsonb_build_object('kind', 'quiet', 'since', v_check);
  end if;
  if v_wait is not null then
    v := v || jsonb_build_object('kind', 'undelivered', 'at', v_wait);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'client', (select coalesce(nullif(btrim(c.company), ''), c.contact_name) from public.clients c where c.id = r.client_id),
           'period', r.period, 'period_key', r.period_key, 'send_at', r.send_at) order by r.send_at, r.created_at), '[]'::jsonb)
    into v_late
  from public.reports r
  where r.status = 'scheduled' and not r.is_test
    and r.send_at <= now() - interval '30 minutes' and r.send_at > now() - interval '24 hours'
    and not exists (select 1 from reporting.schedule_events e where e.kind = 'alert_late' and e.ref = r.id::text);
  if jsonb_array_length(v_late) > 0 then
    v := v || jsonb_build_object('kind', 'late', 'reports', v_late);
  end if;
  if jsonb_array_length(v) = 0 then
    return v;
  end if;
  insert into reporting.schedule_events (kind, ref) values ('alert_watchdog', v_ymd) on conflict (kind, ref) do nothing;
  get diagnostics n = row_count;
  return case when n = 1 then v else '[]'::jsonb end;
end;
$$;

-- Every minute. Cheap when nothing is due: one read, no HTTP call.
create function reporting.tick()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  w     jsonb := reporting.schedule_work();
  v_key text;
begin
  if jsonb_array_length(w -> 'start') = 0 and jsonb_array_length(w -> 'alerts') = 0 and not (w ->> 'check')::boolean then
    return;
  end if;
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'report_cron_key';
  perform net.http_post(
    url := 'https://onpdkqzcgnoepwiqcgtv.supabase.co/functions/v1/report-cron',
    body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', v_key),
    timeout_milliseconds := 25000);
end;
$$;

revoke all on function
  reporting.schedule_work(timestamptz), reporting.cron_key_ok(text), reporting.cron_plan(text),
  reporting.cron_is_new(text, text, text), reporting.cron_alerted(text, jsonb), reporting.watchdog(), reporting.tick()
from public, anon, authenticated;

grant usage on schema reporting to quote_intake;
grant execute on function reporting.cron_plan(text), reporting.cron_is_new(text, text, text), reporting.cron_alerted(text, jsonb) to quote_intake;
grant execute on function reporting.watchdog() to report_writer;

-- cron.schedule with a name replaces a job of that name, so this can run again.
select cron.schedule('report-tick', '* * * * *', $job$select reporting.tick()$job$);

commit;
