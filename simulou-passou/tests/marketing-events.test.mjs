import {test} from 'node:test';
import assert from 'node:assert/strict';
import {webcrypto,createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {commerceItem,createMarketing} from '../public/marketing-events.js';
import {createCloudGateway} from '../cloud/gateway.mjs';
const tx='11111111-1111-4111-8111-111111111111';
const data={production:true,offers:{module:3990,all:6990},preparations:[{id:'ancord',name:'ANCORD',track:'pqo',status:'published'}],user:{name:'NEVER_SEND',email:'secret@example.test',password:'NEVER_SEND'}};
function fixture(url='https://simuloupassou.com.br/',clock){
 const store=new Map(),calls=[];
 const win={location:new URL(url),innerWidth:390,document:{visibilityState:'visible',referrer:'https://www.facebook.com/'},crypto:webcrypto,navigator:{locks:{request:async(_,fn)=>fn()}},localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)}};
 let receipt={status:'pending'};
 const tracker=createMarketing({win,getData:()=>data,now:clock,api:async(path,options)=>{calls.push({path,options});return path.startsWith('/conversions/')?receipt:{accepted:options?.body?.events?.length||0};}});
 return {win,tracker,store,calls,set receipt(value){receipt=value;},events:()=>win.dataLayer?.filter(x=>x.event)||[]};
}
const route=(base='',query='')=>({parts:base?[base]:[],query:new URLSearchParams(query)});
test('public funnel has correct BRL values and no form/user data; rerenders do not duplicate',()=>{
 const f=fixture();f.tracker.rendered(route());f.tracker.rendered(route());
 f.tracker.selected('#/checkout?offer=all');f.tracker.rendered(route('checkout','offer=all'),{payable:true});
 f.tracker.rendered(route('checkout','offer=all&prep=ancord&pagamento=retorno'),{payable:true});
 assert.deepEqual(f.events().map(e=>e.event),['page_view','add_to_cart','page_view','view_item','begin_checkout']);
 assert.equal(f.events().find(e=>e.event==='add_to_cart').ecommerce.value,69.9);
 assert.equal(f.events().find(e=>e.event==='add_to_cart').eventModel.value,69.9);
 assert.equal(f.events().find(e=>e.event==='add_to_cart').sp_meta.value,69.9);
 assert.equal(commerceItem(data,'module','ancord').value,39.9);
 assert.doesNotMatch(JSON.stringify(f.win.dataLayer),/NEVER_SEND|secret@example|password/);
 assert.equal(new Set(f.events().map(e=>e.event_id)).size,f.events().length);
});
test('pending, entitlement, return parameters and cancelled orders do not become purchases',async()=>{
 const f=fixture();f.tracker.rendered(route('checkout','offer=all&prep=ancord&pagamento=retorno'),{payable:false});
 f.tracker.checkoutCreated('https://asaas.com/checkoutSession/show?id=checkout_123','all','ancord','PIX');
 await f.tracker.checkReceipts();assert.equal(f.events().filter(e=>e.event==='purchase').length,0);
 f.receipt={status:'cancelled'};await f.tracker.checkReceipts();assert.equal(f.events().filter(e=>e.event==='purchase').length,0);
 assert.equal(JSON.parse(f.store.get('sp-marketing-pending-v1')).length,0);
});
test('verified purchase uses server value, stable order event ID and survives reload deduplication',async()=>{
 const f=fixture();f.tracker.checkoutCreated('https://asaas.com/checkoutSession/show?id=checkout_123','all','ancord','PIX');
 f.receipt={status:'paid',transactionId:tx,amount:6990,offer:'all',prepId:'ancord'};
 await f.tracker.checkReceipts();await f.tracker.checkReceipts();
 f.tracker.checkoutCreated('https://asaas.com/checkoutSession/show?id=checkout_123','all','ancord','PIX');await f.tracker.checkReceipts();
 const purchases=f.events().filter(e=>e.event==='purchase');assert.equal(purchases.length,1);assert.equal(purchases[0].event_id,'sp-purchase-'+tx);assert.equal(purchases[0].ecommerce.transaction_id,tx);assert.equal(purchases[0].ecommerce.value,69.9);assert.equal(purchases[0].eventModel.currency,'BRL');assert.equal(purchases[0].eventModel.value,69.9);
});
test('local/sandbox/private and reset URLs never emit storefront events or purchases',async()=>{
 const f=fixture();f.win.location=new URL('https://simuloupassou.com.br/#/redefinir?recoveryKey=secret');
 f.tracker.rendered(route('redefinir','recoveryKey=secret'));f.tracker.checkoutCreated('https://sandbox.asaas.com/checkoutSession/show?id=checkout_123','module','ancord','PIX');await f.tracker.checkReceipts();
 assert.deepEqual(f.events(),[]);assert.deepEqual(f.calls,[]);
 f.win.location=new URL('http://127.0.0.1:4195/');f.tracker.rendered(route());assert.deepEqual(f.events(),[]);
});
test('first-party analytics preserves Meta UTMs without storing raw fbclid or user data',async()=>{
 const f=fixture('https://simuloupassou.com.br/?utm_source=facebook&utm_medium=paid_social&utm_campaign=Campanha%20A&utm_content=Video%201&campaign_id=123456789012345&adset_id=223456789012345&ad_id=323456789012345&fbclid=raw-click-id');
 f.tracker.rendered(route());
 await new Promise(resolve=>setImmediate(resolve));
 const call=f.calls.find(item=>item.path==='/analytics/events');assert.ok(call);
 const tracked=call.options.body.events[0];assert.equal(tracked.event_name,'page_view');assert.equal(tracked.utm_source,'facebook');
 assert.equal(tracked.utm_campaign,'Campanha A');assert.equal(tracked.meta_campaign_id,'123456789012345');assert.equal(tracked.fbclid_present,true);
 assert.equal(tracked.device_class,'mobile');assert.doesNotMatch(JSON.stringify(tracked),/raw-click-id|secret@example|NEVER_SEND/);
});
test('commercial clicks reach both the existing GTM event and the own CTA funnel, including the header checkout',async()=>{
 const f=fixture();
 f.tracker.selected('#/checkout?offer=all',{section_id:'planos',cta_id:'planos-pacote'});
 f.tracker.selected('#/checkout',{section_id:'header',cta_id:'header-modulo'});
 await new Promise(resolve=>setImmediate(resolve));
 const clicks=f.calls.filter(c=>c.path==='/analytics/events').flatMap(c=>c.options.body.events);
 assert.deepEqual(clicks.map(e=>[e.event_name,e.cta_id,e.offer]),[['cta_click','planos-pacote','all'],['cta_click','header-modulo','module']]);
 assert.deepEqual(f.events().map(e=>e.event),['add_to_cart','add_to_cart']);
 assert.ok(clicks.every(e=>/^[0-9a-f-]{36}$/.test(e.event_id)));
});

test('mapa registra os oito blocos públicos uma vez por sessão e renova a coleta após inatividade',async()=>{
 let time=Date.now();const f=fixture(undefined,()=>time),observers=[];
 const ids=['abertura','por-dentro','planos','beneficios','demonstracao','como-funciona','incluido','duvidas'];
 f.win.document.getElementById=id=>ids.includes(id)?{id}:null;
 f.win.IntersectionObserver=class{
  constructor(callback){this.callback=callback;this.targets=[];observers.push(this);}
  observe(target){this.targets.push(target);}
  unobserve(){}
  disconnect(){}
 };
 f.tracker.observeSections();assert.deepEqual(observers[0].targets.map(x=>x.id),ids);
 const entry={isIntersecting:true,target:{id:'beneficios'}};
 observers[0].callback([entry]);observers[0].callback([entry]);
 await new Promise(resolve=>setImmediate(resolve));
 time+=31*60000;f.tracker.observeSections();observers[1].callback([entry]);
 await new Promise(resolve=>setImmediate(resolve));
 const events=f.calls.flatMap(c=>c.options?.body?.events||[]);
 assert.equal(events.length,2);assert.ok(events.every(e=>e.event_name==='section_view'&&e.section_id==='beneficios'));
 assert.notEqual(events[0].session_id,events[1].session_id);
 assert.doesNotMatch(JSON.stringify(events),/NEVER_SEND|secret@example|password/);
 assert.equal(f.events().length,0);
});
test('receipt SQL isolates owners and guests and never includes buyer details',async()=>{
 const db=new PGlite();
 try{
  await db.exec(`create role anon;create role authenticated;create role service_role;create schema simulou_passou_private;
   create table simulou_passou_private.orders(id uuid,user_id uuid,guest_key text,payment_id text,provider_mode text,status text,amount integer,offer text,prep_id text);
   insert into simulou_passou_private.orders values('${tx}','${tx}','${'a'.repeat(64)}','checkout_123','production','pending',6990,'all','ancord');`);
  await db.exec(readFileSync(new URL('../cloud/conversion-receipt.sql',import.meta.url),'utf8'));
  const get=async(actor,guest,mode='production')=>(await db.query('select public.sp_conversion_receipt($1,$2,$3,$4) as receipt',[actor,guest,'checkout_123',mode])).rows[0].receipt;
  assert.equal(await get(null,null),null);assert.equal(await get('22222222-2222-4222-8222-222222222222',null),null);assert.equal(await get(null,'b'.repeat(64)),null);assert.equal(await get(tx,null,'sandbox'),null);
  assert.deepEqual(await get(tx,null),{status:'pending',transactionId:null,amount:null,offer:null,prepId:null});
  await db.exec("update simulou_passou_private.orders set status='paid'");
  assert.equal((await get(null,'a'.repeat(64))).amount,6990);assert.equal((await get(tx,null)).transactionId,tx);
  assert.equal((await db.query("select has_function_privilege('anon','public.sp_conversion_receipt(uuid,text,text,text)','execute') as allowed")).rows[0].allowed,false);
  assert.equal((await db.query("select has_function_privilege('authenticated','public.sp_conversion_receipt(uuid,text,text,text)','execute') as allowed")).rows[0].allowed,false);
 }finally{await db.close();}
});
test('receipt gateway binds the guest to its HttpOnly cookie, never caller-supplied identity',async()=>{
 const calls=[],key='server-secret',nonce='a'.repeat(64);
 const gateway=createCloudGateway({supabaseUrl:'https://db.example.test',serviceKey:key,publishableKey:'public-key',allowedOrigins:['https://simuloupassou.com.br'],accountIsolation:false,fetchImpl:async(url,options)=>{
  calls.push({url,body:JSON.parse(options.body)});return new Response(JSON.stringify({status:'pending'}),{headers:{'Content-Type':'application/json'}});
 }});
 const request=cookie=>gateway(new Request('https://db.example.test/functions/v1/simulou-passou-api/api/conversions/receipt?checkout=checkout_123&userId='+tx,{headers:cookie?{cookie}: {}}));
 assert.equal((await request()).status,401);assert.equal(calls.length,0);
 assert.equal((await request('sp_guest='+nonce)).status,200);
 assert.equal(calls[0].body.p_actor,null);assert.equal(calls[0].body.p_guest,createHash('sha256').update(key+'\ncheckout\n'+nonce).digest('hex'));
 assert.equal(calls[0].body.p_provider,'checkout_123');
});
