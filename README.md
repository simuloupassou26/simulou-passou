# Simulou Passou

Plataforma de simulados em https://simuloupassou.com.br/.

Código exclusivo do simulador, preparado a partir da versão 234e229 em 14/12/2026. Não contém os outros produtos do repositório anterior nem dados de clientes ou credenciais.

## Componentes

- `simulou-passou/public`: página, checkout e área de membros, vídeo e rastreamento Meta via GTM.
- `simulou-passou/cloud`: gateway Supabase, pagamentos Asaas e e-mails Resend.
- `simulou-passou/tests`: testes de acesso, pagamentos, e-mails, simulados e conversões.
- `Dockerfile`: publicação Nginx na porta 80 com contexto de build na raiz.

## Condições atuais

Módulo individual: R$ 39,90. Todos os módulos: R$ 69,90. Novas compras têm seis meses de acesso; compras existentes mantêm o vencimento já registrado. E-mail único de compra com acesso e recuperação de senha, além da troca de senha no perfil.

## Migração

O banco atual é compartilhado com outros produtos. Transferir somente o esquema `simulou_passou_private`, suas funções e os registros Auth vinculados ao simulador. Não aplicar a restauração completa desse banco.

A estrutura efetiva do banco e os dados serão transferidos separadamente. Os arquivos SQL históricos documentam a evolução e não devem ser executados em ordem alfabética. Não colocar catálogos privados, membros, pedidos, senhas, chaves ou snapshots de e-mails no GitHub.

Antes de trocar a produção: conferir os dados e acessos, apontar o proxy ao projeto Supabase de destino, configurar os Secrets, ajustar Auth/callbacks, validar o remetente no Resend, instalar o envio agendado dos e-mails e atualizar o webhook do Asaas. Manter o sistema atual funcionando durante essa validação e fazer uma sincronização final dos pedidos antes da troca.

Destino: GitHub `simuloupassou26/simulou-passou`, branch `main`; Supabase `xtljarsgajzhdnaseyrs`, organização `simuloupassou26`; Resend `simuloupassou26`, domínio `simuloupassou.com.br`.

Em 14/12/2026 foram restaurados 15 tabelas, 32 funções, 8 usuários Auth, 5 membros, 9 pedidos, 1.710 questões e 8 cópias do catálogo. As 15 tabelas conferem integralmente com a origem. A função `simulou-passou-api` foi publicada no novo Supabase. A produção ainda utiliza a estrutura anterior.

A ativação depende de validar o DNS do Resend, criar a chave restrita ao domínio, configurar os Secrets de e-mail e pagamento, ajustar a autenticação de entrada da função, transferir os dois envelopes criptografados de e-mail para a chave do novo projeto, instalar os gatilhos e o agendamento, conferir Auth/callbacks, sincronizar alterações recentes e trocar a origem da hospedagem. Não executar uma troca parcial.

`migration/01-schema.sql`, `02-functions.sql` e `03-triggers.sql` foram extraídos da estrutura efetiva da origem. Instalar os gatilhos somente após os dados. Os dados e scripts privados de restauração não fazem parte deste repositório.

Para compilar via editor web: gerar o pacote com `npm run build:edge`, instalar `esbuild@0.25.12` em um diretório local de ferramentas, definir `SP_ESBUILD_ROOT` para esse diretório e executar `node migration/build-single-edge.mjs` na raiz. Verificar com `node migration/verify-edge-bundle.mjs`. O resultado fica em `simulou-passou/dist/simulou-passou-api/index.ts`.
