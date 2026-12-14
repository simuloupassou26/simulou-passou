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

A nova estrutura ainda precisa ser identificada e configurada nos painéis. Este pacote não altera o ambiente publicado.
