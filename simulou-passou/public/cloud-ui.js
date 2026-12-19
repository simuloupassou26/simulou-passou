export const isMarketPrep=id=>!['pqo-risco','pqo-liquidacao','pqo-custodia'].includes(id);

export function cloudAuthPage(kind,{bar,brand,field,icon,hasSession,hasRecoveryKey}){
  if(kind==='confirmar')return `${bar()}<main id="main" class="auth-page auth-recovery"><aside class="auth-story">${brand()}<div><div class="eyebrow" style="color:#cfb17b">Simulou Passou</div><h1>Seu espaço de simulação.</h1><p>Confirme seu e-mail para acessar sua conta do Simulou Passou.</p></div><p class="small">Simulou Passou</p></aside><section class="auth-panel"><div class="auth-card"><h1>Confirme seu e-mail</h1><p>Use o botão abaixo para concluir o cadastro no Simulou Passou. Isso não libera módulos pagos.</p><form data-form="confirm"><div class="form-error" role="alert"></div><button class="btn full" type="submit">Confirmar meu e-mail ${icon('arrow',15)}</button></form><div class="auth-links"><a href="#/cadastro">Solicitar novo cadastro</a><a href="#/entrar">Voltar ao login</a></div></div></section></main>`;
  const register=kind==='cadastro',recover=kind==='recuperar',reset=kind==='redefinir';
  const recovering=recover||reset;
  const title=register?'Crie sua conta':recover?'Recupere sua senha':reset?'Defina uma nova senha':'Entre na sua conta';
  const description=register?'Cadastre-se para acessar sua área de simulados.':recover?'Informe o e-mail cadastrado. Se a conta estiver ativa, você receberá um link de recuperação.':reset?'Use pelo menos 8 caracteres e confirme a nova senha.':'Acesse seus simulados, respostas e histórico.';
  const submit=register?'Criar conta':recover?'Enviar link de recuperação':reset?'Salvar nova senha':'Entrar';
  const passwordRules=register||reset?'required minlength="8" maxlength="128" autocomplete="new-password"':'required autocomplete="current-password"';
  const fields=(register?field('name','Seu nome','','text','required autocomplete="name" maxlength="100"'):'')
    +(!reset?field('email','E-mail','','email','required autocomplete="username" maxlength="254"'):'')
    +(reset&&hasSession&&!hasRecoveryKey?field('currentPassword','Senha atual','','password','required autocomplete="current-password" maxlength="128"'):'')
    +(!recover?field('password',reset?'Nova senha':'Senha','','password',passwordRules):'')
    +(reset?field('passwordConfirm','Confirme a nova senha','','password',passwordRules):'');
  const form=reset&&!hasSession&&!hasRecoveryKey
    ? `<p>Abra o link de recuperação no seu e-mail para redefinir a senha.</p><a class="btn full" href="#/recuperar">Solicitar novo link</a>`
    : `<p>${description}</p><form data-form="${register?'register':recover?'recover':reset?'reset':'login'}">${fields}<div class="form-error" role="alert"></div><button class="btn full" type="submit">${submit} ${icon('arrow',15)}</button></form>`;
  const logo='<a href="#/" aria-label="Simulou Passou — início"><img class="auth-recovery-logo" src="./simulou-passou-logo.png" width="228" height="56" alt="Simulou Passou"></a>';
  return `${bar()}<main id="main" class="auth-page${recovering?' auth-recovery':''}">
    <aside class="auth-story">${recovering?logo:brand()}
      <div><div class="eyebrow" style="color:#cfb17b">Simulou Passou</div>
      <h1>${recovering?'Volte aos seus simulados.':'Pratique no seu ritmo.'}</h1>
      <p>${recovering?'Recupere seu acesso e retome sua prática de onde parou.':'Faça simulados por certificação, revise o gabarito e retome de onde parou.'}</p></div>
      <p class="small">Simulou Passou</p>
    </aside>
    <section class="auth-panel"><div class="auth-card">
      <a class="auth-back" href="#/">${icon('left',15)} Página inicial</a>
      ${recovering?`<div class="auth-recovery-icon" aria-hidden="true">${icon('lock',21)}</div><div class="eyebrow">Acesso à sua conta</div>`:''}
      <h1>${title}</h1>${form}
      <div id="recovery-result" aria-live="polite"></div>
      <div class="auth-links">${recovering?'<a href="#/entrar">Voltar ao login</a>'+(reset&&(hasSession||hasRecoveryKey)?'<a href="#/recuperar">Solicitar novo link</a>':''):register?'<span>Já tem uma conta?</span><a href="#/entrar">Entrar</a>':'<a href="#/recuperar">Esqueci minha senha</a><a href="#/cadastro">Criar conta</a>'}</div>
    </div></section></main>`;
}
const shortTrackName=track=>track.name.replace(/^PQO · /,'');
const planBenefits=icon=>`<ul class="plan-inclusions">
  <li>${icon('check',15)}<span>Simulados, gabaritos comentados e materiais do plano</span></li>
  <li>${icon('check',15)}<span>Histórico, anotações e planejamento de estudos</span></li>
  <li>${icon('check',15)}<span>Suporte</span></li>
  <li>${icon('check',15)}<span>Área <strong>Opiniões</strong> para enviar sugestões e pedir revisão de questões à equipe</span></li>
</ul>`;
function planCourses(tracks,{E,icon}){
  if(!tracks.length)return '';
  return `<div class="plan-courses"><p class="plan-courses-label">${tracks.length} módulos incluídos</p>
    <ul class="plan-course-chips" aria-label="Alguns módulos do pacote">${tracks.slice(0,4).map(track=>`<li>${E(shortTrackName(track))}</li>`).join('')}</ul>
    <button type="button" class="plan-catalog-button" data-action="plan-catalog" aria-haspopup="dialog">Ver todos os ${tracks.length} módulos ${icon('right',14)}</button>
  </div>`;
}
export function planCatalogDialog(data,{E,icon}){
  const tracks=data.preparations.filter(p=>p.track==='pqo'&&p.status==='published'&&p.salesEnabled!==false&&isMarketPrep(p.id));
  return `<div class="plan-catalog-dialog"><p>O pacote completo inclui estas ${tracks.length} trilhas. Acesso por seis meses após a confirmação do pagamento.</p>
    <ol class="plan-catalog-list">${tracks.map(track=>{
      const quizzes=data.quizzes.filter(q=>q.prepId===track.id&&q.status==='published');
      const materials=data.materials.filter(m=>m.prepId===track.id);
      return `<li><h3>${E(shortTrackName(track))}</h3><p>${quizzes.length} ${quizzes.length===1?'simulado':'simulados'}${materials.length?` · ${materials.length} ${materials.length===1?'material de apoio':'materiais de apoio'}`:''}</p></li>`;
    }).join('')}</ol>
    <h3>Também incluído no pacote</h3>${planBenefits(icon)}
    <p class="plan-feedback-note">Seu feedback chega à equipe e ajuda a orientar as melhorias do simulador.</p></div>`;
}
export const planModuleField=(tracks,selected,select)=>select('prep','Qual módulo?',tracks.map(track=>[
  track.id,shortTrackName(track),
]),selected.id);

function planContents(data,tracks,selected,backToPackage,{E,icon}){
  const catalog=tracks.map(track=>({
    ...track,
    quizzes:data.quizzes.filter(quiz=>quiz.prepId===track.id),
    materials:data.materials.filter(material=>material.prepId===track.id),
  }));
  if(!catalog.length)return '';
  const contents=track=>{
    const quizzes=track.quizzes.map(quiz=>{
      const details=[quiz.count!=null?`${quiz.count} questões`:'',quiz.durationMinutes?`${quiz.durationMinutes} min`:''].filter(Boolean).join(' · ');
      return `<li>${icon('list',16)}<div><span>${E(quiz.name)}</span>${details?`<small>${E(details)}</small>`:''}</div></li>`;
    });
    const materials=track.materials.map(material=>`<li>${icon('book',16)}<div><span>${E(material.title)}</span><small>Material de apoio</small></div></li>`);
    const items=[...quizzes,...materials];
    return items.length?`<ul class="pricing-items">${items.join('')}</ul>`:'<p class="small muted">Conteúdo a publicar.</p>';
  };
  const quizCount=catalog.reduce((total,track)=>total+track.quizzes.length,0);
  return `<section class="pricing-catalog" aria-labelledby="pricing-catalog-title">
    <header class="pricing-catalog-heading">
      <div class="eyebrow">Simulados e materiais</div>
      <h2 id="pricing-catalog-title">Veja o que você vai acessar</h2>
    </header>
    <section id="conteudo-individual" class="pricing-catalog-individual">
      <h3>Conteúdo do plano individual</h3>
      <div aria-live="polite">
        ${catalog.map(track=>`<div class="pricing-track-preview" data-plan-module="${E(track.id)}"${track.id===selected.id?'':' hidden'}>
          <h4>${E(shortTrackName(track))}</h4>
          ${contents(track)}
        </div>`).join('')}
      </div>
    </section>
    <section id="conteudo-pacote" class="pricing-catalog-bundle">
      <div class="pricing-bundle-heading">
        <div class="eyebrow">Pacote completo</div>
        <h3>Todos os simulados e materiais</h3>
        <p>${catalog.length} ${catalog.length===1?'trilha':'trilhas'} · ${quizCount} ${quizCount===1?'simulado':'simulados'}. Confira o conteúdo de cada trilha.</p>
      </div>
      <details class="pricing-bundle-details"><summary>Explorar as ${catalog.length} trilhas do pacote</summary><ul class="pricing-catalog-grid">${catalog.map(track=>`<li class="pricing-track">
        <h4>${E(shortTrackName(track))}</h4>
        ${contents(track)}
      </li>`).join('')}</ul></details>
      ${backToPackage}
    </section>
  </section>`;
}

export function planComparison({data,tracks,selected,prices,actions,money,icon,E,selectedOffer,backToPackage}){
  const plans=[
    {id:'module',label:'Individual',title:'Um módulo',scope:'Seis meses de acesso aos simulados e materiais da trilha escolhida.'},
    {id:'all',label:'Pacote completo',title:'Todos os módulos',scope:'Seis meses de acesso aos simulados e materiais de todo o catálogo.'},
  ];
  return `<div class="pricing-comparison">
    <div class="pricing-grid">${plans.map(plan=>`
      <article id="preco-${plan.id}" class="pricing-card pricing-card--${plan.id}${selectedOffer===plan.id?' is-selected':''}" aria-labelledby="plan-${plan.id}-title">
        <div class="pricing-label">${plan.label}</div>
        <h3 id="plan-${plan.id}-title">${plan.title}</h3>
        <p class="pricing-price">${money(prices[plan.id])}</p>
        <p class="pricing-scope">${plan.scope}</p>
        <p class="plan-access-note">A partir da confirmação do pagamento · pagamento único</p>
        ${plan.id==='all'?planCourses(tracks,{E,icon}):selected?`<a class="pricing-details-link" href="#conteudo-individual" data-scroll="conteudo-individual">Ver conteúdo do módulo ${icon('right',12)}</a>`:''}
        ${planBenefits(icon)}
        ${actions[plan.id]}
      </article>`).join('')}</div>
    <p class="pricing-payment">Pagamento único · Pix ou cartão</p>
    <div class="pricing-benefits">
      <h3>Incluído nos dois planos</h3>
      <p>Estude pelo celular ou computador. Na área Opiniões, compartilhe sua experiência com a equipe e ajude a orientar as melhorias do simulador.</p>
    </div>
    ${selected?planContents(data,tracks,selected,backToPackage,{E,icon}):''}
  </div>`;
}

export function cloudCheckout(data,{bar,brand,link,notice,E,select,money,icon},query){
  const choices=data.preparations.filter(p=>p.track==='pqo'&&p.status==='published'&&p.salesEnabled!==false&&isMarketPrep(p.id));
  const prep=query.get('prep');
  const selected=(query.has('pagamento')?data.preparations:choices).find(p=>p.id===prep)||(!prep?choices[0]:null);
  const offer=query.get('offer')==='all'?'all':'module';
  const all=offer==='all';
  const prices=data.offers||{module:3990,all:6990};
  const owns=plan=>!!data.user&&(data.user.allModules===true
    ||(plan==='module'&&data.user.moduleIds?.includes(selected?.id)===true)
    ||(data.user.allModules===undefined&&data.user.hasAccess));
  const feedback=query.get('pagamento');
  const guest=data.guestCheckoutEnabled&&!data.user;
  const guestReturn=guest&&feedback==='retorno';
  let status='';
  if(guestReturn){
    status=`${notice('Entre ou crie sua conta com o mesmo e-mail informado na compra. O acesso aparece assim que o pagamento e o e-mail forem confirmados.')}
      <div class="actions">
        <button type="button" class="btn" data-action="checkout-account" data-destination="cadastro">Criar conta para acessar</button>
        <button type="button" class="btn secondary" data-action="checkout-account" data-destination="entrar">Já tenho conta</button>
      </div>`;
  }else if(feedback==='retorno'){
    status=owns(offer)?notice('Pagamento confirmado. Seu acesso está liberado.')
      :`${notice('Aguardando a confirmação do pagamento. Confira se entrou com o mesmo e-mail informado na compra.')}
        <button type="button" class="btn secondary" data-action="retry">Atualizar situação</button>`;
  }else if(feedback==='cancelado'){
    status=notice('A sessão de pagamento foi encerrada. Você pode iniciar outra quando quiser.');
  }
  const header=`${bar()}<header class="public-header">${brand()}${link(data.user?'Meu painel':'Entrar',data.user?'#/inicio':'#/entrar','secondary compact')}</header>`;
  const bundleUrl='#/checkout?offer=all';
  if(!query.has('offer')&&!prep&&!feedback){
    const comparison=selected?planComparison({data,tracks:choices,selected,prices,money,icon,E,actions:{
      module:`<div class="pricing-action pricing-picker" data-pricing-picker>${planModuleField(choices,selected,select)}${link('Comprar módulo','#/checkout?offer=module&prep='+encodeURIComponent(selected.id),'pricing-cta')}</div>`,
      all:link('Comprar pacote',bundleUrl,'pricing-cta pricing-action'),
    },backToPackage:link('Comprar pacote · '+money(prices.all),bundleUrl,'pricing-bundle-cta')})
      :notice('O catálogo estará disponível em breve.');
    return `${header}<main id="main" class="public-wrap pricing-page">
      <div class="pricing-heading"><h1>Escolha seu acesso</h1><p>Compare os planos e escolha quais simulados quer liberar.</p></div>${comparison}
    </main>`;
  }

  const back=`<a class="back-link" href="#/checkout">${icon('left',15)} Voltar aos planos</a>`;
  if(!selected)return `${header}<main id="main" class="public-wrap purchase-page">${back}${notice('Esse módulo não está disponível. Volte aos planos para escolher outro.')}</main>`;
  const title=all?'Pacote completo':selected.name;
  const quizCount=data.quizzes.filter(q=>q.status==='published'&&(all?choices.some(p=>p.id===q.prepId):q.prepId===selected.id)).length;
  const active=owns(offer);
  const goTo=all?'#/simulados':'#/simulados?prep='+encodeURIComponent(selected.id);
  const form=`<form class="purchase-form" data-form="checkout-select">
    <input type="hidden" name="offer" value="${offer}"><input type="hidden" name="prep" value="${E(selected.id)}">
    <section aria-labelledby="purchase-contact-title">
      <h2 id="purchase-contact-title">Seus dados</h2>
      <div class="field"><label for="purchase-name">Nome completo</label><input id="purchase-name" name="name" autocomplete="name" required minlength="2" maxlength="100" value="${E(data.user?.name||'')}"></div>
      <div class="purchase-contact-grid">
        <div class="field"><label for="purchase-email">E-mail</label><input id="purchase-email" name="email" type="email" autocomplete="email" required maxlength="254" value="${E(data.user?.email||'')}" ${data.user?'readonly':''} aria-describedby="purchase-email-help"></div>
        <div class="field"><label for="purchase-phone">Telefone com DDD</label><input id="purchase-phone" name="phone" type="tel" autocomplete="tel" inputmode="tel" placeholder="(11) 99999-9999" required maxlength="25"></div>
      </div>
      <p class="purchase-help" id="purchase-email-help">Use este e-mail para acessar seus simulados depois da compra.</p>
    </section>
    <fieldset class="purchase-methods">
      <legend>Forma de pagamento</legend>
      <label class="purchase-method"><input type="radio" name="method" value="PIX" required checked><span><strong>Pix</strong><small>QR Code ou Pix Copia e Cola</small></span></label>
      <label class="purchase-method"><input type="radio" name="method" value="CREDIT_CARD" required><span><strong>Cartão de crédito</strong><small>Pagamento à vista</small></span></label>
    </fieldset>
    <div class="form-error" role="alert"></div>
    <button class="btn full purchase-pay" type="submit">Ir para o pagamento ${icon('arrow',16)}</button>
    <p class="purchase-secure">${icon('lock',15)} Pagamento processado pelo Asaas</p>
  </form>`;
  const payment=feedback==='retorno'?status+(active?link('Abrir simulados',goTo,'full'):'')
    :active?notice('Este acesso já está liberado para a sua conta.')+link('Abrir simulados',goTo,'full')
    :!data.checkoutEnabled?notice('Compras indisponíveis no momento.')
    :(!data.user&&!guest)?link('Entrar para continuar','#/entrar','full')
    :(status?'<div class="purchase-feedback">'+status+'</div>':'')+form;
  return `${header}<main id="main" class="public-wrap purchase-page">
    ${back}
    <h1>${feedback==='retorno'?'Acompanhe seu pedido':'Finalize sua compra'}</h1>
    <div class="purchase-layout">
      <aside class="purchase-summary" aria-labelledby="purchase-summary-title">
        <h2 id="purchase-summary-title">Resumo do pedido</h2>
        <div class="purchase-product"><span class="purchase-product-icon">${icon('book',23)}</span><div><span>Simulou Passou</span><h3>${E(title)}</h3></div></div>
        <p>${all?`Todos os módulos · ${quizCount} simulados`:'Acesso ao módulo selecionado'} · seis meses de acesso</p>
        <p class="plan-access-note">O prazo começa na confirmação do pagamento.</p>
        ${all?planCourses(choices,{E,icon}):''}
        ${planBenefits(icon)}
        <div class="purchase-total"><div><strong>Total</strong><small>Pagamento único</small></div><strong>${money(prices[offer])}</strong></div>
      </aside>
      <section class="purchase-panel" aria-label="Pagamento">${payment}</section>
    </div>
  </main>`;
}
export function cloudLegal(kind){
  return kind==='privacy'?`<p>O Simulou Passou é um módulo da Logos IA. O cadastro utiliza seu nome e e-mail para identificar a conta e enviar mensagens de confirmação e recuperação de acesso.</p><p>Em uma compra, usamos seu nome, telefone e e-mail para identificar o pedido e liberar seu acesso. O Asaas processa o pagamento.</p><p>Anotações, planejamento, registros de foco e tentativas são salvos na sua conta. O navegador também mantém rascunhos temporários para recuperar alterações durante uma interrupção de conexão. Administradores do módulo gerenciam acessos, conteúdo e correções de provas; as telas administrativas não exibem suas notas pessoais.</p><p>A infraestrutura utiliza Supabase para autenticação e armazenamento e a hospedagem da Logos para servir a aplicação. A senha é processada pelo serviço de autenticação; ela não aparece nas telas de administração.</p><p>Para tratar de acesso, correção ou exclusão de dados, utilize os canais oficiais da Logos IA. O aviso completo com identificação do responsável e canal específico será apresentado antes da abertura de vendas.</p>`:`<p>O módulo individual custa R$ 39,90 e o pacote com todos os módulos custa R$ 69,90. Os dois planos oferecem seis meses de acesso a partir da confirmação do pagamento, mediante pagamento único, sem renovação automática.</p><p>O catálogo atual contém exemplos demonstrativos. Ele não representa uma preparação completa, um vínculo com certificadoras ou garantia de aprovação. As porcentagens hipotéticas da calculadora são inventadas para demonstração e não estimam sua chance real no exame.</p><p>Os simulados podem ter regras próprias de duração, revisão e limite de tentativas. Consulte essas regras antes de iniciar. A validade de cada compra é informada na confirmação enviada por e-mail e no perfil. O conteúdo pago é bloqueado no vencimento. Consulte suas compras na área de membros para solicitar cancelamento.</p>`;
}
export function cloudAccount(data,h){
  const {heading,field,E,notice,button,link}=h,u=data.user;
  const expiry=u.accessExpiresAt?new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'long',timeStyle:'short'}).format(new Date(u.accessExpiresAt)):null;
  const status=u.role==='master'?'Você tem administração do Simulou Passou.':u.accessExpired?'Seu período de acesso terminou. Os simulados e materiais pagos estão bloqueados.':u.allModules?'Seu acesso a todos os módulos está liberado.':u.hasAccess?'Módulos liberados: '+data.preparations.filter(p=>u.moduleIds?.includes(p.id)).map(p=>p.name).join(', ')+'.':'Seu acesso aos simulados ainda depende da confirmação da compra.';
  return `${heading('Meu perfil','Sua conta e seu acesso.','Atualize seus dados, acompanhe a validade e escolha sua senha.')}<div class="account-grid">
    <section class="card"><h3>Dados pessoais</h3><form data-form="profile">${field('name','Nome',u.name,'text','required autocomplete="name" maxlength="100"')}${field('email','E-mail de login',u.email,'email','disabled')}<p class="fine">Use este e-mail para entrar na comunidade Simulou Passou.</p><div class="form-error" role="alert"></div><button class="btn" type="submit">Salvar alterações</button></form></section>
    <section class="card"><h3>Seu acesso</h3>${notice(E(status))}${expiry?`<p><strong>${u.accessExpired?'Acesso encerrado em':'Acesso válido até'}</strong><br><time datetime="${E(u.accessExpiresAt)}">${E(expiry)}</time> · horário de Brasília</p><p class="fine">O conteúdo pago é bloqueado automaticamente na data de vencimento indicada acima.</p>`:''}<p>Suas anotações e seu histórico continuam vinculados à sua conta.</p>${!u.hasAccess&&data.checkoutEnabled?link(u.accessExpired?'Renovar acesso':'Ver acesso','#/checkout','compact'):''}<div class="actions">${link(u.hasAccess?'Meus simulados':'Meu painel',u.hasAccess?'#/simulados':'#/inicio','secondary compact')}${button('Sair','logout','secondary compact')}</div></section>
    <section class="card" id="alterar-senha"><h3>Alterar senha</h3><p>Você pode substituir a senha provisória ou trocar sua senha pessoal aqui.</p><form data-form="reset">${field('currentPassword','Senha atual','','password','required autocomplete="current-password" maxlength="128"')}${field('password','Nova senha','','password','required minlength="8" maxlength="128" autocomplete="new-password"')}${field('passwordConfirm','Confirme a nova senha','','password','required minlength="8" maxlength="128" autocomplete="new-password"')}<p class="fine">Use de 8 a 128 caracteres. Depois de salvar, entre novamente com a nova senha.</p><div class="form-error" role="alert"></div><button class="btn" type="submit">Salvar nova senha</button></form>${link('Esqueci minha senha atual','#/recuperar','secondary compact')}</section>
    <section class="card"><h3>Compras e cancelamento</h3><p>Consulte suas compras e solicite o cancelamento. O acesso vinculado à compra é encerrado após a confirmação do estorno pelo meio de pagamento.</p>${button('Ver minhas compras','cloud-purchases','secondary compact')}</section>
  </div>`;
}
export function cloudAdminOverview(d,h,checkoutEnabled){
  const {stat,link,notice}=h;
  return `<div class="grid-3 stats">${stat('Clientes com acesso ativo',d.clientTotals?.active??d.users.filter(u=>u.hasAccess).length,'Pacote, módulos e liberações manuais','user')}${stat('Simulados publicados',d.quizzes.filter(q=>q.status==='published').length,'Catálogo disponível para contas liberadas','book')}${stat('Correções pendentes',d.clientTotals?.pendingReviews??d.pending.length,'Respostas discursivas aguardando avaliação','edit')}</div><div class="grid-2"><section class="card"><h3>Administre o catálogo</h3><p>Gerencie trilhas, materiais, questões e regras de cada simulado.</p><div class="actions">${link('Conteúdo a enviar','#/admin/conteudo','secondary compact')}${link('Gerenciar simulados','#/admin/simulados','secondary compact')}</div></section><section class="card"><h3>Acesso e acompanhamento</h3><p>Acompanhe clientes ativos, preparações utilizadas e o funil de vendas. Configure o contato de suporte e as boas-vindas pelo WhatsApp. As permissões são verificadas no servidor e não dependem de botões de demonstração.</p>${notice(checkoutEnabled?'Compras disponíveis via Pix e cartão.':'As vendas ainda estão desativadas.')}<div class="actions">${link('Clientes e utilização','#/admin/clientes','secondary compact')}${link('Conversão da página','#/admin/conversao','secondary compact')}</div></section></div>`;
}
export function cloudPayments(data,checkoutEnabled,{notice,link,E,date,money,badge}){
  const states={pending:'Pendente',paid:'Confirmado',refunded:'Estornado',cancelled:'Cancelado',declined:'Recusado'};
  const orders=[...data.orders].sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
  return `<div class="page-heading"><div class="eyebrow">Financeiro do módulo</div><h2>${checkoutEnabled?'Pagamentos':'Vendas ainda não habilitadas'}</h2></div>
  <section class="card">${!checkoutEnabled?notice('O checkout está fechado para novas compras.'):''}
  ${orders.length?`<div class="table-wrap"><table><thead><tr><th>Aluno</th><th>Data</th><th>Valor</th><th>Situação</th><th>Ambiente</th></tr></thead><tbody>
    ${orders.map(order=>`<tr><td>${E(data.users.find(user=>user.id===order.userId)?.name||'Aluno')}</td><td>${date(order.createdAt)}</td><td>${money(order.amount)}</td><td>${badge(states[order.status]||'Indefinido',order.status==='paid'?'green':'gray')}</td><td>${order.providerMode==='sandbox'?'Teste Asaas':'Produção'}</td></tr>`).join('')}
  </tbody></table></div>`:'<p>Nenhum pedido registrado.</p>'}
  ${link('Gerenciar acessos','#/admin/alunos','secondary compact')} <button class="btn secondary compact" data-action="cloud-refund-admin">Solicitações de cancelamento</button></section>`;
}

export function cloudAnalytics(report,{stat,link,notice,E,money,badge},days=30){
  const totals=report?.totals||{},number=value=>Number(value)||0;
  const sessions=number(totals.sessions),purchases=number(totals.purchases),converted=number(totals.converted_sessions??purchases),conversion=sessions?converted/sessions*100:0;
  const sales=report?.sales||totals,confirmed=number(sales.purchases),revenue=number(sales.revenue_cents),coverage=report?.coverage;
  const date=value=>{const d=new Date(value);return value&&Number.isFinite(d.getTime())?new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(d):null;};
  const first=date(coverage?.first_event_at),partial=coverage&&(!first||Date.parse(report.from)<Date.parse(coverage.first_event_at));
  const testFilterText=coverage?.test_filter_applied?`<p><strong>Testes internos identificados excluídos.</strong> ${number(coverage.excluded_test_sessions)} sessões e ${number(coverage.excluded_test_page_views)} visualizações de teste ficaram fora do tráfego, funil e mapa de calor neste período. Acessos sem identificação de teste permanecem no relatório. Os totais agregados da Meta podem incluir testes e são exibidos separadamente.</p>`:'';
  const coverageText=coverage?`<section class="card analytics-grids" aria-label="Cobertura dos dados"><h3>${partial?'Histórico de acessos incompleto':'Cobertura dos dados'}</h3><p>${first?`A base própria tem visualizações registradas desde <strong>${E(first)} (São Paulo)</strong>.`:'Ainda não há visualizações registradas na base própria.'} ${partial?`Os números de tráfego não representam todos os acessos dos ${days} dias selecionados.`:'São mostrados apenas os eventos recebidos pelo coletor do site.'} ${coverage.external_history_imported?'O resumo histórico da Meta aparece abaixo, com o período completo da importação.':'Não há resumo da Meta importado inteiramente dentro deste período.'}</p><p><strong>${number(coverage.page_views)} visualizações de página · ${sessions} sessões registradas</strong>. Atualizações e retornos podem gerar várias visualizações na mesma sessão. ${!coverage.test_filter_applied&&number(coverage.validation_sessions)?`${number(coverage.validation_sessions)} sessões incluem campanhas de validação interna.`:''}</p>${testFilterText}<p>As vendas vêm das confirmações dos pedidos de produção. ${number(sales.unlinked_purchases)} compras no período não têm uma visita registrada vinculada; elas entram no total de vendas e ficam fora da taxa do funil.${number(sales.estimated_dates)?` ${number(sales.estimated_dates)} compras usam a data de atualização do pedido porque não há confirmação histórica com data preservada.`:''}</p></section>`:'';
  const pct=value=>new Intl.NumberFormat('pt-BR',{minimumFractionDigits:1,maximumFractionDigits:1}).format(value)+'%';
  const stages=[
    ['Sessões',sessions],['Preços vistos',number(totals.pricing_sessions)],['CTA clicada',number(totals.cta_sessions)],
    ['Checkout iniciado',number(totals.checkout_sessions)],['Checkout criado',number(totals.created_checkouts)],[coverage?'Compra vinculada à navegação':'Compra confirmada',purchases],
  ];
  const funnel=stages.map(([label,value],index)=>{const total=sessions?value/sessions*100:0;return `<div class="conversion-step"><div><strong>${E(label)}</strong><span>${value.toLocaleString('pt-BR')} · ${index>=4?'pedidos no período':index?'sessões que alcançaram a etapa':'base do período'}</span></div><div class="conversion-bar"><span style="width:${Math.max(0,Math.min(100,total))}%"></span></div><b>${pct(total)}</b></div>`;}).join('');
  const campaigns=report?.campaigns||[],devices=report?.devices||[],ctas=report?.ctas||[];
  const landingSessions=number(totals.landing_sessions),sections=report?.sections;
  const sectionNames={'por-dentro':'Apresentação da plataforma',planos:'Planos e preços','como-funciona':'Como funciona',incluido:'O que está incluído',duvidas:'Perguntas frequentes'};
  const reach=Array.isArray(sections)?landingSessions?`<p>${landingSessions.toLocaleString('pt-BR')} sessões abriram a página de vendas no período. O alcance indica que a seção apareceu na tela; os visitantes podem pular seções pelos atalhos.</p><div class="conversion-funnel">${sections.map(row=>{const count=number(row.sessions),rate=count/landingSessions*100;return `<div class="conversion-step"><div><strong>${E(sectionNames[row.section_id]||row.section_id)}</strong><span>${count.toLocaleString('pt-BR')} sessões</span></div><div class="conversion-bar"><span style="width:${Math.max(0,Math.min(100,rate))}%"></span></div><b>${pct(rate)}</b></div>`;}).join('')}</div>`:'<p class="muted">Ainda não há visitas à página de vendas no período selecionado.</p>':'<p class="muted">O relatório de alcance das seções está aguardando atualização.</p>';
  return `<div class="admin-heading"><div><div class="eyebrow">Tráfego e conversões do site</div><h2>Conversão da página</h2><p>Compras e receita só entram após confirmação do servidor.</p></div><div class="analytics-periods">${[7,30,90].map(value=>link(value+' dias','#/admin/conversao?days='+value,value===days?'compact':'secondary compact')).join('')}</div></div>
  ${coverageText}
  <div class="grid-3 stats analytics-stats">${stat(coverage?'Sessões registradas':'Sessões qualificadas',sessions.toLocaleString('pt-BR'),'Uma sessão após 30 min de inatividade','chart')}${stat('Compras confirmadas',confirmed.toLocaleString('pt-BR'),coverage?'Pedidos de produção no período':pct(conversion)+' das sessões','check')}${stat('Receita confirmada',money(revenue),'Bruta · ticket médio '+money(confirmed?revenue/confirmed:0),'chart')}</div>
  ${cloudMetaSync(report?.meta_sync,{E})}
  ${cloudMetaHistory(report?.external_reports,{E})}
  <section class="card"><div class="card-header"><div><h3>Funil de conversão</h3><p>Etapas das visitas registradas no período. A taxa usa somente essa navegação, sem incorporar vendas históricas sem visita vinculada. A pessoa pode ir direto ao checkout; o percurso não é obrigatório. Uma sessão pode gerar mais de um pedido.</p></div>${badge(days+' dias','gray')}</div><div class="conversion-funnel">${funnel}</div></section>
  ${report?.heatmap?cloudHeatmap(report.heatmap,{E,pct}):`<section class="card analytics-grids"><h3>Alcance das seções da página</h3>${reach}</section>`}
  <div class="grid-2 analytics-grids"><section class="card"><h3>Campanhas e anúncios identificados</h3>${campaigns.length?`<div class="table-wrap"><table><thead><tr><th>Campanha / anúncio</th><th>Sessões</th><th>Checkouts</th><th>Compras</th><th>Conversão</th><th>Receita</th></tr></thead><tbody>${campaigns.map(row=>`<tr><td><strong>${E(row.campaign)}</strong><div class="small muted">${E(row.source)} · ${E(row.medium)} · ${E(row.content)}</div>${row.meta_ad_id?`<div class="small muted">Meta: ${E(row.meta_campaign_id||'—')} / ${E(row.meta_adset_id||'—')} / ${E(row.meta_ad_id)}</div>`:''}</td><td>${number(row.sessions)}</td><td>${number(row.created_checkouts)}</td><td>${number(row.purchases)}</td><td>${pct(number(row.sessions)?number(row.converted_sessions??row.purchases)/number(row.sessions)*100:0)}</td><td>${money(number(row.revenue_cents))}</td></tr>`).join('')}</tbody></table></div>`:'<p class="muted">Os primeiros dados aparecerão após a publicação da instrumentação.</p>'}</section>
  <section class="card"><h3>Conversão por dispositivo</h3>${devices.length?devices.map(row=>{const rate=number(row.sessions)?number(row.converted_sessions??row.purchases)/number(row.sessions)*100:0;return `<div class="analytics-row"><span>${E(row.device==='mobile'?'Celular':row.device==='tablet'?'Tablet':row.device==='desktop'?'Computador':'Não identificado')}</span><strong>${number(row.sessions)} sessões · ${number(row.purchases)} compras · ${pct(rate)}</strong></div>`;}).join(''):'<p class="muted">Sem sessões no período.</p>'}<h3 class="analytics-subtitle">Cancelamentos e estornos</h3><div class="analytics-row"><span>Cancelamentos</span><strong>${number(sales.cancellations)}</strong></div><div class="analytics-row"><span>Estornos</span><strong>${number(sales.refunds)}</strong></div></section></div>
  <section class="card"><h3>Chamadas que recebem mais cliques</h3>${ctas.length?`<div class="table-wrap"><table><thead><tr><th>Seção</th><th>Chamada</th><th>Sessões</th><th>Cliques</th></tr></thead><tbody>${ctas.map(row=>`<tr><td>${E(row.section)}</td><td>${E(row.cta)}</td><td>${number(row.sessions)}</td><td>${number(row.clicks)}</td></tr>`).join('')}</tbody></table></div>`:'<p class="muted">Ainda não há cliques medidos.</p>'}</section>
  <p class="small muted" data-analytics-refresh-status aria-live="polite">Esta tela consulta novos dados a cada minuto enquanto estiver aberta.</p>
  ${notice('O painel não armazena nome, e-mail, telefone, respostas ou anotações. UTMs e identificadores técnicos da Meta são usados apenas para atribuição agregada.')}`;
}

export function cloudMetaSync(sync,{E},now=Date.now()){
  if(!sync)return '';
  const when=value=>{const d=new Date(value);return value&&Number.isFinite(d.getTime())?new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(d):'Ainda não realizada';};
  const available=Number(sync.days)>0,stale=sync.last_success_at&&now-Date.parse(sync.last_success_at)>2*3600000;
  const state=!sync.enabled?'Aguardando ativação':sync.status==='waiting'?'Autorização necessária':sync.status==='error'||stale?'Dados desatualizados':sync.status==='running'?'Sincronizando':'Sincronização ativa';
  const errors={credentials_required:'A conexão com a Meta ainda precisa ser autorizada.',authorization_expired:'A autorização da Meta expirou e precisa ser renovada.',permissions_required:'A Meta ainda não liberou a leitura das estatísticas deste Pixel.',rate_limited:'A Meta limitou as consultas. Uma nova tentativa será feita automaticamente.'};
  const totals=sync.totals||{},labels=[['PageView · visualizações de página','page_views'],['Ver conteúdo','view_content'],['Iniciar finalização da compra','initiate_checkout'],['Adicionar ao carrinho','add_to_cart'],['Adicionar informações de pagamento','add_payment_info'],['Compra recebida pela Meta','purchases']];
  return `<section class="card analytics-grids" aria-label="Sincronização automática da Meta"><h3>Meta · atualização automática</h3><p><strong>${E(sync.dataset_name)} · Pixel ${E(sync.dataset_id)}</strong><br><strong>${E(state)}</strong>. ${sync.enabled?'Consulta programada a cada 30 minutos.':'A consulta programada será ativada após a autorização.'}</p><p>Última sincronização concluída: <strong>${E(when(sync.last_success_at))}</strong> (São Paulo).</p>${sync.error_code?`<p role="status">${E(errors[sync.error_code]||'Não foi possível atualizar a Meta. Uma nova tentativa será feita automaticamente.')}${available?' Os últimos dados recebidos continuam exibidos abaixo.':''}</p>`:''}${available?`<p>Período disponível neste filtro: <strong>${E(when(sync.coverage_from))} a ${E(when(sync.coverage_to))}</strong> · ${Number(sync.days)} dias com dados recebidos. A cobertura pode ser menor que o período solicitado.</p><div class="table-wrap"><table><thead><tr><th>Evento</th><th>Total de eventos</th></tr></thead><tbody>${labels.map(([label,key])=>`<tr><td>${E(label)}</td><td><strong>${Math.max(0,Number.isSafeInteger(Number(totals[key]))?Number(totals[key]):0).toLocaleString('pt-BR')}</strong></td></tr>`).join('')}</tbody></table></div>`:'<p>Ainda não há dados automáticos recebidos para este período. O resumo importado manualmente, quando disponível, permanece identificado à parte.</p>'}<p class="small muted">Totais da API da Meta · Navegador. Os dias recentes são consultados novamente para receber correções e o histórico coletado fica preservado. A Meta pode demorar para processar eventos. Estes totais não são somados às importações pontuais, às sessões ou às vendas confirmadas do site.</p></section>`;
}

export function cloudMetaHistory(reports,{E}){
  if(!Array.isArray(reports)||!reports.length)return '';
  const count=value=>Math.max(0,Number.isSafeInteger(Number(value))?Number(value):0).toLocaleString('pt-BR');
  const day=value=>{const d=new Date(String(value)+'T12:00:00Z');return Number.isFinite(d.getTime())?new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo'}).format(d):'Data indisponível';};
  const observed=value=>{const d=new Date(value);return value&&Number.isFinite(d.getTime())?new Intl.DateTimeFormat('pt-BR',{dateStyle:'short',timeStyle:'short',timeZone:'America/Sao_Paulo'}).format(d):'Data indisponível';};
  const labels=[['PageView · visualizações de página','page_views'],['Ver conteúdo','view_content'],['Iniciar finalização da compra','initiate_checkout'],['Adicionar ao carrinho','add_to_cart'],['Adicionar informações de pagamento','add_payment_info'],['Compra recebida pela Meta','purchases']];
  return reports.filter(r=>r?.provider==='meta').map(r=>`<section class="card analytics-grids" aria-label="Histórico importado da Meta"><h3>Histórico da Meta · importação pontual</h3><p><strong>${E(r.dataset_name)} · Pixel ${E(r.dataset_id)}</strong><br>Período completo: <strong>${E(day(r.period_from))} a ${E(day(r.period_to))}</strong>. Conferido em ${E(observed(r.observed_at))} (São Paulo).</p><p>Totais do Gerenciador de Eventos · ${E({browser:'Navegador',server:'Servidor',mixed:'Navegador e servidor'}[r.integration]||'Integração não informada')}. Este resumo não atualiza automaticamente.</p><div class="table-wrap"><table><thead><tr><th>Evento</th><th>Total de eventos</th></tr></thead><tbody>${labels.map(([label,key])=>`<tr><td>${E(label)}</td><td><strong>${count(r[key])}</strong></td></tr>`).join('')}</tbody></table></div><p class="small muted">Eventos não equivalem a pessoas únicas ou sessões. Podem incluir retornos e outras páginas do site. Estes totais não são somados à coleta própria nem usados para reconstruir o mapa de calor. As vendas confirmadas do site continuam vindo dos pedidos.</p></section>`).join('');
}

export function cloudHeatmap(heatmap,{E,pct}){
  const count=value=>Math.max(0,Number(value)||0),base=count(heatmap.sessions),stopped=count(heatmap.stopped_sessions);
  const names={abertura:'Abertura e oferta principal','por-dentro':'Apresentação da plataforma',planos:'Planos e preços',beneficios:'Benefícios',demonstracao:'Demonstração gratuita','como-funciona':'Como funciona',incluido:'O que está incluído',duvidas:'Perguntas frequentes'};
  const rows=Array.isArray(heatmap.rows)?heatmap.rows:[],maxStops=Math.max(0,...rows.map(row=>count(row.stopped)));
  const leaders=rows.filter(row=>maxStops>0&&count(row.stopped)===maxStops);
  return `<section class="card analytics-grids sales-heatmap" aria-labelledby="sales-heatmap-title">
    <div class="card-header"><div><h3 id="sales-heatmap-title">Mapa de calor e pontos de parada</h3><p>Veja o alcance dos blocos da página e até onde as visitas sem checkout avançaram.</p></div></div>
    ${base?`<div class="heatmap-totals"><span><strong>${base}</strong> visitas à página</span><span><strong>${count(heatmap.advanced_sessions)}</strong> chegaram ao checkout</span><span><strong>${count(heatmap.active_sessions)}</strong> ainda em andamento</span><span><strong>${stopped}</strong> paradas estimadas</span></div>
    <p class="heatmap-highlight">${maxStops?`Mais paradas registradas: <strong>${leaders.map(row=>E(names[row.section_id]||row.section_id)).join(' e ')}</strong> · ${maxStops} ${maxStops===1?'visita em cada bloco':'visitas em cada bloco'}.`:'As paradas aparecerão após 30 minutos sem novos eventos das visitas que não abriram o checkout.'}</p>
    <div class="heatmap-legend"><span>Verde mais forte: maior alcance</span><span>Laranja: visitas que pararam de avançar</span></div>
    <div class="heatmap-labels" aria-hidden="true"><span>Bloco da página</span><span>Alcance</span><span>Paradas estimadas</span></div>
    <div class="heatmap-page">${rows.map(row=>{
      const reached=count(row.reached),exits=count(row.stopped),rate=base?Math.min(100,reached/base*100):0;
      const heat=reached?Math.max(1,Math.ceil(rate/25)):0,exitHeat=exits&&maxStops?Math.ceil(exits/maxStops*3):0;
      return `<details data-section="${E(row.section_id)}" class="heatmap-block heatmap-reach-${heat}"><summary><span>${E(names[row.section_id]||row.section_id)}</span><strong>${pct(rate)}<small>${reached} visitas</small></strong><span class="heatmap-stops heatmap-stop-${exitHeat}"><strong>${exits}</strong><small>paradas</small></span></summary><div class="heatmap-detail">${reached} visitas registraram este bloco. ${exits} tiveram este bloco como o mais avançado observado e ficaram sem novos eventos por pelo menos 30 minutos, sem abrir o checkout. ${reached?`Isso representa ${pct(exits/reached*100)} das visitas que alcançaram este bloco.`:''}</div></details>`;
    }).join('')}</div>
    <p class="small muted heatmap-note">Estimativa de navegação: a parada é atribuída ao bloco mais avançado observado na ordem da página. Atalhos podem pular blocos. Uma parada indica onde a navegação deixou de avançar, sem revelar o motivo. Benefícios e demonstração começam a acumular registros após esta atualização.</p>`:'<p class="muted">O mapa aparecerá quando houver visitas à página de vendas no período selecionado.</p>'}
  </section>`;
}
