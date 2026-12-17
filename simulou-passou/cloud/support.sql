begin;
create table simulou_passou_private.support_settings (
  id boolean primary key default true check(id),
  phone text check(phone is null or phone ~ '^55[1-9][0-9]{9,10}$'),
  welcome_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into simulou_passou_private.support_settings(id) values(true);
create table simulou_passou_private.whatsapp_welcome (
  order_id uuid primary key references simulou_passou_private.orders(id),
  status text not null default 'pending' check(status in ('pending','sending','sent','failed','uncertain','cancelled')),
  queued_at timestamptz not null default now(),
  next_at timestamptz not null default now(),
  sent_at timestamptz,
  claim_token uuid,
  attempts integer not null default 0,
  provider_id text,
  last_error text
);
alter table simulou_passou_private.support_settings enable row level security;
alter table simulou_passou_private.whatsapp_welcome enable row level security;
revoke all on simulou_passou_private.support_settings,simulou_passou_private.whatsapp_welcome from public,anon,authenticated;
grant select,insert,update on simulou_passou_private.support_settings,simulou_passou_private.whatsapp_welcome to service_role;

create function public.sp_support_public() returns jsonb
language sql security invoker set search_path='' as $$
  select jsonb_build_object('phone',phone) from simulou_passou_private.support_settings where id;
$$;
create function public.sp_support_admin(p_actor uuid,p_update boolean default false,p_phone text default null,p_enabled boolean default false) returns jsonb
language plpgsql security invoker set search_path='' as $$
begin
  if not exists(select 1 from simulou_passou_private.administrators where user_id=p_actor) then raise exception 'Administrator required' using errcode='42501'; end if;
  if p_update then
    if p_enabled and p_phone is null then raise exception 'Phone required' using errcode='22023'; end if;
    update simulou_passou_private.support_settings set phone=p_phone,welcome_enabled=p_enabled,updated_at=now() where id;
  end if;
  return jsonb_build_object('settings',(select to_jsonb(s)-'id' from simulou_passou_private.support_settings s where id),
    'messages',coalesce((select jsonb_agg(to_jsonb(q) order by q.queued_at desc) from (
      select order_id,status,queued_at,sent_at,attempts,last_error from simulou_passou_private.whatsapp_welcome order by queued_at desc limit 100
    )q),'[]'::jsonb));
end $$;
create function simulou_passou_private.queue_whatsapp_welcome() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if new.status='paid' and old.status is distinct from 'paid' and new.provider_mode='production' and new.offer in ('module','all')
    and exists(select 1 from simulou_passou_private.support_settings where id and welcome_enabled and phone is not null) then
    insert into simulou_passou_private.whatsapp_welcome(order_id) values(new.id) on conflict do nothing;
  end if;
  return new;
end $$;
create trigger sp_queue_whatsapp_welcome after update of status on simulou_passou_private.orders for each row execute function simulou_passou_private.queue_whatsapp_welcome();

create function public.sp_whatsapp_claim() returns jsonb
language sql security invoker set search_path='' as $$
  with ready as (
    select q.order_id from simulou_passou_private.whatsapp_welcome q join simulou_passou_private.orders o on o.id=q.order_id
    where q.status='pending' and q.next_at<=now() and q.attempts<5 and o.status='paid' and o.provider_mode='production'
      and q.queued_at>now()-interval '24 hours' and exists(select 1 from simulou_passou_private.support_settings where welcome_enabled)
    order by q.queued_at limit 3 for update of q skip locked
  ), claimed as (
    update simulou_passou_private.whatsapp_welcome q set status='sending',claim_token=gen_random_uuid(),attempts=attempts+1
    from ready where q.order_id=ready.order_id returning q.order_id,q.claim_token
  ) select coalesce(jsonb_agg(jsonb_build_object('id',o.id,'token',c.claim_token,'phone',o.buyer_phone,'name',o.buyer_name)),'[]'::jsonb)
    from claimed c join simulou_passou_private.orders o on o.id=c.order_id;
$$;
create function public.sp_whatsapp_finish(p_order uuid,p_claim uuid,p_status text,p_error text default null,p_provider text default null,p_retry_seconds integer default 300) returns void
language sql security invoker set search_path='' as $$
  update simulou_passou_private.whatsapp_welcome set
    status=case when p_status='retry' and attempts<5 then 'pending' when p_status='retry' then 'failed' else p_status end,
    next_at=now()+interval '1 second'*greatest(300,least(p_retry_seconds,86400)),sent_at=case when p_status='sent' then now() end,
    provider_id=left(p_provider,200),last_error=left(p_error,64),claim_token=null
    where order_id=p_order and claim_token=p_claim and status='sending';
$$;
revoke all on function public.sp_support_public(),public.sp_support_admin(uuid,boolean,text,boolean),public.sp_whatsapp_claim(),public.sp_whatsapp_finish(uuid,uuid,text,text,text,integer),simulou_passou_private.queue_whatsapp_welcome() from public,anon,authenticated;
grant execute on function public.sp_support_public(),public.sp_support_admin(uuid,boolean,text,boolean),public.sp_whatsapp_claim(),public.sp_whatsapp_finish(uuid,uuid,text,text,text,integer) to service_role;
commit;
