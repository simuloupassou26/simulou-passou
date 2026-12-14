import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {createCheckout} from '../cloud/checkout.mjs';
import {createPurchaseMail} from '../cloud/branded-mail.mjs';
import {createCloudGateway} from '../cloud/gateway.mjs';
import {paidAccess} from '../cloud/access-policy.mjs';

const migration=readFileSync(new URL('../cloud/semestral-offers.sql',import.meta.url),'utf8');
const oldPaid='11111111-1111-4111-8111-111111111111',oldPending='22222222-2222-4222-8222-222222222222';
test('novas compras têm os novos valores e seis meses; compras anteriores mantêm seus termos',async t=>{
 const db=new PGlite();t.after(()=>db.close());
 await db.exec(`create schema simulou_passou_private;
 create table simulou_passou_private.orders(id uuid primary key default gen_random_uuid(),user_id uuid,amount integer default 2990,status text default 'pending',payment_id text,invoice_url text,provider_state text,lease_until timestamptz,created_at timestamptz default now(),updated_at timestamptz default now(),prep_id text,provider_mode text,offer text default 'legacy',guest_key text,buyer_email text,buyer_name text,buyer_phone text,checkout_method text,annual_access boolean default true,access_expires_at timestamptz,
 constraint orders_offer_amount_check check((offer='legacy' and amount=2990) or (offer='module' and amount=2990 and prep_id is not null) or (offer='all' and amount=4990 and prep_id is not null)));
 create table simulou_passou_private.asaas_offers(provider_mode text,offer text,link_id text,amount integer,constraint asaas_offers_check check((offer='module' and amount=2990) or (offer='all' and amount=4990)));
 create table simulou_passou_private.settings(id boolean primary key,checkout_enabled boolean);
 create table simulou_passou_private.administrators(user_id uuid);
 create table simulou_passou_private.entitlements(user_id uuid,active boolean);
 create table simulou_passou_private.catalog(id boolean primary key,revision integer,body jsonb);
 create table simulou_passou_private.members(user_id uuid,revision integer,body jsonb);
 create table simulou_passou_private.product_identities(member_user_id uuid,email text);
 create table simulou_passou_private.purchase_mail(order_id uuid primary key,queued_at timestamptz default now(),next_at timestamptz default now(),sent_at timestamptz,claim_token uuid,attempts integer default 0,message_id text,content_cipher text,message_generation integer default 1);
 create function simulou_passou_private.sp_set_annual_access() returns trigger language plpgsql as $$begin if new.offer in ('all','module') and new.annual_access and new.status='paid' and new.access_expires_at is null then new.access_expires_at:=now()+interval '1 year';end if;return new;end$$;
 create trigger sp_set_annual_access before insert or update of status on simulou_passou_private.orders for each row execute function simulou_passou_private.sp_set_annual_access();
 insert into simulou_passou_private.orders(id,user_id,offer,amount,prep_id,provider_mode,status,access_expires_at) values('${oldPaid}','${oldPaid}','module',2990,'prep','production','paid','2027-12-12T15:00:00Z'),('${oldPending}','${oldPending}','module',2990,'prep','production','pending',null);
 insert into simulou_passou_private.settings values(true,true);
 insert into simulou_passou_private.catalog values(true,1,'{"preparations":[{"id":"prep","name":"Prova de teste","status":"published","track":"pqo"}],"quizzes":[{"prepId":"prep","status":"published"}]}');
 insert into simulou_passou_private.asaas_offers values('production','module','test_module',2990),('production','all','test_all',4990);`);
 await db.exec(migration);
 const historical=(await db.query('select amount,access_months,access_expires_at from simulou_passou_private.orders where id=$1',[oldPaid])).rows[0];
 assert.equal(historical.amount,2990);assert.equal(historical.access_months,12);assert.equal(new Date(historical.access_expires_at).toISOString(),'2027-12-12T15:00:00.000Z');
 const pending=(await db.query("with paid as(update simulou_passou_private.orders set status='paid' where id=$1 returning *) select access_months,access_expires_at=now()+interval '1 year' as original_deadline from paid",[oldPending])).rows[0];assert.equal(pending.access_months,12);assert.equal(pending.original_deadline,true);
 const rpc=async(name,args)=>(await db.query('select public.'+name+'('+args.map((_,i)=>'$'+(i+1)).join(',')+') as result',args)).rows[0].result;
 for(const [i,offer,amount] of [[3,'module',3990],[4,'all',6990]]){
   const user=String(i).repeat(8)+'-'+String(i).repeat(4)+'-4'+String(i).repeat(3)+'-8'+String(i).repeat(3)+'-'+String(i).repeat(12);
   const order=await rpc('sp_checkout_claim_offer',[user,'prep','production',offer]);assert.equal(order.state,'create');assert.equal(order.amount,amount);assert.equal(order.accessMonths,6);
   const paid=(await db.query("with paid as(update simulou_passou_private.orders set status='paid' where id=$1 returning *) select *,access_expires_at=now()+interval '6 months' as six_months from paid",[order.id])).rows[0];assert.equal(paid.six_months,true);
   const row={userId:user,status:'paid',prepId:'prep',providerMode:'production',offer,annualAccess:true,accessExpiresAt:new Date(paid.access_expires_at).toISOString()};
   assert.equal(paidAccess([row],'production',Date.parse(row.accessExpiresAt)-1).expiredUsers.has(user),false);
   const expired=paidAccess([row],'production',Date.parse(row.accessExpiresAt));assert.equal(expired.expiredUsers.has(user),true);assert.equal(expired.allUsers.has(user),false);assert.equal(expired.modules.has(user),false);
   const guest=await rpc('sp_checkout_claim_guest',[String(i).repeat(64),'student'+i+'@example.test','prep','production',offer]);assert.equal(guest.amount,amount);assert.equal(guest.accessMonths,6);
 }
 const provider=(await db.query('select offer,amount from simulou_passou_private.asaas_offers order by offer')).rows;assert.deepEqual(provider,[{offer:'all',amount:6990},{offer:'module',amount:3990}]);
 assert.equal((await db.query("select ('2026-08-31T15:00:00Z'::timestamptz+interval '6 months')='2027-02-28T15:00:00Z'::timestamptz as valid")).rows[0].valid,true);
});

test('checkout envia ao provedor o valor correto e a descrição semestral',async()=>{
 for(const [offer,amount] of [['module',3990],['all',6990]]){
  const sent=[];const checkout=createCheckout({config:{mode:'production',apiKey:'synthetic',webhookToken:'x'.repeat(64),itemImage:'synthetic-image'},origin:'https://simuloupassou.com.br',basePath:'/simulou-passou',fault:(status,message)=>Object.assign(new Error(message),{status}),
   rpc:async name=>name==='sp_checkout_asaas_offer'?{reference:'synthetic-offer',amount}:name==='sp_checkout_claim_offer'?{state:'create',id:'synthetic-order',name:'Prova de teste',amount,accessMonths:6}:null,
   fetchImpl:async(url,init)=>{sent.push(JSON.parse(init.body));return new Response(JSON.stringify({id:'checkout_synthetic_test'}));}});
  await checkout.create({id:'synthetic-user'},'prep',offer);assert.equal(sent.length,1);assert.equal(sent[0].items[0].value,amount/100);assert.match(sent[0].items[0].description,/por seis meses/);
 }
});

test('e-mail descreve seis meses nas compras novas e preserva o prazo das compras antigas',async()=>{
 for(const months of [6,12]){
  const sent=[];const order={id:'synthetic-order',token:'synthetic-claim',email:'student@example.test',offer:'module',module:'Prova de teste',amount:months===6?3990:2990,accessMonths:months,expiresAt:'2027-06-12T15:00:00Z'};
  const send=createPurchaseMail({baseUrl:'https://simuloupassou.com.br/simulou-passou',serviceKey:'synthetic-key',resendKey:'synthetic-mail',purchaseAccess:async()=>({email:order.email,name:'Aluno',password:null}),supa:async()=>({hashed_token:'t'.repeat(64)}),rpc:async(name,args)=>name==='sp_purchase_mail_snapshot'?args.p_cipher:null,fetchImpl:async(url,init)=>{sent.push(JSON.parse(init.body));return new Response('{"id":"synthetic-message"}');}});
  assert.equal(await send(order),null);assert.equal(sent.length,1);assert.ok(sent[0].html.includes(months===6?'Você tem seis meses de acesso':'Você tem um ano de acesso'));
 }
});

test('uma página antiga não pode abrir compra com condições diferentes das exibidas',async()=>{
 let providerCalls=0;
 const gateway=createCloudGateway({supabaseUrl:'https://db.example.test',serviceKey:'synthetic-key',publishableKey:'synthetic-public',allowedOrigins:['https://simuloupassou.com.br'],guestCheckoutEnabled:true,checkoutConfig:{mode:'production',apiKey:'synthetic',webhookToken:'x'.repeat(64),itemImage:'synthetic-image'},fetchImpl:async()=>{providerCalls++;throw Error('No provider should be called');}});
 const response=await gateway(new Request('https://simuloupassou.com.br/simulou-passou/api/orders',{method:'POST',headers:{Origin:'https://simuloupassou.com.br','Content-Type':'application/json'},body:JSON.stringify({prepId:'prep',offer:'module',email:'student@example.test'})}));
 assert.equal(response.status,409);assert.match((await response.json()).error,/Os planos foram atualizados/);assert.equal(providerCalls,0);
});
