import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const moduleUrl=new URL('../cloud/branded-mail.mjs',import.meta.url).href;
function run(sender,support){return spawnSync(process.execPath,['--input-type=module','-e',`const {productMailIdentity,renderMessage}=await import(${JSON.stringify(moduleUrl)}); console.log(JSON.stringify({identity:productMailIdentity,html:renderMessage({baseUrl:'https://simuloupassou.com.br',title:'Teste',action:'Entrar',link:'https://simuloupassou.com.br/#/entrar'}).html}));`],{encoding:'utf8',env:{...process.env,SP_MAIL_SENDER:sender,SP_MAIL_SUPPORT:support}});}
test('new sending domain is used consistently in branded mail',()=>{
  const result=run('ACESSO@simuloupassou.com.br','contato@simuloupassou.com.br');
  assert.equal(result.status,0,result.stderr);
  const value=JSON.parse(result.stdout);
  assert.equal(value.identity.from,'Simulou Passou <acesso@simuloupassou.com.br>');
  assert.match(value.html,/mailto:contato@simuloupassou.com.br/);
  assert.doesNotMatch(value.html,/suporte@logosiabrasil/);
});
test('mail configuration rejects injected sender headers',()=>{
  assert.notEqual(run('acesso@simuloupassou.com.br\r\nBcc: someone@example.com','contato@simuloupassou.com.br').status,0);
});
