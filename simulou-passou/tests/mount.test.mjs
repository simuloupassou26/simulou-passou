import {test} from 'node:test';
import assert from 'node:assert/strict';
import {request} from 'node:http';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {createApp} from '../server.mjs';

test('prefixo mantém recursos e API dentro de /simulou-passou',async t=>{
  const app=createApp({dataFile:null,basePath:'/simulou-passou/'});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>app.server.close(resolve)));
  const origin='http://127.0.0.1:'+app.server.address().port;
  const redirect=await fetch(origin+'/simulou-passou?v=validacao',{redirect:'manual'});
  assert.equal(redirect.status,308);
  assert.equal(redirect.headers.get('location'),'/simulou-passou/?v=validacao');
  const page=await fetch(origin+'/simulou-passou/');
  const html=await page.text();
  assert.equal(page.status,200);
  for(const file of ['styles.css','mobile.css','mobile-first.css','app.js']){
    assert.ok(html.includes('"./'+file+'"'));
    assert.equal((await fetch(origin+'/simulou-passou/'+file)).status,200);
  }
  for(const [file,type] of [['platform-tour.js','text/javascript'],['media/plataforma-mobile.mp4','video/mp4'],['media/plataforma-poster.jpg','image/jpeg'],['media/plataforma-mobile.vtt','text/vtt']]){
    const asset=await fetch(origin+'/simulou-passou/'+file);
    assert.equal(asset.status,200,file);assert.ok(asset.headers.get('content-type').startsWith(type),file);await asset.arrayBuffer();
  }
  const bootstrap=await fetch(origin+'/simulou-passou/api/bootstrap');
  assert.equal(bootstrap.status,200);
  assert.equal((await bootstrap.json()).local,true);
  for(const path of ['/','/api/bootstrap','/app.js','/simulou-passou-extra/api/bootstrap']){
    assert.equal((await fetch(origin+path)).status,404,path);
  }
  const externalHostStatus=await new Promise((resolve,reject)=>{
    const req=request(origin+'/simulou-passou/api/auth/demo',{
      method:'POST',headers:{Host:'public.example','Content-Type':'application/json'}
    },res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});
    req.on('error',reject);req.end('{}');
  });
  assert.equal(externalHostStatus,403);
});

test('prefixo inválido não inicia a aplicação',()=>{
  for(const basePath of ['//outro-dominio','/../','/simulou?','/simulou//passou',42]){
    assert.throws(()=>createApp({dataFile:null,basePath}),/Prefixo/);
  }
});

test('GTM carrega uma vez e seu inicializador está autorizado pela mesma CSP da publicação',async t=>{
  const app=createApp({dataFile:null,basePath:'/simulou-passou/'});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>app.server.close(resolve)));
  const page=await fetch('http://127.0.0.1:'+app.server.address().port+'/simulou-passou/');
  const html=await page.text();
  assert.equal((html.match(/gtm\.js\?id=GTM-TJQTRT8Q/g)||[]).length,1);
  assert.match(html,/<script async src="https:\/\/www\.googletagmanager\.com\/gtm\.js\?id=GTM-TJQTRT8Q"><\/script>/);
  const inline=[...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)].map(m=>m[1]).filter(s=>s.trim());
  assert.equal(inline.length,1);
  const digest=createHash('sha256').update(inline[0]).digest('base64');
  const policy=page.headers.get('content-security-policy');
  assert.ok(policy.includes("'sha256-"+digest+"'"));
  const nginx=readFileSync(new URL('../cloud/nginx.conf',import.meta.url),'utf8');
  assert.equal(nginx.match(/add_header Content-Security-Policy "([^"]+)" always;/)[1],policy);
  const scriptPolicy=policy.match(/(?:^|;\s*)script-src ([^;]+)/)[1];
  assert.ok(scriptPolicy.includes('https://www.googletagmanager.com'));
  assert.ok(!scriptPolicy.includes("'unsafe-inline'"));
  assert.ok(!scriptPolicy.includes("'unsafe-eval'"));
});
