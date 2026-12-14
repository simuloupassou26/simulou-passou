import {createRequire} from 'node:module';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const dependencyRoot=process.env.SP_SCHEMA_TEST_DEPENDENCY_ROOT;
const require=createRequire(dependencyRoot?resolve(dependencyRoot,'package.json'):new URL('../simulou-passou/package.json',import.meta.url));
const {PGlite}=require('@electric-sql/pglite');
const db=new PGlite();
try{
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
    create schema auth;create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,created_at timestamptz default now(),deleted_at timestamptz,raw_user_meta_data jsonb,raw_app_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$select null::uuid$$;`);
  for(const name of ['01-schema.sql','02-functions.sql','03-triggers.sql']){
    await db.exec(readFileSync(new URL(name,import.meta.url),'utf8'));
  }
  const {rows:[counts]}=await db.query(`select
    (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='simulou_passou_private' and c.relkind='r') as tables,
    (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='simulou_passou_private' or (n.nspname='public' and left(p.proname,3)='sp_')) as functions`);
  assert.equal(counts.tables,15);assert.equal(counts.functions,32);
  const {rows:[access]}=await db.query(`select count(*) as accessible from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where (n.nspname='simulou_passou_private' or (n.nspname='public' and left(p.proname,3)='sp_'))
    and (has_function_privilege('anon',p.oid,'execute') or has_function_privilege('authenticated',p.oid,'execute'))`);
  assert.equal(access.accessible,0);
  await db.exec(`insert into simulou_passou_private.orders(guest_key,buyer_email,prep_id,provider_mode,offer,amount,status,payment_id)
    values(repeat('a',64),'migration-test@example.test','ancord','production','all',6990,'pending','checkout_migration_test');`);
  const {rows:[order]}=await db.query(`update simulou_passou_private.orders set status='paid'
    where payment_id='checkout_migration_test' returning id,access_months,access_expires_at=now()+interval '6 months' as six_months`);
  assert.equal(order.access_months,6);assert.equal(order.six_months,true);
  const {rows:[{receipt}]}=await db.query('select public.sp_conversion_receipt(null,$1,$2,$3) as receipt',['a'.repeat(64),'checkout_migration_test','production']);
  assert.equal(receipt.amount,6990);
  const {rows:[mail]}=await db.query('select count(*) as count from simulou_passou_private.purchase_mail');
  assert.equal(mail.count,1);
  const report={passed:true,tables:counts.tables,functions:counts.functions,publicOrAuthenticatedRpcAccess:access.accessible,newAccessSixMonths:true,purchaseReceipt:true,mailQueuedOnce:true};
  writeFileSync(new URL('../schema-test-report.json',import.meta.url),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report));
}finally{await db.close();}
