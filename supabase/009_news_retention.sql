begin;

create index if not exists news_delivery_final_retention
  on public.news_deliveries(created_at) where status in ('sent','failed','uncertain');
create index if not exists news_update_retention on public.news_telegram_updates(processed_at);
create index if not exists news_bot_final_retention
  on public.news_bot_requests(created_at) where status in ('done','failed');

create or replace function public.news_cleanup() returns bigint
language plpgsql security definer set search_path = '' as $$
declare removed bigint := 0; affected bigint;
begin
  delete from public.news_deliveries
    where created_at < now() - interval '30 days' and status in ('sent','failed','uncertain');
  get diagnostics affected = row_count;
  removed := removed + affected;
  delete from public.news_telegram_updates where processed_at < now() - interval '7 days';
  get diagnostics affected = row_count;
  removed := removed + affected;
  delete from public.news_bot_requests
    where created_at < now() - interval '30 days' and status in ('done','failed');
  get diagnostics affected = row_count;
  return removed + affected;
end;
$$;
revoke all on function public.news_cleanup() from public, anon, authenticated;
grant execute on function public.news_cleanup() to service_role;

-- Requires pg_cron installed by 005. A named schedule updates the existing job.
select cron.schedule('system01-news-retention', '15 20 * * *', 'select public.news_cleanup();');

commit;
