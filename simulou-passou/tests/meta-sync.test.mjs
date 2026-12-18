import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {createMetaSyncWorker,metaDayWindows,parseMetaCounts} from '../cloud/meta-sync.mjs';
import {cloudMetaSync} from '../public/cloud-ui.js';
import {createAnalyticsRefresh} from '../public/analytics-refresh.js';
const pixel='1922189732103836',service='server-worker-test-key-123456789',meta='private-meta-test-token',token='11111111-1111-4111-8111-111111111111';
const options={supabaseUrl:'https://xtljarsgajzhdnaseyrs.supabase.co',serviceKey:service,publishableKey:'public-key',metaToken:meta,now:()=>Date.parse('2026-12-18T15:00:00Z')};
const request=(key=service)=>new Request('https://example.test/sync',{method:'POST',headers:{Authorization:'Bearer '+key}});
const response=value=>new Response(JSON.stringify(value),{headers:{'Content-Type':'application/json'}});

test('janelas respeitam São Paulo, atraso de processamento e limite de dias recentes',()=>{
  const windows=metaDayWindows(Date.parse('2026-12-18T15:00:00Z'));
  assert.equal(windows.length,7);assert.equal(windows[0].day,'2026-12-12');
  assert.equal(windows[0].coverage_from,'2026-12-12T03:00:00.000Z');
  assert.equal(windows.at(-1).coverage_to,'2026-12-18T14:30:00.000Z');
  assert.equal(metaDayWindows(Date.parse('2026-12-18T03:15:00Z')).at(-1).day,'2026-12-17');
  assert.throws(()=>parseMetaCounts([{aggregation:'event',data:[]}]),/unavailable/);
  assert.throws(()=>parseMetaCounts([{aggregation:'event_total_counts',data:[{value:'PageView',count:-1}]}]),/unavailable/);
  assert.equal(parseMetaCounts([{aggregation:'event_total_counts',data:[{value:'__proto__',count:1},{event:'Purchase',count:2}]}]).purchases,2);
});

test('worker lê só estatísticas, pagina em origem fixa e grava um lote completo sem token',async()=>{
  const calls=[];let firstPage=true,saved;
  const handler=createMetaSyncWorker({...options,fetchImpl:async(url,init)=>{
    const address=String(url);calls.push({address,init});
    if(address.endsWith('/sp_meta_sync_claim')){assert.equal(init.headers.apikey,service);return response({token});}
    if(address.endsWith('/sp_meta_sync_finish')){assert.equal(init.headers.apikey,service);saved=JSON.parse(init.body);return response(true);}
    assert.match(address,/^https:\/\/graph\.facebook\.com\/v27\.0\/1922189732103836\/stats\?/);
    assert.equal(init.headers.Authorization,'Bearer '+meta);assert.equal(init.redirect,'error');assert.doesNotMatch(address,/private-meta|access_token/);
    const params=new URL(address).searchParams;assert.equal(params.get('event_source'),'WEB_ONLY');assert.equal(params.get('aggregation'),'event_total_counts');
    if(firstPage){firstPage=false;return response({data:[{aggregation:'event_total_counts',data:[{value:'PageView',count:10}]}],paging:{next:'https://untrusted.invalid/?access_token=never-follow',cursors:{after:'next-page'}}});}
    return response({data:[{aggregation:'event_total_counts',data:[{value:params.has('after')?'Purchase':'PageView',count:'2'}]}]});
  }});
  const result=await handler(request());assert.equal(result.status,200);assert.equal((await result.json()).status,'synchronized');
  assert.equal(saved.p_days.length,7);assert.equal(saved.p_days[0].page_views,10);assert.equal(saved.p_days[0].purchases,2);
  assert.equal(calls.filter(c=>c.address.includes('graph.facebook')).length,8);
  assert.doesNotMatch(JSON.stringify(saved),/private-meta|access_token|untrusted/);
});

test('worker rejeita credencial forjada, respeita pausa e preserva dados em falhas de autorização',async()=>{
  const seen=[];
  const handler=createMetaSyncWorker({...options,fetchImpl:async(url,init)=>{
    const path=String(url);seen.push({path,body:init.body});
    if(path.endsWith('/sp_checkout_known')){assert.equal(init.headers.apikey,'public-key');return new Response('{}',{status:403});}
    if(path.endsWith('/sp_meta_sync_claim'))return response({token});
    if(path.endsWith('/sp_meta_sync_finish'))return response(true);
    return new Response(JSON.stringify({error:{code:190,message:meta}}),{status:400});
  }});
  assert.equal((await handler(request('forged-service-role-key-123456789'))).status,403);
  const result=await handler(request());assert.equal(result.status,503);assert.doesNotMatch(await result.text(),new RegExp(meta));
  const finish=JSON.parse(seen.find(c=>c.path.endsWith('/sp_meta_sync_finish')).body);
  assert.equal(finish.p_error,'authorization_expired');assert.equal(finish.p_days,null);
  assert.doesNotMatch(JSON.stringify(seen.filter(c=>!c.path.includes('graph.facebook'))),new RegExp(meta));
  let graphCalls=0;
  const paused=createMetaSyncWorker({...options,fetchImpl:async url=>{if(String(url).includes('graph'))graphCalls++;return response(null);}});
  assert.equal((await paused(request())).status,200);assert.equal(graphCalls,0);
});

test('resposta incompleta ou parcial nunca grava dias como sucesso',async()=>{
  const finishes=[];
  const handler=createMetaSyncWorker({...options,fetchImpl:async(url,init)=>{
    if(String(url).endsWith('/sp_meta_sync_claim'))return response({token});
    if(String(url).endsWith('/sp_meta_sync_finish')){finishes.push(JSON.parse(init.body));return response(true);}
    return response({data:[],paging:{next:'https://other.example/'}});
  }});
  const result=await handler(request());assert.equal(result.status,503);
  assert.equal(finishes.length,1);assert.equal(finishes[0].p_days,null);assert.equal(finishes[0].p_error,'incomplete_response');
});

test('tela distingue aguardando autorização, dados antigos e zero validado',()=>{
  const E=v=>String(v??'').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const state={dataset_id:pixel,dataset_name:'<script>bad</script>',enabled:false,status:'waiting',days:0};
  const waiting=cloudMetaSync(state,{E});assert.match(waiting,/Aguardando ativação/);assert.doesNotMatch(waiting,/<table>|<script>/);
  const old=cloudMetaSync({...state,enabled:true,status:'error',error_code:'authorization_expired',days:1,last_success_at:'2026-12-17T03:00:00Z',coverage_from:'2026-12-16T03:00:00Z',coverage_to:'2026-12-17T03:00:00Z',totals:{page_views:20}},{E},Date.parse('2026-12-18T15:00:00Z'));
  assert.match(old,/Dados desatualizados/);assert.match(old,/autorização da Meta expirou/);assert.match(old,/<strong>20<\/strong>/);
  assert.match(cloudMetaSync({...state,enabled:true,status:'ready',days:1,totals:{page_views:0}},{E}),/<strong>0<\/strong>/);
});

test('atualização da tela impede concorrência e descarta resposta de outra rota',async()=>{
  const root={},applied=[],errors=[];let context={root,key:'30',days:30},release,calls=0;
  const tick=createAnalyticsRefresh({context:()=>context,fetchReport:()=>{calls++;return new Promise(resolve=>{release=resolve;});},applyReport:r=>applied.push(r),failed:()=>errors.push(true)});
  const pending=tick();await tick();assert.equal(calls,1);context={root,key:'7',days:7};release({old:true});await pending;assert.equal(applied.length,0);
  const next=tick();release({new:true});await next;assert.deepEqual(applied,[{new:true}]);
  const failed=createAnalyticsRefresh({context:()=>context,fetchReport:async()=>{throw Error('network');},applyReport:r=>applied.push(r),failed:()=>errors.push(true)});await failed();assert.equal(errors.length,1);assert.equal(applied.length,1);
});

test('SQL agenda pausado, controla concessão, atualiza sem duplicar e conserva dados após erro',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema simulou_passou_private;
      create table simulou_passou_private.administrators(user_id uuid primary key);
      create table simulou_passou_private.orders(id uuid primary key,provider_mode text,status text,offer text,prep_id text,amount integer,updated_at timestamptz default now());
      create table simulou_passou_private.payment_events(event_id text primary key,order_id uuid,status text,created_at timestamptz default now());`);
    await db.exec(readFileSync(new URL('../cloud/analytics.sql',import.meta.url),'utf8'));
    await db.exec(readFileSync(new URL('../cloud/analytics-history.sql',import.meta.url),'utf8'));
    const admin=crypto.randomUUID();await db.query('insert into simulou_passou_private.administrators values($1)',[admin]);
    const claim=async()=>((await db.query('select public.sp_meta_sync_claim($1) as item',[pixel])).rows[0].item);
    assert.equal(await claim(),null);
    await db.query('update simulou_passou_private.analytics_meta_sync set enabled=true where dataset_id=$1',[pixel]);
    const first=await claim();assert.ok(first.token);assert.equal(await claim(),null);
    const window=metaDayWindows(Date.now()).at(-2),days=[{...window,page_views:20,view_content:10,initiate_checkout:8,add_to_cart:7,add_payment_info:3,purchases:1}];
    const finish=async(c,rows,error=null)=>(await db.query('select public.sp_meta_sync_finish($1,$2,$3,$4) as ok',[pixel,c,rows?JSON.stringify(rows):null,error])).rows[0].ok;
    assert.equal(await finish(first.token,days),true);assert.equal(await finish(first.token,days),false);
    await db.query('update simulou_passou_private.analytics_meta_sync set next_attempt_at=now() where dataset_id=$1',[pixel]);
    const second=await claim();assert.equal(await finish(second.token,null,'authorization_expired'),true);
    assert.equal((await db.query('select page_views from simulou_passou_private.analytics_meta_daily')).rows[0].page_views,20);
    await db.query('update simulou_passou_private.analytics_meta_sync set next_attempt_at=now() where dataset_id=$1',[pixel]);
    const third=await claim();await assert.rejects(finish(third.token,[{...days[0],page_views:-1}]),/check constraint/);
    assert.equal((await db.query('select page_views from simulou_passou_private.analytics_meta_daily')).rows[0].page_views,20);
    assert.equal(await finish(third.token,[{...days[0],page_views:15}]),true);
    const report=(await db.query("select public.sp_analytics_report($1,now()-interval '30 days',now()) as r",[admin])).rows[0].r;
    assert.equal(report.meta_sync.totals.page_views,15);assert.equal(report.meta_sync.days,1);assert.equal(report.meta_sync.status,'ready');
    assert.equal(report.totals.sessions,0);assert.equal(report.sales.purchases,0);assert.doesNotMatch(JSON.stringify(report.meta_sync),/claim_token|lease_until/);
    assert.equal((await db.query("select has_function_privilege('anon','public.sp_meta_sync_claim(text)','execute') as allowed")).rows[0].allowed,false);
    assert.equal((await db.query("select has_table_privilege('authenticated','simulou_passou_private.analytics_meta_daily','select') as allowed")).rows[0].allowed,false);
  }finally{await db.close();}
});
