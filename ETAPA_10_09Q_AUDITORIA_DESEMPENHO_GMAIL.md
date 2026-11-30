# ETAPA 10.09Q — Auditoria de desempenho e velocidade da Central de E-mails

**Base auditada:** `cf0743fd9f78aeff18c284d9907f638361d46599` (publicado em `master`).

**Resultado:** auditoria somente leitura concluída. Nenhum código, banco, credencial ou infraestrutura foi alterado. As recomendações abaixo aguardam aprovação antes de implementação.

## Síntese

Os gargalos mais relevantes encontrados no código são:

1. **Renovação OAuth repetida dentro de uma mesma requisição.** `gmailFetch()` obtém o token a cada chamada. Quando expirado/próximo da expiração, `getGmailAccessToken()` renova e atualiza o banco, mas não atualiza nem memoriza o token/expiração no objeto `context` já carregado. As chamadas subsequentes na mesma página continuam vendo o estado antigo. A listagem pode, portanto, disparar renovações simultâneas nas consultas de metadados; a rota de contadores pode fazer o mesmo em várias chamadas. Isso adiciona chamadas à Google e gravações Supabase ao caminho crítico.
2. **N+1 na montagem de cada página.** `messages.list` devolve apenas `id` e `threadId`; o código consulta `messages.get` para cada mensagem. Com a concorrência atual de quatro, uma página de 10 exige 1 chamada de lista mais 10 chamadas de detalhe em três ondas; uma página de 100 exige 1 + 100 chamadas em até 25 ondas. A resposta da rota só é enviada depois que todos os metadados da página terminam. A documentação do Gmail confirma que `messages.list` fornece apenas IDs e que os detalhes precisam de `messages.get` [Google Gmail API — messages.list](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/list?hl=pt-br).
3. **Abertura de mensagem busca `format=full` sem projeção de campos.** O clique faz uma nova chamada de tenant/conexão e uma leitura completa do payload para extrair o texto. Mensagens com estruturas MIME grandes podem elevar tempo e memória; não há cache de detalhe na sessão do cliente nem proteção contra respostas fora de ordem ao clicar rapidamente em mensagens diferentes.
4. **Contadores custam seis chamadas Gmail e concorrem com a lista.** O endpoint lê cinco recursos de label, com concorrência três, e depois faz outra `messages.list` para estimar Todos os e-mails. O `labels.list` não substitui esses reads para contadores: a resposta dessa operação inclui somente ID/nome/visibilidade/tipo, não os totais; os valores vêm de `labels.get` [Google Gmail API — labels.list](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.labels/list). A documentação também alerta para limites de concorrência por usuário e erros 429 quando há muitas chamadas simultâneas [Google Gmail API — erros e limites concorrentes](https://developers.google.com/workspace/gmail/api/guides/handle-errors).

## Fluxo observado

### Abertura da central

- `app/email/page.tsx` aguarda o contexto autenticado do tenant e uma leitura da conexão para renderizar a página. Essa checagem mantém a validação de administrador, membership e empresa ativa.
- Depois da montagem do cliente, dois efeitos iniciam separadamente: a primeira página de mensagens e os contadores (`components/gmail-workspace.tsx`). A busca **não aguarda** a resposta dos contadores; portanto, a dependência sequencial solicitada já não existe no cliente.
- Embora independentes, os dois endpoints fazem sua própria resolução do tenant e carregamento da conexão Gmail. Em seguida usam a mesma conta Gmail; as chamadas de contagem podem disputar concorrência e renovação de token com a listagem inicial.

### Lista, pesquisa, pastas, categorias e paginação

- Pesquisa usa debounce de 500 ms e aborta o `fetch` anterior no navegador. A API não propaga `request.signal` para as consultas Gmail nem interrompe os workers de metadados quando o cliente cancela. Digitação rápida pode deixar trabalho antigo consumindo chamadas depois que a resposta já não será usada.
- Troca de pasta/categoria e paginação real por `pageToken` são uma chamada por ação. A busca e as categorias oficiais são montadas antes da `messages.list`; não há filtragem local de resultados. O custo principal permanece a busca de metadados individuais por mensagem.
- Com 100 itens por página, as 25 ondas de metadados com concorrência quatro são o pior caso previsível no código. O efeito exato no tempo depende de latência por chamada, cold start, conta Gmail e rede; não foi estimado em milissegundos sem medição.

### Contadores

- A busca inicial dos contadores já ocorre em efeito independente e não bloqueia a resolução da página de mensagens.
- Ao atualizar manualmente, a primeira página e os contadores também são iniciados sem await entre si.
- Os contadores são carregados ao montar a central e ao clicar Atualizar; não há TTL de sessão. Mudanças de pasta/categoria não os recarregam.
- Recomendação: preservar os badges reais, mas agendar a consulta inicial dos contadores após a primeira página de mensagens ficar visível (ou em idle/pequeno atraso). Isso reduz a competição com a operação prioritária sem atrasar mensagens. Manter o botão Atualizar como refresh explícito dos dois recursos.

### Renovação OAuth e contexto comercial

- Cada endpoint protegido carrega o contexto autenticado, a associação da empresa e a conexão Gmail escopada à empresa antes de usar a API. Essa proteção é necessária e não deve ser removida para reduzir tempo.
- A renovação é executada no `getGmailAccessToken()` quando o token vence em até 60 segundos. A conexão em memória do request permanece com o timestamp anterior depois da gravação Supabase, então cada `gmailFetch()` posterior pode tentar renovar de novo.
- Mitigação prioritária proposta: token renewal **single-flight por contexto** (uma Promise por conexão/request) e atualização do estado em memória após sucesso. Para duas rotas simultâneas no mesmo processo, avaliar uma coalescência curta e efêmera identificada por empresa + conexão; sem cache global de conteúdo, sem compartilhar tokens entre tenants e sem persistir o token em cache externo. A validade real sempre deve ser conferida e erros devem limpar a Promise.

## Plano recomendado, sujeito à aprovação

### P0 — Medir antes/depois sem conteúdo privado

Adicionar instrumentação temporária/estruturada de tempos e contagem de chamadas, sem registrar mensagens, endereços, tokens ou corpo. Medir `/email`, API da página, contadores e abertura de mensagem em execuções frias e aquecidas. Separar autenticação/Supabase, refresh OAuth, `messages.list`, metadados e serialização. Comparar p50/p95 com página 10 e 100, conta com token válido e cenário de renovação simulada. Remover ou reduzir a instrumentação após o diagnóstico.

### P1 — Eliminar refresh repetido

Implementar a memoização single-flight descrita acima dentro do limite de contexto/empresa e adicionar testes com chamadas paralelas: token válido, token próximo da expiração, refresh bem-sucedido, falha de refresh e chamadas concorrentes. Confirmar que uma página com 10 metadados faz no máximo uma renovação por contexto.

### P1 — Reduzir chamadas seriais de metadados

Comparar três opções em ambiente de teste: concorrência limitada atual, concorrência moderadamente maior e batch Gmail em lotes pequenos. A API Gmail permite batch de até 100 subchamadas, mas recomenda lotes de no máximo 50; cada subchamada ainda conta individualmente para quota, e lotes maiores podem ser limitados [Google Gmail API — batch requests](https://developers.google.com/workspace/gmail/api/guides/batch). Começar com páginas de 10/25 e lotes até 25–50, preservando a ordem via `Content-ID`, tratamento individual de erros, limites de resposta e quotas. Não assumir que batch reduz quota nem que é sempre mais rápido.

### P1 — Tirar contadores da disputa da carga inicial

Manter a chamada de lista como prioridade, iniciar contadores depois de a primeira página chegar ao cliente ou em idle, e não mostrar zero enquanto carregam. Para o refresh manual, manter chamadas independentes. Avaliar batch somente após a comparação de quota e concorrência.

### P2 — Cancelamento de trabalho obsoleto

Propagar cancelamento do `Request` para `gmailFetch` e verificar o estado do request entre workers, caso o runtime Next/Vercel propague o disconnect. Criar também uma barreira/AbortController para abertura de mensagem: se o usuário clicar em outra, ignorar a resposta antiga. Medir se isso reduz chamadas Gmail em pesquisa rápida.

### P2 — Cache privado e curto na memória do cliente

- Cachear páginas e detalhes apenas na memória da sessão/tela, com TTL curto e chave de consulta completa (pasta, categoria, termo, campo, datas, page size/token) e identidade de conexão/tenant validada.
- Limpar ao trocar usuário/empresa, desconectar, sair da tela ou atualizar explicitamente. Nunca persistir corpo de mensagem ou token em localStorage/IndexedDB.
- Contadores podem usar TTL curto e revalidar no refresh manual. Evitar cache CDN/shared server cache: respostas atuais são privadas e `no-store`.
- Exibir cache imediatamente enquanto revalida pode tornar revisitas rápidas, mas precisa de estado de freshness e política de invalidação para não aparentar dados atualizados quando são antigos.

### P2 — Detalhes da mensagem

Medir volume e tempo de `format=full`. Avaliar se a resposta pode evitar partes que não são necessárias sem perder texto, anexo e cabeçalhos. A máscara de campos do Gmail não seleciona partes por MIME; não propor uma redução que omita texto ou force download prévio do anexo. O body deve continuar plain text/sanitizado e anexos continuam sendo baixados sob demanda pela rota protegida.

## Critérios de aceite sugeridos

- Mensagens iniciais aparecem antes dos contadores; contadores continuam reais e disponíveis em tempo previsível.
- Uma renovação OAuth por contexto mesmo com várias chamadas paralelas; nenhuma renovação duplicada em cadeia por causa de estado expirado obsoleto.
- Pesquisa cancelada não continua disparando consultas Gmail sem necessidade; respostas antigas não substituem a pasta/categoria/mensagem atualmente escolhida.
- P50/P95 documentados para abrir central, mudar pasta/categoria, pesquisar, avançar página e abrir mensagem, nos tamanhos 10/25 e no cenário 100.
- Número de chamadas Gmail por página e por atualização de contadores registrado; sem aumento de 429/concurrency errors.
- Nenhuma chave de cache permite cruzamento entre empresas; nenhum conteúdo/token é persistido ou compartilhado.
- Layout e recursos atuais permanecem sem regressão visual/funcional.

## Limitações desta auditoria

- A análise foi estática e limitada ao SHA publicado. Não foram consultados logs da Vercel, traces de navegador autenticado, métricas de Supabase ou a caixa Gmail conectada; não foram feitos requests Gmail reais.
- Portanto, os padrões N+1 e a possível renovação repetida são comprováveis no código, mas os tempos em milissegundos, incidência de expiração durante uso e tamanho dos payloads ainda precisam ser medidos. A auditoria não atribui um p50/p95 sem esses dados.
- A árvore de trabalho já continha alterações locais preexistentes em arquivos não Gmail; elas foram preservadas e não foram usadas como base. `HEAD` permaneceu no commit auditado.

## Arquivos examinados

- `app/email/page.tsx`
- `components/gmail-workspace.tsx`
- `lib/gmail/message-list.mjs`
- `lib/gmail/server.ts`
- `app/api/gmail/messages/route.ts`
- `app/api/gmail/messages/[id]/route.ts`
- `app/api/gmail/send/route.ts`
- `ETAPA_10_09P_PUBLICACAO_CENTRAL_EMAIL_COMPLETA.md`

**Próximo passo:** aguardar aprovação administrativa do plano antes de iniciar qualquer alteração de implementação ou instrumentação.
