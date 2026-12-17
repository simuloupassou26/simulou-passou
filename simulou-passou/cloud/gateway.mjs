import {createCheckout} from './checkout.mjs';
import {createAccountMail,createPurchaseMail,createRegistrationMail,createMailAudit,createAccountMailStatus,recoveryKeyPattern} from './branded-mail.mjs';
import {createPurchaseAccess} from './purchase-access.mjs';
import {openAuthLink,sealProductCookie,openProductCookie} from './auth-links.mjs';
import {createProductAuth} from './product-auth.mjs';
import {paidAccess} from './access-policy.mjs';
import {clientReport} from './client-report.mjs';
import {createWhatsApp,normalizePhone} from './whatsapp.mjs';
import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {Readable} from 'node:stream';
import {Buffer} from 'node:buffer';
import {createApp} from '../server.mjs';
import {seed} from '../seed.mjs';
import {publicDemo} from '../sample-quiz.mjs';

const personal=['attempts','completed','notes','studyTasks','studyPreferences','focusSessions'];
const catalogKeys=['preparations','materials','questions','quizzes'];
const analyticsClientEvents=new Set(['page_view','section_view','cta_click','view_item','begin_checkout','checkout_submit','add_payment_info','payment_return']);
const analyticsUuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const fault=(status,message,code)=>Object.assign(new Error(message),{status,code});
const copy=x=>structuredClone(x);
const canonical=x=>Array.isArray(x)?x.map(canonical):x&&typeof x==='object'?Object.fromEntries(Object.keys(x).sort().map(k=>[k,canonical(x[k])])):x;
const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
const cookies=header=>Object.fromEntries((header||'').split(';').map(v=>v.trim().split(/=(.*)/s)).filter(v=>v.length>1).map(([k,v])=>[k,v]));
const analyticsText=(value,max,pattern)=>{
  if(typeof value!=='string')return null;
  const clean=value.trim();
  if(!clean||clean.length>max||/[\u0000-\u001f\u007f]/.test(clean)||pattern&&!pattern.test(clean))return null;
  return clean;
};
export function sanitizeAnalyticsAttribution(input){
  if(!input||typeof input!=='object'||Array.isArray(input)||!analyticsUuid.test(input.session_id||''))return null;
  const device=['mobile','tablet','desktop'].includes(input.device_class)?input.device_class:null;
  return {
    session_id:input.session_id.toLowerCase(),
    path:analyticsText(input.path,240,/^\//)||'/checkout',
    device_class:device,
    viewport_bucket:analyticsText(input.viewport_bucket,30,/^[a-z0-9_-]+$/i),
    referrer_host:analyticsText(input.referrer_host,253,/^[a-z0-9.-]+$/i),
    utm_source:analyticsText(input.utm_source,160),utm_medium:analyticsText(input.utm_medium,160),
    utm_campaign:analyticsText(input.utm_campaign,200),utm_content:analyticsText(input.utm_content,200),
    utm_term:analyticsText(input.utm_term,200),
    meta_campaign_id:analyticsText(input.meta_campaign_id,32,/^[0-9]{5,32}$/),
    meta_adset_id:analyticsText(input.meta_adset_id,32,/^[0-9]{5,32}$/),
    meta_ad_id:analyticsText(input.meta_ad_id,32,/^[0-9]{5,32}$/),
    fbclid_present:input.fbclid_present===true,
    variant:analyticsText(input.variant,80,/^[a-z0-9_.-]+$/i),
  };
}
export function sanitizeAnalyticsBatch(input,now=Date.now()){
  if(!input||typeof input!=='object'||Array.isArray(input)||!Array.isArray(input.events)||input.events.length<1||input.events.length>20)return [];
  return input.events.flatMap(item=>{
    if(!item||typeof item!=='object'||Array.isArray(item)||!analyticsUuid.test(item.event_id||'')||!analyticsClientEvents.has(item.event_name))return [];
    const attribution=sanitizeAnalyticsAttribution(item);if(!attribution)return [];
    const parsed=Date.parse(item.client_at);const clientAt=Number.isFinite(parsed)&&parsed>=now-86400000&&parsed<=now+300000?new Date(parsed).toISOString():new Date(now).toISOString();
    const offer=['module','all'].includes(item.offer)?item.offer:null;
    return [{event_id:item.event_id.toLowerCase(),event_name:item.event_name,client_at:clientAt,...attribution,
      section_id:analyticsText(item.section_id,80,/^[a-z0-9_.-]+$/i),
      cta_id:analyticsText(item.cta_id,100,/^[a-z0-9_.-]+$/i),offer,
      prep_id:analyticsText(item.prep_id,80,/^[a-z0-9-]+$/i)}];
  });
}
class Capture {
  headers={};status=200;headersSent=false;body='';
  setHeader(k,v){this.headers[k.toLowerCase()]=v;}
  writeHead(status,headers={}){this.status=status;for(const [k,v] of Object.entries(headers))this.setHeader(k,v);this.headersSent=true;}
  end(value=''){this.body=String(value);}
}
export function createCloudGateway({supabaseUrl,serviceKey,publishableKey,allowedOrigins,basePath='/simulou-passou',fetchImpl=fetch,now=()=>Date.now(),checkoutConfig,resendKey,purchaseMailKey,guestCheckoutEnabled=false,accountIsolation=true,whatsappConfig={}}){
  if(!supabaseUrl||!serviceKey||!publishableKey||!allowedOrigins?.length)throw new Error('Missing server configuration');
  const origins=new Set(allowedOrigins),cookiePath=basePath+'/api';
  async function supa(path,{method='GET',body,token,key=serviceKey}={}){
    const response=await fetchImpl(supabaseUrl+path,{method,headers:{apikey:key,Authorization:'Bearer '+(token||key),'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw fault(response.status,'Falha no serviço de dados.',data.code||data.error_code);
    return data;
  }
  const rpc=(name,body)=>supa('/rest/v1/rpc/'+name,{method:'POST',body});
  const productAuth=accountIsolation?createProductAuth({supa,rpc,publishableKey,fault,serviceKey,baseUrl:allowedOrigins[0]+basePath}):null;
  const sessionNames=accountIsolation?['sp_product_access','sp_product_refresh','sp_product_recovery']:['sp_access','sp_refresh','sp_recovery'];
  const checkout=createCheckout({config:checkoutConfig,fetchImpl,origin:allowedOrigins[0],basePath,rpc,fault});
  const whatsapp=createWhatsApp({...whatsappConfig,fetchImpl});
  const recoveryPage=allowedOrigins[0]+basePath;
  const openProductLink=(value,purpose)=>{
    for(const origin of allowedOrigins){
      try{return openAuthLink(value,{purpose,baseUrl:origin+basePath,serviceKey,now:now()});}catch{}
    }
    throw new Error('Invalid product link');
  };
  const accountMail=resendKey?createAccountMail({supa,fetchImpl,baseUrl:recoveryPage,resendKey,fault,serviceKey,now}):null;
  const purchaseAccess=createPurchaseAccess({supa,rpc,serviceKey});
  const purchaseMail=purchaseMailKey?createPurchaseMail({purchaseAccess,supa,rpc,serviceKey,fetchImpl,baseUrl:recoveryPage,resendKey:purchaseMailKey,now}):null;
  const registrationMail=resendKey?createRegistrationMail({supa,fetchImpl,baseUrl:recoveryPage,resendKey,serviceKey,now}):null;
  const mailAudit=purchaseMailKey?createMailAudit({rpc,fetchImpl,resendKey:purchaseMailKey}):null;
  const accountMailStatus=resendKey?createAccountMailStatus({fetchImpl,resendKey}):null;
  const digest=value=>createHash('sha256').update(value).digest();
  const workerAuth=digest('Bearer '+serviceKey);
  // A project can issue equivalent service-role JWTs with different bytes.
  // Validate another token's authority at the project's Data API, using a
  // read-only RPC whose EXECUTE grant belongs exclusively to service_role.
  const projectRef=new URL(supabaseUrl).hostname.match(/^([a-z0-9]{20})\.supabase\.(?:co|in)$/)?.[1];
  const authorizedWorker=async req=>{
    const authorization=req.headers.get('authorization')||'';
    if(timingSafeEqual(digest(authorization),workerAuth))return true;
    const token=authorization.match(/^Bearer ([A-Za-z0-9._-]{20,4096})$/i)?.[1];
    if(!token)return false;
    let claims;
    try{claims=JSON.parse(Buffer.from(token.split('.')[1]||'','base64url').toString('utf8'));}catch{return false;}
    if(claims?.role!=='service_role'||(projectRef&&claims.ref!==projectRef))return false;
    try{
      const proof=await supa('/rest/v1/rpc/sp_checkout_known',{method:'POST',key:publishableKey,token,
        body:{p_provider:'sp-internal-auth-scope-check',p_mode:checkout.mode}});
      return typeof proof==='boolean';
    }catch(error){
      if(error.status>=500)throw fault(503,'A autenticação do processo está temporariamente indisponível.');
      return false;
    }
  };
  const mailKey=value=>createHash('sha256').update(serviceKey+'\n'+value).digest('hex');
  const reserveMail=async(email,client)=>{
    try{await rpc('sp_mail_reserve',{p_recipient:mailKey(email),p_client:client?mailKey(client):null});}
    catch(error){throw fault(error.status===429?429:503,error.status===429?'Aguarde alguns minutos antes de pedir outro link.':'O envio de e-mail está temporariamente indisponível. Tente novamente em alguns minutos.');}
  };
  return async function gateway(req){
    const headers=new Headers({'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
    const origin=req.headers.get('origin');
    if(origins.has(origin)){headers.set('Access-Control-Allow-Origin',origin);headers.set('Access-Control-Allow-Credentials','true');headers.set('Vary','Origin');}
    const finish=(value,status=200)=>new Response(JSON.stringify(value),{status,headers});
    const cookieValue=(name,value)=>value&&accountIsolation&&sessionNames.includes(name)?sealProductCookie(value,{name,path:cookiePath,serviceKey}):value;
    const cookie=(name,value,age)=>headers.append('Set-Cookie',`${name}=${cookieValue(name,value)}; Path=${cookiePath}; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`);
    const recoveryCookie=(value,age)=>headers.append('Set-Cookie',`${sessionNames[2]}=${cookieValue(sessionNames[2],value)}; Path=${cookiePath}/auth/reset; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`);
    const clear=()=>{cookie(sessionNames[0],'',0);cookie(sessionNames[1],'',0);};
    const setSession=session=>{cookie(sessionNames[0],session.access_token,Number(session.expires_in)||3600);cookie(sessionNames[1],session.refresh_token,7*86400);};
    let user=null;
    try{
      const url=new URL(req.url),path=url.pathname.replace(/^.*\/simulou-passou-api(?=\/)/,'').replace(/^\/simulou-passou(?=\/)/,'');
      if(path==='/api/internal/account-mail'&&req.method==='POST'){
        if(!await authorizedWorker(req))return finish({error:'Operação não autorizada.'},403);
        if(!accountMail||!productAuth)throw fault(503,'Envio do produto indisponível.');
        const raw=await req.text();if(raw.length>1024)throw fault(413,'Conteúdo muito grande.');
        let input;try{input=JSON.parse(raw);}catch{throw fault(400,'Solicitação inválida.');}
        const email=String(input.email||'').trim().toLowerCase();
        if(email.length>254||!/^\S+@\S+\.\S+$/.test(email))throw fault(400,'Informe um e-mail válido.');
        if(input.action==='status')return finish(await accountMailStatus({id:input.messageId,email}));
        if(input.action!=='recover')throw fault(400,'Operação inválida.');
        const account=await productAuth.recovery(email);if(!account)throw fault(404,'Conta do simulador não encontrada.');
        try{const id=await accountMail({email,authEmail:account.authEmail});return finish({accepted:true,messageId:id,product:'simulou-passou'});}
        catch(error){throw fault(503,'O envio do produto falhou.',error.mailError||error.code||'account_mail_failed');}
      }
      if(path==='/api/internal/product-auth/probe'&&req.method==='POST'){
        if(!await authorizedWorker(req))return finish({error:'Operação não autorizada.'},403);
        if(!productAuth)return finish({error:'Isolamento indisponível.'},503);
        return finish(await productAuth.probe());
      }
      if(path==='/api/internal/purchase-mail/audit'&&req.method==='GET'){
        if(!await authorizedWorker(req))return finish({error:'Operação não autorizada.'},403);
        const id=url.searchParams.get('order');
        if(!/^[0-9a-f-]{36}$/.test(id||''))return finish({error:'Pedido inválido.'},400);
        return finish(mailAudit?await mailAudit(id):{error:'mail_unavailable'});
      }
      if(path==='/api/internal/whatsapp-welcome'&&req.method==='POST'){
        if(!await authorizedWorker(req))return finish({error:'Operação não autorizada.'},403);
        if(!whatsapp.configured)return finish({error:'WhatsApp não configurado.'},503);
        const settings=await rpc('sp_support_public',{}),connection=await whatsapp.status();
        if(!connection.connected||!connection.number||connection.number!==settings?.phone)return finish({error:'Conexão de suporte indisponível.'},503);
        const orders=await rpc('sp_whatsapp_claim',{}),results=[];
        for(const order of orders){
          const result=await whatsapp.send(order);
          await rpc('sp_whatsapp_finish',{p_order:order.id,p_claim:order.token,p_status:result.status,p_error:result.error||null,p_provider:result.id||null,p_retry_seconds:Math.ceil(result.retryAfter||300)});
          results.push(result.status);
        }
        return finish({sent:results.filter(s=>s==='sent').length,review:results.filter(s=>s!=='sent').length});
      }
      if(path==='/api/internal/purchase-mail'&&req.method==='POST'){
        if(!await authorizedWorker(req))return finish({error:'Operação não autorizada.'},403);
        if(!purchaseMail)return finish({error:'Envio indisponível.'},503);
        const orders=await rpc('sp_purchase_mail_claim',{p_mode:checkout.mode});
        const results=await Promise.all(orders.map(async order=>{
          let error;
          try{error=await purchaseMail(order);}catch{error='mail_request_failed';}
          await rpc('sp_purchase_mail_finish',{p_order:order.id,p_claim:order.token,p_error:error});
          return error===null;
        }));
        return finish({sent:results.filter(Boolean).length,failed:results.filter(result=>!result).length});
      }
      if(req.method==='OPTIONS'){if(!origins.has(origin))return finish({error:'Origem não autorizada.'},403);headers.set('Access-Control-Allow-Methods','GET,POST,PATCH,DELETE,OPTIONS');headers.set('Access-Control-Allow-Headers','Content-Type');return new Response(null,{status:204,headers});}
      if(!['GET','POST','PATCH','DELETE'].includes(req.method))return finish({error:'Método não permitido.'},405);
      const webhook=path==='/api/payments/asaas'&&req.method==='POST';
      if(!webhook&&req.method!=='GET'&&!origins.has(origin))return finish({error:'Origem não autorizada.'},403);
      if(!path.startsWith('/api/'))return finish({error:'Operação não encontrada.'},404);
      let body={};
      if(req.method!=='GET'){
        if(Number(req.headers.get('content-length')||0)>1000000)throw fault(413,'Conteúdo muito grande.');
        const reader=req.body?.getReader();let size=0;const chunks=[];
        if(reader)for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>1000000){await reader.cancel();throw fault(413,'Conteúdo muito grande.');}chunks.push(value);}
        const all=new Uint8Array(size);let offset=0;for(const chunk of chunks){all.set(chunk,offset);offset+=chunk.byteLength;}
        try{body=size?JSON.parse(new TextDecoder().decode(all)):{};}catch{throw fault(400,'Solicitação inválida.');}
        if(!body||typeof body!=='object'||Array.isArray(body))throw fault(400,'Solicitação inválida.');
      }
      if(webhook)return finish(await checkout.handleWebhook(req,body));
      const jar=cookies(req.headers.get('cookie'));
      if(accountIsolation)for(const name of sessionNames)if(jar[name]){
        try{jar[name]=openProductCookie(jar[name],{name,path:cookiePath,serviceKey});}
        catch{delete jar[name];if(name===sessionNames[2])recoveryCookie('',0);else cookie(name,'',0);}
      }
      let token=jar[sessionNames[0]],refreshedSession=null;
      if(accountIsolation&&(jar.sp_access||jar.sp_refresh)){cookie('sp_access','',0);cookie('sp_refresh','',0);}
      const sample=publicDemo({path,method:req.method,body,cookie:jar.sp_sample,secret:serviceKey,now:now(),
        issueCookie:(value,age)=>headers.append('Set-Cookie',`sp_sample=${value}; Path=${cookiePath}/sample; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`)});
      if(sample)return finish(sample.data,sample.status);
      if(path==='/api/analytics/events'&&req.method==='POST'){
        const events=sanitizeAnalyticsBatch(body,now());
        if(events.length<1)throw fault(400,'Eventos de medição inválidos.');
        const accepted=await rpc('sp_analytics_ingest',{p_events:events});
        return finish({accepted},202);
      }
      if(path==='/api/support'&&req.method==='GET')return finish(await rpc('sp_support_public',{}));
      // Public entry flows must not depend on a stale session from another tab.
      const needsSession=!['/api/auth/register','/api/auth/login','/api/auth/recover','/api/auth/confirm','/api/auth/callback'].includes(path)
        &&!(path==='/api/auth/reset'&&body.recoveryKey!=null);
      if(needsSession&&token){try{user=await supa('/auth/v1/user',{token,key:publishableKey});}catch(e){if(e.status!==401&&e.status!==403)throw e;}}
      if(needsSession&&!user&&jar[sessionNames[1]]){
        try{const session=await supa('/auth/v1/token?grant_type=refresh_token',{method:'POST',body:{refresh_token:jar[sessionNames[1]]},key:publishableKey});token=session.access_token;user=session.user;refreshedSession=session;}catch(e){if(e.status>=500)throw e;clear();}
      }
      if(user&&productAuth){user=await productAuth.resolve(user);if(!user)clear();else if(refreshedSession)setSession(refreshedSession);}
      else if(user&&refreshedSession)setSession(refreshedSession);
      if(user&&(user.is_anonymous||!user.email)){user=null;clear();}
      if(path==='/api/conversions/receipt'&&req.method==='GET'){
        const provider=url.searchParams.get('checkout');
        if(!/^[a-z0-9_-]{8,100}$/i.test(provider||''))throw fault(400,'Pedido inválido.');
        const guest=/^[a-f0-9]{64}$/.test(jar.sp_guest||'')?createHash('sha256').update(serviceKey+'\ncheckout\n'+jar.sp_guest).digest('hex'):null;
        if(!user&&!guest)throw fault(401,'Pedido indisponível.');
        const receipt=await rpc('sp_conversion_receipt',{p_actor:user?.id??null,p_guest:guest,p_provider:provider,p_mode:checkout.mode});
        if(!receipt)throw fault(404,'Pedido indisponível.');
        return finish(receipt);
      }
      if(path==='/api/health'&&req.method==='GET'){await rpc('sp_runtime_load',{p_actor:null});return finish({ok:true,module:'simulou-passou',build:'product-mail-isolation-v1',payments:checkout.configured?'configured':'disabled',guestCheckout:guestCheckoutEnabled&&checkout.configured,recoveryEmail:accountMail?'product-bound':'disabled',purchaseEmails:purchaseMail?'single-confirmation-and-access':'disabled'});}
      if(path==='/api/admin/clients'&&req.method==='GET'){
        if(!user)throw fault(401,'Entre na sua conta para continuar.');
        const context=await rpc('sp_runtime_load',{p_actor:user.id});
        if(!context.admin)throw fault(403,'Acesso exclusivo da administração.');
        return finish(clientReport(context,checkout.mode,now()));
      }
      if(path==='/api/admin/support'&&['GET','PATCH'].includes(req.method)){
        if(!user)throw fault(401,'Entre na sua conta para continuar.');
        const context=await rpc('sp_runtime_load',{p_actor:user.id});
        if(!context.admin)throw fault(403,'Acesso exclusivo da administração.');
        const connection=await whatsapp.status();
        const phone=normalizePhone(body.phone);
        if(req.method==='PATCH'&&body.phone&&!phone)throw fault(400,'Informe um WhatsApp brasileiro válido, com DDD.');
        if(req.method==='PATCH'&&body.enabled===true&&(!connection.connected||!connection.number||connection.number!==phone))throw fault(400,'Conecte na UAZAPI o mesmo número informado para o suporte antes de ativar as boas-vindas.');
        const result=await rpc('sp_support_admin',{p_actor:user.id,p_update:req.method==='PATCH',p_phone:phone,p_enabled:body.enabled===true});
        return finish({...result,connection});
      }
      if(path==='/api/admin/support/connect'&&req.method==='POST'){
        if(!user)throw fault(401,'Entre na sua conta para continuar.');
        const context=await rpc('sp_runtime_load',{p_actor:user.id});
        if(!context.admin)throw fault(403,'Acesso exclusivo da administração.');
        const phone=normalizePhone(body.phone);if(!phone)throw fault(400,'Informe o número do suporte com DDD.');
        if(!whatsapp.configured)throw fault(503,'Configure primeiro a credencial da instância de suporte no servidor.');
        return finish(await whatsapp.connect(phone));
      }
      if(path==='/api/admin/analytics'&&req.method==='GET'){
        if(!user)throw fault(401,'Entre na sua conta para continuar.');
        const endText=url.searchParams.get('to'),startText=url.searchParams.get('from');
        const end=endText?Date.parse(endText):now(),start=startText?Date.parse(startText):end-30*86400000;
        if(!Number.isFinite(start)||!Number.isFinite(end)||start>=end||end-start>370*86400000)throw fault(400,'Período de análise inválido.');
        try{return finish(await rpc('sp_analytics_report',{p_actor:user.id,p_from:new Date(start).toISOString(),p_to:new Date(end).toISOString()}));}
        catch(error){if(error.code==='42501')throw fault(403,'Acesso exclusivo da administração.');throw error;}
      }
      if(path==='/api/auth/demo'||path.includes('/demo-event'))return finish({error:'Operação de demonstração indisponível.'},404);
      if(path==='/api/auth/register'&&req.method==='POST'){
        const name=String(body.name||'').trim().slice(0,100),email=String(body.email||'').trim().toLowerCase(),password=String(body.password||'');
        if(!name||!/^\S+@\S+\.\S+$/.test(email)||password.length<8||password.length>128)throw fault(400,'Informe nome, e-mail válido e senha com 8 a 128 caracteres.');
        if(!registrationMail)throw fault(503,'O envio de e-mail está temporariamente indisponível.');
        const client=(req.headers.get('cf-connecting-ip')||req.headers.get('x-forwarded-for')?.split(',')[0]||'').trim().slice(0,80);
        await reserveMail(email,client);
        try{
          const account=productAuth?await productAuth.registration(email,name,password):null;
          if(!productAuth||account)await registrationMail({email,authEmail:account?.authEmail,password,name});
        }catch(error){
          if(![400,422].includes(error.status))throw fault(503,'Não conseguimos enviar a confirmação agora. Tente novamente em alguns minutos.');
        }
        return finish({confirmationRequired:true,message:'Confira seu e-mail para confirmar o cadastro. Se já tem uma conta, entre ou recupere sua senha.'});
      }
      if(path==='/api/auth/login'&&req.method==='POST'){
        try{const email=String(body.email||'').trim().toLowerCase(),password=String(body.password||'');const session=productAuth?await productAuth.login(email,password):await supa('/auth/v1/token?grant_type=password',{method:'POST',body:{email,password},key:publishableKey});setSession(session);return finish({ok:true});}
        catch(e){if(e.status>=500)throw e;throw fault(e.status===429?429:401,e.status===429?'Muitas tentativas. Aguarde alguns minutos.':'E-mail ou senha inválidos, ou e-mail ainda não confirmado.');}
      }
      if(path==='/api/auth/logout'&&req.method==='POST'){
        if(user&&token)await supa('/auth/v1/logout?scope=local',{method:'POST',token,key:publishableKey}).catch(()=>{});
        clear();return finish({ok:true});
      }
      if(path==='/api/auth/recover'&&req.method==='POST'){
        const email=String(body.email||'').trim().toLowerCase();
        if(email.length>254||!/^\S+@\S+\.\S+$/.test(email))throw fault(400,'Informe um e-mail válido.');
        if(!accountMail)throw fault(503,'O envio de e-mail do Simulou Passou está temporariamente indisponível.');
        const client=(req.headers.get('cf-connecting-ip')||req.headers.get('x-forwarded-for')?.split(',')[0]||'').trim().slice(0,80);
        // Infrastructure failures must not be swallowed as an unknown account.
        await reserveMail(email,client);
        try{
          const account=productAuth?await productAuth.recovery(email):null;
          if(!productAuth||account)await accountMail({email,authEmail:account?.authEmail});
        }catch(e){
          if(e.status===429)throw fault(429,'Aguarde alguns minutos antes de pedir outro link.');
          if(e.code!=='user_not_found')throw fault(503,'Não conseguimos enviar o link agora. Tente novamente em alguns minutos.',e.mailError||e.code||'account_mail_failed');
        }
        return finish({message:'Confira sua caixa de entrada e o spam. Se houver uma conta para esse e-mail, o link de recuperação será enviado.'});
      }
      if(path==='/api/auth/callback'&&req.method==='POST'){
        throw fault(401,'Abra um link emitido pelo Simulou Passou. Solicite um novo link se necessário.');
      }
      if(path==='/api/auth/confirm'&&req.method==='POST'){
        let tokenHash;
        try{tokenHash=openProductLink(body.confirmationKey,'signup');}
        catch{throw fault(401,'O link é inválido ou expirou. Solicite um novo cadastro.');}
        try{
          const session=await supa('/auth/v1/verify',{method:'POST',body:{token_hash:tokenHash,type:'signup'},key:publishableKey});
          if(!session.user?.id||!session.access_token||!session.refresh_token)throw fault(401,'Link inválido ou expirado.');
          if(productAuth&&!await productAuth.resolve(session.user))throw fault(401,'Link de outro produto. Solicite um novo cadastro.');
          setSession(session);return finish({ok:true});
        }catch(error){if(error.status>=500||error.status===429)throw error;throw fault(401,'O link é inválido ou expirou. Solicite um novo cadastro.');}
      }
      if(path==='/api/auth/reset'&&req.method==='POST'){
        const password=String(body.password||'');
        if(password.length<8||password.length>128)throw fault(400,'Use uma senha com 8 a 128 caracteres.');
        const recoveryKey=body.recoveryKey;
        let resetToken=token;
        if(recoveryKey!=null){
          if(typeof recoveryKey!=='string'||!recoveryKeyPattern.test(recoveryKey))throw fault(400,'Link inválido. Solicite um novo link.');
          let tokenHash;
          try{tokenHash=openProductLink(recoveryKey,'recovery');}
          catch{throw fault(401,'O link é inválido ou expirou. Solicite um novo link do Simulou Passou.');}
          const keyDigest=mailKey(recoveryKey);
          const [previousDigest,previousToken]=(jar[sessionNames[2]]||'').split('~');
          if(previousDigest===keyDigest&&previousToken){
            resetToken=previousToken;
          }else{
            try{
              const session=await supa('/auth/v1/verify',{method:'POST',body:{token_hash:tokenHash,type:'recovery'},key:publishableKey});
              if(!session.access_token||!session.user?.id)throw fault(401,'Link inválido ou expirado.');
              if(productAuth&&!await productAuth.resolve(session.user))throw fault(401,'Link de outro produto. Solicite um novo link do Simulou Passou.');
              resetToken=session.access_token;
              recoveryCookie(keyDigest+'~'+resetToken,300);
            }catch(e){
              if(e.status===429)throw fault(429,'Aguarde alguns minutos e tente novamente.');
              if(e.status>=500)throw e;
              throw fault(401,'O link é inválido ou expirou. Solicite um novo link.');
            }
          }
        }else{
          if(!user)throw fault(401,'Abra o link de recuperação recebido por e-mail.');
          if(typeof body.currentPassword!=='string'||body.currentPassword.length<1)throw fault(400,'Informe sua senha atual.');
          try{
            const verified=await supa('/auth/v1/token?grant_type=password',{method:'POST',key:publishableKey,body:{email:user.authEmail||user.email,password:body.currentPassword}});
            if(verified.user?.id!==(user.authId||user.id)||!verified.access_token)throw fault(401,'A senha atual está incorreta.');
            resetToken=verified.access_token;
          }catch(error){
            if(error.status>=500||error.status===429)throw error;
            throw fault(401,'A senha atual está incorreta.');
          }
        }
        try{
          await supa('/auth/v1/user',{method:'PUT',token:resetToken,key:publishableKey,body:{password}});
        }catch(e){
          if(e.code==='same_password')throw fault(422,'Escolha uma senha diferente da atual.');
          if(e.code==='weak_password')throw fault(422,'Escolha uma senha mais forte.');
          if(e.status===401||e.status===403)throw fault(401,'O link perdeu a validade. Solicite um novo link.');
          throw e;
        }
        await supa('/auth/v1/logout?scope=local',{method:'POST',token:resetToken,key:publishableKey}).catch(()=>{});
        if(recoveryKey!=null)recoveryCookie('',0);
        clear();return finish({ok:true});
      }
      if(path.startsWith('/api/auth/'))throw fault(404,'Operação não encontrada.');
      const openingOrder=path==='/api/orders'&&req.method==='POST';
      if(openingOrder&&checkout.configured&&body.offerVersion!=='semestral-20261212')throw fault(409,'Os planos foram atualizados. Atualize a página para conferir os valores e os seis meses de acesso antes de continuar.');
      if(openingOrder&&(!body||typeof body!=='object'||Array.isArray(body)))throw fault(400,'Solicitação inválida.');
      const checkoutAttribution=openingOrder?sanitizeAnalyticsAttribution(body.attribution):null;
      let checkoutDetails;
      if(openingOrder&&('method' in body||'name' in body||'phone' in body)){
        const name=typeof body.name==='string'?body.name.trim().replace(/\s+/g,' '):'';
        const rawPhone=typeof body.phone==='string'?body.phone.trim():'';
        const digits=rawPhone.replace(/\D/g,'');
        const phone=digits.length>11&&digits.startsWith('55')?digits.slice(2):digits;
        if(name.length<2||name.length>100||!/[\p{L}]/u.test(name))throw fault(400,'Informe seu nome completo.');
        if(rawPhone.length>25||!/^\+?[0-9() .-]+$/.test(rawPhone)||!(/^[1-9]\d{9,10}$/).test(phone))throw fault(400,'Informe um telefone com DDD.');
        if(!['PIX','CREDIT_CARD'].includes(body.method))throw fault(400,'Escolha Pix ou cartão de crédito.');
        checkoutDetails={name,phone,method:body.method};
      }
      if(guestCheckoutEnabled&&user?.email_confirmed_at&&(path==='/api/bootstrap'||openingOrder)){
        await rpc('sp_checkout_link_guest',{p_actor:user.id,p_email:user.email,p_mode:checkout.mode});
      }
      if(openingOrder&&!user&&guestCheckoutEnabled){
        const email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
        if(email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))throw fault(400,'Informe o e-mail que usará para acessar os simulados.');
        const previousGuest=jar.sp_guest||'';
        const nonce=/^[a-f0-9]{64}$/.test(previousGuest)?previousGuest:randomBytes(32).toString('hex');
        if(nonce!==previousGuest)cookie('sp_guest',nonce,7*86400);
        const key=createHash('sha256').update(serviceKey+'\ncheckout\n'+nonce).digest('hex');
        return finish(await checkout.create(null,body.prepId,body.offer,{key,email},checkoutDetails,checkoutAttribution));
      }
      if(!user&&path!=='/api/bootstrap')throw fault(401,'Entre na sua conta para continuar.');
      if(path==='/api/feedback'&&req.method==='POST'){
        const message=typeof body.message==='string'?body.message.trim():'';
        if(message.length<5||message.length>2000)throw fault(400,'Escreva uma opinião de 5 a 2.000 caracteres.');
        try{await rpc('sp_feedback_submit',{p_actor:user.id,p_message:message});}
        catch(error){if(error.status===429)throw fault(429,'Você já enviou várias opiniões. Tente mais tarde.');throw error;}
        return finish({ok:true},201);
      }
      if(path==='/api/feedback'&&req.method==='GET'){
        return finish(await rpc('sp_feedback_inbox',{p_actor:user.id}));
      }
      if(path==='/api/refunds'&&req.method==='GET'){
        return finish(await rpc('sp_refund_orders',{p_actor:user.id,p_mode:checkout.mode,p_admin:url.searchParams.get('admin')==='1',p_order:null}));
      }
      const refundPath=path.match(/^\/api\/refunds\/([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})(\/payment)?$/i);
      if(refundPath){
        const [,orderId,payment]=refundPath;
        if(!payment&&req.method==='POST'){
          try{await rpc('sp_refund_request',{p_actor:user.id,p_order:orderId,p_mode:checkout.mode});}
          catch(error){if(error.status===404)throw fault(404,'Compra não encontrada.');if(error.status===409)throw fault(409,'Esta compra não está disponível para solicitar estorno.');throw error;}
          return finish({ok:true});
        }
        if(payment&&req.method==='GET'){
          const orders=await rpc('sp_refund_orders',{p_actor:user.id,p_mode:checkout.mode,p_admin:true,p_order:orderId});
          if(!orders[0])throw fault(404,'Solicitação de estorno não encontrada.');
          if(orders[0].status!=='paid')throw fault(409,'A compra já não está confirmada para um novo estorno.');
          return finish(await checkout.findRefundPayment(orders[0]));
        }
        throw fault(405,'Método não permitido.');
      }
      if(openingOrder)return finish(await checkout.create(user,body.prepId,body.offer,null,checkoutDetails,checkoutAttribution));
      if(path.startsWith('/api/orders/')||path.includes('/payment'))throw fault(404,'Operação não encontrada.');
      if(/^\/api\/admin\/access\/[^/]+$/.test(path)&&req.method==='PATCH'){
        const state=await rpc('sp_runtime_load',{p_actor:user.id});if(!state.admin)throw fault(403,'Acesso exclusivo da administração.');
        await rpc('sp_module_access',{p_actor:user.id,p_user:path.split('/')[4],p_active:!!body.active});return finish({ok:true});
      }
      for(let retry=0;retry<3;retry++){
        const context=await rpc('sp_runtime_load',{p_actor:user?.id||null});
        const allUsers=new Set([...(context.active_users||[]),...(context.administrator_ids||[])]);
        if(user&&(context.admin||context.entitled))allUsers.add(user.id);
        const purchased=paidAccess(context.orders,checkout.mode,now()),paidModules=purchased.modules;
        for(const id of purchased.allUsers)allUsers.add(id);
        const db=seed();for(const key of catalogKeys)db[key]=copy(context.catalog.body[key]||[]);
        db.users=[];db.orders=context.orders||[];db.sessions=[];db.recoveries=[];db.paymentEvents=[];for(const key of personal)db[key]=[];
        const records=context.members||[];
        for(const record of records){const state=record.body;db.users.push({...state.profile,id:record.user_id,role:(context.administrator_ids||[]).includes(record.user_id)?'master':'student',demo:false});for(const key of personal)db[key].push(...copy(state[key]||[]));}
        let identity=null;
        if(user){identity=db.users.find(u=>u.id===user.id);if(!identity){identity={id:user.id,name:user.user_metadata?.name||user.user_metadata?.full_name||'Participante',email:user.email,createdAt:user.created_at};db.users.push(identity);}
          identity.email=user.email;identity.role=context.admin?'master':'student';identity.demo=false;}
        let dirty=false;
        const engine=createApp({dataFile:null,initialDb:db,identity,authorizeAccess:(u,prepId)=>!!u&&(allUsers.has(u.id)||(prepId===undefined?paidModules.has(u.id):paidModules.get(u.id)?.has(prepId)===true)),onPersist:()=>{dirty=true;},now});
        const input=Readable.from(req.method==='GET'?[]:[JSON.stringify(body)]);
        Object.assign(input,{headers:{host:'localhost'},url:path,method:req.method});const output=new Capture();
        await engine.handler(input,output);
        const changed=[];
        if(user){for(const member of db.users){
          const previous=records.find(r=>r.user_id===member.id);
          const state={profile:{id:member.id,name:member.name,email:member.email,createdAt:member.createdAt}};
          for(const key of personal)state[key]=db[key].filter(row=>row.userId===member.id);
          if((dirty||member.id===user.id)&&!same(state,previous?.body))changed.push({user_id:member.id,revision:previous?.revision||0,body:state});
        }}
        const nextCatalog=Object.fromEntries(catalogKeys.map(key=>[key,db[key]]));
        const catalogChanged=dirty&&!same(nextCatalog,context.catalog.body);
        if(user&&(changed.length||catalogChanged)){
          try{await rpc('sp_runtime_commit',{p_actor:user.id,p_catalog_revision:context.catalog.revision,p_catalog:catalogChanged?nextCatalog:null,p_members:changed});}
          catch(e){if(e.code==='40001'&&retry<2)continue;throw e.code==='40001'?fault(409,'Outra aba atualizou seus dados. Tente novamente.'):e;}
        }
        let result;try{result=JSON.parse(output.body);}catch{throw fault(500,'Resposta inválida.');}
        if(path==='/api/bootstrap'&&output.status===200){result.local=false;result.checkoutEnabled=checkout.configured&&context.checkout_enabled===true;result.guestCheckoutEnabled=result.checkoutEnabled&&guestCheckoutEnabled;result.production=true;result.offerVersion='semestral-20261212';if(result.user){result.user.allModules=allUsers.has(user.id);result.user.moduleIds=[...(paidModules.get(user.id)||[])];const expiry=purchased.expirations.get(user.id);result.user.accessExpiresAt=expiry?new Date(expiry).toISOString():null;result.user.accessExpired=!result.user.hasAccess&&purchased.expiredUsers.has(user.id);}}
        if(path==='/api/admin'&&output.status===200){for(const member of result.users)member.manualAccess=(context.active_users||[]).includes(member.id);}
        return finish(result,output.status);
      }
      throw fault(409,'Tente novamente.');
    }catch(error){
      const status=Number.isInteger(error.status)&&error.status>=400&&error.status<600?error.status:500;
      if(status>=500)console.error('Simulou Passou request failed:',error.code||status);
      return finish({error:status>=500?(status===503?error.message:'Não foi possível concluir. Tente novamente.'):error.message},status);
    }
  };
}
