# Preços e acesso semestral

- Individual: R$ 39,90, módulo escolhido, pagamento único.
- Pacote completo: R$ 69,90, todos os módulos, pagamento único.
- Novas compras: seis meses de calendário a partir da confirmação do pagamento. O acesso pago é bloqueado no vencimento pela verificação já existente no servidor.

Cada pedido guarda `access_months`. Os pedidos anteriores recebem o valor histórico de doze meses; as datas de expiração já registradas não são recalculadas. O padrão para pedidos novos passa a seis meses. O nome legado `annual_access` continua indicando que o pedido possui prazo, e sua verificação continua recusando acesso pago sem data válida.

A migração `cloud/semestral-offers.sql` atualiza as ofertas usadas na cobrança, as reservas de compra de visitante e de aluno, os limites de valor da tabela e o prazo aplicado ao confirmar pagamento. O valor enviado ao Asaas é conferido com a oferta do servidor. Não altera pagamentos, valores ou direitos de compras já realizadas.

Página de vendas, FAQ, barra móvel, comparação de planos, resumo de compra e termos comerciais exibem os valores e o período novos. O prazo aparece também no resumo móvel. O perfil usa a data de vencimento de cada compra, preservando a validade de contratos antigos. O e-mail único de compra informa seis meses nos pedidos novos e mantém a descrição histórica nos pedidos antigos.

O checkout exige `offerVersion: semestral-20261212`, fornecido pelo bootstrap. Uma página antiga recebe orientação para atualizar antes de iniciar outra compra. Isso evita abrir um pagamento com condições diferentes das mostradas na tela.

O vídeo mantém a voz Pedro e 125,95 segundos. As duas cenas do perfil foram recapturadas na mesma interface com conta fictícia e prazo semestral; a frase antiga sobre um ano foi removida da imagem. O URL da mídia foi versionado como `pedro-semestral-20261212-1`.

Verificação: testes locais de banco para valor, prazo, meses de calendário, preservação dos pedidos antigos e bloqueio no instante exato; payload do Asaas e e-mails com provedores simulados; isolamento de contas; página e checkout em cinco larguras; reprodução do vídeo e legendas. A migração também foi validada no banco remoto dentro de transação revertida antes da aplicação. Nenhuma cobrança nem mensagem real foi criada pelos testes.
