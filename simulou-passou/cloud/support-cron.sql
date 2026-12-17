select cron.schedule('simulou-passou-whatsapp-welcome','* * * * *',$job$
  select net.http_post(
    url := 'https://xtljarsgajzhdnaseyrs.supabase.co/functions/v1/simulou-passou-api/api/internal/whatsapp-welcome',
    headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer '||key.decrypted_secret),
    body := '{}'::jsonb,timeout_milliseconds := 60000
  ) from vault.decrypted_secrets key
  where key.name='service_role_key' and exists (
    select 1 from simulou_passou_private.whatsapp_welcome q join simulou_passou_private.orders o on o.id=q.order_id
    where q.status='pending' and q.next_at<=now() and q.attempts<5 and o.status='paid' and o.provider_mode='production'
      and q.queued_at>now()-interval '24 hours'
  ) and exists(select 1 from simulou_passou_private.support_settings where welcome_enabled);
$job$);
