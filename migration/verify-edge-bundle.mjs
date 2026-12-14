import assert from 'node:assert/strict';
import {resolve,dirname} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {seed} from '../simulou-passou/seed.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'../simulou-passou/dist');
const priorFetch=globalThis.fetch,priorDeno=globalThis.Deno;
const source=seed(),catalog={revision:1,body:Object.fromEntries(['preparations','materials','questions','quizzes'].map(k=>[k,source[k]]))};
const env={SUPABASE_URL:'https://db.example.test',SUPABASE_SERVICE_ROLE_KEY:'server-only-test-secret',SUPABASE_ANON_KEY:'publishable-test'};
const captured=[];
try{
  globalThis.fetch=async(url,options)=>{
    assert.equal(new URL(url).origin,'https://db.example.test');
    if(new URL(url).pathname==='/rest/v1/rpc/sp_runtime_load')return Response.json({admin:false,entitled:false,administrator_ids:[],catalog,orders:[],members:[],active_users:[]});
    throw Error('Unexpected external request '+new URL(url).pathname);
  };
  globalThis.Deno={env:{get:name=>env[name]},serve:handler=>captured.push(handler)};
  await import(pathToFileURL(resolve(root,'edge-source/index.ts')));
  await import(pathToFileURL(resolve(root,'simulou-passou-api/index.ts')));
  assert.equal(captured.length,2);
  const results=[];
  for(const handler of captured){
    const get=async(path,origin='https://simuloupassou.com.br')=>{
      const response=await handler(new Request('https://db.example.test/functions/v1/simulou-passou-api/api'+path,{headers:{origin}}));
      return {status:response.status,body:await response.json()};
    };
    const bootstrap=await get('/bootstrap');
    assert.equal(bootstrap.status,200);
    assert.equal(bootstrap.body.local,false);
    assert.equal(bootstrap.body.checkoutEnabled,false);
    assert.ok(!JSON.stringify(bootstrap.body).includes('server-only-test-secret'));
    assert.ok(!JSON.stringify(bootstrap.body).includes('"correct"'));
    const privateArea=await get('/workspace');
    assert.equal(privateArea.status,401);
    results.push({bootstrap,privateArea});
  }
  assert.deepEqual(results[0],results[1]);
  console.log(JSON.stringify({passed:true,canonicalAndBundledApiMatch:true,privateAreaRequiresLogin:true,checkoutDisabledWithoutKeys:true}));
}finally{globalThis.fetch=priorFetch;globalThis.Deno=priorDeno;}
