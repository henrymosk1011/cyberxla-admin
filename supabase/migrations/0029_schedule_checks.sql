-- The other two timers move to the database too.
--
-- Scan audit and Check UniFi status (both in the reports repo) were still
-- started by GitHub's own timers, which run hours late or skip a run: the
-- 5:23 AM UniFi check was landing in the afternoon or evening, and the audit
-- sweep ran about twice a day instead of four times. The report schedule from
-- 0028 now starts them as well:
--   * Scan audit: when an audit has sat queued for 5 minutes, and again every
--     10 minutes while one still waits (30 starts a day at most). The admin
--     panel starts a scan itself, so this only catches a missed start and the
--     rest of a batch too big for one run.
--   * Check UniFi status: once a day from 5:00 AM Pacific, while a client's
--     saved status is older than that (again after an hour, three a day at most).
-- A start GitHub refuses emails Henry the same way as the report runs.
-- GitHub's timers stay in both workflow files as a backup.

begin;

alter table reporting.schedule_events drop constraint schedule_events_kind_check;
alter table reporting.schedule_events add constraint schedule_events_kind_check
  check (kind in ('start_send', 'start_generate', 'start_audit', 'start_unifi', 'check',
                  'alert_late', 'alert_generate', 'alert_github', 'alert_token', 'alert_wait', 'alert_watchdog'));

-- The same function as 0028, with the two new starts.
create or replace function reporting.schedule_work(p_now timestamptz default now())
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

  -- Scan audit: an audit has sat queued for 5 minutes. The admin panel starts a
  -- scan itself, so this catches a start that was missed and the rest of a
  -- batch too big for one run. Again every 10 minutes while one waits, 30 a day at most.
  if exists (select 1 from public.audits a where a.scan_status = 'queued' and a.updated_at <= p_now - interval '5 minutes')
     and not exists (select 1 from reporting.schedule_events e where e.kind = 'start_audit' and e.at > p_now - interval '10 minutes')
     and (select count(*) from reporting.schedule_events e where e.kind = 'start_audit' and e.ref like v_ymd || '%') < 30 then
    v_start := array_append(v_start, 'audit');
  end if;

  -- Check UniFi status: once a day from 5:00 AM Pacific, while a client's saved
  -- status is older than that. Again after an hour, three times a day at most.
  if v_local::time >= time '05:00'
     and exists (select 1 from public.clients c
                 where c.reports_enabled and c.status <> 'former' and nullif(btrim(c.unifi_console), '') is not null
                   and not exists (select 1 from public.unifi_status u
                                   where u.client_id = c.id
                                     and u.checked_at >= ((v_local::date + time '05:00') at time zone 'America/Los_Angeles')))
     and not exists (select 1 from reporting.schedule_events e where e.kind = 'start_unifi' and e.at > p_now - interval '60 minutes')
     and (select count(*) from reporting.schedule_events e where e.kind = 'start_unifi' and e.ref like v_ymd || '%') < 3 then
    v_start := array_append(v_start, 'unifi');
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

revoke all on function reporting.schedule_work(timestamptz) from public, anon, authenticated;

commit;
