-- Requires migrations 003, 004 and 006. No existing account data is replaced.
begin;
create index if not exists news_owner_last_sent on public.news_deliveries(owner_id,sent_at desc) where status='sent';
create index if not exists news_subscription_due on public.news_subscriptions(next_run_at,owner_id);
create or replace function public.news_claim_delivery(for_owner uuid default null,for_request text default null) returns setof public.news_deliveries
language plpgsql security definer set search_path='' as $$
declare chosen text;
begin
  update public.news_deliveries set status='uncertain',error='Worker stopped after send started; verify in Telegram before retrying.' where status='sending' and lease_until<now();
  update public.news_deliveries set status=case when attempts>=3 then 'failed' else 'retry' end,next_attempt_at=now() where status='preparing' and lease_until<now();
  select d.id into chosen from public.news_deliveries d
    join public.news_subscriptions s on s.owner_id=d.owner_id
    join public.news_telegram_links t on t.owner_id=d.owner_id and t.chat_id is not null
    where d.status in ('pending','retry') and d.attempts<3 and d.next_attempt_at<=now()
      and (for_owner is null or d.owner_id=for_owner)
      and (for_request is null or d.article->>'delivery_request_id'=for_request)
      and (s.settings->>'enabled'='true' or d.article->>'delivery_manual'='true')
      and not exists(select 1 from public.news_deliveries active where active.owner_id=d.owner_id and active.status in ('preparing','sending'))
      and (select count(*) from public.news_deliveries sent where sent.owner_id=d.owner_id and sent.status='sent' and sent.sent_at>now()-interval '24 hours')
        < least(100,greatest(1,coalesce((s.settings->>'daily_limit')::integer,20)))
    order by (select max(sent_at) from public.news_deliveries prior where prior.owner_id=d.owner_id and prior.status='sent') asc nulls first,d.created_at,d.id
    for update of d,s skip locked limit 1;
  return query update public.news_deliveries set status='preparing',attempts=attempts+1,lease_token=gen_random_uuid(),lease_until=now()+interval '240 seconds' where id=chosen returning *;
end; $$;
revoke all on function public.news_claim_delivery(uuid,text) from public,anon,authenticated;
grant execute on function public.news_claim_delivery(uuid,text) to service_role;
commit;
