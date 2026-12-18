# Rastreamento da página de vendas

Destino do acompanhamento: **Administração > Conversão**, no próprio Simulou Passou.

O painel reúne sessões, origem/campanha, preços vistos, cliques para comprar, início e criação do checkout, compras confirmadas, receita, dispositivos e cancelamentos. Os eventos comerciais existentes continuam com sua configuração atual.

## Alcance das seções

A atualização acrescenta a apresentação da plataforma, planos e preços, como funciona, itens incluídos e perguntas frequentes. Cada seção conta no máximo uma vez por sessão. A base do percentual são as sessões com abertura da página de vendas dentro do período selecionado; entradas diretas no checkout ficam fora dessa base. A presença da seção na tela não confirma leitura completa. Atalhos permitem visitar as seções em outra ordem.

Não são coletados dados novos: o relatório utiliza os eventos `section_view` já recebidos. Compras e receita continuam dependentes da confirmação do servidor. Não há reconstrução de visualizações anteriores à instalação do coletor.

## Publicação

1. Executar `cloud/analytics-section-reach.sql` no projeto `xtljarsgajzhdnaseyrs`. O script substitui somente a função de relatório; mantém as permissões restritas ao servidor e a verificação de administrador.
2. Publicar `public/cloud-ui.js` pelo repositório e EasyPanel.
3. Conferir o relatório autenticado e uma visita às seções, sem gerar cobrança.

Não é necessário atualizar a Edge Function: a rota existente já devolve os campos adicionais do relatório. As demais tabelas, gatilhos e dados de pedidos permanecem preservados.

## Validação local

14 testes de analytics e eventos comerciais aprovados, incluindo a deduplicação, o denominador de visitas, o limite de período, a exclusão do checkout direto e a restrição administrativa. Publicação e verificação em produção devem ser registradas após sua conclusão.
