export const normalizePhone=value=>{
  const digits=String(value||'').replace(/\D/g,'');
  const number=/^\d{10,11}$/.test(digits)?'55'+digits:digits;
  return /^55[1-9]\d{9,10}$/.test(number)?number:null;
};
export function createWhatsApp({url,token,fetchImpl=fetch}){
  let base;
  try{const parsed=new URL(url);if(parsed.protocol==='https:'&&!parsed.username&&!parsed.password&&!parsed.search&&!parsed.hash&&/^[a-z0-9-]+\.uazapi\.com$/.test(parsed.hostname))base=parsed.origin;}catch{}
  const configured=!!(base&&token);
  const request=async(path,body)=>{
    const response=await fetchImpl(base+path,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',token},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(15000),redirect:'error'});
    const data=await response.json().catch(()=>({}));
    return {ok:response.ok,status:response.status,data,retryAfter:Math.max(300,Number(response.headers.get('Retry-After'))||300)};
  };
  const status=async()=>{
    if(!configured)return {configured:false,connected:false};
    try{
      const result=await request('/instance/status'),d=result.data;
      const state=d.status?.status||d.instance?.status||d.state||d.status;
      const number=normalizePhone(d.instance?.owner||d.instance?.phone||d.instance?.phone_number||d.instance?.number||d.owner||d.phone);
      return {configured:true,connected:result.ok&&(state==='connected'||d.status?.connected===true||d.connected===true),number};
    }catch{return {configured:true,connected:false,unavailable:true};}
  };
  const send=async(order)=>{
    const number=normalizePhone(order.phone);
    if(!number)return {status:'failed',error:'invalid_phone'};
    const firstName=String(order.name||'').trim().split(/\s/)[0].slice(0,70)||'Olá';
    const text=`Olá, ${firstName}! Sua compra no Simulou Passou foi confirmada. Boas-vindas!\n\nAcesse seus simulados em https://simuloupassou.com.br/#/entrar usando o e-mail da compra.\n\nSe precisar de ajuda com seu acesso ou com a plataforma, responda a esta mensagem. Este é o WhatsApp do suporte Simulou Passou. Bons estudos!`;
    try{
      const result=await request('/send/text',{number,text,linkPreview:false,track_source:'simulou-passou',track_id:'welcome:'+order.id});
      if(result.ok){const id=result.data.messageid||result.data.messageId||result.data.id||result.data.key?.id;return id?{status:'sent',id:String(id).slice(0,200)}:{status:'uncertain',error:'provider_receipt_missing'};}
      // A timeout/5xx may have sent the message. Never blindly retry a send.
      return {status:result.status===429?'retry':result.status>=500?'uncertain':'failed',error:'provider_'+result.status,retryAfter:result.retryAfter};
    }catch{return {status:'uncertain',error:'delivery_unknown'};}
  };
  const connect=async(phone)=>{
    if(!configured||!normalizePhone(phone))return {error:'Informe o número de suporte e configure a instância.'};
    try{
      const existing=await status();
      if(existing.connected)return {connected:true,number:existing.number};
      const result=await request('/instance/connect',{phone:normalizePhone(phone)}),d=result.data;
      if(!result.ok)return {error:'Não foi possível iniciar o pareamento. Confira a UAZAPI.'};
      const code=d.paircode||d.pairingCode||d.pairing_code||d.instance?.paircode||d.instance?.pairingCode;
      return typeof code==='string'&&/^[A-Z0-9-]{6,16}$/i.test(code)?{code}:{error:'A UAZAPI não retornou um código de pareamento. Conclua a conexão pelo painel da UAZAPI.'};
    }catch{return {error:'A UAZAPI está indisponível. Tente novamente.'};}
  };
  return {configured,status,send,connect};
}
