import {createCloudGateway} from './gateway.mjs';
import itemImage from './checkout-image.mjs';
const mode=Deno.env.get('SP_ASAAS_MODE')||'production';
const gateway=createCloudGateway({
  supabaseUrl:Deno.env.get('SUPABASE_URL'),
  serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),
  publishableKey:Deno.env.get('SUPABASE_ANON_KEY'),
  resendKey:Deno.env.get('SP_RESEND_API_KEY')||Deno.env.get('RESEND_API_KEY'),
  purchaseMailKey:Deno.env.get('SP_RESEND_API_KEY')||Deno.env.get('RESEND_API_KEY'),
  guestCheckoutEnabled:true,
  accountIsolation:true,
  whatsappConfig:{url:Deno.env.get('SP_UAZAPI_URL'),token:Deno.env.get('SP_UAZAPI_TOKEN')},
  checkoutConfig:{
    itemImage,
    apiKey:mode==='production'?(Deno.env.get('ASAAS_API_KEY')||Deno.env.get('SP_ASAAS_API_KEY')):Deno.env.get('SP_ASAAS_API_KEY'),
    webhookToken:Deno.env.get('SP_ASAAS_WEBHOOK_TOKEN')||(mode==='production'?(Deno.env.get('CHECKOUT_ASAAS_WEBHOOK_TOKEN')||Deno.env.get('ASAAS_WEBHOOK_SECRET')):undefined),
    mode,
  },
  allowedOrigins:['https://simuloupassou.com.br','https://www.simuloupassou.com.br','https://logosiabrasil.com','https://logos-ia-simulou-passou.pqaykh.easypanel.host'],
});
Deno.serve(gateway);
