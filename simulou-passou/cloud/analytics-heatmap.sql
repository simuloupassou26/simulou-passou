-- Section-level reach and estimated stops for private conversion analytics.
-- Replaces only the administrator report, without changing event collection permissions.
begin;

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
    from scoped group by session_id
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
