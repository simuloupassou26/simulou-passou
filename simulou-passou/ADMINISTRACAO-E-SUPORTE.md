# Administração e suporte

A administração tem navegação própria em `/#/admin`, separada da área de membros. A autorização continua sendo verificada no servidor pelo cadastro protegido de administradores.

Em **Clientes e uso**, o filtro inicial apresenta clientes com acesso ativo. É possível buscar por nome/e-mail e consultar validade, módulos, tentativas, leituras concluídas, quantidade de anotações e minutos de foco. Última atividade é o último registro nas ferramentas; não representa último login. O relatório não inclui o texto de anotações ou respostas.

Em **WhatsApp e suporte**, configure o número brasileiro com DDD. O contato publicado aparece na página de vendas, checkout e área de membros. A integração usa a infraestrutura UAZAPI da Logos e uma instância dedicada ao suporte. O atendimento por IA permanece na ferramenta terceirizada.

## Configuração do servidor

Aplicar uma vez `cloud/support.sql` e `cloud/support-cron.sql`, depois publicar a API gerada de `cloud/edge-index.ts`. O cron utiliza a credencial de serviço já existente no Vault. Configurar nos segredos das Edge Functions:

- `SP_UAZAPI_URL`: servidor da UAZAPI da Logos.
- `SP_UAZAPI_TOKEN`: token exclusivo da instância de suporte. Nunca usar o token administrativo no frontend ou no Git.

O botão **Conectar número** solicita um código de pareamento. A pessoa com o WhatsApp do suporte conclui a conexão em **Aparelhos conectados**. Recarregar a página para conferir o número. A ativação das boas-vindas exige número conectado igual ao número de suporte.

## Boas-vindas

Somente novas transições para pagamento confirmado em produção entram na fila enquanto a automação estiver ativada. Não há envio retroativo, disparo por página de sucesso, nem envio por compras sandbox. Uma chave exclusiva por pedido evita duplicação por webhooks repetidos.

O cron executa a cada minuto, com até três envios por execução. São enviados o primeiro nome, a confirmação de compra e instruções genéricas de acesso e suporte. Senha, documento, informações de pagamento e link de login automático não são enviados.

Aceito pela UAZAPI não significa entregue ou lido. Timeout, erro de servidor ou ausência de comprovante ficam como entrega incerta e não são repetidos automaticamente. Limitação 429 tem tentativas limitadas e espera de pelo menos cinco minutos. Envio iniciado sem conclusão deve ser conferido antes de qualquer reenvio. O painel mostra os últimos 100 registros, vinculados aos pedidos.

## Verificação

`node --test --test-isolation=none tests/admin-support.test.mjs` cobre autorização no servidor, resumo sem conteúdo pessoal, validade de acesso, fila sem retroativo, exclusão de sandbox e prevenção de repetição em entregas incertas. Os envios dos testes são simulados.

Contrato do provedor: [UAZAPI — início rápido](https://docs.uazapi.com/docs/getting-started), [envio de texto](https://docs.uazapi.com/endpoint/post/send~text), [erros e repetição](https://docs.uazapi.com/docs/errors-and-retries).
