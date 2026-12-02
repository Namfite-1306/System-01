begin;
create table if not exists public.news_bot_requests (
  id bigint primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  settings jsonb not null,
  status text not null default 'pending' check(status in ('pending','running','done','failed')),
  created_at timestamptz not null default now(),
  lease_until timestamptz,
  finished_at timestamptz,
  result jsonb,
  error text
);
create unique index if not exists news_bot_one_active on public.news_bot_requests(owner_id) where status in ('pending','running');
create index if not exists news_bot_due on public.news_bot_requests(status,created_at);
alter table public.news_bot_requests enable row level security;
revoke all on public.news_bot_requests from anon,authenticated;
grant all on public.news_bot_requests to service_role;

create or replace function public.news_accept_bot_update(telegram_update_id bigint) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  insert into public.news_telegram_updates(id) values(telegram_update_id) on conflict do nothing;
  return found;
end; $$;
create or replace function public.news_queue_bot_request(telegram_update_id bigint,for_owner uuid,requested_settings jsonb) returns text
language plpgsql security definer set search_path='' as $$
begin
  if not public.news_accept_bot_update(telegram_update_id) then return 'duplicate'; end if;
  perform 1 from public.news_subscriptions where owner_id=for_owner for update;
  update public.news_bot_requests set status='failed',error='Request worker stopped; queued deliveries remain available.' where owner_id=for_owner and status='running' and lease_until<now();
  if exists(select 1 from public.news_bot_requests where owner_id=for_owner and (status in ('pending','running') or created_at>now()-interval '30 seconds')) then return 'busy'; end if;
  insert into public.news_bot_requests(id,owner_id,settings) values(telegram_update_id,for_owner,requested_settings);
  return 'queued';
end; $$;
create or replace function public.news_claim_bot_request(for_owner uuid default null) returns setof public.news_bot_requests
language plpgsql security definer set search_path='' as $$
declare chosen bigint;
begin
  update public.news_bot_requests set status='failed',error='Request worker stopped; queued deliveries remain available.' where status='running' and lease_until<now();
  select id into chosen from public.news_bot_requests where status='pending' and (for_owner is null or owner_id=for_owner) order by created_at for update skip locked limit 1;
  return query update public.news_bot_requests set status='running',lease_until=now()+interval '280 seconds' where id=chosen returning *;
end; $$;
revoke all on function public.news_accept_bot_update(bigint),public.news_queue_bot_request(bigint,uuid,jsonb),public.news_claim_bot_request(uuid) from public,anon,authenticated;
grant execute on function public.news_accept_bot_update(bigint),public.news_queue_bot_request(bigint,uuid,jsonb),public.news_claim_bot_request(uuid) to service_role;

-- Keep manual requests working while automatic delivery is paused.
drop function if exists public.news_claim_delivery(uuid);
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
    order by d.created_at for update of d,s skip locked limit 1;
  return query update public.news_deliveries set status='preparing',attempts=attempts+1,lease_token=gen_random_uuid(),lease_until=now()+interval '240 seconds' where id=chosen returning *;
end; $$;
create or replace function public.news_mark_sending(delivery_id text,token uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  update public.news_deliveries d set status='sending' where d.id=delivery_id and d.lease_token=token and d.status='preparing' and d.lease_until>now()
    and exists(select 1 from public.news_subscriptions s where s.owner_id=d.owner_id and (s.settings->>'enabled'='true' or d.article->>'delivery_manual'='true'))
    and exists(select 1 from public.news_telegram_links t where t.owner_id=d.owner_id and t.chat_id is not null);
  return found;
end; $$;
revoke all on function public.news_claim_delivery(uuid,text),public.news_mark_sending(text,uuid) from public,anon,authenticated;
grant execute on function public.news_claim_delivery(uuid,text),public.news_mark_sending(text,uuid) to service_role;
notify pgrst, 'reload schema';
commit;
