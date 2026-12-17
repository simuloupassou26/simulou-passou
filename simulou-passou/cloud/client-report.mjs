import {paidAccess} from './access-policy.mjs';

// Summaries only: never send private notes, answers or task text to this view.
export function clientReport(context,mode,now=Date.now()){
  const paid=paidAccess(context.orders,mode,now),admins=new Set(context.administrator_ids||[]),manual=new Set(context.active_users||[]);
  const catalog=context.catalog?.body||{};
  const label=id=>catalog.preparations?.find(p=>p.id===id)?.name||id;
  const clients=(context.members||[]).map(record=>{
    const body=record.body||{},id=record.user_id,profile=body.profile||{};
    const attempts=(body.attempts||[]).filter(a=>!a.isTest),completed=body.completed||[],focus=body.focusSessions||[];
    const orders=(context.orders||[]).filter(o=>o.userId===id&&o.providerMode===mode);
    const active=admins.has(id)||manual.has(id)||paid.allUsers.has(id)||paid.modules.has(id);
    const activity=[...attempts,...completed,...focus,...(body.notes||[]),...(body.studyTasks||[])];
    const timestamps=activity.flatMap(a=>[a.updatedAt,a.finishedAt,a.startedAt,a.createdAt,a.at]).map(Date.parse).filter(Number.isFinite);
    const usage=[...new Set(attempts.map(a=>a.prepId).filter(Boolean))].map(prepId=>({name:label(prepId),attempts:attempts.filter(a=>a.prepId===prepId).length}));
    return {id,name:profile.name||'Participante',email:profile.email||'',createdAt:profile.createdAt||null,
      administrator:admins.has(id),active,manualAccess:manual.has(id),
      access:admins.has(id)?'Administrador':manual.has(id)?'Liberação manual':paid.allUsers.has(id)?'Pacote completo':paid.modules.has(id)?[...paid.modules.get(id)].map(label).join(', '):paid.expiredUsers.has(id)?'Acesso expirado':'Sem acesso ativo',
      expiresAt:paid.expirations.has(id)?new Date(paid.expirations.get(id)).toISOString():null,
      attempts:attempts.length,finished:attempts.filter(a=>['completed','awaiting_review'].includes(a.status)).length,
      inProgress:attempts.filter(a=>a.status==='in_progress').length,materials:completed.length,notes:(body.notes||[]).length,
      focusMinutes:focus.reduce((sum,s)=>sum+(Number(s.minutes)||0),0),usage,
      lastActivity:timestamps.length?new Date(Math.max(...timestamps)).toISOString():null,
      paidOrders:orders.filter(o=>o.status==='paid').length};
  });
  clients.sort((a,b)=>Number(b.active)-Number(a.active)||(b.lastActivity||'').localeCompare(a.lastActivity||'')||a.name.localeCompare(b.name,'pt-BR'));
  const customers=clients.filter(c=>!c.administrator);
  return {clients,totals:{registered:customers.length,active:customers.filter(c=>c.active).length,
    practicing:customers.filter(c=>c.lastActivity&&Date.parse(c.lastActivity)>=now-30*86400000).length,
    withoutActivity:customers.filter(c=>c.active&&!c.lastActivity).length,
    pendingReviews:(context.members||[]).reduce((sum,r)=>sum+(r.body?.attempts||[]).filter(a=>a.status==='awaiting_review'&&!a.isTest).length,0)}};
}
