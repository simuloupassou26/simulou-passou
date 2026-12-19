-- First-party, privacy-minimized funnel analytics for Simulou Passou.
-- Browser events are diagnostic. Revenue events are emitted by the order trigger.

-- Aggregate external snapshots never become browser sessions or heatmap events.
create table if not exists simulou_passou_private.analytics_external_reports (
  provider text not null check(provider='meta'),
  dataset_id text not null check(dataset_id ~ '^[0-9]{5,32}$'),
  dataset_name text not null check(length(dataset_name) between 1 and 160),
  integration text not null default 'browser' check(integration in ('browser','server','mixed')),
  period_from date not null,
  period_to date not null,
  observed_at timestamptz not null default now(),
  page_views integer not null check(page_views>=0),
  view_content integer not null check(view_content>=0),
  initiate_checkout integer not null check(initiate_checkout>=0),
  add_to_cart integer not null check(add_to_cart>=0),
  add_payment_info integer not null check(add_payment_info>=0),
  purchases integer not null check(purchases>=0),
  primary key(provider,dataset_id,period_from,period_to),
  check(period_to>=period_from and period_to-period_from<=370)
);
alter table simulou_passou_private.analytics_external_reports enable row level security;
revoke all on simulou_passou_private.analytics_external_reports from public,anon,authenticated;
grant select on simulou_passou_private.analytics_external_reports to service_role;

create table if not exists simulou_passou_private.analytics_meta_sync (
  dataset_id text primary key check(dataset_id ~ '^[0-9]{5,32}$'),
  dataset_name text not null,
  enabled boolean not null default false,
  status text not null default 'waiting' check(status in ('waiting','running','ready','error')),
  last_attempt_at timestamptz,last_success_at timestamptz,
  next_attempt_at timestamptz not null default now(),
  error_code text,claim_token uuid,lease_until timestamptz
);
create table if not exists simulou_passou_private.analytics_meta_daily (
  dataset_id text not null references simulou_passou_private.analytics_meta_sync(dataset_id),
  day date not null,coverage_from timestamptz not null,coverage_to timestamptz not null,
  observed_at timestamptz not null default now(),
  page_views integer not null check(page_views>=0),view_content integer not null check(view_content>=0),
  initiate_checkout integer not null check(initiate_checkout>=0),add_to_cart integer not null check(add_to_cart>=0),
  add_payment_info integer not null check(add_payment_info>=0),purchases integer not null check(purchases>=0),
  primary key(dataset_id,day),check(coverage_to>coverage_from)
);
alter table simulou_passou_private.analytics_meta_sync enable row level security;
alter table simulou_passou_private.analytics_meta_daily enable row level security;
revoke all on simulou_passou_private.analytics_meta_sync,simulou_passou_private.analytics_meta_daily from public,anon,authenticated;
grant select,insert,update on simulou_passou_private.analytics_meta_sync,simulou_passou_private.analytics_meta_daily to service_role;
insert into simulou_passou_private.analytics_meta_sync(dataset_id,dataset_name)
values('1922189732103836','simuloupassou') on conflict(dataset_id) do nothing;

create or replace function public.sp_meta_sync_claim(p_dataset text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare item simulou_passou_private.analytics_meta_sync%rowtype;
begin
  update simulou_passou_private.analytics_meta_sync
  set claim_token=gen_random_uuid(),lease_until=now()+interval '3 minutes',last_attempt_at=now(),status='running'
  where dataset_id=p_dataset and enabled and next_attempt_at<=now() and (lease_until is null or lease_until<now())
  returning * into item;
  if not found then return null;end if;
  return jsonb_build_object('token',item.claim_token);
end;
$$;

create or replace function public.sp_meta_sync_finish(p_dataset text,p_claim uuid,p_days jsonb,p_error text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare item simulou_passou_private.analytics_meta_sync%rowtype;
begin
  select * into item from simulou_passou_private.analytics_meta_sync
  where dataset_id=p_dataset and claim_token=p_claim and lease_until>now() for update;
  if not found then return false;end if;
  if p_error is not null then
    update simulou_passou_private.analytics_meta_sync
    set status=case when p_error in ('credentials_required','authorization_expired','permissions_required') then 'waiting' else 'error' end,
      error_code=case when p_error in ('credentials_required','authorization_expired','permissions_required','rate_limited','meta_unavailable','invalid_response','incomplete_response','storage_unavailable','claim_expired') then p_error else 'sync_unavailable' end,
      claim_token=null,lease_until=null,next_attempt_at=now()+interval '60 minutes'
    where dataset_id=p_dataset;
    return true;
  end if;
  if jsonb_typeof(p_days) is distinct from 'array' or jsonb_array_length(p_days) not between 1 and 7 then raise exception 'Invalid Meta batch';end if;
  if exists(select 1 from jsonb_to_recordset(p_days) d(day date,coverage_from timestamptz,coverage_to timestamptz,page_views integer,view_content integer,initiate_checkout integer,add_to_cart integer,add_payment_info integer,purchases integer)
    where day is null or day<(now() at time zone 'America/Sao_Paulo')::date-7 or day>(now() at time zone 'America/Sao_Paulo')::date
      or coverage_from is distinct from day::timestamp at time zone 'America/Sao_Paulo'
      or coverage_to is null or coverage_to<=coverage_from or coverage_to>now() or coverage_to>(day+1)::timestamp at time zone 'America/Sao_Paulo'
      or page_views is null or view_content is null or initiate_checkout is null or add_to_cart is null or add_payment_info is null or purchases is null)
    or (select count(distinct d->>'day') from jsonb_array_elements(p_days) d)<>jsonb_array_length(p_days)
  then raise exception 'Invalid Meta days';end if;
  insert into simulou_passou_private.analytics_meta_daily(dataset_id,day,coverage_from,coverage_to,page_views,view_content,initiate_checkout,add_to_cart,add_payment_info,purchases)
  select p_dataset,d.day,d.coverage_from,d.coverage_to,d.page_views,d.view_content,d.initiate_checkout,d.add_to_cart,d.add_payment_info,d.purchases
  from jsonb_to_recordset(p_days) d(day date,coverage_from timestamptz,coverage_to timestamptz,page_views integer,view_content integer,initiate_checkout integer,add_to_cart integer,add_payment_info integer,purchases integer)
  on conflict(dataset_id,day) do update set coverage_from=excluded.coverage_from,coverage_to=excluded.coverage_to,
    observed_at=now(),page_views=excluded.page_views,view_content=excluded.view_content,initiate_checkout=excluded.initiate_checkout,
    add_to_cart=excluded.add_to_cart,add_payment_info=excluded.add_payment_info,purchases=excluded.purchases;
  update simulou_passou_private.analytics_meta_sync set status='ready',last_success_at=now(),error_code=null,
    claim_token=null,lease_until=null,next_attempt_at=now()+interval '25 minutes' where dataset_id=p_dataset;
  return true;
end;
$$;
revoke all on function public.sp_meta_sync_claim(text),public.sp_meta_sync_finish(text,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.sp_meta_sync_claim(text),public.sp_meta_sync_finish(text,uuid,jsonb,text) to service_role;

create table if not exists simulou_passou_private.analytics_events (
  event_id uuid primary key,
  session_id uuid not null,
  event_name text not null check (event_name in (
    'page_view','section_view','cta_click','view_item','begin_checkout',
    'checkout_submit','add_payment_info','payment_return','checkout_created',
    'purchase','payment_cancelled','payment_refunded'
  )),
  occurred_at timestamptz not null default now(),
  client_at timestamptz not null default now(),
  path text not null default '/',
  section_id text,
  cta_id text,
  offer text check (offer is null or offer in ('module','all')),
  prep_id text,
  device_class text check (device_class is null or device_class in ('mobile','tablet','desktop')),
  viewport_bucket text,
  referrer_host text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_content text,
  utm_term text,
  meta_campaign_id text,
  meta_adset_id text,
  meta_ad_id text,
  fbclid_present boolean not null default false,
  variant text,
  order_id uuid references simulou_passou_private.orders(id),
  revenue_cents integer check (revenue_cents is null or revenue_cents >= 0),
  check (length(path) between 1 and 240 and left(path,1)='/'),
  check (section_id is null or length(section_id) between 1 and 80),
  check (cta_id is null or length(cta_id) between 1 and 100),
  check (prep_id is null or length(prep_id) between 1 and 80),
  check (viewport_bucket is null or length(viewport_bucket) between 1 and 30),
  check (referrer_host is null or length(referrer_host) between 1 and 253),
  check (utm_source is null or length(utm_source) between 1 and 160),
  check (utm_medium is null or length(utm_medium) between 1 and 160),
  check (utm_campaign is null or length(utm_campaign) between 1 and 200),
  check (utm_content is null or length(utm_content) between 1 and 200),
  check (utm_term is null or length(utm_term) between 1 and 200),
  check (meta_campaign_id is null or meta_campaign_id ~ '^[0-9]{5,32}$'),
  check (meta_adset_id is null or meta_adset_id ~ '^[0-9]{5,32}$'),
  check (meta_ad_id is null or meta_ad_id ~ '^[0-9]{5,32}$'),
  check (variant is null or length(variant) between 1 and 80)
);

create table if not exists simulou_passou_private.analytics_attribution (
  order_id uuid primary key references simulou_passou_private.orders(id),
  session_id uuid not null,
  linked_at timestamptz not null default now(),
  path text not null default '/checkout',
  device_class text check (device_class is null or device_class in ('mobile','tablet','desktop')),
  viewport_bucket text,
  referrer_host text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_content text,
  utm_term text,
  meta_campaign_id text,
  meta_adset_id text,
  meta_ad_id text,
  fbclid_present boolean not null default false,
  variant text
);

alter table simulou_passou_private.analytics_events enable row level security;
alter table simulou_passou_private.analytics_attribution enable row level security;
revoke all on simulou_passou_private.analytics_events,simulou_passou_private.analytics_attribution from public,anon,authenticated;
grant select,insert on simulou_passou_private.analytics_events to service_role;
grant select,insert on simulou_passou_private.analytics_attribution to service_role;

create index if not exists analytics_events_occurred_idx
  on simulou_passou_private.analytics_events (occurred_at desc);
create index if not exists analytics_events_event_occurred_idx
  on simulou_passou_private.analytics_events (event_name,occurred_at desc);
create index if not exists analytics_events_session_occurred_idx
  on simulou_passou_private.analytics_events (session_id,occurred_at desc);
create index if not exists analytics_events_campaign_occurred_idx
  on simulou_passou_private.analytics_events (utm_campaign,occurred_at desc)
  where utm_campaign is not null;
create unique index if not exists analytics_events_order_state_uidx
  on simulou_passou_private.analytics_events (event_name,order_id)
  where order_id is not null and event_name in ('checkout_created','purchase','payment_cancelled','payment_refunded');

create or replace function public.sp_analytics_ingest(p_events jsonb)
returns integer
language plpgsql
security invoker
set search_path=''
as $$
declare accepted integer:=0;
begin
  if jsonb_typeof(p_events)<>'array' or jsonb_array_length(p_events) not between 1 and 20 then
    raise exception 'Invalid analytics batch' using errcode='22023';
  end if;

  with incoming as (
    select * from jsonb_to_recordset(p_events) as e(
      event_id uuid,session_id uuid,event_name text,client_at timestamptz,path text,
      section_id text,cta_id text,offer text,prep_id text,device_class text,
      viewport_bucket text,referrer_host text,utm_source text,utm_medium text,
      utm_campaign text,utm_content text,utm_term text,meta_campaign_id text,
      meta_adset_id text,meta_ad_id text,fbclid_present boolean,variant text
    )
  ), allowed as (
    select i.* from incoming i
    where i.event_id is not null and i.session_id is not null
      and i.event_name in ('page_view','section_view','cta_click','view_item','begin_checkout','checkout_submit','add_payment_info','payment_return')
      and length(i.path) between 1 and 240 and left(i.path,1)='/'
      and (select count(*) from simulou_passou_private.analytics_events current
        where current.session_id=i.session_id and current.occurred_at>now()-interval '1 hour')<240
  )
  insert into simulou_passou_private.analytics_events(
    event_id,session_id,event_name,client_at,path,section_id,cta_id,offer,prep_id,
    device_class,viewport_bucket,referrer_host,utm_source,utm_medium,utm_campaign,
    utm_content,utm_term,meta_campaign_id,meta_adset_id,meta_ad_id,fbclid_present,variant
  )
  select event_id,session_id,event_name,
    case when client_at between now()-interval '1 day' and now()+interval '5 minutes' then client_at else now() end,
    path,section_id,cta_id,offer,prep_id,device_class,viewport_bucket,referrer_host,
    utm_source,utm_medium,utm_campaign,utm_content,utm_term,meta_campaign_id,
    meta_adset_id,meta_ad_id,coalesce(fbclid_present,false),variant
  from allowed
  on conflict (event_id) do nothing;

  get diagnostics accepted=row_count;
  return accepted;
end;
$$;

create or replace function public.sp_analytics_link_order(p_order uuid,p_context jsonb)
returns boolean
language plpgsql
security invoker
set search_path=''
as $$
declare item simulou_passou_private.orders%rowtype;
declare attribution simulou_passou_private.analytics_attribution%rowtype;
declare session_text text:=p_context->>'session_id';
begin
  if session_text is null or session_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then return false; end if;
  select * into item from simulou_passou_private.orders where id=p_order and provider_mode='production';
  if not found then return false; end if;

  insert into simulou_passou_private.analytics_attribution(
    order_id,session_id,path,device_class,viewport_bucket,referrer_host,utm_source,
    utm_medium,utm_campaign,utm_content,utm_term,meta_campaign_id,meta_adset_id,
    meta_ad_id,fbclid_present,variant
  ) values (
    p_order,session_text::uuid,coalesce(nullif(p_context->>'path',''),'/checkout'),
    nullif(p_context->>'device_class',''),nullif(p_context->>'viewport_bucket',''),
    nullif(p_context->>'referrer_host',''),nullif(p_context->>'utm_source',''),
    nullif(p_context->>'utm_medium',''),nullif(p_context->>'utm_campaign',''),
    nullif(p_context->>'utm_content',''),nullif(p_context->>'utm_term',''),
    nullif(p_context->>'meta_campaign_id',''),nullif(p_context->>'meta_adset_id',''),
    nullif(p_context->>'meta_ad_id',''),coalesce((p_context->>'fbclid_present')::boolean,false),
    nullif(p_context->>'variant','')
  ) on conflict (order_id) do nothing;

  select * into attribution from simulou_passou_private.analytics_attribution where order_id=p_order;
  insert into simulou_passou_private.analytics_events(
    event_id,session_id,event_name,client_at,path,offer,prep_id,device_class,
    viewport_bucket,referrer_host,utm_source,utm_medium,utm_campaign,utm_content,
    utm_term,meta_campaign_id,meta_adset_id,meta_ad_id,fbclid_present,variant,order_id
  ) values (
    gen_random_uuid(),attribution.session_id,'checkout_created',now(),'/checkout',item.offer,item.prep_id,
    attribution.device_class,attribution.viewport_bucket,attribution.referrer_host,
    attribution.utm_source,attribution.utm_medium,attribution.utm_campaign,
    attribution.utm_content,attribution.utm_term,attribution.meta_campaign_id,
    attribution.meta_adset_id,attribution.meta_ad_id,attribution.fbclid_present,
    attribution.variant,p_order
  ) on conflict do nothing;
  return true;
end;
$$;

create or replace function simulou_passou_private.record_order_analytics()
returns trigger
language plpgsql
security invoker
set search_path=''
as $$
declare event_type text;
declare attribution simulou_passou_private.analytics_attribution%rowtype;
begin
  if new.provider_mode<>'production' or new.status is not distinct from old.status then return new; end if;
  event_type:=case new.status when 'paid' then 'purchase' when 'cancelled' then 'payment_cancelled' when 'refunded' then 'payment_refunded' end;
  if event_type is null then return new; end if;
  select * into attribution from simulou_passou_private.analytics_attribution where order_id=new.id;
  insert into simulou_passou_private.analytics_events(
    event_id,session_id,event_name,client_at,path,offer,prep_id,device_class,
    viewport_bucket,referrer_host,utm_source,utm_medium,utm_campaign,utm_content,
    utm_term,meta_campaign_id,meta_adset_id,meta_ad_id,fbclid_present,variant,
    order_id,revenue_cents
  ) values (
    gen_random_uuid(),coalesce(attribution.session_id,new.id),event_type,now(),'/checkout',new.offer,new.prep_id,
    attribution.device_class,attribution.viewport_bucket,attribution.referrer_host,
    attribution.utm_source,attribution.utm_medium,attribution.utm_campaign,
    attribution.utm_content,attribution.utm_term,attribution.meta_campaign_id,
    attribution.meta_adset_id,attribution.meta_ad_id,coalesce(attribution.fbclid_present,false),
    attribution.variant,new.id,case when event_type='purchase' then new.amount else 0 end
  ) on conflict do nothing;
  return new;
end;
$$;

create or replace trigger sp_record_order_analytics
  after update of status on simulou_passou_private.orders
  for each row execute function simulou_passou_private.record_order_analytics();

create or replace function public.sp_analytics_report(p_actor uuid,p_from timestamptz,p_to timestamptz)
returns jsonb
language plpgsql
security invoker
set search_path=''
as $$
declare report jsonb;
begin
  if not exists(select 1 from simulou_passou_private.administrators where user_id=p_actor) then
    raise exception 'Administrator required' using errcode='42501';
  end if;
  if p_from is null or p_to is null or p_from>=p_to or p_to-p_from>interval '370 days' then
    raise exception 'Invalid analytics range' using errcode='22023';
  end if;

  -- A marker anywhere in a session excludes its full journey, even outside this range.
  with internal_test_sessions as (
    select session_id from simulou_passou_private.analytics_events
    where utm_campaign ~ '^validacao-(painel|rastreamento|gtm)-[0-9]{8}$'
    union
    select session_id from simulou_passou_private.analytics_attribution
    where utm_campaign ~ '^validacao-(painel|rastreamento|gtm)-[0-9]{8}$'
  ), internal_test_orders as (
    select a.order_id from simulou_passou_private.analytics_attribution a
    join internal_test_sessions t using(session_id)
    union
    select e.order_id from simulou_passou_private.analytics_events e
    join internal_test_sessions t using(session_id) where e.order_id is not null
  ), scoped as (
    select e.* from simulou_passou_private.analytics_events e
    where occurred_at>=p_from and occurred_at<p_to
      and not exists(select 1 from internal_test_sessions t where t.session_id=e.session_id)
  ), external_reports as (
    select * from simulou_passou_private.analytics_external_reports
    where period_from>=(p_from at time zone 'America/Sao_Paulo')::date
      and period_to<=(p_to at time zone 'America/Sao_Paulo')::date
  ), meta_days as (
    select * from simulou_passou_private.analytics_meta_daily
    where day>=(p_from at time zone 'America/Sao_Paulo')::date and day<=(p_to at time zone 'America/Sao_Paulo')::date
  ), payment_dates as (
    select order_id,min(created_at) filter(where status='paid') as paid_at,
      min(created_at) filter(where status='cancelled') as cancelled_at,
      min(created_at) filter(where status='refunded') as refunded_at
    from simulou_passou_private.payment_events group by order_id
  ), purchase_dates as (
    select order_id,min(occurred_at) as paid_at from simulou_passou_private.analytics_events
    where event_name='purchase' and order_id is not null group by order_id
  ), order_history as (
    select o.id,o.amount,a.session_id,
      coalesce(p.paid_at,e.paid_at,case when o.status='paid' then o.updated_at end) as paid_at,
      coalesce(p.cancelled_at,case when o.status='cancelled' then o.updated_at end) as cancelled_at,
      coalesce(p.refunded_at,case when o.status='refunded' then o.updated_at end) as refunded_at,
      p.paid_at is null and e.paid_at is null and o.status='paid' as estimated_date
    from simulou_passou_private.orders o
    left join payment_dates p on p.order_id=o.id
    left join purchase_dates e on e.order_id=o.id
    left join simulou_passou_private.analytics_attribution a on a.order_id=o.id
    where o.provider_mode='production'
      and not exists(select 1 from internal_test_orders t where t.order_id=o.id)
  ), sales_rows as (
    select h.*,exists(select 1 from scoped s where s.session_id=h.session_id and s.event_name='page_view') as linked_visit
    from order_history h where h.paid_at>=p_from and h.paid_at<p_to
  ), landing_sessions as (
    select distinct session_id from scoped where event_name='page_view' and path='/'
  ), page_sections(section_id,position) as (
    values ('abertura',0),('por-dentro',1),('planos',2),('beneficios',3),('demonstracao',4),('como-funciona',5),('incluido',6),('duvidas',7)
  ), landing_journeys as (
    select l.session_id,max(e.occurred_at) as last_at,
      bool_or(e.event_name in ('begin_checkout','checkout_submit','checkout_created','purchase') or e.path like '/checkout%') as advanced,
      coalesce(max(s.position),0) as furthest
    from landing_sessions l join scoped e using(session_id)
    left join page_sections s on e.event_name='section_view' and e.path='/' and s.section_id=e.section_id
    group by l.session_id
  ), heatmap_rows as (
    select s.section_id,s.position,
      case when s.position=0 then (select count(*) from landing_sessions)
        else (select count(distinct e.session_id) from scoped e join landing_sessions l using(session_id)
          where e.event_name='section_view' and e.path='/' and e.section_id=s.section_id) end::integer as reached,
      (select count(*) from landing_journeys j where not j.advanced and j.last_at<=least(p_to,now())-interval '30 minutes' and j.furthest=s.position)::integer as stopped
    from page_sections s
  ), section_rows as (
    select sections.section_id,sections.position,count(distinct e.session_id)::integer as sessions
    from (values ('por-dentro',1),('planos',2),('como-funciona',3),('incluido',4),('duvidas',5)) as sections(section_id,position)
    left join scoped e on e.event_name='section_view' and e.path='/' and e.section_id=sections.section_id
      and e.session_id in (select session_id from landing_sessions)
    group by sections.section_id,sections.position
  ), sessions as (
    select session_id,
      bool_or(event_name='page_view') as visited,
      bool_or(event_name='section_view' and section_id='planos') as pricing,
      bool_or(event_name='cta_click') as clicked,
      bool_or(event_name='begin_checkout') as began_checkout,
      bool_or(event_name='checkout_created') as created_checkout,
      bool_or(event_name='purchase') as purchased,
      count(*) filter(where event_name='checkout_created')::integer as checkout_count,
      count(*) filter(where event_name='purchase')::integer as purchase_count,
      max(utm_source) filter(where utm_source is not null) as utm_source,
      max(utm_medium) filter(where utm_medium is not null) as utm_medium,
      max(utm_campaign) filter(where utm_campaign is not null) as utm_campaign,
      max(utm_content) filter(where utm_content is not null) as utm_content,
      max(meta_campaign_id) filter(where meta_campaign_id is not null) as meta_campaign_id,
      max(meta_adset_id) filter(where meta_adset_id is not null) as meta_adset_id,
      max(meta_ad_id) filter(where meta_ad_id is not null) as meta_ad_id,
      max(device_class) filter(where device_class is not null) as device_class,
      coalesce(sum(revenue_cents) filter(where event_name='purchase'),0)::bigint as revenue_cents
    from scoped group by session_id having bool_or(event_name='page_view')
  ), totals as (
    select count(*)::integer as sessions,
      (select count(*)::integer from landing_sessions) as landing_sessions,
      count(*) filter(where pricing)::integer as pricing_sessions,
      count(*) filter(where clicked)::integer as cta_sessions,
      count(*) filter(where began_checkout)::integer as checkout_sessions,
      coalesce(sum(checkout_count),0)::integer as created_checkouts,
      coalesce(sum(purchase_count),0)::integer as purchases,
      count(*) filter(where purchased)::integer as converted_sessions,
      coalesce(sum(revenue_cents),0)::bigint as revenue_cents,
      (select count(*)::integer from scoped where event_name='payment_cancelled') as cancellations,
      (select count(*)::integer from scoped where event_name='payment_refunded') as refunds
    from sessions
  ), campaign_rows as (
    select coalesce(utm_source,'Direto') as source,coalesce(utm_medium,'—') as medium,
      coalesce(utm_campaign,'Sem campanha') as campaign,coalesce(utm_content,'—') as content,
      meta_campaign_id,meta_adset_id,meta_ad_id,count(*)::integer as sessions,
      coalesce(sum(checkout_count),0)::integer as created_checkouts,
      coalesce(sum(purchase_count),0)::integer as purchases,
      count(*) filter(where purchased)::integer as converted_sessions,
      coalesce(sum(revenue_cents),0)::bigint as revenue_cents
    from sessions group by 1,2,3,4,5,6,7
  ), device_rows as (
    select coalesce(device_class,'unknown') as device,count(*)::integer as sessions,
      coalesce(sum(checkout_count),0)::integer as created_checkouts,
      coalesce(sum(purchase_count),0)::integer as purchases,
      count(*) filter(where purchased)::integer as converted_sessions
    from sessions group by 1
  ), cta_rows as (
    select coalesce(section_id,'outros') as section,coalesce(cta_id,'cta') as cta,
      count(*)::integer as clicks,count(distinct session_id)::integer as sessions
    from scoped where event_name='cta_click' group by 1,2
  ), daily_rows as (
    select date_trunc('day',occurred_at) as day,count(distinct session_id)::integer as sessions,
      count(*) filter(where event_name='checkout_created')::integer as created_checkouts,
      count(*) filter(where event_name='purchase')::integer as purchases,
      coalesce(sum(revenue_cents) filter(where event_name='purchase'),0)::bigint as revenue_cents
    from scoped group by 1
  )
  select jsonb_build_object(
    'from',p_from,'to',p_to,
    'totals',(select to_jsonb(t) from totals t),
    'sales',jsonb_build_object(
      'purchases',(select count(*) from sales_rows),
      'revenue_cents',(select coalesce(sum(amount),0) from sales_rows),
      'unlinked_purchases',(select count(*) from sales_rows where not linked_visit),
      'estimated_dates',(select count(*) from sales_rows where estimated_date),
      'cancellations',(select count(*) from order_history where cancelled_at>=p_from and cancelled_at<p_to),
      'refunds',(select count(*) from order_history where refunded_at>=p_from and refunded_at<p_to)
    ),
    'coverage',jsonb_build_object(
      'first_event_at',(select min(e.occurred_at) from simulou_passou_private.analytics_events e where e.event_name='page_view'
        and not exists(select 1 from internal_test_sessions t where t.session_id=e.session_id)),
      'last_event_at',(select max(e.occurred_at) from simulou_passou_private.analytics_events e where e.event_name='page_view'
        and not exists(select 1 from internal_test_sessions t where t.session_id=e.session_id)),
      'page_views',(select count(*) from scoped where event_name='page_view'),
      'landing_page_views',(select count(*) from scoped where event_name='page_view' and path='/'),
      'test_filter_applied',true,
      'validation_sessions',0,
      'excluded_test_sessions',(select count(distinct e.session_id) from simulou_passou_private.analytics_events e
        join internal_test_sessions t using(session_id) where e.event_name='page_view' and e.occurred_at>=p_from and e.occurred_at<p_to),
      'excluded_test_page_views',(select count(*) from simulou_passou_private.analytics_events e
        join internal_test_sessions t using(session_id) where e.event_name='page_view' and e.occurred_at>=p_from and e.occurred_at<p_to),
      'external_history_imported',exists(select 1 from external_reports)
    ),
    'external_reports',coalesce((select jsonb_agg(to_jsonb(x) order by x.period_to desc,x.observed_at desc) from external_reports x),'[]'::jsonb),
    'meta_sync',(select jsonb_build_object('dataset_id',s.dataset_id,'dataset_name',s.dataset_name,'enabled',s.enabled,
      'status',s.status,'last_attempt_at',s.last_attempt_at,'last_success_at',s.last_success_at,'error_code',s.error_code,
      'coverage_from',(select min(coverage_from) from meta_days d where d.dataset_id=s.dataset_id),
      'coverage_to',(select max(coverage_to) from meta_days d where d.dataset_id=s.dataset_id),
      'days',(select count(*) from meta_days d where d.dataset_id=s.dataset_id),
      'totals',(select jsonb_build_object('page_views',coalesce(sum(page_views),0),'view_content',coalesce(sum(view_content),0),
        'initiate_checkout',coalesce(sum(initiate_checkout),0),'add_to_cart',coalesce(sum(add_to_cart),0),
        'add_payment_info',coalesce(sum(add_payment_info),0),'purchases',coalesce(sum(purchases),0)) from meta_days d where d.dataset_id=s.dataset_id))
      from simulou_passou_private.analytics_meta_sync s where s.dataset_id='1922189732103836'),
    'campaigns',coalesce((select jsonb_agg(to_jsonb(c) order by c.purchases desc,c.sessions desc) from campaign_rows c),'[]'::jsonb),
    'devices',coalesce((select jsonb_agg(to_jsonb(d) order by d.sessions desc) from device_rows d),'[]'::jsonb),
    'ctas',coalesce((select jsonb_agg(to_jsonb(c) order by c.clicks desc) from cta_rows c),'[]'::jsonb),
    'sections',coalesce((select jsonb_agg(to_jsonb(s) order by s.position) from section_rows s),'[]'::jsonb),
    'heatmap',jsonb_build_object(
      'sessions',(select count(*) from landing_sessions),
      'advanced_sessions',(select count(*) from landing_journeys where advanced),
      'active_sessions',(select count(*) from landing_journeys where not advanced and last_at>least(p_to,now())-interval '30 minutes'),
      'stopped_sessions',(select count(*) from landing_journeys where not advanced and last_at<=least(p_to,now())-interval '30 minutes'),
      'rows',(select jsonb_agg(to_jsonb(h) order by h.position) from heatmap_rows h)
    ),
    'daily',coalesce((select jsonb_agg(to_jsonb(d) order by d.day) from daily_rows d),'[]'::jsonb)
  ) into report;
  return report;
end;
$$;

revoke all on function public.sp_analytics_ingest(jsonb),public.sp_analytics_link_order(uuid,jsonb),public.sp_analytics_report(uuid,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.sp_analytics_ingest(jsonb),public.sp_analytics_link_order(uuid,jsonb),public.sp_analytics_report(uuid,timestamptz,timestamptz) to service_role;
revoke all on function simulou_passou_private.record_order_analytics() from public,anon,authenticated;
grant execute on function simulou_passou_private.record_order_analytics() to service_role;
