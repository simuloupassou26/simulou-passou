import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createCloudGateway} from '../cloud/gateway.mjs';
import {signAuthLink} from '../cloud/auth-links.mjs';
import {createAccountMail} from '../cloud/branded-mail.mjs';
const domains=['https://simuloupassou.com.br','https://www.simuloupassou.com.br','https://logosiabrasil.com','https://logos-ia-simulou-passou.pqaykh.easypanel.host'];
const key='synthetic-domain-test',token='t'.repeat(64),now=1800000000000;
function fixture(){
  const verified=[];
  const gateway=createCloudGateway({supabaseUrl:'https://db.example.test',serviceKey:key,publishableKey:'synthetic-public',allowedOrigins:domains,accountIsolation:false,now:()=>now,
    fetchImpl:async(url,init)=>{assert.ok(url.endsWith('/auth/v1/verify'));verified.push(JSON.parse(init.body));return new Response(JSON.stringify({user:{id:'test-user'},access_token:'synthetic-access',refresh_token:'synthetic-refresh',expires_in:3600}));}});
  return {gateway,verified};
}
const link=(base,purpose='signup',time=now)=>signAuthLink({token,purpose,baseUrl:base,serviceKey:key,now:time});
test('links novos e antigos confirmam cadastro pelos domínios autorizados',async()=>{
  for(const issuedAt of [domains[0],domains[2]])for(const openedAt of [domains[0],domains[1],domains[2]]){
    const f=fixture(),response=await f.gateway(new Request(openedAt+'/simulou-passou/api/auth/confirm',{method:'POST',headers:{Origin:openedAt},body:JSON.stringify({confirmationKey:link(issuedAt+'/simulou-passou')})}));
    assert.equal(response.status,200);assert.equal(f.verified[0].token_hash,token);
    assert.match(response.headers.get('set-cookie'),/Path=\/simulou-passou\/api; HttpOnly; Secure/);
  }
});
test('migração preserva recusa de outro produto, finalidade, expiração e origem externa',async()=>{
  for(const invalid of [link(domains[0]+'/outro'),link(domains[0]+'/simulou-passou','recovery'),link(domains[2]+'/simulou-passou','signup',now-3600001),link('https://untrusted.example/simulou-passou')]){
    const f=fixture(),r=await f.gateway(new Request(domains[0]+'/simulou-passou/api/auth/confirm',{method:'POST',headers:{Origin:domains[0]},body:JSON.stringify({confirmationKey:invalid})}));assert.equal(r.status,401);assert.equal(f.verified.length,0);
  }
  const f=fixture(),r=await f.gateway(new Request(domains[0]+'/simulou-passou/api/auth/confirm',{method:'POST',headers:{Origin:'https://untrusted.example'},body:'{}'}));assert.equal(r.status,403);assert.equal(f.verified.length,0);
});
test('novo e-mail de recuperação usa o domínio próprio sem enviar mensagem real',async()=>{
  const captured=[];
  await createAccountMail({baseUrl:domains[0]+'/simulou-passou',serviceKey:key,resendKey:'synthetic-mail',now:()=>now,fault:(status,message)=>Object.assign(new Error(message),{status}),supa:async()=>({hashed_token:token}),fetchImpl:async(url,init)=>{captured.push(JSON.parse(init.body));return new Response(JSON.stringify({id:'synthetic-message'}));}})({email:'test@example.test'});
  assert.equal(captured.length,1);assert.match(captured[0].html,/https:\/\/simuloupassou.com.br\/simulou-passou\/#\/redefinir\?chave=sp1\./);
});
