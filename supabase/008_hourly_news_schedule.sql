-- Update the existing job without changing its URL or Vault secret.
-- Run once in Supabase SQL Editor, Database mode.
do $$
declare existing_job bigint;
begin
  select jobid into existing_job from cron.job where jobname='system01-personal-news';
  if existing_job is null then
    raise exception 'Create the job first with supabase/005_news_schedule.sql.';
  end if;
  perform cron.alter_job(job_id:=existing_job,schedule:='0 * * * *',active:=true);
end; $$;
select jobname,schedule,active from cron.job where jobname='system01-personal-news';
