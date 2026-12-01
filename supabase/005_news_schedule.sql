-- First add two secrets in Supabase Vault.
-- system01_app_url = https://system-01-topaz.vercel.app
-- system01_cron_secret = the CRON_SECRET value configured in Vercel.
-- Keep secret values in Vault rather than committing them to this file.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
do $$
begin
  if not exists(select 1 from vault.decrypted_secrets where name='system01_app_url')
    or not exists(select 1 from vault.decrypted_secrets where name='system01_cron_secret') then
    raise exception 'Add system01_app_url and system01_cron_secret in Supabase Vault first.';
  end if;
end; $$;
select cron.schedule('system01-personal-news','*/15 * * * *',
  $job$
    select net.http_get(
      url:=(select decrypted_secret from vault.decrypted_secrets where name='system01_app_url' limit 1)||'/api/cron',
      headers:=jsonb_build_object('Authorization','Bearer '||(select decrypted_secret from vault.decrypted_secrets where name='system01_cron_secret' limit 1)),
      timeout_milliseconds:=300000
    );
  $job$
);
