begin;
create index if not exists research_feed_article_date on public.research_feed_records((payload->>'published_at') desc) where kind='article';
create index if not exists research_user_article_date on public.research_user_records(owner_id,(payload->>'published_at') desc) where kind='article';
create table if not exists public.news_subscriptions (
  owner_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
  next_run_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
  ,check ((settings->>'daily_limit') in ('10','20','50','100'))
  ,check ((settings->>'enabled') in ('true','false'))
);
alter table public.news_subscriptions add column if not exists last_report jsonb;
create table if not exists public.news_telegram_links (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  chat_id bigint unique,
  code_hash text unique,
  expires_at timestamptz,
  connected_at timestamptz
);
create table if not exists public.news_deliveries (
  id text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  item_key text not null,
  article jsonb not null,
  status text not null default 'pending' check (status in ('pending','preparing','sending','sent','retry','failed','uncertain')),
  prepared jsonb,
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  lease_token uuid,
  lease_until timestamptz,
  message_id bigint,
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique(owner_id,item_key)
);
create index if not exists news_delivery_due on public.news_deliveries(status,next_attempt_at);
create index if not exists news_delivery_owner on public.news_deliveries(owner_id,created_at desc);
create table if not exists public.news_translations (
  id text primary key,
  prepared jsonb not null,
  created_at timestamptz not null default now()
);
create table if not exists public.news_runtime (
  id text primary key,
  report jsonb not null default '{}'::jsonb,
  cursor integer not null default 0,
  lease_token uuid,
  lease_until timestamptz
);
create table if not exists public.news_telegram_updates (
  id bigint primary key,
  processed_at timestamptz not null default now()
);
alter table public.news_subscriptions enable row level security;
alter table public.news_telegram_links enable row level security;
alter table public.news_deliveries enable row level security;
alter table public.news_translations enable row level security;
alter table public.news_runtime enable row level security;
alter table public.news_telegram_updates enable row level security;
revoke all on public.news_telegram_updates from anon,authenticated;
grant all on public.news_telegram_updates to service_role;
revoke all on public.news_subscriptions,public.news_telegram_links,public.news_deliveries,public.news_translations,public.news_runtime from anon,authenticated;
grant select,insert,update,delete on public.news_subscriptions to authenticated;
grant select on public.news_telegram_links,public.news_deliveries,public.news_runtime to authenticated;
grant all on public.news_subscriptions,public.news_telegram_links,public.news_deliveries,public.news_translations,public.news_runtime to service_role;
drop policy if exists news_subscription_owner on public.news_subscriptions;
create policy news_subscription_owner on public.news_subscriptions for all to authenticated
  using ((select auth.uid())=owner_id) with check ((select auth.uid())=owner_id);
drop policy if exists news_link_owner on public.news_telegram_links;
create policy news_link_owner on public.news_telegram_links for select to authenticated using ((select auth.uid())=owner_id);
drop policy if exists news_delivery_owner on public.news_deliveries;
create policy news_delivery_owner on public.news_deliveries for select to authenticated using ((select auth.uid())=owner_id);
drop policy if exists news_runtime_read on public.news_runtime;
create policy news_runtime_read on public.news_runtime for select to authenticated using (id='discovery');

create or replace function public.news_begin_link(new_code_hash text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'Login required'; end if;
  if length(new_code_hash)<>64 then raise exception 'Invalid link'; end if;
  insert into public.news_telegram_links(owner_id,code_hash,expires_at)
    values(auth.uid(),new_code_hash,now()+interval '10 minutes')
    on conflict(owner_id) do update set code_hash=excluded.code_hash,expires_at=excluded.expires_at;
  return true;
end; $$;
drop function if exists public.news_finish_link(text,bigint);
create or replace function public.news_finish_link(link_code_hash text,telegram_chat_id bigint,telegram_update_id bigint default null) returns uuid
language plpgsql security definer set search_path='' as $$
declare linked uuid;
begin
  if telegram_update_id is not null then
    insert into public.news_telegram_updates(id) values(telegram_update_id) on conflict do nothing;
    if not found then return null; end if;
  end if;
  update public.news_telegram_links set chat_id=telegram_chat_id,code_hash=null,expires_at=null,connected_at=now()
    where code_hash=link_code_hash and expires_at>now() returning owner_id into linked;
  return linked;
end; $$;
create or replace function public.news_stop_chat(telegram_chat_id bigint,telegram_update_id bigint) returns boolean
language plpgsql security definer set search_path='' as $$
declare linked uuid;
begin
  insert into public.news_telegram_updates(id) values(telegram_update_id) on conflict do nothing;
  if not found then return false; end if;
  update public.news_telegram_links set chat_id=null,code_hash=null where chat_id=telegram_chat_id returning owner_id into linked;
  update public.news_subscriptions set settings=jsonb_set(settings,'{enabled}','false') where owner_id=linked;
  return true;
end; $$;
create or replace function public.news_unlink() returns boolean
language plpgsql security definer set search_path='' as $$
begin
  delete from public.news_telegram_links where owner_id=auth.uid();
  update public.news_subscriptions set settings=jsonb_set(settings,'{enabled}','false') where owner_id=auth.uid();
  return true;
end; $$;

create or replace function public.news_acquire_cycle() returns uuid
language plpgsql security definer set search_path='' as $$
declare token uuid:=gen_random_uuid(); acquired uuid;
begin
  insert into public.news_runtime(id) values('cycle') on conflict do nothing;
  update public.news_runtime set lease_token=token,lease_until=now()+interval '280 seconds'
    where id='cycle' and (lease_until is null or lease_until<now()) returning lease_token into acquired;
  return acquired;
end; $$;
create or replace function public.news_claim_delivery(for_owner uuid default null) returns setof public.news_deliveries
language plpgsql security definer set search_path='' as $$
declare chosen text;
begin
  update public.news_deliveries set status='uncertain',error='Worker stopped after send started; verify in Telegram before retrying.'
    where status='sending' and lease_until<now();
  update public.news_deliveries set status=case when attempts>=3 then 'failed' else 'retry' end,next_attempt_at=now()
    where status='preparing' and lease_until<now();
  select d.id into chosen from public.news_deliveries d
    join public.news_subscriptions s on s.owner_id=d.owner_id
    join public.news_telegram_links t on t.owner_id=d.owner_id and t.chat_id is not null
    where d.status in ('pending','retry') and d.attempts<3 and d.next_attempt_at<=now()
      and (for_owner is null or d.owner_id=for_owner)
      and s.settings->>'enabled'='true'
      and not exists(select 1 from public.news_deliveries active where active.owner_id=d.owner_id and active.status in ('preparing','sending'))
      and (select count(*) from public.news_deliveries sent where sent.owner_id=d.owner_id and sent.status='sent' and sent.sent_at>now()-interval '24 hours')
        < least(100,greatest(1,coalesce((s.settings->>'daily_limit')::integer,20)))
    order by d.created_at for update of d,s skip locked limit 1;
  return query update public.news_deliveries set status='preparing',attempts=attempts+1,
    lease_token=gen_random_uuid(),lease_until=now()+interval '240 seconds'
    where id=chosen returning *;
end; $$;
create or replace function public.news_mark_sending(delivery_id text,token uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  update public.news_deliveries d set status='sending' where d.id=delivery_id and d.lease_token=token
    and d.status='preparing' and d.lease_until>now()
    and exists(select 1 from public.news_subscriptions s where s.owner_id=d.owner_id and s.settings->>'enabled'='true')
    and exists(select 1 from public.news_telegram_links t where t.owner_id=d.owner_id and t.chat_id is not null);
  return found;
end; $$;
create or replace function public.news_finish_delivery(delivery_id text,token uuid,result_status text,telegram_message_id bigint default null,failure text default null,retry_seconds integer default 300) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  if result_status not in ('sent','retry','failed','uncertain') then raise exception 'Invalid delivery status'; end if;
  update public.news_deliveries set status=result_status,message_id=telegram_message_id,error=left(failure,500),
    sent_at=case when result_status='sent' then now() else sent_at end,
    next_attempt_at=now()+make_interval(secs=>greatest(30,least(retry_seconds,86400))),lease_until=null
    where id=delivery_id and lease_token=token and status in ('preparing','sending')
      and (result_status<>'sent' or status='sending');
  return found;
end; $$;
revoke all on function public.news_begin_link(text),public.news_finish_link(text,bigint,bigint),public.news_stop_chat(bigint,bigint),public.news_unlink(),public.news_acquire_cycle(),public.news_claim_delivery(uuid),public.news_mark_sending(text,uuid),public.news_finish_delivery(text,uuid,text,bigint,text,integer) from public,anon,authenticated;
grant execute on function public.news_begin_link(text),public.news_unlink() to authenticated;
grant execute on function public.news_finish_link(text,bigint,bigint),public.news_stop_chat(bigint,bigint),public.news_acquire_cycle(),public.news_claim_delivery(uuid),public.news_mark_sending(text,uuid),public.news_finish_delivery(text,uuid,text,bigint,text,integer) to service_role;
commit;
