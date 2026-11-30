# ETAPA 10.09R.1 — Publicação da otimização Gmail

**Base de referência:** `d18cbf54f5f2b614daa33bdb26e11743aa385e07`.

**Escopo:** otimização exclusiva da Central Gmail, seus testes, relatórios e atualização de roadmap. O deploy e o SHA serão registrados após a validação do snapshot e a publicação autorizada.

## Segurança e regressão

- Cache de páginas, detalhes e contadores: memória da sessão, TTL curto, tamanho limitado e chaves por empresa/usuário/conexão Gmail, com os filtros e tokens de página pertinentes. Não usa localStorage, banco, CDN ou cache público.
- Troca de conexão invalida cache e aborta/invalida requisições pendentes, inclusive contadores. Envio e atualização manual limpam os caches; desconexão invalida o cache privado de token e o estado da interface.
- Resultados de lista/detalhe/contadores obsoletos são descartados. Falha em qualquer subrequisição de metadados invalida a resposta daquela página e gera erro explícito; a UI conserva a lista anterior durante a tentativa, sem exibir sucesso parcial ou remover silenciosamente mensagens.
- Batch e fetch comuns não repetem automaticamente operações. O endpoint de envio permanece fora do batch e sem retry, evitando duplicidade.
- Renovação OAuth é single-flight com chave por empresa, usuário, conexão e fingerprint cifrado do refresh token. Nenhuma credencial é compartilhada entre contas. Revogação/desconexão invalida a entrada, e resultados de renovações antigas não a repovoam.
- Escopos OAuth, validação de tenant/empresa, pertencimento dos anexos e funções homologadas permanecem preservados. Nenhum conteúdo privado é escrito em logs.

Falhas Gmail 401/403 são tratadas como falha de autorização, 429 e erros temporários são expostos como erro da consulta e não causam retry automático. Uma falha parcial de batch não produz uma lista HTTP 200 incompleta. Contadores individuais indisponíveis continuam ocultos em vez de aparecer como zero.

## Validações locais já executadas

- `node --test tests/gmail-*.test.mjs` — **58 testes aprovados, 0 falhas** (inclui regressões adicionais de batch parcial, respostas 401/403/429/503, isolamento de token/cache e invalidação após desconexão/troca de conta).
- `npx.cmd tsc --noEmit` — aprovado.
- `npm.cmd run build` — aprovado; worker JavaScript Gmail gerado com 538.820 bytes e build Next.js 16.3.1/Turbopack concluído.
- `git diff --check` — aprovado; somente avisos do ambiente Windows sobre conversão LF/CRLF.
- Medições simuladas repetidas na Etapa 10.09R e descritas em [ETAPA_10_09R_OTIMIZACAO_DESEMPENHO_GMAIL.md](ETAPA_10_09R_OTIMIZACAO_DESEMPENHO_GMAIL.md). Não são métricas de produção.

## Publicação

**Snapshot isolado, build com dependências copiadas fisicamente, validação do staging, commit, push e deployment:** em andamento após este rascunho. Nenhum envio de e-mail real ocorreu.

O desempenho real continua aguardando medição autenticada e homologação administrativa em produção.
