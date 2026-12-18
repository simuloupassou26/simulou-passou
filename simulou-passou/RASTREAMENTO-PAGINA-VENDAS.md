# Rastreamento da página de vendas

Destino do acompanhamento: **Administração > Conversão**, no próprio Simulou Passou.

O painel reúne sessões, origem/campanha, preços vistos, cliques para comprar, início e criação do checkout, compras confirmadas, receita, dispositivos e cancelamentos. Os eventos comerciais existentes continuam com sua configuração atual.

## Alcance das seções

A atualização acrescenta a apresentação da plataforma, planos e preços, como funciona, itens incluídos e perguntas frequentes. Cada seção conta no máximo uma vez por sessão. A base do percentual são as sessões com abertura da página de vendas dentro do período selecionado; entradas diretas no checkout ficam fora dessa base. A presença da seção na tela não confirma leitura completa. Atalhos permitem visitar as seções em outra ordem.

Não são coletados dados novos: o relatório utiliza os eventos `section_view` já recebidos. Compras e receita continuam dependentes da confirmação do servidor. Não há reconstrução de visualizações anteriores à instalação do coletor.

## Publicação

1. Executar `cloud/analytics-heatmap.sql` no projeto `xtljarsgajzhdnaseyrs`. O script substitui somente a função de relatório; mantém as permissões restritas ao servidor e a verificação de administrador. Ele substitui a migração anterior `analytics-section-reach.sql`, que não deve ser reaplicada depois.
2. Publicar os arquivos atualizados de `public/` pelo repositório e EasyPanel.
3. Conferir o relatório autenticado e uma visita às seções, sem gerar cobrança.

Não é necessário atualizar a Edge Function: a rota existente já devolve os campos adicionais do relatório. As demais tabelas, gatilhos e dados de pedidos permanecem preservados.

## Validação local

14 testes de analytics e eventos comerciais aprovados, incluindo a deduplicação, o denominador de visitas, o limite de período, a exclusão do checkout direto e a restrição administrativa. Publicação e verificação em produção devem ser registradas após sua conclusão.

## Publicação verificada em 17/12/2026

- Função do relatório aplicada no Supabase; consulta real confirmou cinco seções e a base de visitas da página.
- Os cinco arquivos da branch `codex/sales-section-tracking` conferiram com as fontes locais testadas, antes da integração.
- [PR #3](https://github.com/simuloupassou26/simulou-passou/pull/3) integrada; commit `5bc6c16f01caedf0c0b11b6341c19aad56e1df05`.
- EasyPanel confirmou `Success` no serviço `logos-ia/simulou-passou`. O aviso HTTP401 ao atualizar o status do commit no GitHub não impediu o build nem a publicação.
- `cloud-ui.js` em produção respondeu HTTP200 e coincidiu com o arquivo local.
- Tela administrativa autenticada exibiu a nova visão. Visita identificada como `validacao-rastreamento-20261217` chegou ao relatório, sem gerar cobrança. A apresentação e os preços apareceram com duas sessões cada, sobre quatro sessões da página; os números incluem visitas de validação e não representam uma avaliação da conversão comercial.
- Nenhum erro ou aviso de console observado no painel durante a conferência final.

## Mapa de calor por seção

O painel mostra oito blocos na ordem da página: abertura, apresentação da plataforma, planos, benefícios, demonstração, como funciona, conteúdo incluído e dúvidas. Verde mais intenso significa maior alcance. Os destaques em laranja contam paradas estimadas; clicar em um bloco abre a explicação e os percentuais.

Uma parada estimada é uma sessão que abriu a página de vendas, não avançou ao checkout e ficou pelo menos 30 minutos sem eventos. Ela é atribuída ao bloco mais avançado na ordem da página que foi observado nessa sessão, mesmo que a pessoa tenha voltado para cima. Sessões ainda em andamento aparecem separadas. Entradas diretas no checkout não entram na base. O mapa não registra o cursor nem reproduz a tela; indica onde investigar e não comprova o motivo da desistência.

Abertura usa as visitas à página como base. Benefícios e demonstração começam a registrar alcance após esta atualização; eventos antigos não são reconstruídos. O coletor usa `section_view`, sem campos de formulário ou novos fornecedores. Cada bloco é contado uma vez por sessão, com renovação da deduplicação após expirar a sessão.

Validação local: 17 casos aprovados entre os testes de relatório, interface e eventos comerciais; sintaxe dos arquivos JavaScript e layout móvel conferidos. Foram verificados checkout direto, período, sessões em andamento, retorno para seções anteriores, deduplicação e proteção administrativa. Publicação deste mapa deve ser confirmada após o deploy.
