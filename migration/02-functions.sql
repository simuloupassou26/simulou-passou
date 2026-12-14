-- Functions from production. Install after 01-schema.sql; keep the scheduled sender disabled until validation.

begin;

set local check_function_bodies=false;

CREATE OR REPLACE FUNCTION public.sp_checkout_asaas_offer(p_mode text, p_offer text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object('reference',link_id,'amount',amount)
  from simulou_passou_private.asaas_offers
  where provider_mode=p_mode and offer=p_offer;
$function$
;

revoke all on function "public"."sp_checkout_asaas_offer"(p_mode text, p_offer text) from public,anon,authenticated;

grant execute on function "public"."sp_checkout_asaas_offer"(p_mode text, p_offer text) to service_role;

CREATE OR REPLACE FUNCTION public.sp_checkout_attach(p_order uuid, p_provider text, p_url text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  update simulou_passou_private.orders
    set payment_id=p_provider,invoice_url=p_url,provider_state='active',updated_at=now()
    where id=p_order and prep_id is not null and status='pending' and payment_id is null;
  if not found then raise exception 'Checkout is no longer pending'; end if;
end $function$
;

revoke all on function "public"."sp_checkout_attach"(p_order uuid, p_provider text, p_url text) from public,anon,authenticated;

grant execute on function "public"."sp_checkout_attach"(p_order uuid, p_provider text, p_url text) to service_role;

CREATE OR REPLACE FUNCTION public.sp_checkout_claim(p_actor uuid, p_prep text, p_mode text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare item simulou_passou_private.orders%rowtype; title text;
begin
  if p_actor is null or p_mode not in ('production','sandbox') or p_mode is null then
    raise exception 'Invalid checkout actor or mode' using errcode='22023';
  end if;
  if not exists(select 1 from simulou_passou_private.settings where id and checkout_enabled) then
    return jsonb_build_object('state','disabled');
  end if;
  select p->>'name' into title from simulou_passou_private.catalog,
    jsonb_array_elements(body->'preparations') p
    where id and p->>'id'=p_prep and p->>'status'='published' and p->>'track'='pqo'
    and exists(select 1 from jsonb_array_elements(body->'quizzes') q where q->>'prepId'=p_prep and q->>'status'='published');
  if title is null then return jsonb_build_object('state','unavailable'); end if;
  perform pg_advisory_xact_lock(hashtextextended(p_actor::text||':'||p_mode,0));
  if exists(select 1 from simulou_passou_private.administrators where user_id=p_actor)
    or exists(select 1 from simulou_passou_private.entitlements where user_id=p_actor and active)
    or exists(select 1 from simulou_passou_private.orders where user_id=p_actor and prep_id is not null and provider_mode=p_mode and status='paid') then
    return jsonb_build_object('state','owned');
  end if;
  select * into item from simulou_passou_private.orders
    where user_id=p_actor and prep_id is not null and provider_mode=p_mode and status='pending' for update;
  if found then
    if item.invoice_url is not null and item.lease_until>now() then
      return jsonb_build_object('state','ready','url',item.invoice_url);
    end if;
    if item.lease_until>now() or item.payment_id is not null then
      return jsonb_build_object('state','wait');
    end if;
    -- A failed request may have reached Asaas. Only retry once its checkout would have expired.
    update simulou_passou_private.orders set status='cancelled',updated_at=now() where id=item.id;
  end if;
  insert into simulou_passou_private.orders(user_id,prep_id,provider_mode,lease_until,provider_state)
    values(p_actor,p_prep,p_mode,now()+interval '33 minutes','creating') returning * into item;
  return jsonb_build_object('state','create','id',item.id,'name',title,'amount',item.amount);
end $function$
;

revoke all on function "public"."sp_checkout_claim"(p_actor uuid, p_prep text, p_mode text) from public,anon,authenticated;

grant execute on function "public"."sp_checkout_claim"(p_actor uuid, p_prep text, p_mode text) to service_role;

CREATE OR REPLACE FUNCTION public.sp_checkout_claim_details(p_actor uuid, p_guest text, p_email text, p_prep text, p_mode text, p_offer text, p_name text, p_phone text, p_method text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare result jsonb; previous_method text;
begin
  if p_method is null or p_method not in ('PIX','CREDIT_CARD')
    or p_name is null or length(p_name) not between 2 and 100
    or p_phone is null or p_phone !~ '^[1-9][0-9]{9,10}$' then
    raise exception 'Invalid checkout details' using errcode='22023';
  end if;
  if p_actor is null then
    result:=public.sp_checkout_claim_guest(p_guest,p_email,p_prep,p_mode,p_offer);
  else
    result:=public.sp_checkout_claim_offer(p_actor,p_prep,p_mode,p_offer);
  end if;
  if result->>'state'='create' then
    update simulou_passou_private.orders
    set buyer_name=p_name,buyer_phone=p_phone,checkout_method=p_method
    where id=(result->>'id')::uuid;
  elsif result->>'state'='ready' then
    select checkout_method into previous_method from simulou_passou_private.orders
    where invoice_url=result->>'url' and provider_mode=p_mode and status='pending'
      and ((p_actor is not null and user_id=p_actor)
        or (p_actor is null and guest_key=p_guest and buyer_email=p_email));
    if previous_method is not null and previous_method<>p_method then
      return jsonb_build_object('state','different_method','method',previous_method);
    end if;
  end if;
  return result;
end $function$
;

revoke all on function "public"."sp_checkout_claim_details"(p_actor uuid, p_guest text, p_email text, p_prep text, p_mode text, p_offer text, p_name text, p_phone text, p_method text) from public,anon,authenticated;

grant execute on function "public"."sp_checkout_claim_details"(p_actor uuid, p_guest text, p_email text, p_prep text, p_mode text, p_offer text, p_name text, p_phone text, p_method text) to service_role;

CREATE OR REPLACE FUNCTION public.sp_checkout_claim_guest(p_guest text, p_email text, p_prep text, p_mode text, p_offer text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare item simulou_passou_private.orders%rowtype; title text; price integer;
begin
  if p_guest is null or p_guest !~ '^[a-f0-9]{64}$'
    or p_email is null or length(p_email)>254 or p_email<>lower(p_email) or p_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or p_mode is null or p_mode not in ('production','sandbox')
    or p_offer is null or p_offer not in ('module','all') then
    raise exception 'Invalid guest checkout' using errcode='22023';
  end if;
  if not exists(select 1 from simulou_passou_private.settings where id and checkout_enabled) then
    return jsonb_build_object('state','disabled');
  end if;
  select p->>'name' into title from simulou_passou_private.catalog,
    jsonb_array_elements(body->'preparations') p
    where id and p->>'id'=p_prep and p->>'status'='published' and p->>'track'='pqo'
    and exists(select 1 from jsonb_array_elements(body->'quizzes') q where q->>'prepId'=p_prep and q->>'status'='published');
  if title is null then return jsonb_build_object('state','unavailable'); end if;
  price:=case p_offer when 'all' then 6990 else 3990 end;
  -- Serialize the short reservation step so concurrent requests cannot bypass limits.
  perform pg_advisory_xact_lock(hashtextextended('simulou-passou:guest:'||p_mode,0));
  if exists(select 1 from simulou_passou_private.orders
    where guest_key=p_guest and buyer_email=p_email and provider_mode=p_mode and status='paid'
      and (access_expires_at is null or access_expires_at>now())
      and (offer='all' or (p_offer='module' and offer='module' and prep_id=p_prep))) then
    return jsonb_build_object('state','guest_paid');
  end if;
  select * into item from simulou_passou_private.orders
    where guest_key=p_guest and provider_mode=p_mode and status='pending' for update;
  if found then
    if item.invoice_url is not null and item.lease_until>now() then
      if item.buyer_email=p_email and item.offer=p_offer and (p_offer='all' or item.prep_id=p_prep) then
        return jsonb_build_object('state','ready','url',item.invoice_url);
      end if;
      return jsonb_build_object('state','different_order');
    end if;
    if item.lease_until>now() or item.payment_id is not null then
      return jsonb_build_object('state','wait');
    end if;
    update simulou_passou_private.orders set status='cancelled',updated_at=now() where id=item.id;
  end if;
  if (select count(*) from simulou_passou_private.orders where guest_key is not null
      and provider_mode=p_mode and created_at>now()-interval '1 minute')>=40
    or (select count(*) from simulou_passou_private.orders where guest_key is not null
      and provider_mode=p_mode and buyer_email=p_email and created_at>now()-interval '15 minutes')>=5 then
    return jsonb_build_object('state','limited');
  end if;
  insert into simulou_passou_private.orders(guest_key,buyer_email,prep_id,provider_mode,offer,amount,lease_until,provider_state)
    values(p_guest,p_email,p_prep,p_mode,p_offer,price,now()+interval '33 minutes','creating') returning * into item;
  return jsonb_build_object('state','create','id',item.id,'name',title,'amount',item.amount,'accessMonths',item.access_months);
end $function$
;

revoke all on function "public"."sp_checkout_claim_guest"(p_guest text, p_email text, p_prep text, p_mode text, p_offer text) from public,anon,authenticated;

grant execute on function "public"."sp_checkout_claim_guest"(p_guest text, p_email text, p_prep text, p_mode text, p_offer text) to service_role;

CREATE OR REPLACE FUNCTION public.sp_checkout_claim_offer(p_actor uuid, p_prep text, p_mode text, p_offer text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare item simulou_passou_private.orders%rowtype; title text; price integer;
begin
  if p_actor is null or p_mode is null or p_mode not in ('production','sandbox')
    or p_offer is null or p_offer not in ('module','all') then
    raise exception 'Invalid checkout offer' using errcode='22023';
  end if;
  if not exists(select 1 from simulou_passou_private.settings where id and checkout_enabled) then
    return jsonb_build_object('state','disabled');
  end if;
  select p->>'name' into title from simulou_passou_private.catalog,
    jsonb_array_elements(body->'preparations') p
    where id and p->>'id'=p_prep and p->>'status'='published' and p->>'track'='pqo'
    and exists(select 1 from jsonb_array_elements(body->'quizzes') q where q->>'prepId'=p_prep and q->>'status'='published');
  if title is null then return jsonb_build_object('state','unavailable'); end if;
  price := case p_offer when 'all' then 6990 else 3990 end;
  perform pg_advisory_xact_lock(hashtextextended(p_actor::text||':'||p_mode,0));
  if exists(select 1 from simulou_passou_private.administrators where user_id=p_actor)
    or exists(select 1 from simulou_passou_private.entitlements where user_id=p_actor and active)
    or exists(select 1 from simulou_passou_private.orders where user_id=p_actor and prep_id is not null
      and provider_mode=p_mode and status='paid'
      and (access_expires_at is null or access_expires_at>now())
      and (offer in ('all','legacy') or (p_offer='module' and offer='module' and prep_id=p_prep))) then
    return jsonb_build_object('state','owned');
  end if;
  select * into item from simulou_passou_private.orders
    where user_id=p_actor and prep_id is not null and provider_mode=p_mode and status='pending' for update;
  if found then
    if item.invoice_url is not null and item.lease_until>now() then
      if item.offer=p_offer and (p_offer='all' or item.prep_id=p_prep) then
        return jsonb_build_object('state','ready','url',item.invoice_url);
      end if;
      return jsonb_build_object('state','different_order');
    end if;
    if item.lease_until>now() or item.payment_id is not null then
      return jsonb_build_object('state','wait');
    end if;
    update simulou_passou_private.orders set status='cancelled',updated_at=now() where id=item.id;
  end if;
  insert into simulou_passou_private.orders(user_id,prep_id,provider_mode,offer,amount,lease_until,provider_state)
    values(p_actor,p_prep,p_mode,p_offer,price,now()+interval '33 minutes','creating') returning * into item;
  return jsonb_build_object('state','create','id',item.id,'name',title,'amount',item.amount,'accessMonths',item.access_months);
end $function$
;

revoke all on function "public"."sp_checkout_claim_offer"(p_actor uuid, p_prep text, p_mode text, p_offer text) from public,anon,authenticated;

grant execute on function "public"."sp_checkout_claim_offer"(p_actor uuid, p_prep text, p_mode text, p_offer text) to service_role;

CREATE OR REPLACE FUNCTION public.sp_checkout_event(p_provider text, p_mode text, p_event text, p_state text, p_amount integer DEFAULT NULL::integer)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare item simulou_passou_private.orders%rowtype; effective_state text:=case when p_state='refunded_final' then 'refunded' else p_state end;
begin
 select * into item from simulou_passou_private.orders where payment_id=p_provider and provider_mode=p_mode and prep_id is not null for update;
 if not found then return; end if;
 if p_event is null or length(p_event) not between 1 and 200 or p_state is null or p_state not in ('paid','refunded','refunded_final','cancelled')
  or (effective_state in ('paid','refunded') and p_amount is distinct from item.amount) then raise exception 'Invalid payment event' using errcode='22023'; end if;
 insert into simulou_passou_private.payment_events(event_id,order_id,status) values(p_mode||':'||p_event,item.id,effective_state) on conflict do nothing;
 if not found then return; end if;
 if effective_state='refunded' then
  update simulou_passou_private.orders set status='refunded',provider_state='refunded',refunded_at=coalesce(refunded_at,now()),updated_at=now() where id=item.id;
  update simulou_passou_private.entitlements set active=false,updated_at=now() where user_id=item.user_id and source='asaas' and payment_id=item.payment_id and active;
 elsif item.refunded_at is null and item.status<>'refunded' then
  if effective_state='paid' and item.status in ('pending','cancelled') or effective_state='cancelled' and item.status='pending' then
   update simulou_passou_private.orders set status=effective_state,provider_state=effective_state,updated_at=now() where id=item.id;
  end if;
 end if;
end $function$
;

revoke all on function "public"."sp_checkout_event"(p_provider text, p_mode text, p_event text, p_state text, p_amount integer) from public,anon,authenticated;

grant execute on function "public"."sp_checkout_event"(p_provider text, p_mode text, p_event text, p_state text, p_amount integer) to service_role;

CREATE OR REPLACE FUNCTION public.sp_checkout_known(p_provider text, p_mode text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select exists(
    select 1 from simulou_passou_private.orders
    where payment_id=p_provider and provider_mode=p_mode and prep_id is not null
  );
$function$
;

revoke all on function "public"."sp_checkout_known"(p_provider text, p_mode text) from public,anon,authenticated;

grant execute on function "public"."sp_checkout_known"(p_provider text, p_mode text) to service_role;

CREATE OR REPLACE FUNCTION public.sp_checkout_link_guest(p_actor uuid, p_email text, p_mode text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  update simulou_passou_private.orders set user_id=p_actor,updated_at=now()
    where p_actor is not null and user_id is null and guest_key is not null
      and buyer_email=lower(p_email) and provider_mode=p_mode and status='paid';
$function$
;

revoke all on function "public"."sp_checkout_link_guest"(p_actor uuid, p_email text, p_mode text) from public,anon,authenticated;

grant execute on function "public"."sp_checkout_link_guest"(p_actor uuid, p_email text, p_mode text) to service_role;

CREATE OR REPLACE FUNCTION public.sp_checkout_release_rejected(p_order uuid, p_mode text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  update simulou_passou_private.orders
  set status='cancelled',provider_state='rejected',lease_until=null,updated_at=now()
  where id=p_order and provider_mode=p_mode and status='pending'
    and provider_state='creating' and payment_id is null and invoice_url is null;
$function$
;

revoke all on function "public"."sp_checkout_release_rejected"(p_order uuid, p_mode text) from public,anon,authenticated;

grant execute on function "public"."sp_checkout_release_rejected"(p_order uuid, p_mode text) to service_role;

CREATE OR REPLACE FUNCTION public.sp_conversion_receipt(p_actor uuid, p_guest text, p_provider text, p_mode text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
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
$function$
;

revoke all on function "public"."sp_conversion_receipt"(p_actor uuid, p_guest text, p_provider text, p_mode text) from public,anon,authenticated;

grant execute on function "public"."sp_conversion_receipt"(p_actor uuid, p_guest text, p_provider text, p_mode text) to service_role;

CREATE OR REPLACE FUNCTION public.sp_feedback_inbox(p_actor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
  if not exists(select 1 from simulou_passou_private.administrators where user_id=p_actor) then
    raise exception 'Administrator required' using errcode='PT403';
  end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('message',message,'createdAt',created_at) order by created_at desc),'[]'::jsonb)
    from (select message,created_at from simulou_passou_private.student_feedback order by created_at desc limit 100) recent);
end $function$
;

revoke all on function "public"."sp_feedback_inbox"(p_actor uuid) from public,anon,authenticated;

grant execute on function "public"."sp_feedback_inbox"(p_actor uuid) to service_role;

CREATE OR REPLACE FUNCTION public.sp_feedback_submit(p_actor uuid, p_message text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  perform pg_advisory_xact_lock(hashtextextended('sp-feedback:'||p_actor,0));
  if (select count(*) from simulou_passou_private.student_feedback
      where user_id=p_actor and created_at>now()-interval '1 hour')>=5 then
    raise exception 'Feedback rate limit' using errcode='PT429';
  end if;
  insert into simulou_passou_private.student_feedback(user_id,message) values(p_actor,p_message);
end $function$
;

revoke all on function "public"."sp_feedback_submit"(p_actor uuid, p_message text) from public,anon,authenticated;

grant execute on function "public"."sp_feedback_submit"(p_actor uuid, p_message text) to service_role;

CREATE OR REPLACE FUNCTION public.sp_mail_reserve(p_recipient text, p_client text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare requested_at timestamptz:=clock_timestamp(); bucket record;
begin
 if p_recipient is null or p_recipient !~ '^[a-f0-9]{64}$' or (p_client is not null and p_client !~ '^[a-f0-9]{64}$') then raise exception 'Invalid mail limit key'; end if;
 for bucket in select * from (values
  ('mail:global',interval '1 hour',100),('mail:client:'||p_client,interval '15 minutes',6),('mail:recipient:'||p_recipient,interval '10 minutes',1)
 ) limits(scope,period,max_hits) where scope is not null loop
  insert into simulou_passou_private.mail_limits as current_limit(scope,started_at,hits) values(bucket.scope,requested_at,1)
  on conflict(scope) do update set
   started_at=case when current_limit.started_at+bucket.period<=requested_at then requested_at else current_limit.started_at end,
   hits=case when current_limit.started_at+bucket.period<=requested_at then 1 else current_limit.hits+1 end
   where current_limit.started_at+bucket.period<=requested_at or current_limit.hits<bucket.max_hits;
  if not found then raise sqlstate 'PT429' using message='Mail request limit'; end if;
 end loop;
 delete from simulou_passou_private.mail_limits where started_at<requested_at-interval '2 days';
end $function$
;

revoke all on function "public"."sp_mail_reserve"(p_recipient text, p_client text) from public,anon,authenticated;

grant execute on function "public"."sp_mail_reserve"(p_recipient text, p_client text) to service_role;

CREATE OR REPLACE FUNCTION public.sp_module_access(p_actor uuid, p_user uuid, p_active boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if not exists(select 1 from simulou_passou_private.administrators where user_id=p_actor) then
    raise exception 'Administrator required' using errcode='42501';
  end if;
  if not exists(select 1 from simulou_passou_private.members where user_id=p_user) then raise exception 'Unknown member'; end if;
  insert into simulou_passou_private.entitlements(user_id,active,source) values(p_user,p_active,'manual')
  on conflict(user_id) do update set active=excluded.active,source='manual',payment_id=null,updated_at=now();
end $function$
;

revoke all on function "public"."sp_module_access"(p_actor uuid, p_user uuid, p_active boolean) from public,anon,authenticated;

grant execute on function "public"."sp_module_access"(p_actor uuid, p_user uuid, p_active boolean) to service_role;

CREATE OR REPLACE FUNCTION public.sp_product_identity(p_email text, p_auth_user uuid, p_create boolean)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  select simulou_passou_private.product_identity(p_email,p_auth_user,p_create);
$function$
;

revoke all on function "public"."sp_product_identity"(p_email text, p_auth_user uuid, p_create boolean) from public,anon,authenticated;

grant execute on function "public"."sp_product_identity"(p_email text, p_auth_user uuid, p_create boolean) to service_role;

CREATE OR REPLACE FUNCTION public.sp_purchase_access(p_order uuid, p_claim uuid)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  select simulou_passou_private.purchase_identity(p_order,p_claim);
$function$
;

revoke all on function "public"."sp_purchase_access"(p_order uuid, p_claim uuid) from public,anon,authenticated;

grant execute on function "public"."sp_purchase_access"(p_order uuid, p_claim uuid) to service_role;

CREATE OR REPLACE FUNCTION public.sp_purchase_combined_record(p_order uuid, p_claim uuid, p_id text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if p_id is null or length(p_id)>100 then raise exception 'Invalid purchase message'; end if;
  update simulou_passou_private.purchase_mail set message_id=p_id,message_status='accepted'
  where order_id=p_order and claim_token=p_claim and sent_at is null;
  if not found then raise exception 'Purchase claim expired'; end if;
end $function$
;

revoke all on function "public"."sp_purchase_combined_record"(p_order uuid, p_claim uuid, p_id text) from public,anon,authenticated;

grant execute on function "public"."sp_purchase_combined_record"(p_order uuid, p_claim uuid, p_id text) to service_role;

CREATE OR REPLACE FUNCTION public.sp_purchase_delivery_record(p_order uuid, p_id text, p_status text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  update simulou_passou_private.purchase_mail set
    confirmation_status=case when confirmation_id=p_id then left(p_status,40) else confirmation_status end,
    access_status=case when access_id=p_id then left(p_status,40) else access_status end,
    message_status=case when message_id=p_id then left(p_status,40) else message_status end
  where order_id=p_order and p_id in (confirmation_id,access_id,message_id);
$function$
;

revoke all on function "public"."sp_purchase_delivery_record"(p_order uuid, p_id text, p_status text) from public,anon,authenticated;

grant execute on function "public"."sp_purchase_delivery_record"(p_order uuid, p_id text, p_status text) to service_role;

CREATE OR REPLACE FUNCTION public.sp_purchase_mail_audit(p_order uuid)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  select jsonb_build_object('email',coalesce(o.buyer_email,(select i.email from simulou_passou_private.product_identities i where i.member_user_id=o.user_id)),'confirmationId',q.confirmation_id,'accessId',q.access_id,'messageId',q.message_id)
  from simulou_passou_private.orders o join simulou_passou_private.purchase_mail q on q.order_id=o.id
  where o.id=p_order;
$function$
;

revoke all on function "public"."sp_purchase_mail_audit"(p_order uuid) from public,anon,authenticated;

grant execute on function "public"."sp_purchase_mail_audit"(p_order uuid) to service_role;

CREATE OR REPLACE FUNCTION public.sp_purchase_mail_claim(p_mode text)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  with ready as (
    select q.order_id from simulou_passou_private.purchase_mail q
    join simulou_passou_private.orders o on o.id=q.order_id
    where o.status='paid' and o.provider_mode=p_mode and q.sent_at is null
      and q.next_at<=now() and q.queued_at>now()-interval '23 hours'
    order by q.next_at limit 4 for update of q skip locked
  ), claimed as (
    update simulou_passou_private.purchase_mail q
    set claim_token=gen_random_uuid(),attempts=q.attempts+1,
      next_at=now()+interval '1 minute'*least(60,power(2,least(q.attempts,6)))
    from ready where q.order_id=ready.order_id returning q.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',o.id,'token',c.claim_token,'userId',o.user_id,'email',coalesce(o.buyer_email,(select i.email from simulou_passou_private.product_identities i where i.member_user_id=o.user_id)),
    'name',o.buyer_name,'offer',o.offer,'amount',o.amount,'expiresAt',o.access_expires_at,'accessMonths',o.access_months,
    'messageId',c.message_id,'contentCipher',c.content_cipher,'generation',c.message_generation,
    'module',(select p->>'name' from simulou_passou_private.catalog,
      jsonb_array_elements(body->'preparations') p where p->>'id'=o.prep_id limit 1)
  )),'[]'::jsonb) from claimed c join simulou_passou_private.orders o on o.id=c.order_id;
$function$
;

revoke all on function "public"."sp_purchase_mail_claim"(p_mode text) from public,anon,authenticated;

grant execute on function "public"."sp_purchase_mail_claim"(p_mode text) to service_role;

CREATE OR REPLACE FUNCTION public.sp_purchase_mail_finish(p_order uuid, p_claim uuid, p_error text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  update simulou_passou_private.purchase_mail
  set sent_at=case when p_error is null then now() end,
      claim_token=null,last_error=left(p_error,64)
  where order_id=p_order and claim_token=p_claim and sent_at is null;
$function$
;

revoke all on function "public"."sp_purchase_mail_finish"(p_order uuid, p_claim uuid, p_error text) from public,anon,authenticated;

grant execute on function "public"."sp_purchase_mail_finish"(p_order uuid, p_claim uuid, p_error text) to service_role;

CREATE OR REPLACE FUNCTION public.sp_purchase_mail_snapshot(p_order uuid, p_claim uuid, p_cipher text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare saved text;
begin
  if p_cipher is null or length(p_cipher)>100000 then raise exception 'Invalid purchase envelope'; end if;
  update simulou_passou_private.purchase_mail q set content_cipher=coalesce(q.content_cipher,p_cipher)
  where q.order_id=p_order and q.claim_token=p_claim and q.sent_at is null
    and exists(select 1 from simulou_passou_private.orders o where o.id=q.order_id and o.status='paid')
  returning content_cipher into saved;
  if not found then raise exception 'Purchase claim expired'; end if;
  return saved;
end $function$
;

revoke all on function "public"."sp_purchase_mail_snapshot"(p_order uuid, p_claim uuid, p_cipher text) from public,anon,authenticated;

grant execute on function "public"."sp_purchase_mail_snapshot"(p_order uuid, p_claim uuid, p_cipher text) to service_role;

CREATE OR REPLACE FUNCTION public.sp_purchase_message_record(p_order uuid, p_claim uuid, p_kind text, p_id text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if p_kind not in ('confirmation','access') or p_id is null or length(p_id)>100 then
    raise exception 'Invalid purchase message';
  end if;
  update simulou_passou_private.purchase_mail set
    confirmation_id=case when p_kind='confirmation' then p_id else confirmation_id end,
    access_id=case when p_kind='access' then p_id else access_id end,
    confirmation_status=case when p_kind='confirmation' then 'accepted' else confirmation_status end,
    access_status=case when p_kind='access' then 'accepted' else access_status end
  where order_id=p_order and claim_token=p_claim and sent_at is null;
  if not found then raise exception 'Purchase claim expired'; end if;
end $function$
;

revoke all on function "public"."sp_purchase_message_record"(p_order uuid, p_claim uuid, p_kind text, p_id text) from public,anon,authenticated;

grant execute on function "public"."sp_purchase_message_record"(p_order uuid, p_claim uuid, p_kind text, p_id text) to service_role;

CREATE OR REPLACE FUNCTION public.sp_refund_orders(p_actor uuid, p_mode text, p_admin boolean, p_order uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
begin
 if p_actor is null or (p_admin and not exists(select 1 from simulou_passou_private.administrators where user_id=p_actor)) then raise sqlstate 'PT403' using message='Access denied'; end if;
 return coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
  'id',o.id,'prepId',o.prep_id,'offer',o.offer,'amount',o.amount,'purchasedAt',o.created_at,'expiresAt',o.access_expires_at,
  'requestedAt',r.requested_at,'refundedAt',o.refunded_at,'status',o.status,
  'checkoutId',case when p_admin then o.payment_id end,'buyer',case when p_admin then coalesce(m.body->'profile'->>'name',o.buyer_name) end
 )) order by coalesce(r.requested_at,o.created_at) desc)
 from simulou_passou_private.orders o left join simulou_passou_private.refund_requests r on r.order_id=o.id
 left join simulou_passou_private.members m on p_admin and m.user_id=o.user_id
 where o.provider_mode=p_mode and o.prep_id is not null and o.payment_id is not null and o.offer in ('module','all','legacy')
 and (p_order is null or o.id=p_order) and ((p_admin and r.order_id is not null) or
  (not p_admin and o.user_id=p_actor and (o.status='paid' or o.refunded_at is not null or r.order_id is not null)))),'[]'::jsonb);
end $function$
;

revoke all on function "public"."sp_refund_orders"(p_actor uuid, p_mode text, p_admin boolean, p_order uuid) from public,anon,authenticated;

grant execute on function "public"."sp_refund_orders"(p_actor uuid, p_mode text, p_admin boolean, p_order uuid) to service_role;

CREATE OR REPLACE FUNCTION public.sp_refund_request(p_actor uuid, p_order uuid, p_mode text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare item simulou_passou_private.orders%rowtype;
begin
 if p_actor is null then raise sqlstate 'PT403' using message='Authentication required'; end if;
 select * into item from simulou_passou_private.orders where id=p_order and user_id=p_actor and provider_mode=p_mode
  and prep_id is not null and payment_id is not null and offer in ('module','all','legacy') for update;
 if not found then raise sqlstate 'PT404' using message='Compra não encontrada'; end if;
 if exists(select 1 from simulou_passou_private.refund_requests where order_id=p_order) then return; end if;
 if item.status<>'paid' then raise sqlstate 'PT409' using message='Esta compra não está confirmada para solicitar estorno'; end if;
 insert into simulou_passou_private.refund_requests(order_id) values(p_order) on conflict do nothing;
end $function$
;

revoke all on function "public"."sp_refund_request"(p_actor uuid, p_order uuid, p_mode text) from public,anon,authenticated;

grant execute on function "public"."sp_refund_request"(p_actor uuid, p_order uuid, p_mode text) to service_role;

CREATE OR REPLACE FUNCTION public.sp_runtime_commit(p_actor uuid, p_catalog_revision bigint, p_catalog jsonb, p_members jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare adm boolean; item jsonb; owner_id uuid; expected bigint; entry jsonb; collection text; row_item jsonb;
begin
  if p_actor is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  adm := exists(select 1 from simulou_passou_private.administrators where user_id=p_actor);
  if p_catalog is not null then
    if not adm then raise exception 'Administrator required' using errcode='42501'; end if;
    update simulou_passou_private.catalog set body=p_catalog,revision=revision+1,updated_at=now() where id and revision=p_catalog_revision;
    if not found then raise exception 'Concurrent catalog update' using errcode='40001'; end if;
  end if;
  -- Stable lock ordering prevents deadlocks when a teacher grades several accounts.
  for item in select value from jsonb_array_elements(p_members) order by value->>'user_id' loop
    owner_id := (item->>'user_id')::uuid;
    expected := (item->>'revision')::bigint;
    entry := item->'body';
    if not adm and owner_id<>p_actor then raise exception 'Owner mismatch' using errcode='42501'; end if;
    if entry ?| array['password','sessions','recoveries','orders','localAccess','role'] then
      raise exception 'Unsupported member state' using errcode='22023';
    end if;
    foreach collection in array array['attempts','completed','notes','studyTasks','studyPreferences','reviewMarks','focusSessions'] loop
      for row_item in select value from jsonb_array_elements(coalesce(entry->collection,'[]'::jsonb)) loop
        if (row_item->>'userId') is distinct from owner_id::text then raise exception 'Row owner mismatch' using errcode='42501'; end if;
      end loop;
    end loop;
    if expected=0 then
      insert into simulou_passou_private.members(user_id,body) values(owner_id,entry) on conflict do nothing;
    else
      update simulou_passou_private.members set body=entry,revision=revision+1,updated_at=now() where user_id=owner_id and revision=expected;
    end if;
    if not found then raise exception 'Concurrent member update' using errcode='40001'; end if;
  end loop;
end $function$
;

revoke all on function "public"."sp_runtime_commit"(p_actor uuid, p_catalog_revision bigint, p_catalog jsonb, p_members jsonb) from public,anon,authenticated;

grant execute on function "public"."sp_runtime_commit"(p_actor uuid, p_catalog_revision bigint, p_catalog jsonb, p_members jsonb) to service_role;

CREATE OR REPLACE FUNCTION public.sp_runtime_load(p_actor uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare adm boolean; entitled boolean;
begin
  -- Actor comes exclusively from Auth.getUser in the service-only gateway.
  -- FK constraints validate account existence without granting auth.users reads.
  adm := p_actor is not null and exists(select 1 from simulou_passou_private.administrators where user_id=p_actor);
  entitled := adm or exists(select 1 from simulou_passou_private.entitlements where user_id=p_actor and active);
  return jsonb_build_object(
    'admin',adm,'entitled',entitled,
    'administrator_ids',case when adm then coalesce((select jsonb_agg(user_id) from simulou_passou_private.administrators),'[]'::jsonb) else '[]'::jsonb end,
    'checkout_enabled',(select checkout_enabled from simulou_passou_private.settings where id),
    'catalog',(select jsonb_build_object('revision',revision,'body',body) from simulou_passou_private.catalog where id),
    'members',coalesce((select jsonb_agg(jsonb_build_object('user_id',user_id,'revision',revision,'body',body)) from simulou_passou_private.members where p_actor is not null and (adm or user_id=p_actor)),'[]'::jsonb),
    'orders',coalesce((select jsonb_agg(jsonb_build_object('id',id,'userId',user_id,'prepId',prep_id,'providerMode',provider_mode,'offer',offer,'amount',amount,'status',status,'invoiceUrl',invoice_url,'createdAt',created_at,'accessExpiresAt',access_expires_at,'annualAccess',annual_access,'accessMonths',access_months)) from simulou_passou_private.orders where p_actor is not null and (adm or user_id=p_actor)),'[]'::jsonb),
    'active_users',coalesce((select jsonb_agg(user_id) from simulou_passou_private.entitlements where active and p_actor is not null and (adm or user_id=p_actor)),'[]'::jsonb)
  );
end $function$
;

revoke all on function "public"."sp_runtime_load"(p_actor uuid) from public,anon,authenticated;

grant execute on function "public"."sp_runtime_load"(p_actor uuid) to service_role;

CREATE OR REPLACE FUNCTION simulou_passou_private.product_identity(p_email text, p_auth_user uuid, p_create boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  recipient text:=lower(btrim(p_email));
  item simulou_passou_private.product_identities%rowtype;
  legacy auth.users%rowtype;
  account auth.users%rowtype;
  new_id uuid;
begin
  if p_auth_user is not null then
    if p_email is not null or p_create then raise exception 'Invalid identity lookup'; end if;
    select * into item from simulou_passou_private.product_identities where auth_user_id=p_auth_user;
    if not found then return null; end if;
  else
    if recipient is null or length(recipient)>254 or recipient !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then raise exception 'Invalid product recipient'; end if;
    select * into item from simulou_passou_private.product_identities where email=recipient;
    if not found then
      select u.* into legacy from auth.users u where lower(u.email)=recipient and u.deleted_at is null
      and (exists(select 1 from simulou_passou_private.members m where m.user_id=u.id)
        or exists(select 1 from simulou_passou_private.administrators a where a.user_id=u.id)
        or exists(select 1 from simulou_passou_private.orders o where o.user_id=u.id and o.status='paid')) limit 1;
      if not p_create then
        if legacy.id is null then return null; end if;
        return jsonb_build_object('email',recipient,'name',coalesce(legacy.raw_user_meta_data->>'name','Participante'),
          'memberId',legacy.id,'exists',false,'legacy',true);
      end if;
      new_id:=gen_random_uuid();
      insert into simulou_passou_private.product_identities(email,auth_user_id,member_user_id)
      values(recipient,new_id,coalesce(legacy.id,new_id)) on conflict(email) do nothing;
      select * into strict item from simulou_passou_private.product_identities where email=recipient;
    end if;
  end if;
  select * into account from auth.users where id=item.auth_user_id and deleted_at is null;
  return jsonb_build_object('email',item.email,'authUserId',item.auth_user_id,'memberId',item.member_user_id,
    'authEmail',item.auth_email,
    'name',coalesce(account.raw_user_meta_data->>'name',legacy.raw_user_meta_data->>'name','Participante'),
    'exists',account.id is not null,'confirmed',account.email_confirmed_at is not null,
    'legacy',item.member_user_id<>item.auth_user_id);
end $function$
;

revoke all on function "simulou_passou_private"."product_identity"(p_email text, p_auth_user uuid, p_create boolean) from public,anon,authenticated;

grant execute on function "simulou_passou_private"."product_identity"(p_email text, p_auth_user uuid, p_create boolean) to service_role;

CREATE OR REPLACE FUNCTION simulou_passou_private.purchase_identity(p_order uuid, p_claim uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  item simulou_passou_private.orders%rowtype;
  provision simulou_passou_private.purchase_accounts%rowtype;
  account auth.users%rowtype;
  product jsonb;
  recipient text;
begin
  select o.* into item from simulou_passou_private.orders o
  join simulou_passou_private.purchase_mail q on q.order_id=o.id
  where o.id=p_order and o.status='paid' and q.claim_token=p_claim and q.sent_at is null for update of q;
  if not found then raise exception 'Purchase claim expired'; end if;
  recipient:=lower(coalesce(item.buyer_email,
    (select i.email from simulou_passou_private.product_identities i where i.member_user_id=item.user_id),
    (select email from auth.users where id=item.user_id)));
  product:=simulou_passou_private.product_identity(recipient,null,true);
  select * into account from auth.users where id=(product->>'authUserId')::uuid and deleted_at is null;
  select * into provision from simulou_passou_private.purchase_accounts where email=recipient for update;
  if provision.email is null and account.id is null then
    insert into simulou_passou_private.purchase_accounts(email,user_id,first_order)
    values(recipient,(product->>'authUserId')::uuid,item.id) on conflict(email) do nothing;
    select * into strict provision from simulou_passou_private.purchase_accounts where email=recipient for update;
  end if;
  if account.id is not null then
    if provision.user_id=account.id and provision.initial_hash is null then
      update simulou_passou_private.purchase_accounts set initial_hash=md5(account.encrypted_password)
      where email=recipient returning * into provision;
    end if;
    update simulou_passou_private.orders set user_id=(product->>'memberId')::uuid where id=item.id and user_id is null;
  end if;
  return product||jsonb_build_object('name',coalesce(item.buyer_name,'Participante'),'create',account.id is null,
    'userId',(product->>'authUserId')::uuid,
    'provisional',provision.first_order=item.id and (account.id is null or
      (account.id=provision.user_id and provision.initial_hash=md5(account.encrypted_password))));
end $function$
;

revoke all on function "simulou_passou_private"."purchase_identity"(p_order uuid, p_claim uuid) from public,anon,authenticated;

grant execute on function "simulou_passou_private"."purchase_identity"(p_order uuid, p_claim uuid) to service_role;

CREATE OR REPLACE FUNCTION simulou_passou_private.queue_purchase_mail()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.status='paid' and old.status is distinct from 'paid'
    and new.provider_mode in ('production','sandbox') and new.offer in ('module','all') then
    insert into simulou_passou_private.purchase_mail(order_id) values(new.id)
    on conflict do nothing;
  end if;
  return new;
end $function$
;

revoke all on function "simulou_passou_private"."queue_purchase_mail"() from public,anon,authenticated;

grant execute on function "simulou_passou_private"."queue_purchase_mail"() to service_role;

CREATE OR REPLACE FUNCTION simulou_passou_private.sp_set_annual_access()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.offer in ('all','module') and new.annual_access and new.status='paid' and new.access_expires_at is null then
    new.access_expires_at:=now()+make_interval(months=>new.access_months);
  end if;
  return new;
end $function$
;

revoke all on function "simulou_passou_private"."sp_set_annual_access"() from public,anon,authenticated;

grant execute on function "simulou_passou_private"."sp_set_annual_access"() to service_role;

commit;

