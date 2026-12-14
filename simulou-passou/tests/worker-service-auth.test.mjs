import test from 'node:test';
import assert from 'node:assert/strict';
import {Buffer} from 'node:buffer';
import {createCloudGateway} from '../cloud/gateway.mjs';
const ref='aaaaaaaaaaaaaaaaaaaa';
const jwt=(claims,signature='trusted-signature')=>'header.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.'+signature;
const service=jwt({role:'service_role',ref,iat:1});
const fixture=()=>{
  const requests=[];
  const gateway=createCloudGateway({supabaseUrl:'https://'+ref+'.supabase.co',serviceKey:'runtime-key-with-another-issuance',publishableKey:'public-key',allowedOrigins:['https://simuloupassou.com.br'],
    fetchImpl:async(url,options)=>{
      requests.push({url,options});
      assert.equal(url,'https://'+ref+'.supabase.co/rest/v1/rpc/sp_checkout_known');
      assert.equal(options.headers.apikey,'public-key');
      assert.deepEqual(JSON.parse(options.body),{p_provider:'sp-internal-auth-scope-check',p_mode:'production'});
      return options.headers.Authorization==='Bearer '+service?Response.json(false):Response.json({code:'invalid_jwt'},{status:401});
    }});
  const request=token=>gateway(new Request('https://'+ref+'.supabase.co/functions/v1/simulou-passou-api/api/internal/purchase-mail',{method:'POST',headers:token?{Authorization:'Bearer '+token}:undefined,body:'{}'}));
  return {requests,request};
};
test('another valid service-role issuance reaches the internal worker only after server verification',async()=>{
  const f=fixture();
  assert.equal((await f.request(service)).status,503); // Auth succeeded; sending is deliberately unconfigured.
  assert.equal(f.requests.length,1);
});
test('student claims and another project do not reach the private RPC',async()=>{
  const f=fixture();
  for(const token of [undefined,jwt({role:'authenticated',ref,user_metadata:{role:'service_role'}}),jwt({role:'service_role',ref:'bbbbbbbbbbbbbbbbbbbb'})])assert.equal((await f.request(token)).status,403);
  assert.equal(f.requests.length,0);
});
test('forged service claims cannot authorize the internal worker',async()=>{
  const f=fixture();
  assert.equal((await f.request(jwt({role:'service_role',ref,iat:1},'forged-signature'))).status,403);
  assert.equal(f.requests.length,1);
});
test('the current runtime credential retains its existing behavior',async()=>{
  const f=fixture();
  assert.equal((await f.request('runtime-key-with-another-issuance')).status,503);
  assert.equal(f.requests.length,0);
});
