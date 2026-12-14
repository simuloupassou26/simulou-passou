// The GTM Meta template maps these GA4 names to Meta standard events.
// Only public storefront events and server-verified receipts enter the data layer.
import {isMarketPrep} from './cloud-ui.js';
const pendingKey='sp-marketing-pending-v1',sentKey='sp-marketing-purchases-v1';
const providerId=value=>typeof value==='string'&&/^[a-z0-9_-]{8,100}$/i.test(value);
const orderId=value=>typeof value==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
export function commerceItem(data,offer,prep){
  if(!['module','all'].includes(offer))return null;
  const track=data?.preparations?.find(p=>p.id===prep&&p.track==='pqo'&&p.status==='published'&&p.salesEnabled!==false&&isMarketPrep(p.id));
  if(!track)return null;
  const amount=data.offers?.[offer];if(!Number.isSafeInteger(amount)||amount<=0)return null;
  return {currency:'BRL',value:amount/100,items:[{item_id:offer==='all'?'sp-all':track.id,item_name:offer==='all'?'Simulou Passou · Pacote completo':track.name,item_category:offer==='all'?'Pacote completo':'Módulo individual',item_variant:'Acesso semestral',price:amount/100,quantity:1}]};
}
export function createMarketing({win=window,getData,api,hosts=['simuloupassou.com.br','www.simuloupassou.com.br'],now=()=>Date.now()}){
  let lastPage='',busy=false;
  const enabled=()=>hosts.includes(win.location.hostname)&&getData()?.production===true;
  const read=(key)=>{try{const value=JSON.parse(win.localStorage.getItem(key)||'[]');return Array.isArray(value)?value:[];}catch{return [];}};
  const write=(key,value)=>{try{win.localStorage.setItem(key,JSON.stringify(value));}catch{}};
  const uuid=()=>win.crypto.randomUUID();
  const push=(event,ecommerce,extra={})=>{
    if(!enabled())return false;
    try{
      win.dataLayer=win.dataLayer||[];
      const meta=ecommerce?{currency:ecommerce.currency,value:ecommerce.value,content_type:'product',
        content_ids:ecommerce.items.map(item=>item.item_id),content_name:ecommerce.items.map(item=>item.item_name).join(', '),
        contents:ecommerce.items.map(item=>({id:item.item_id,quantity:item.quantity,item_price:item.price})),num_items:ecommerce.items.length,
        ...(ecommerce.transaction_id?{order_id:ecommerce.transaction_id}:{})}:{};
      win.dataLayer.push({ecommerce:null,eventModel:null,sp_meta:null});
      // Meta's GA4 integration reads eventModel; ecommerce also supports standard GTM consumers.
      win.dataLayer.push({event,event_id:'sp-'+uuid(),sp_meta:meta,...extra,...(ecommerce?{ecommerce,eventModel:ecommerce}: {})});
      return true;
    }catch{return false;}
  };
  function rendered(route,{payable=false}={}){
    if(!enabled())return;
    const base=route.parts[0]||'';
    if(!['','checkout','demo'].includes(base)){lastPage='';return;}
    const offer=route.query.get('offer')==='all'?'all':'module';
    const prep=route.query.get('prep')||getData().preparations.find(p=>p.track==='pqo'&&p.status==='published'&&p.salesEnabled!==false&&isMarketPrep(p.id))?.id;
    const commerce=base==='checkout'&&(route.query.has('offer')||route.query.has('prep'))?commerceItem(getData(),offer,prep):null;
    const path=base==='checkout'?'/checkout'+(commerce?'?'+new URLSearchParams({offer,prep}):''):base===''?'/':'/demo';
    if(path===lastPage)return;lastPage=path;
    push('page_view',null,{page_location:win.location.origin+'/#'+path,page_path:path,page_title:base==='checkout'?'Simulou Passou · Compra':base==='demo'?'Simulou Passou · Demonstração':'Simulou Passou · Simulador de provas'});
    if(commerce){push('view_item',commerce);if(payable)push('begin_checkout',commerce);}
  }
  function selected(href){
    if(!enabled())return;
    try{const target=new URL(href,win.location.href);if(target.origin!==win.location.origin)return;
      const match=target.hash.match(/^#\/checkout\?(.+)$/);if(!match)return;
      const params=new URLSearchParams(match[1]);if(params.has('pagamento'))return;
      const prep=params.get('prep')||getData().preparations.find(p=>p.track==='pqo'&&p.status==='published'&&p.salesEnabled!==false&&isMarketPrep(p.id))?.id;
      const commerce=commerceItem(getData(),params.get('offer'),prep);if(commerce)push('add_to_cart',commerce);
    }catch{}
  }
  function checkoutCreated(url,offer,prep,method){
    if(!enabled())return;
    const target=new URL(url);if(target.protocol!=='https:'||target.hostname!=='asaas.com'||target.pathname!=='/checkoutSession/show')return;
    const checkout=target.searchParams.get('id');if(!providerId(checkout))return;
    const commerce=commerceItem(getData(),offer,prep);if(!commerce)return;
    const pending=read(pendingKey).filter(x=>providerId(x.checkout)&&now()-x.at<7*86400000&&x.checkout!==checkout);
    write(pendingKey,[...pending,{checkout,at:now()}].slice(-10));
    return new Promise(resolve=>{
      const timeout=setTimeout(resolve,750);
      const done=()=>{clearTimeout(timeout);resolve();};
      if(!push('add_payment_info',{...commerce,payment_type:method==='PIX'?'Pix':'Cartão de crédito'},{eventCallback:done,eventTimeout:650}))done();
    });
  }
  async function checkReceipts(){
    if(!enabled()||busy||win.document.visibilityState==='hidden')return;
    // Never initialize the advertising pixel on password/reset or other private pages.
    const base=win.location.hash.slice(1).split('?')[0].split('/').filter(Boolean)[0]||'';
    if(!['','checkout','inicio'].includes(base))return;
    busy=true;
    try{
      const pending=read(pendingKey).filter(x=>providerId(x.checkout)&&Number.isFinite(x.at)&&now()-x.at<7*86400000);
      for(const candidate of pending){
        try{
          const receipt=await api('/conversions/receipt?checkout='+encodeURIComponent(candidate.checkout));
          if(!['paid','cancelled','refunded'].includes(receipt.status))continue;
          if(receipt.status==='paid'&&orderId(receipt.transactionId)&&Number.isSafeInteger(receipt.amount)&&receipt.amount>0&&['module','all'].includes(receipt.offer)){
            const deliver=()=>{
              const sent=read(sentKey);if(sent.includes(receipt.transactionId))return;
              const track=getData().preparations.find(p=>p.id===receipt.prepId);
              const ecommerce={transaction_id:receipt.transactionId,currency:'BRL',value:receipt.amount/100,items:[{item_id:receipt.offer==='all'?'sp-all':receipt.prepId,item_name:receipt.offer==='all'?'Simulou Passou · Pacote completo':track?.name||'Simulou Passou · Módulo individual',price:receipt.amount/100,quantity:1}]};
              if(push('purchase',ecommerce,{event_id:'sp-purchase-'+receipt.transactionId}))write(sentKey,[...sent,receipt.transactionId].slice(-100));
            };
            if(win.navigator.locks)await win.navigator.locks.request('sp-marketing-purchase',deliver);else deliver();
          }else if(receipt.status==='paid')continue;
          write(pendingKey,read(pendingKey).filter(x=>x.checkout!==candidate.checkout));
        }catch{/* Tracking failures never interrupt checkout or member access. */}
      }
    }finally{busy=false;}
  }
  return {rendered,selected,checkoutCreated,checkReceipts};
}
