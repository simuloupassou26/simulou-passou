-- Read-only, service-role-only receipt. Neither a return URL nor access entitlement proves a purchase.
begin;
create or replace function public.sp_conversion_receipt(p_actor uuid,p_guest text,p_provider text,p_mode text)
returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('status',o.status,
    'transactionId',case when o.status='paid' then o.id end,
    'amount',case when o.status='paid' then o.amount end,
    'offer',case when o.status='paid' then o.offer end,
    'prepId',case when o.status='paid' then o.prep_id end)
  from simulou_passou_private.orders o
  where p_mode='production' and o.provider_mode=p_mode and o.payment_id=p_provider
    and o.offer in ('module','all') and o.prep_id is not null
    and ((p_actor is not null and o.user_id=p_actor)
      or (p_guest ~ '^[a-f0-9]{64}$' and o.guest_key=p_guest))
  limit 1;
$$;
revoke all on function public.sp_conversion_receipt(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.sp_conversion_receipt(uuid,text,text,text) to service_role;
commit;
