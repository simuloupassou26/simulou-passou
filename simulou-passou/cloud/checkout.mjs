import { timingSafeEqual } from 'node:crypto';

const checkoutId = value => typeof value === 'string' && /^[0-9a-z_-]{8,100}$/i.test(value);
const paymentEvents = new Set(['PAYMENT_CONFIRMED','PAYMENT_RECEIVED','PAYMENT_REFUNDED','PAYMENT_CHARGEBACK_REQUESTED','PAYMENT_CHARGEBACK_DISPUTE']);
const checkoutEvents = new Set(['CHECKOUT_CANCELED','CHECKOUT_EXPIRED']);
const paidStatus = new Set(['CONFIRMED','RECEIVED']);
const refundStatus = new Set(['REFUNDED','CHARGEBACK_REQUESTED','CHARGEBACK_DISPUTE']);

export function createCheckout({config,fetchImpl,origin,basePath,rpc,fault}){
  const mode=config?.mode==='sandbox'?'sandbox':'production';
  const sandbox=mode==='sandbox';
  const configured=['sandbox','production'].includes(config?.mode)&&!!config.apiKey&&typeof config.webhookToken==='string'&&config.webhookToken.length>=32;
  const api=sandbox?'https://api-sandbox.asaas.com/v3':'https://api.asaas.com/v3';
  const pay=sandbox?'https://sandbox.asaas.com':'https://asaas.com';
  const encoder=new TextEncoder();
  const secret=encoder.encode(config?.webhookToken||'');
  const provider=async(path,body,onRejected)=>{
    const response=await fetchImpl(api+path,{
      method:body?'POST':'GET',
      headers:{access_token:config.apiKey,'Content-Type':'application/json','User-Agent':'Simulou-Passou/1.0'},
      body:body?JSON.stringify(body):undefined,
      redirect:'error',
      signal:AbortSignal.timeout(12000),
    });
    if(!response.ok){
      if(path==='/checkouts'){
        const error=await response.json().catch(()=>null);
        const errors=Array.isArray(error?.errors)?error.errors:[];
        const fields=errors.map(item=>item?.code+' '+item?.description).join(' ');
        if(body?.customerData&&[400,422].includes(response.status)
          &&/customer|pagador|cpf|cnpj|endere[cç]o|postal|cidade|bairro|telefone|phone|e.?mail|parse_error/i.test(fields)){
          const {customerData,...checkout}=body;
          return provider(path,checkout,onRejected);
        }
        const codes=errors.map(item=>item?.code).filter(code=>typeof code==='string'&&/^[a-z0-9_]{1,64}$/i.test(code));
        console.warn('Simulou Passou: Asaas recusou o checkout',response.status,codes.join(','));
        if([400,401,403,422].includes(response.status)&&errors.length>0)await onRejected?.();
      }
      throw fault(503,'O provedor de pagamentos está indisponível. Tente novamente em instantes.');
    }
    return response.json();
  };

  async function create(user,prep,offer,guest,details,attribution){
    if(!configured)throw fault(503,'As vendas ainda não estão habilitadas.');
    if(!config.itemImage)throw fault(503,'A imagem do produto está indisponível.');
    if(typeof prep!=='string'||!/^[a-z0-9-]{1,80}$/.test(prep))throw fault(400,'Escolha uma trilha válida.');
    if(!['module','all'].includes(offer))throw fault(400,'Escolha uma opção de acesso.');
    if(offer==='module'&&['pqo-risco','pqo-liquidacao','pqo-custodia'].includes(prep))throw fault(404,'Este módulo não está disponível para compra individual.');
    const product=await rpc('sp_checkout_asaas_offer',{p_mode:mode,p_offer:offer});
    if(!product&&!sandbox)throw fault(503,'Esta oferta ainda não está disponível para pagamento.');
    const offerArgs={p_prep:prep,p_mode:mode,p_offer:offer};
    const order=details
      ?await rpc('sp_checkout_claim_details',{
        p_actor:user?.id??null,p_guest:guest?.key??null,p_email:user?.email??guest?.email,...offerArgs,
        p_name:details.name,p_phone:details.phone,p_method:details.method
      })
      :user
      ?await rpc('sp_checkout_claim_offer',{p_actor:user.id,...offerArgs})
      :await rpc('sp_checkout_claim_guest',{p_guest:guest.key,p_email:guest.email,...offerArgs});
    if(order.state==='disabled')throw fault(503,'As vendas ainda não estão habilitadas.');
    if(order.state==='unavailable')throw fault(404,'Essa trilha não está disponível.');
    if(order.state==='owned')return {owned:true};
    if(order.state==='guest_paid')return {guestPaid:true};
    if(order.state==='limited')throw fault(429,'Muitas tentativas de pagamento. Aguarde alguns minutos e tente novamente.');
    if(order.state==='ready')return {url:order.url};
    if(order.state==='different_method')throw fault(409,'Já existe um pagamento aberto por '+(order.method==='PIX'?'Pix':'cartão')+'. Selecione essa opção para reabrir o pagamento.');
    if(order.state==='different_order')throw fault(409,'Conclua ou cancele o pedido anterior antes de escolher outra opção.');
    if(order.state!=='create')throw fault(409,'Já existe um pedido em processamento. Aguarde e tente novamente.');
    if(product&&product.amount!==order.amount)throw fault(503,'O valor da oferta está indisponível para pagamento.');
    const returnUrl=origin+basePath+'/?'+new URLSearchParams({prep,offer})+'&pagamento=';
    const itemName=offer==='all'?'Simulou Passou - Pacote':order.name;
    const duration=order.accessMonths===12?'por um ano':'por seis meses';
    const itemDescription=offer==='all'?'Acesso a todos os módulos '+duration:'Acesso ao módulo '+order.name+' '+duration;
    const checkout=await provider('/checkouts',{
      billingTypes:details?[details.method]:['PIX','CREDIT_CARD'],
      ...(details?{customerData:{name:details.name,phone:details.phone,email:user?.email??guest?.email}}:{}),
      chargeTypes:['DETACHED'],
      minutesToExpire:30,
      externalReference:order.id,
      callback:{successUrl:returnUrl+'retorno',cancelUrl:returnUrl+'cancelado',expiredUrl:returnUrl+'cancelado'},
      items:[{
        ...(product?{externalReference:product.reference}:{}),
        name:Array.from(itemName).slice(0,30).join(''),
        description:Array.from(itemDescription).slice(0,150).join(''),
        imageBase64:config.itemImage,
        quantity:1,value:(product?.amount??order.amount)/100,
      }],
    },()=>rpc('sp_checkout_release_rejected',{p_order:order.id,p_mode:mode}));
    if(!checkoutId(checkout.id))throw fault(503,'O provedor não retornou um link de pagamento válido.');
    const url=pay+'/checkoutSession/show?id='+encodeURIComponent(checkout.id);
    await rpc('sp_checkout_attach',{p_order:order.id,p_provider:checkout.id,p_url:url});
    if(attribution)try{await rpc('sp_analytics_link_order',{p_order:order.id,p_context:attribution});}
    catch{console.warn('Simulou Passou: atribuição do checkout indisponível');}
    return {url};
  }

  async function handleWebhook(req,body){
    if(!configured)throw fault(404,'Operação indisponível.');
    const provided=encoder.encode(req.headers.get('asaas-access-token')||'');
    if(provided.length!==secret.length||!timingSafeEqual(provided,secret))throw fault(403,'Notificação não autorizada.');
    if(typeof body.id!=='string'||body.id.length<1||body.id.length>200)throw fault(400,'Evento inválido.');
    if(checkoutEvents.has(body.event)&&checkoutId(body.checkout?.id)){
      await rpc('sp_checkout_event',{p_provider:body.checkout.id,p_mode:mode,p_event:body.id,p_state:'cancelled'});
    }else if(body.event==='CHECKOUT_PAID'&&checkoutId(body.checkout?.id)){
      const id=body.checkout.id;
      const found=await rpc('sp_checkout_known',{p_provider:id,p_mode:mode});
      if(!found)return {ok:true};
      const payments=await provider('/payments?'+new URLSearchParams({checkoutSession:id,limit:'20'}));
      const paid=Array.isArray(payments.data)&&payments.data.find(payment=>paidStatus.has(payment.status)&&['PIX','CREDIT_CARD'].includes(payment.billingType)&&payment.checkoutSession===id);
      if(!paid)throw fault(503,'Pagamento ainda não confirmado no Asaas.');
      const amount=Math.round(Number(paid.value)*100);
      if(Number.isSafeInteger(amount))await rpc('sp_checkout_event',{p_provider:id,p_mode:mode,p_event:body.id,p_state:'paid',p_amount:amount});
    }else if(paymentEvents.has(body.event)&&checkoutId(body.payment?.id)){
      if(checkoutId(body.payment.checkoutSession)&&!await rpc('sp_checkout_known',{p_provider:body.payment.checkoutSession,p_mode:mode}))return {ok:true};
      const payment=await provider('/payments/'+encodeURIComponent(body.payment.id));
      if(!checkoutId(payment.checkoutSession)||!['PIX','CREDIT_CARD'].includes(payment.billingType))return {ok:true};
      const state=paidStatus.has(payment.status)?'paid':refundStatus.has(payment.status)?'refunded_final':null;
      const amount=Math.round(Number(payment.value)*100);
      if(state&&Number.isSafeInteger(amount))await rpc('sp_checkout_event',{p_provider:payment.checkoutSession,p_mode:mode,p_event:body.id,p_state:state,p_amount:amount});
    }
    return {ok:true};
  }

  async function findRefundPayment(order){
    if(!configured)throw fault(503,'A consulta ao Asaas está indisponível.');
    if(!checkoutId(order.checkoutId))throw fault(409,'O pedido não tem uma cobrança válida.');
    const payments=await provider('/payments?'+new URLSearchParams({checkoutSession:order.checkoutId,limit:'20'}));
    const matching=(Array.isArray(payments.data)?payments.data:[]).filter(p=>checkoutId(p.id)&&p.checkoutSession===order.checkoutId&&
      ['PIX','CREDIT_CARD'].includes(p.billingType)&&Math.round(Number(p.value)*100)===order.amount&&
      (paidStatus.has(p.status)||['REFUND_IN_PROGRESS','REFUNDED'].includes(p.status)));
    if(matching.length!==1)throw fault(409,'Não foi possível conferir uma única cobrança deste pedido no Asaas.');
    const payment=matching[0];
    return {paymentId:payment.id,billingType:payment.billingType,status:payment.status};
  }
  return {configured,mode,create,findRefundPayment,handleWebhook};
}
