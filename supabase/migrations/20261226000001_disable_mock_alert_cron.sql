-- H1: Remove production cron execution of mock alert processor.
-- Real delivery/retention jobs (sheild-location-retention, sheild-missed-journeys)
-- are intentionally left untouched.

DO $$
DECLARE
  v_job RECORD;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron')
     AND to_regclass('cron.job') IS NOT NULL THEN
    FOR v_job IN
      SELECT jobid
      FROM cron.job
      WHERE jobname = 'sheild-mock-alerts'
         OR command ILIKE '%process_mock_alert_deliveries%'
    LOOP
      PERFORM cron.unschedule(v_job.jobid);
    END LOOP;
  END IF;
END $$;

-- Keep process_mock_alert_deliveries only behind an explicit non-production opt-in
-- that defaults OFF (unset => disabled, production/staging => disabled).
CREATE OR REPLACE FUNCTION public.process_mock_alert_deliveries(p_limit INTEGER DEFAULT 100)
RETURNS BIGINT LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_env TEXT := lower(trim(COALESCE(current_setting('app.environment', true), '')));
  v_allow_mock TEXT := lower(trim(COALESCE(current_setting('app.allow_mock_alert_deliveries', true), '')));
  processed_count BIGINT;
  journey_processed_count BIGINT;
BEGIN
  IF v_allow_mock IS DISTINCT FROM 'true'
     OR v_env NOT IN ('development', 'dev', 'local', 'test') THEN
    RAISE EXCEPTION 'MOCK_ALERT_PROCESSOR_DISABLED: process_mock_alert_deliveries is disabled by default and disallowed in production'
      USING ERRCODE = '42501';
  END IF;

  WITH due AS (
    SELECT id FROM public.alert_deliveries
     WHERE state IN ('queued', 'provider_failed')
       AND (next_attempt_at IS NULL OR next_attempt_at <= now())
       AND attempt_count < 5
     ORDER BY stage, created_at
     FOR UPDATE SKIP LOCKED
     LIMIT GREATEST(1, LEAST(p_limit, 500))
  )
  UPDATE public.alert_deliveries d
     SET state = 'provider_accepted', attempt_count = d.attempt_count + 1,
         next_attempt_at = NULL, provider_ref = 'mock:' || d.id::text, updated_at = now()
    FROM due WHERE d.id = due.id;
  GET DIAGNOSTICS processed_count = ROW_COUNT;

  WITH due AS (
    SELECT id FROM public.journey_alerts
     WHERE state IN ('queued', 'provider_failed')
       AND (next_attempt_at IS NULL OR next_attempt_at <= now())
       AND attempt_count < 5
     ORDER BY created_at
     FOR UPDATE SKIP LOCKED
     LIMIT GREATEST(1, LEAST(p_limit, 500))
  )
  UPDATE public.journey_alerts j
     SET state = 'provider_accepted', attempt_count = j.attempt_count + 1,
         next_attempt_at = NULL
    FROM due WHERE j.id = due.id;
  GET DIAGNOSTICS journey_processed_count = ROW_COUNT;

  RETURN processed_count + journey_processed_count;
END; $$;

REVOKE ALL ON FUNCTION public.process_mock_alert_deliveries(INTEGER) FROM PUBLIC, anon, authenticated, service_role;
