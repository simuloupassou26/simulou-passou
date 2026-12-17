import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {clientReport} from '../cloud/client-report.mjs';
import {createWhatsApp,normalizePhone} from '../cloud/whatsapp.mjs';
import {createCloudGateway} from '../cloud/gateway.mjs';

test('clientes: acesso considera modo, validade e liberações; relatório não inclui conteúdo pessoal',()=>{
  const at=Date.now(),future=new Date(at+86400000).toISOString(),past=new Date(at-86400000).toISOString();
  const members=['active','expired','manual','admin'].map(id=>({user_id:id,body:{profile:{name:id,email:id+'@example.test'},notes:[{body:'PRIVATE_NOTE',updatedAt:past}],attempts:[{prepId:'cpa',status:'completed',answers:{private:'PRIVATE_ANSWER'},finishedAt:past},{isTest:true,status:'completed'}],completed:[{materialId:'x',at:past}],focusSessions:[{minutes:25,createdAt:past}]}}));
  const report=clientReport({members,administrator_ids:['admin'],active_users:['manual'],catalog:{body:{preparations:[{id:'cpa',name:'CPA'}]}},orders:[{userId:'active',status:'paid',prepId:'cpa',providerMode:'production',offer:'module',accessExpiresAt:future},{userId:'expired',status:'paid',prepId:'cpa',providerMode:'production',offer:'all',accessExpiresAt:past}]},'production',at);
  assert.equal(report.totals.active,2);assert.equal(report.clients.find(c=>c.id==='expired').active,false);
  const active=report.clients.find(c=>c.id==='active');assert.equal(active.access,'CPA');assert.equal(active.finished,1);assert.equal(active.focusMinutes,25);
  assert.doesNotMatch(JSON.stringify(report),/PRIVATE_NOTE|PRIVATE_ANSWER|materialId/);
});

test('gateway protege clientes e suporte pelo administrador verificado no servidor',async()=>{
  let updates=0;
  const gateway=createCloudGateway({accountIsolation:false,supabaseUrl:'https://db.example.test',serviceKey:'secret',publishableKey:'public',allowedOrigins:['https://simuloupassou.com.br'],fetchImpl:async(url,options)=>{
    const body=options.body?JSON.parse(options.body):{};let response={};
    if(url.endsWith('/auth/v1/user'))response={id:options.headers.Authorization==='Bearer admin'?'admin':'student',email:'user@example.test',user_metadata:{role:'master'}};
    else if(url.endsWith('/sp_runtime_load'))response={admin:body.p_actor==='admin',members:[],orders:[]};
    else if(url.endsWith('/sp_support_admin')){if(body.p_update)updates++;response={settings:{phone:null,welcome_enabled:false},messages:[]};}
    else if(url.endsWith('/sp_support_public'))response={phone:'5511999999999'};
    else throw Error('Unexpected endpoint');
    return new Response(JSON.stringify(response));
  }});
  const request=(path,account,method='GET',body)=>gateway(new Request('https://db.example.test/functions/v1/simulou-passou-api/api'+path,{method,headers:{origin:'https://simuloupassou.com.br',...(account?{cookie:'sp_access='+account}:{})},body:body?JSON.stringify(body):undefined}));
  assert.equal((await request('/admin/clients')).status,401);
  assert.equal((await request('/admin/clients','student')).status,403);
  assert.equal((await request('/admin/clients','admin')).status,200);
  assert.equal((await request('/admin/support','student')).status,403);
  const support=await request('/support');assert.deepEqual(await support.json(),{phone:'5511999999999'});
  assert.equal((await request('/admin/support','admin','PATCH',{phone:'11999999999',enabled:true})).status,400);assert.equal(updates,0);
  assert.equal((await request('/internal/whatsapp-welcome',null,'POST',{})).status,403);
});

test('UAZAPI não repete entrega incerta e envia somente número e mensagem de serviço',async()=>{
  let calls=0,payload;
  const api=createWhatsApp({url:'https://logos.uazapi.com',token:'instance-secret',fetchImpl:async(url,options)=>{calls++;payload=JSON.parse(options.body);return new Response(JSON.stringify({messageid:'receipt-1'}));}});
  assert.equal(normalizePhone('(11) 99999-9999'),'5511999999999');assert.equal(normalizePhone(''),null);
  const result=await api.send({id:'order-1',name:'Ana',phone:'11999999999',email:'PRIVATE_EMAIL'});
  assert.equal(result.status,'sent');assert.equal(calls,1);assert.equal(payload.number,'5511999999999');assert.match(payload.text,/compra.*confirmada/);
  assert.doesNotMatch(JSON.stringify(payload),/PRIVATE_EMAIL|instance-secret/);
  const failing=createWhatsApp({url:'https://logos.uazapi.com',token:'secret',fetchImpl:async()=>{throw Error('timeout');}});
  assert.equal((await failing.send({id:'x',phone:'11999999999'})).status,'uncertain');
  assert.equal(createWhatsApp({url:'https://untrusted.example',token:'secret'}).configured,false);
});

test('fila SQL é exclusiva por compra, sem retroativo, sem sandbox e sem repetir entrega incerta',async()=>{
  const db=new PGlite();
  const admin='11111111-1111-4111-8111-111111111111';
  try{
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema simulou_passou_private;
      create table simulou_passou_private.administrators(user_id uuid primary key);
      create table simulou_passou_private.orders(id uuid primary key default gen_random_uuid(),status text,provider_mode text,offer text,buyer_phone text,buyer_name text);`);
    await db.exec(readFileSync(new URL('../cloud/support.sql',import.meta.url),'utf8'));
    await db.query('insert into simulou_passou_private.administrators values($1)',[admin]);
    const insert=mode=>db.query("insert into simulou_passou_private.orders(status,provider_mode,offer,buyer_phone,buyer_name) values('pending',$1,'all','11999999999','Ana') returning id",[mode]);
    const old=(await insert('production')).rows[0].id;
    await db.query("update simulou_passou_private.orders set status='paid' where id=$1",[old]);
    await db.query('select public.sp_support_admin($1,true,$2,true)',[admin,'5511999999999']);
    assert.equal((await db.query('select count(*)::int as n from simulou_passou_private.whatsapp_welcome')).rows[0].n,0);
    const live=(await insert('production')).rows[0].id,sandbox=(await insert('sandbox')).rows[0].id;
    await db.exec("update simulou_passou_private.orders set status='paid'");
    let claimed=(await db.query('select public.sp_whatsapp_claim() as jobs')).rows[0].jobs;
    assert.equal(claimed.length,1);assert.equal(claimed[0].id,live);assert.notEqual(claimed[0].id,sandbox);
    assert.equal((await db.query('select public.sp_whatsapp_claim() as jobs')).rows[0].jobs.length,0);
    await db.query("select public.sp_whatsapp_finish($1,$2,'uncertain','delivery_unknown',null)",[live,claimed[0].token]);
    await db.query("update simulou_passou_private.orders set status='pending' where id=$1",[live]);
    await db.query("update simulou_passou_private.orders set status='paid' where id=$1",[live]);
    assert.equal((await db.query('select public.sp_whatsapp_claim() as jobs')).rows[0].jobs.length,0);
    await assert.rejects(db.query('select public.sp_support_admin($1)',[crypto.randomUUID()]),/Administrator required/);
    await db.exec('set role anon');await assert.rejects(db.query('select public.sp_whatsapp_claim()'),/permission denied/);
  }finally{await db.close();}
});
