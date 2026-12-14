# Domínio sem prefixo

`https://simuloupassou.com.br/` e `https://www.simuloupassou.com.br/` passam a servir a aplicação diretamente na raiz. O Nginx mantém os arquivos no mesmo diretório da imagem e oferece os recursos estáticos e a mídia também sem `/simulou-passou/`.

Ao abrir um link antigo com o prefixo no domínio novo, a aplicação limpa apenas o caminho visível com `history.replaceState`, preservando os parâmetros e o fragmento. Isso mantém links de confirmação, recuperação e retorno do checkout e evita ciclos com redirecionamentos permanentes que o navegador já possa ter guardado. O endereço canônico do HTML passa a ser `https://simuloupassou.com.br/`.

Nos dois domínios novos, as requisições da aplicação continuam usando `/simulou-passou/api`, preservando os cookies e o escopo criptográfico existentes. A API também é oferecida por `/api/`, com reescrita do caminho dos cookies somente nesse alias. A função do Supabase não é alterada. O domínio anterior mantém o funcionamento sob `/simulou-passou/`.

Validação local com Nginx real e navegador móvel emulado: raiz com HTTP 200 sem redirecionamento; arquivos e mídia nos dois caminhos; parâmetros e fragmentos de links antigos preservados; login e recarga com conta fictícia; cookies Secure/HttpOnly no escopo existente; domínio com www e domínio anterior; vídeo do Pedro; sem erro JavaScript ou estouro horizontal nos cenários testados. Os testes de montagem e de CSP/Tag Manager também passaram.
