// Read-only Meta Pixel statistics. Tokens never enter URLs, RPC bodies or errors.
const pixel='1922189732103836',hour=3600000;
const fields={PageView:'page_views',ViewContent:'view_content',InitiateCheckout:'initiate_checkout',AddToCart:'add_to_cart',AddPaymentInfo:'add_payment_info',Purchase:'purchases'};
const safeError=code=>Object.assign(new Error('Meta sync unavailable'),{syncCode:code});
const dayOf=time=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(time));
const midnight=day=>{
  const base=Date.parse(day+'T12:00:00Z');
  const offset=new Intl.DateTimeFormat('en',{timeZone:'America/Sao_Paulo',timeZoneName:'shortOffset'}).formatToParts(new Date(base)).find(p=>p.type==='timeZoneName').value;
  const match=offset.match(/^GMT(?:(?<sign>[+-])(?<hours>\d{1,2})(?::(?<minutes>\d{2}))?)?$/);
  if(!match)throw safeError('invalid_response');
  const delta=match.groups.hours?(Number(match.groups.hours)*60+Number(match.groups.minutes||0))*(match.groups.sign==='-'?-1:1):0;
  return Date.parse(day+'T00:00:00Z')-delta*60000;
};
export function metaDayWindows(now){
  const end=now-30*60000,last=dayOf(end),base=Date.parse(last+'T12:00:00Z');
  return Array.from({length:7},(_,i)=>new Date(base-(6-i)*24*hour).toISOString().slice(0,10)).map(day=>{
    const start=midnight(day),next=midnight(new Date(Date.parse(day+'T12:00:00Z')+24*hour).toISOString().slice(0,10));
    return {day,coverage_from:new Date(start).toISOString(),coverage_to:new Date(Math.min(end,next)).toISOString()};
  }).filter(w=>Date.parse(w.coverage_to)>Date.parse(w.coverage_from));
}
export function parseMetaCounts(rows){
  if(!Array.isArray(rows))throw safeError('invalid_response');
  const totals=Object.fromEntries(Object.values(fields).map(key=>[key,0]));
  for(const row of rows){
    if(row?.aggregation!=='event_total_counts'||!Array.isArray(row.data))throw safeError('invalid_response');
    for(const value of row.data){
      const name=Object.hasOwn(fields,value?.value)?value.value:value?.event;
      const key=Object.hasOwn(fields,name)?fields[name]:null;
      if(!key)continue;
      const count=typeof value.count==='number'?value.count:typeof value.count==='string'&&/^\d+$/.test(value.count)?Number(value.count):NaN;
      if(!Number.isSafeInteger(count)||count<0||count>2147483647||totals[key]+count>2147483647)throw safeError('invalid_response');
      totals[key]+=count;
    }
  }
  return totals;
}
export function createMetaSyncWorker({supabaseUrl,serviceKey,publishableKey,metaToken,graphVersion='v27.0',fetchImpl=fetch,now=()=>Date.now()}){
  if(!/^https:\/\/[a-z0-9]{20}\.supabase\.(?:co|in)$/.test(supabaseUrl||'')||!serviceKey||!publishableKey||!/^v\d{2}\.0$/.test(graphVersion))throw new Error('Invalid sync configuration');
  const rpc=async(name,body,token=serviceKey)=>{
    let response;try{response=await fetchImpl(supabaseUrl+'/rest/v1/rpc/'+name,{method:'POST',headers:{apikey:token===serviceKey?serviceKey:publishableKey,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});}catch{throw safeError('storage_unavailable');}
    const data=await response.json().catch(()=>null);
    if(!response.ok)throw safeError('storage_unavailable');return data;
  };
  const authorized=async req=>{
    const token=(req.headers.get('authorization')||'').match(/^Bearer ([A-Za-z0-9._-]{20,4096})$/i)?.[1];
    if(!token)return false;
    if(token===serviceKey)return true;
    try{return typeof await rpc('sp_checkout_known',{p_provider:'sp-internal-auth-scope-check',p_mode:'production'},token)==='boolean';}catch{return false;}
  };
  const graph=async(params,signal)=>{
    const url=new URL('https://graph.facebook.com/'+graphVersion+'/'+pixel+'/stats');
    for(const [key,value] of Object.entries(params))url.searchParams.set(key,String(value));
    let response;try{response=await fetchImpl(url,{headers:{Authorization:'Bearer '+metaToken},redirect:'error',signal});}catch{throw safeError('meta_unavailable');}
    const payload=await response.json().catch(()=>null);
    if(!response.ok||payload?.error){const code=Number(payload?.error?.code);throw safeError(code===190?'authorization_expired':[10,200].includes(code)?'permissions_required':[4,17,32,613,80004].includes(code)||response.status===429?'rate_limited':'meta_unavailable');}
    if(!payload||!Array.isArray(payload.data))throw safeError('invalid_response');return payload;
  };
  return async req=>{
    const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
    if(req.method!=='POST')return reply({error:'method_not_allowed'},405);
    if(!await authorized(req))return reply({error:'not_authorized'},403);
    let claim;
    try{
      claim=await rpc('sp_meta_sync_claim',{p_dataset:pixel});
      if(!claim)return reply({status:'inactive_or_not_due'});
      if(!metaToken)throw safeError('credentials_required');
      const signal=AbortSignal.timeout(45000),days=[];
      for(const window of metaDayWindows(now())){
        const params={aggregation:'event_total_counts',event_source:'WEB_ONLY',start_time:Math.floor(Date.parse(window.coverage_from)/1000),end_time:Math.floor(Date.parse(window.coverage_to)/1000)};
        const rows=[],seen=new Set();let after;
        for(let page=0;page<10;page++){
          const payload=await graph({...params,...(after?{after}:{})},signal);rows.push(...payload.data);
          if(!payload.paging?.next)break;
          const cursor=payload.paging?.cursors?.after;
          if(typeof cursor!=='string'||cursor.length>2048||seen.has(cursor)||page===9)throw safeError('incomplete_response');
          seen.add(cursor);after=cursor;
        }
        days.push({...window,...parseMetaCounts(rows)});
      }
      const saved=await rpc('sp_meta_sync_finish',{p_dataset:pixel,p_claim:claim.token,p_days:days,p_error:null});
      if(saved!==true)throw safeError('claim_expired');
      return reply({status:'synchronized',days:days.length});
    }catch(error){
      const code=error.syncCode||'sync_unavailable';
      if(claim?.token)try{await rpc('sp_meta_sync_finish',{p_dataset:pixel,p_claim:claim.token,p_days:null,p_error:code});}catch{}
      return reply({status:'not_synchronized',error:code},503);
    }
  };
}
