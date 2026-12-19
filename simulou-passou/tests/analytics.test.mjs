import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {createCloudGateway,sanitizeAnalyticsAttribution,sanitizeAnalyticsBatch} from '../cloud/gateway.mjs';
import {cloudAnalytics,cloudHeatmap,cloudMetaHistory} from '../public/cloud-ui.js';

const session='11111111-1111-4111-8111-111111111111';
const event='22222222-2222-4222-8222-222222222222';
const admin='33333333-3333-4333-8333-333333333333';
const order='44444444-4444-4444-8444-444444444444';
const at=new Date().toISOString();
const from=new Date(Date.now()-2*86400000).toISOString(),to=new Date(Date.now()+2*86400000).toISOString();

test('sanitização aceita somente dimensões de campanha e nunca encaminha PII ou receita do navegador',()=>{
  const input={events:[{event_id:event,event_name:'page_view',client_at:at,session_id:session,path:'/',
    utm_source:'facebook',utm_campaign:'Campanha Meta',meta_campaign_id:'123456789012345',fbclid_present:true,
    email:'secret@example.test',name:'Nunca enviar',revenue_cents:6990,password:'never'},
  {event_id:crypto.randomUUID(),event_name:'purchase',client_at:at,session_id:session,path:'/checkout',revenue_cents:6990}]};
  const clean=sanitizeAnalyticsBatch(input,Date.parse(at));
  assert.equal(clean.length,1);assert.equal(clean[0].event_name,'page_view');
  assert.equal(clean[0].utm_source,'facebook');assert.equal(clean[0].meta_campaign_id,'123456789012345');
  assert.doesNotMatch(JSON.stringify(clean),/secret@example|Nunca enviar|password|revenue_cents/);
  assert.equal(sanitizeAnalyticsAttribution({...input.events[0],meta_campaign_id:'invalid'}).meta_campaign_id,null);
});

test('gateway ingere lote público validado e recusa compra forjada pelo cliente',async()=>{
  const calls=[];
  const gateway=createCloudGateway({supabaseUrl:'https://db.example.test',serviceKey:'service-key',publishableKey:'public-key',
    allowedOrigins:['https://simuloupassou.com.br'],fetchImpl:async(url,options)=>{calls.push({url,body:JSON.parse(options.body)});return new Response('1',{headers:{'Content-Type':'application/json'}});}});
  const request=events=>gateway(new Request('https://db.example.test/functions/v1/simulou-passou-api/api/analytics/events',{
    method:'POST',headers:{origin:'https://simuloupassou.com.br','content-type':'application/json'},body:JSON.stringify({events})}));
  const valid={event_id:event,event_name:'cta_click',client_at:new Date().toISOString(),session_id:session,path:'/',section_id:'planos',cta_id:'planos-pacote',utm_source:'facebook'};
  const accepted=await request([valid]);assert.equal(accepted.status,202);assert.equal((await accepted.json()).accepted,1);
  assert.match(calls[0].url,/sp_analytics_ingest$/);assert.equal(calls[0].body.p_events[0].cta_id,'planos-pacote');
  const forged=await request([{...valid,event_id:crypto.randomUUID(),event_name:'purchase',revenue_cents:6990}]);
  assert.equal(forged.status,400);assert.equal(calls.length,1);
});

test('painel administrativo apresenta funil, campanha e receita sem renderizar conteúdo inseguro',()=>{
  const E=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const report={totals:{sessions:100,landing_sessions:80,pricing_sessions:70,cta_sessions:30,checkout_sessions:20,created_checkouts:10,purchases:4,revenue_cents:27960,cancellations:1,refunds:0},
    sections:[{section_id:'planos',sessions:40},{section_id:'<script>bad</script>',sessions:0}],
    campaigns:[{source:'facebook',medium:'paid_social',campaign:'<script>alert(1)</script>',content:'Vídeo A',meta_campaign_id:'123456789012345',meta_adset_id:'223456789012345',meta_ad_id:'323456789012345',sessions:50,created_checkouts:8,purchases:3,revenue_cents:20970}],
    devices:[{device:'mobile',sessions:80,created_checkouts:9,purchases:4}],ctas:[{section:'planos',cta:'planos-pacote',sessions:20,clicks:25}]};
  const html=cloudAnalytics(report,{stat:(label,value,detail)=>`<div>${E(label)} ${E(value)} ${E(detail)}</div>`,link:(label,href)=>`<a href="${E(href)}">${E(label)}</a>`,notice:E,E,money:value=>'R$ '+(Number(value)/100).toFixed(2),badge:E},30);
  assert.match(html,/Funil de conversão/);assert.match(html,/Campanhas e anúncios identificados/);assert.match(html,/R\$ 279\.60/);
  assert.doesNotMatch(html,/<script>alert/);assert.match(html,/&lt;script&gt;alert/);
  assert.match(html,/Alcance das seções da página/);assert.match(html,/80 sessões abriram/);
  assert.match(html,/Planos e preços/);assert.match(html,/50,0%/);
  assert.doesNotMatch(html,/<script>bad/);assert.match(html,/&lt;script&gt;bad/);
});

test('alcance distingue ausência de visitas de relatório ainda não atualizado',()=>{
  const helpers={stat:()=>'',link:()=>'',notice:()=>'',E:String,money:String,badge:()=>''};
  assert.match(cloudAnalytics({totals:{landing_sessions:0},sections:[]},helpers),/Ainda não há visitas à página de vendas/);
  assert.match(cloudAnalytics({totals:{sessions:5}},helpers),/relatório de alcance das seções está aguardando atualização/);
});

test('painel evidencia cobertura parcial e vendas históricas sem inventar taxa de conversão',()=>{
  const helpers={stat:(label,value,detail)=>`${label}: ${value} ${detail}`,link:()=>'',notice:()=>'',E:String,money:n=>'R$ '+(Number(n)/100).toFixed(2),badge:()=>''};
  const html=cloudAnalytics({from:'2026-11-18T00:00:00Z',totals:{sessions:6,purchases:0,converted_sessions:0},
    sales:{purchases:2,revenue_cents:10980,unlinked_purchases:2,cancellations:5,refunds:0},
    coverage:{first_event_at:'2026-12-15T23:08:07Z',page_views:8,validation_sessions:3}},helpers,30);
  assert.match(html,/Histórico de acessos incompleto/);assert.match(html,/15\/12\/2026/);
  assert.match(html,/Compras confirmadas: 2/);assert.match(html,/R\$ 109\.80/);
  assert.match(html,/2 compras no período não têm uma visita registrada vinculada/);
  assert.match(html,/8 visualizações de página · 6 sessões registradas/);
  assert.match(html,/Compra vinculada à navegação/);assert.doesNotMatch(html,/33,3%/);
});

test('painel mostra testes excluídos e distingue os totais agregados da Meta',()=>{
  const html=cloudAnalytics({totals:{sessions:3},coverage:{page_views:4,test_filter_applied:true,excluded_test_sessions:5,excluded_test_page_views:18,validation_sessions:5}},
    {stat:()=>'',link:()=>'',notice:()=>'',E:String,money:String,badge:()=>''},30);
  assert.match(html,/4 visualizações de página · 3 sessões registradas/);
  assert.match(html,/5 sessões e 18 visualizações de teste ficaram fora/);
  assert.match(html,/Acessos sem identificação de teste permanecem/);
  assert.match(html,/totais agregados da Meta podem incluir testes/);
  assert.doesNotMatch(html,/sessões incluem campanhas de validação interna/);
});

test('relatório exclui a sessão inteira marcada como teste, inclusive fora do intervalo, sem apagar eventos',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema simulou_passou_private;
      create table simulou_passou_private.administrators(user_id uuid primary key);
      create table simulou_passou_private.orders(id uuid primary key,provider_mode text,status text,offer text,prep_id text,amount integer,updated_at timestamptz default now());
      create table simulou_passou_private.payment_events(event_id text primary key,order_id uuid,status text,created_at timestamptz default now());`);
    await db.exec(readFileSync(new URL('../cloud/analytics.sql',import.meta.url),'utf8'));
    await db.exec(readFileSync(new URL('../cloud/analytics-history.sql',import.meta.url),'utf8'));
    await db.query('insert into simulou_passou_private.administrators values($1)',[admin]);
    const ids=Array.from({length:5},()=>crypto.randomUUID()),orders=Array.from({length:3},()=>crypto.randomUUID());
    const old=new Date(Date.now()-60*60000).toISOString(),outside=new Date(Date.parse(from)-1000).toISOString();
    const add=async(i,name,section=null,campaign=null,time=old,oid=null)=>db.query(`insert into simulou_passou_private.analytics_events(event_id,session_id,event_name,path,section_id,cta_id,utm_campaign,occurred_at,order_id)
      values($1,$2,$3,'/',$4,$5,$6,$7,$8)`,[crypto.randomUUID(),ids[i],name,section,name==='cta_click'?'planos-pacote':null,campaign,time,oid]);
    // Ordinary commercial campaign names containing "teste" are not internal validation.
    await add(0,'page_view',null,'teste-criativo-cliente');await add(0,'section_view','planos');await add(0,'cta_click','planos');
    await add(1,'page_view',null,'validacao-cliente');
    await add(2,'page_view',null,'validacao-rastreamento-20261217',outside);
    for(const i of [2,3,4]){await add(i,'page_view');await add(i,'section_view','duvidas');await add(i,'cta_click','duvidas');await add(i,'begin_checkout');}
    await add(4,'page_view',null,'validacao-gtm-20261219');
    for(let i=0;i<orders.length;i++)await db.query("insert into simulou_passou_private.orders values($1,'production','paid','module','ancord',3990,$2)",[orders[i],old]);
    await db.query(`insert into simulou_passou_private.analytics_attribution(order_id,session_id,path,utm_campaign) values($1,$2,'/checkout','validacao-painel-20261216')`,[orders[0],ids[3]]);
    // A purchase associated with a marked session also stays out without attribution.
    await add(2,'purchase',null,null,old,orders[1]);
    const before=(await db.query('select count(*) as n from simulou_passou_private.analytics_events')).rows[0].n;
    const report=(await db.query('select public.sp_analytics_report($1,$2,$3) as r',[admin,from,to])).rows[0].r;
    assert.equal(report.totals.sessions,2);assert.equal(report.totals.cta_sessions,1);assert.equal(report.totals.checkout_sessions,0);
    assert.equal(report.coverage.test_filter_applied,true);assert.equal(report.coverage.excluded_test_sessions,3);assert.equal(report.coverage.excluded_test_page_views,4);
    assert.equal(report.coverage.page_views,2);assert.equal(Date.parse(report.coverage.first_event_at),Date.parse(old));
    assert.equal(report.heatmap.sessions,2);assert.equal(report.heatmap.stopped_sessions,2);assert.equal(report.heatmap.advanced_sessions,0);
    assert.deepEqual(report.heatmap.rows.filter(r=>r.stopped).map(r=>[r.section_id,r.stopped]),[['abertura',1],['planos',1]]);
    assert.equal(report.heatmap.rows.find(r=>r.section_id==='duvidas').reached,0);
    assert.equal(report.ctas.length,1);assert.equal(report.ctas[0].clicks,1);
    assert.equal(report.campaigns.length,2);assert.ok(report.campaigns.every(r=>!r.campaign.startsWith('validacao-rastreamento')));
    assert.equal(report.devices.reduce((n,r)=>n+r.sessions,0),2);assert.equal(report.daily.reduce((n,r)=>n+r.sessions,0),2);
    assert.equal(report.sales.purchases,1);assert.equal(Number(report.sales.revenue_cents),3990);assert.equal(report.sales.unlinked_purchases,1);
    assert.equal((await db.query('select count(*) as n from simulou_passou_private.analytics_events')).rows[0].n,before);
    const narrow=(await db.query('select public.sp_analytics_report($1,$2,$3) as r',[admin,new Date(Date.now()-30*60000).toISOString(),to])).rows[0].r;
    assert.equal(narrow.coverage.excluded_test_sessions,0);assert.equal(narrow.totals.sessions,0);
  }finally{await db.close();}
});

test('histórico recupera vendas anteriores, deduplica webhooks e não cria sessões nem atribuição',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema simulou_passou_private;
      create table simulou_passou_private.administrators(user_id uuid primary key);
      create table simulou_passou_private.orders(id uuid primary key,provider_mode text,status text,offer text,prep_id text,amount integer,updated_at timestamptz not null default now());
      create table simulou_passou_private.payment_events(event_id text primary key,order_id uuid,status text,created_at timestamptz not null default now());`);
    await db.exec(readFileSync(new URL('../cloud/analytics.sql',import.meta.url),'utf8'));
    await db.exec(readFileSync(new URL('../cloud/analytics-history.sql',import.meta.url),'utf8'));
    await db.query('insert into simulou_passou_private.administrators values($1)',[admin]);
    const ids=Array.from({length:6},()=>crypto.randomUUID()),inside=new Date(Date.now()-86400000).toISOString(),outside=new Date(Date.parse(from)-86400000).toISOString();
    const snapshot={provider:'meta',dataset_id:'123456789012345',dataset_name:'Dados fictícios',period_from:inside.slice(0,10),period_to:new Date().toISOString().slice(0,10),page_views:200,view_content:40,initiate_checkout:30,add_to_cart:25,add_payment_info:5,purchases:1};
    for(let n=0;n<2;n++)await db.query(`insert into simulou_passou_private.analytics_external_reports(provider,dataset_id,dataset_name,period_from,period_to,page_views,view_content,initiate_checkout,add_to_cart,add_payment_info,purchases) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict(provider,dataset_id,period_from,period_to) do update set page_views=excluded.page_views`,Object.values(snapshot));
    const orders=[['production','paid',6990],['production','paid',3990],['sandbox','paid',9990],['production','paid',2990],['production','refunded',4990],['production','paid',1990]];
    for(let i=0;i<ids.length;i++)await db.query('insert into simulou_passou_private.orders values($1,$2,$3,\'module\',\'ancord\',$4,$5)',[ids[i],...orders[i],i===3?outside:inside]);
    for(const i of [0,1,2,3,4])for(let n=0;n<2;n++)await db.query('insert into simulou_passou_private.payment_events values($1,$2,\'paid\',$3)',[crypto.randomUUID(),ids[i],i===3?outside:inside]);
    await db.query('insert into simulou_passou_private.payment_events values($1,$2,\'refunded\',$3)',[crypto.randomUUID(),ids[4],inside]);
    await db.query(`insert into simulou_passou_private.analytics_events(event_id,session_id,event_name,order_id,revenue_cents,occurred_at) values($1,$2,'purchase',$2,6990,$3)`,[crypto.randomUUID(),ids[0],inside]);
    const report=(await db.query('select public.sp_analytics_report($1,$2,$3) as report',[admin,from,to])).rows[0].report;
    assert.equal(report.sales.purchases,4);assert.equal(Number(report.sales.revenue_cents),17960);
    assert.equal(report.sales.unlinked_purchases,4);assert.equal(report.sales.estimated_dates,1);assert.equal(report.sales.refunds,1);
    assert.equal(report.totals.sessions,0);assert.equal(report.totals.purchases,0);assert.equal(report.campaigns.length,0);
    assert.equal(report.coverage.first_event_at,null);assert.equal(report.heatmap.sessions,0);
    assert.equal(report.coverage.external_history_imported,true);assert.equal(report.external_reports.length,1);assert.equal(report.external_reports[0].page_views,200);
    const narrow=(await db.query('select public.sp_analytics_report($1,$2,$3) as report',[admin,new Date(Date.now()-20*60000).toISOString(),to])).rows[0].report;
    assert.equal(narrow.external_reports.length,0);assert.equal(narrow.coverage.external_history_imported,false);
    assert.equal((await db.query('select count(*)::integer as n from simulou_passou_private.analytics_events')).rows[0].n,1);
    assert.equal((await db.query("select has_table_privilege('anon','simulou_passou_private.analytics_external_reports','select') as allowed")).rows[0].allowed,false);
    const access=(await db.query("select has_function_privilege('anon','public.sp_analytics_report(uuid,timestamptz,timestamptz)','execute') as allowed")).rows[0];assert.equal(access.allowed,false);
    await assert.rejects(db.query('select public.sp_analytics_report($1,$2,$3)',[session,from,to]),/Administrator required/);
  }finally{await db.close();}
});

test('histórico da Meta mostra período e importação pontual sem transformar eventos em sessões',()=>{
  const E=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const html=cloudMetaHistory([{provider:'meta',dataset_name:'<script>bad</script>',dataset_id:'123456789012345',period_from:'2026-11-20',period_to:'2026-12-17',observed_at:'2026-12-18T14:00:00Z',integration:'browser',page_views:200,view_content:40,initiate_checkout:30,add_to_cart:25,add_payment_info:5,purchases:1}],{E});
  assert.match(html,/20\/11\/2026 a/);assert.match(html,/17\/12\/2026/);assert.match(html,/não atualiza automaticamente/);
  assert.match(html,/PageView/);assert.match(html,/<strong>200<\/strong>/);assert.match(html,/Eventos não equivalem a pessoas únicas ou sessões/);
  assert.doesNotMatch(html,/<script>|NaN|Infinity|conversão de/);assert.match(html,/&lt;script&gt;/);
  assert.equal(cloudMetaHistory([],{E}), '');
});

test('mapa mostra alcance, sessões em andamento e paradas, com rótulos seguros e sem afirmar causa',()=>{
  const E=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
  const heatmap={sessions:10,advanced_sessions:2,active_sessions:3,stopped_sessions:5,rows:[
    {section_id:'abertura',reached:10,stopped:2},{section_id:'planos',reached:5,stopped:3},{section_id:'<script>bad</script>',reached:0,stopped:0}]};
  const html=cloudHeatmap(heatmap,{E,pct:n=>n.toFixed(1)+'%'});
  assert.match(html,/Mapa de calor e pontos de parada/);assert.match(html,/<strong>3<\/strong> ainda em andamento/);
  assert.match(html,/Mais paradas registradas: <strong>Planos e preços<\/strong>/);
  assert.match(html,/heatmap-reach-4/);assert.match(html,/heatmap-reach-2/);assert.match(html,/heatmap-stop-3/);
  assert.match(html,/30 minutos/);assert.match(html,/sem revelar o motivo/);
  assert.doesNotMatch(html,/<script>|NaN|Infinity/);assert.match(html,/&lt;script&gt;bad/);
  assert.match(cloudHeatmap({sessions:0,rows:[]},{E,pct:String}),/quando houver visitas/);
  assert.match(cloudHeatmap({...heatmap,stopped_sessions:0,rows:[{section_id:'abertura',reached:10,stopped:0}]},{E,pct:String}),/As paradas aparecerão após 30 minutos/);
});

test('mapa estima parada só em visita inativa sem checkout e usa maior profundidade, mesmo após voltar ao topo',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;create schema simulou_passou_private;
      create table simulou_passou_private.administrators(user_id uuid primary key);
      create table simulou_passou_private.orders(id uuid primary key,provider_mode text,status text,offer text,prep_id text,amount integer);`);
    await db.exec(`alter table simulou_passou_private.orders add column updated_at timestamptz not null default now();create table simulou_passou_private.payment_events(event_id text primary key,order_id uuid,status text,created_at timestamptz not null default now());`);
    await db.exec(readFileSync(new URL('../cloud/analytics.sql',import.meta.url),'utf8'));
    await db.exec(readFileSync(new URL('../cloud/analytics-history.sql',import.meta.url),'utf8'));
    await db.query('insert into simulou_passou_private.administrators values($1)',[admin]);
    const ids=Array.from({length:6},()=>crypto.randomUUID()),old=new Date(Date.now()-60*60000).toISOString();
    const add=async(i,name,path='/',section=null,time=old)=>db.query(`insert into simulou_passou_private.analytics_events(event_id,session_id,event_name,path,section_id,occurred_at)
      values($1,$2,$3,$4,$5,$6)`,[crypto.randomUUID(),ids[i],name,path,section,time]);
    for(let i=0;i<5;i++)await add(i,'page_view');
    await add(1,'section_view','/','planos');
    await add(1,'section_view','/','por-dentro',new Date(Date.now()-50*60000).toISOString());
    await add(2,'section_view','/','planos',at);
    await add(3,'section_view','/','planos');await add(3,'page_view','/checkout?offer=all');
    await add(4,'section_view','/','beneficios');await add(4,'section_view','/','unknown');
    await add(5,'page_view','/checkout');
    const report=(await db.query('select public.sp_analytics_report($1,$2,$3) as report',[admin,from,to])).rows[0].report;
    assert.equal(report.heatmap.sessions,5);assert.equal(report.heatmap.stopped_sessions,3);
    assert.equal(report.heatmap.active_sessions,1);assert.equal(report.heatmap.advanced_sessions,1);
    assert.equal(report.heatmap.rows.length,8);
    assert.deepEqual(report.heatmap.rows.filter(r=>r.stopped).map(r=>[r.section_id,r.stopped]),[['abertura',1],['planos',1],['beneficios',1]]);
    assert.equal(report.heatmap.rows.find(r=>r.section_id==='abertura').reached,5);
    assert.equal(report.heatmap.rows.find(r=>r.section_id==='planos').reached,3);
    const current=(await db.query('select public.sp_analytics_report($1,$2,$3) as report',[admin,new Date(Date.now()-20*60000).toISOString(),to])).rows[0].report;
    assert.equal(current.heatmap.sessions,0);assert.equal(current.heatmap.stopped_sessions,0);
  }finally{await db.close();}
});

test('alcance usa sessões da página no período e deduplica seções sem misturar checkout direto',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
      create schema simulou_passou_private;
      create table simulou_passou_private.administrators(user_id uuid primary key);
      create table simulou_passou_private.orders(id uuid primary key,provider_mode text,status text,offer text,prep_id text,amount integer);`);
    await db.exec(`alter table simulou_passou_private.orders add column updated_at timestamptz not null default now();create table simulou_passou_private.payment_events(event_id text primary key,order_id uuid,status text,created_at timestamptz not null default now());`);
    await db.exec(readFileSync(new URL('../cloud/analytics.sql',import.meta.url),'utf8'));
    await db.exec(readFileSync(new URL('../cloud/analytics-section-reach.sql',import.meta.url),'utf8'));
    await db.query('insert into simulou_passou_private.administrators values($1)',[admin]);
    const landing=[session,crypto.randomUUID(),crypto.randomUUID()],directCheckout=crypto.randomUUID(),previousVisit=crypto.randomUUID();
    const add=async(s,name,path='/',section=null,time=at)=>db.query(`insert into simulou_passou_private.analytics_events(event_id,session_id,event_name,path,section_id,occurred_at)
      values($1,$2,$3,$4,$5,$6)`,[crypto.randomUUID(),s,name,path,section,time]);
    for(const s of landing)await add(s,'page_view');
    await add(landing[0],'page_view');
    await add(landing[0],'section_view','/','planos');await add(landing[0],'section_view','/','planos');
    await add(landing[1],'section_view','/','planos');await add(landing[1],'section_view','/','duvidas');
    await add(landing[2],'section_view','/checkout','incluido');
    await add(directCheckout,'page_view','/checkout');await add(directCheckout,'section_view','/','planos');
    await add(previousVisit,'page_view','/',null,new Date(Date.parse(from)-1000).toISOString());
    await add(previousVisit,'section_view','/','incluido');
    const report=(await db.query('select public.sp_analytics_report($1,$2,$3) as report',[admin,from,to])).rows[0].report;
    assert.equal(report.totals.sessions,5);assert.equal(report.totals.landing_sessions,3);
    assert.deepEqual(report.sections.map(row=>[row.section_id,row.sessions]),[
      ['por-dentro',0],['planos',2],['como-funciona',0],['incluido',0],['duvidas',1],
    ]);
    const access=(await db.query("select has_function_privilege('anon','public.sp_analytics_report(uuid,timestamptz,timestamptz)','execute') as allowed")).rows[0];
    assert.equal(access.allowed,false);
    await assert.rejects(db.query('select public.sp_analytics_report($1,$2,$3)',[session,from,to]),/Administrator required/);
  }finally{await db.close();}
});

test('SQL mantém eventos privados, vincula checkout e gera receita somente pela mudança confirmada do pedido',async()=>{
  const db=new PGlite();
  try{
    await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
      create schema simulou_passou_private;
      create table simulou_passou_private.administrators(user_id uuid primary key);
      create table simulou_passou_private.orders(
        id uuid primary key default gen_random_uuid(),provider_mode text,status text,offer text,prep_id text,amount integer
      );`);
    await db.exec(`alter table simulou_passou_private.orders add column updated_at timestamptz not null default now();create table simulou_passou_private.payment_events(event_id text primary key,order_id uuid,status text,created_at timestamptz not null default now());`);
    await db.exec(readFileSync(new URL('../cloud/analytics.sql',import.meta.url),'utf8'));
    const events=[{event_id:event,session_id:session,event_name:'page_view',client_at:at,path:'/',device_class:'mobile',
      utm_source:'facebook',utm_medium:'paid_social',utm_campaign:'Campanha A',fbclid_present:true},
      {event_id:crypto.randomUUID(),session_id:session,event_name:'section_view',client_at:at,path:'/',section_id:'planos',device_class:'mobile',utm_campaign:'Campanha A'},
      {event_id:crypto.randomUUID(),session_id:session,event_name:'cta_click',client_at:at,path:'/',section_id:'planos',cta_id:'planos-pacote',device_class:'mobile',utm_campaign:'Campanha A'},
      {event_id:crypto.randomUUID(),session_id:session,event_name:'begin_checkout',client_at:at,path:'/checkout',offer:'all',prep_id:'ancord',device_class:'mobile',utm_campaign:'Campanha A'}];
    const {rows:[ingested]}=await db.query('select public.sp_analytics_ingest($1::jsonb) as accepted',[JSON.stringify(events)]);
    assert.equal(ingested.accepted,4);
    await db.query(`insert into simulou_passou_private.orders(id,provider_mode,status,offer,prep_id,amount) values($1,'production','pending','all','ancord',6990)`,[order]);
    const context={session_id:session,path:'/checkout',device_class:'mobile',utm_source:'facebook',utm_medium:'paid_social',utm_campaign:'Campanha A',meta_campaign_id:'123456789012345',fbclid_present:true};
    const {rows:[linked]}=await db.query('select public.sp_analytics_link_order($1,$2::jsonb) as linked',[order,JSON.stringify(context)]);
    assert.equal(linked.linked,true);
    await db.query("update simulou_passou_private.orders set status='paid' where id=$1",[order]);
    await db.query("update simulou_passou_private.orders set status='paid' where id=$1",[order]);
    await db.query('insert into simulou_passou_private.administrators(user_id) values($1)',[admin]);
    const {rows:[row]}=await db.query('select public.sp_analytics_report($1,$2,$3) as report',[admin,from,to]);
    assert.equal(row.report.totals.sessions,1);assert.equal(row.report.totals.pricing_sessions,1);
    assert.equal(row.report.totals.created_checkouts,1);assert.equal(row.report.totals.purchases,1);
    assert.equal(Number(row.report.totals.revenue_cents),6990);assert.equal(row.report.campaigns[0].campaign,'Campanha A');
    const secondOrder=crypto.randomUUID();
    await db.query(`insert into simulou_passou_private.orders(id,provider_mode,status,offer,prep_id,amount) values($1,'production','pending','module','ancord',3990)`,[secondOrder]);
    await db.query('select public.sp_analytics_link_order($1,$2::jsonb)',[secondOrder,JSON.stringify(context)]);
    await db.query("update simulou_passou_private.orders set status='paid' where id=$1",[secondOrder]);
    const multiple=(await db.query('select public.sp_analytics_report($1,$2,$3) as report',[admin,from,to])).rows[0].report;
    assert.equal(multiple.totals.sessions,1);assert.equal(multiple.totals.purchases,2);
    assert.equal(multiple.totals.converted_sessions,1);assert.equal(multiple.totals.created_checkouts,2);
    assert.equal(Number(multiple.totals.revenue_cents),10980);assert.equal(multiple.campaigns[0].purchases,2);
    const {rows:[access]}=await db.query(`select
      has_table_privilege('anon','simulou_passou_private.analytics_events','select') as anon_table,
      has_function_privilege('anon','public.sp_analytics_ingest(jsonb)','execute') as anon_rpc`);
    assert.equal(access.anon_table,false);assert.equal(access.anon_rpc,false);
    await assert.rejects(db.query('select public.sp_analytics_report($1,$2,$3)',[session,from,to]),/Administrator required/);
  }finally{await db.close();}
});
