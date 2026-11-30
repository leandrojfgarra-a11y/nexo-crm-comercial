# ETAPA 10.09R — Otimização de desempenho da Central de E-mails

**Base publicada de referência:** `d18cbf54f5f2b614daa33bdb26e11743aa385e07` (`HEAD` local e `origin/master` no início desta etapa).

**Estado:** implementação local concluída e validada; sem commit, push ou deploy. As alterações locais não relacionadas foram preservadas.

## Homologação anterior

A homologação da Etapa 10.09Q.5 foi informada pelo administrador como **18 de 18 funcionalidades aprovadas em produção, sem erros**. O registro está em [ETAPA_10_09Q_5_HOMOLOGACAO_GMAIL.md](ETAPA_10_09Q_5_HOMOLOGACAO_GMAIL.md). Esta implementação não reformula o layout nem remove ações da Central.

## Diagnóstico e medição

Não há sessão Gmail autenticada nem telemetria de produção disponível neste ambiente. Por isso, os números abaixo vêm de um ensaio reproduzível do handler local, com uma latência fixa simulada de 10 ms por chamada HTTP Gmail. São úteis para comparar a estrutura de chamadas antes/depois; **não são tempos de produção**.

Cada cenário teve 20 amostras. `p50` e `p95` são percentis das durações completas do handler. Nas medições pós-alteração, a contagem informa viagens HTTP de saída; cada subrequisição de um lote continua sendo uma operação Gmail individual e conta para quota.

| Operação simulada | Antes: viagens HTTP e p50/p95 | Depois: viagens HTTP e subrequisições | Depois: p50/p95 |
| --- | --- | --- | --- |
| Listar 25 mensagens | 26; 124,2 / 126,7 ms | 2 HTTP; 26 subrequisições | 31,0 / 32,7 ms |
| Listar 50 mensagens | 51; 217,9 / 220,4 ms | 3 HTTP; 51 subrequisições | 31,2 / 32,2 ms |
| Listar 100 mensagens | 101; 405,0 / 408,7 ms | 5 HTTP; 101 subrequisições | 46,9 / 48,3 ms |
| Atualizar contadores | 6; 46,7 / 47,9 ms | 1 HTTP; 6 subrequisições | 15,6 / 16,4 ms |

O lote reduz ida e volta de rede, não o número de operações faturáveis/contabilizadas pelo Gmail. A abertura inicial real, a abertura de uma mensagem real, a troca de pasta/categoria, a pesquisa em conta autenticada e as renovações OAuth em produção não puderam ser medidas; não são estimadas aqui.

## Alterações implementadas

- **Metadados e contadores em lotes:** mensagens da página atual são agrupadas em lotes de até 25 subrequisições. No máximo dois lotes são enviados em paralelo; as respostas são associadas por `Content-ID` e devolvidas na ordem original do Gmail. Os contadores usam um lote com cinco `labels.get` e uma consulta de estimativa. A limitação do provedor a 25 no transporte é interna; não altera as opções de página 10, 25, 50 e 100.
- **Campos necessários:** `messages.list` solicita apenas IDs, token seguinte e estimativa. Os `messages.get` da listagem mantêm os cabeçalhos, rótulos e árvore MIME necessários para remetentes, assunto, categoria e contagem correta de anexos; o conteúdo binário de anexos segue sob demanda. A leitura de uma mensagem passou a pedir a projeção necessária ao corpo e à identificação de anexos.
- **Cancelamento:** sinais do request são propagados às chamadas Gmail de listagem, contadores, detalhe e anexo. O trabalho de metadados deixa de iniciar novas tarefas após cancelamento. O navegador aborta requisições anteriores e ignora respostas obsoletas ao trocar de pesquisa, pasta, página ou mensagem. O envio não foi alterado para abortar em navegação, evitando resultado ambíguo de envio.
- **Token OAuth:** coordenador em memória faz single-flight por empresa, usuário, conexão e impressão digital do refresh token. O contexto da requisição recebe a nova credencial cifrada e expiração depois do refresh. Falhas não são armazenadas; desconexão invalida o cache, e uma renovação antiga em andamento não repovoa a entrada invalidada. Escopos e credenciais OAuth não foram alterados.
- **Cache privado de sessão:** páginas (30 s), detalhes recentes (60 s) e contadores (15 s) são mantidos somente em memória no componente autenticado, com limite LRU. As chaves incluem escopo opaco da empresa/usuário/conexão e todos os filtros/paginação pertinentes. O conteúdo não vai para `localStorage`, cache público, CDN ou banco. Envio, desconexão, atualização manual e mudança de conexão invalidam os caches aplicáveis.
- **Prioridade e feedback:** a primeira página de mensagens começa sem aguardar os contadores; os contadores iniciam após a primeira lista, em idle ou após breve atraso. Revalidações mantêm os resultados existentes em tela e mostram o estado discreto disponível. Anexos continuam carregados somente quando solicitados. O carregamento opera sobre a página Gmail selecionada e não busca a caixa inteira.

O Gmail recomenda lotes menores para reduzir limites de concorrência e esclarece que os subpedidos são contabilizados individualmente. O tamanho escolhido segue essa orientação conservadora: [documentação oficial de batch requests](https://developers.google.com/workspace/gmail/api/guides/batch) e [tratamento de erros e limites](https://developers.google.com/workspace/gmail/api/guides/handle-errors).

## Segurança e compatibilidade

- Rotas continuam carregando o tenant autorizado e a conexão escopada à empresa ativa; a rota de detalhe/anexo mantém as validações de empresa, mensagem e parte MIME.
- Nenhum cache de mensagens é compartilhado no servidor entre contas ou empresas. O único cache de servidor é de token renovado, indexado pelo escopo da conexão e limitado pela expiração.
- Nenhum conteúdo privado, endereço, token ou corpo de mensagem é registrado em logs.
- Não houve alterações de banco, migrations, variáveis, infraestrutura ou escopos OAuth.
- Contagens permanecem reais ou estimadas conforme a origem Gmail; indisponibilidade continua sem ser apresentada como zero.
- Recursos homologados de anexos, prévia, download, encaminhamento, resposta, assinatura e envio foram mantidos. Os testes Gmail de regressão continuam cobrindo essas rotas e comportamentos; não foram enviados e-mails reais.

## Arquivos alterados

- Rotas Gmail: `app/api/gmail/disconnect/route.ts`, `app/api/gmail/messages/route.ts`, `app/api/gmail/messages/[id]/route.ts` e `app/api/gmail/messages/[id]/attachments/[attachmentId]/route.ts`.
- Interface/escopo de cache: `app/email/page.tsx` e `components/gmail-workspace.tsx`.
- Helpers: `lib/gmail/message-list.mjs`, `lib/gmail/server.ts`, `lib/gmail/batch.mjs`, `lib/gmail/session-cache.mjs` e `lib/gmail/token-coordinator.mjs`.
- Testes: `tests/gmail-message-list.test.mjs`, `tests/gmail-workspace-connect.test.mjs`, `tests/gmail-workspace-ui.test.mjs`, `tests/gmail-batch.test.mjs`, `tests/gmail-session-cache.test.mjs` e `tests/gmail-token-coordinator.test.mjs`.
- Documentação: este relatório, `ETAPA_10_09Q_5_HOMOLOGACAO_GMAIL.md` e `ROADMAP_COMERCIAL.md`.

`package.json` e `package-lock.json` não foram alterados. Nenhum arquivo de outro módulo foi incluído nas mudanças desta etapa.

## Validação local

- `node --test tests/gmail-*.test.mjs` — **54 testes aprovados, 0 falhas**.
- `npx.cmd tsc --noEmit` — aprovado.
- `npm.cmd run build` — aprovado; Next.js 16.3.1/Turbopack e worker de planilhas concluíram o build.
- `git diff --check` — aprovado. O Git exibiu apenas avisos de conversão de LF/CRLF do ambiente Windows.
- Ensaios de latência e quantidade de chamadas — aprovados conforme a tabela; 20 amostras por cenário.

## Limitações e pendências

- Os dados de latência são simulados e não substituem medição com Gmail autenticado em produção. A administração pode comparar os tempos reais após publicação/homologação.
- Batch reduz viagens HTTP, mas preserva o número de subrequisições Gmail e, portanto, não reduz quota por operação.
- A página é retornada completa depois dos lotes da página selecionada; não foi introduzido streaming parcial por item nem pré-carregamento de mensagens fora da página.
- O detalhe e a abertura de anexos reais não foram medidos contra uma conta Gmail durante esta etapa.
- Esta etapa não está publicada. Nenhum commit, push ou deploy foi executado.
