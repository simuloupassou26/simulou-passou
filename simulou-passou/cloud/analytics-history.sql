-- Reconcile confirmed production sales and separate aggregate external snapshots.
begin;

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

  with scoped as (
    select * from simulou_passou_private.analytics_events
    where occurred_at>=p_from and occurred_at<p_to
  ), external_reports as (
    select * from simulou_passou_private.analytics_external_reports
    where period_from>=(p_from at time zone 'America/Sao_Paulo')::date
      and period_to<=(p_to at time zone 'America/Sao_Paulo')::date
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
      'first_event_at',(select min(occurred_at) from simulou_passou_private.analytics_events where event_name='page_view'),
      'last_event_at',(select max(occurred_at) from simulou_passou_private.analytics_events where event_name='page_view'),
      'page_views',(select count(*) from scoped where event_name='page_view'),
      'landing_page_views',(select count(*) from scoped where event_name='page_view' and path='/'),
      'validation_sessions',(select count(distinct session_id) from scoped where utm_campaign in ('validacao-painel-20261216','validacao-rastreamento-20261217')),
      'external_history_imported',exists(select 1 from external_reports)
    ),
    'external_reports',coalesce((select jsonb_agg(to_jsonb(x) order by x.period_to desc,x.observed_at desc) from external_reports x),'[]'::jsonb),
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

revoke all on function public.sp_analytics_report(uuid,timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.sp_analytics_report(uuid,timestamptz,timestamptz) to service_role;
commit;
