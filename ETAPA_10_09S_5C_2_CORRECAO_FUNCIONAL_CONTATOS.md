# ETAPA 10.09S.5C.2 — Correção funcional do módulo Contatos

**Data:** 02/12/2026
**Estado:** validação local concluída; aguardando autorização para publicação corretiva (S.5C.3).
**Parecer:** **GO para publicação corretiva**, condicionado à aprovação/autorização separada da etapa S.5C.3. Nenhuma publicação foi feita.

## Causa e correções

A consulta da agenda e a consulta das opções comerciais projetavam `company_name` e `contact_name` diretamente de `leads`. Esses campos não pertencem à estrutura de Leads usada pelo módulo. A migration aplicada define `leads.person_id` como vínculo para `people`; os nomes comercial e pessoal devem vir de `people.trade_name` e `people.name`. As duas consultas foram alinhadas ao relacionamento existente. A projeção tolera a relação PostgREST como objeto ou array e mantém leads sem pessoa relacionada.

- `app/api/contacts/route.ts`: consulta principal usa `leads(id,person_id,people(name,trade_name))`; os demais vínculos comerciais, métodos, categorias, favoritos, filtros e paginação foram preservados.
- `app/api/contacts/commercial-options/route.ts`: opções de Leads obtêm nome por `people`, usando `person_id`; pesquisa e seleção continuam no escopo da empresa autenticada.
- `components/contacts-workspace.tsx`: tipagem, rótulos dos vínculos, exibição de erros e experiência da agenda foram alinhados aos resultados.
- `app/contatos/page.tsx`, `app/contatos/actions.ts`, `components/contacts-google-sync.tsx`, `app/api/contatos/google/status/route.ts`, `lib/contacts/google-integration.server.ts` e `lib/contacts/diagnostics.mjs`: inicialização/erros seguros, estado da integração e proteção da agenda local quando a sincronização está desativada.
- `tests/contacts-agenda-regression.test.mjs`: regressões direcionadas, incluídas na suíte completa.

Não há evidência nesta etapa para atribuir a falha da agenda local a um cache PostgREST; a divergência confirmada era a projeção de colunas inexistentes. O código distingue falhas de estrutura, coluna, relacionamento, permissão, consulta e comunicação por códigos técnicos seguros. Falha de inicialização de categorias também é identificada separadamente.

## Segurança, isolamento e estado Google

- Todas as consultas comerciais filtram por `company_id` do contexto autenticado. O relacionamento `leads.person_id -> people` é usado dentro da linha de Lead já limitada por empresa; as rotas e ações de vínculo validam também empresa e contato.
- Os indicadores de configuração OAuth só são incluídos no endpoint já autenticado `/api/contatos/google/status`, depois da resolução do contexto de tenant, que exige usuário autorizado owner/admin e `crm_admin`. O acesso negado a vendedores é coberto pelo gate de tenant. Não foi criado endpoint público de diagnóstico.
- A resposta expõe apenas booleanos de presença/validade dos requisitos. Nenhum valor de variável, credencial, token, cookie, segredo ou dado de contato é devolvido ou registrado.
- `CONTACTS_GOOGLE_SYNC_ENABLED` é interpretada estritamente como `true`. Desligada ou ausente, a agenda local continua disponível e gravações novas ficam em `local_only`. Não há início de OAuth ou sincronização/People API pela jornada local.
- Para uma edição local de contato existente com preferência bidirecional, mapeamento Google ou operação ativa (`pending`, `processing`, `reconcile`, `failed`), a ação faz somente preflight de leitura e recusa a mutação com mensagem explícita; se o preflight não puder confirmar o estado, também falha sem gravar. Favorito vinculado tem bloqueio equivalente. Isso evita que a RPC de salvamento local modifique preferência, fila ou mapeamento em silêncio. Linhas históricas da fila não são apagadas pelo caminho local.
- Exclusão local explicitamente solicitada continua usando o modo `crm_only` com a flag desligada; a exclusão é uma ação do usuário, não uma consequência da flag. A alteração não enfileira operação Google. Mapeamentos existentes são preservados na simples desativação e nos bloqueios sem gravação; exclusão explícita segue a semântica existente da RPC.
- Não foram executadas chamadas reais à People API, OAuth, consultas Supabase/produção ou operações remotas Google.

## Escopo e preservação

- As duas projeções incorretas de Leads foram corrigidas.
- O módulo Leads (`app/leads`) não tem alterações nesta etapa.
- Gmail e outras alterações locais já existentes fora do escopo foram preservadas; não foram editadas por esta etapa.
- `supabase/migrations/202611300002_contacts_module.sql` não foi alterada. Nenhuma migration foi criada/reaplicada.
- Nenhuma configuração Supabase, Google Cloud ou Vercel foi modificada; nenhuma sincronização foi ativada.
- Nenhum commit, push ou deploy foi executado. Arquivos locais preexistentes, inclusive não relacionados, foram mantidos.

## Validações locais

- **Regressão completa:** `node --test --test-reporter=tap` — **386/386 aprovados; 0 falhas**. Inclui os testes direcionados de Contatos (55/55, já aprovados anteriormente; não repetidos em separado nesta rodada).
- **TypeScript:** `node node_modules/typescript/bin/tsc --noEmit` — aprovado, código de saída 0.
- **Build:** `npm.cmd run build` — aprovado; worker de preview gerado e Next.js compilou, verificou tipos e gerou 60 páginas estáticas, código de saída 0.
- **ESLint direcionado:** os arquivos de Contatos, testes e rotas (exceto o helper legado abaixo) não apresentam erros; permanece o aviso `@next/next/no-location-assign-relative-destination` em `components/contacts-workspace.tsx` na navegação interna via `window.location.assign()`.
- **Helper Google legado:** lint do arquivo completo aponta 37 erros `@typescript-eslint/no-explicit-any`. Comparação com `HEAD` confirmou os mesmos 37 erros preexistentes (nenhum novo); não foram corrigidos por estarem fora do escopo funcional e o build/TypeScript passam.
- **`git diff --check`:** sem erros de whitespace. Avisos do Git sobre conversão LF/CRLF são informativos.

## Limitações e pendências de produção

Validação estática, testes automatizados, TypeScript, lint e build foram locais. Não prova o comportamento do runtime ativo, o schema cache PostgREST de produção, permissões efetivas no Supabase remoto, nem consentimento/retorno OAuth real. O administrador já confirmou visualmente a configuração Production necessária (incluindo callback e credenciais), e essa confirmação não foi repetida nem alterada. A flag continua desligada; autorização de conta, observação do status no runtime publicado e qualquer teste Google real permanecem pendentes e exigem autorização própria. A publicação corretiva é necessária para que o código validado alcance o runtime.

## Arquivos para publicação corretiva

Arquivos de runtime alterados nesta etapa:

1. `app/api/contacts/route.ts`
2. `app/api/contacts/commercial-options/route.ts`
3. `app/api/contatos/google/status/route.ts`
4. `app/contatos/page.tsx`
5. `app/contatos/actions.ts`
6. `components/contacts-workspace.tsx`
7. `components/contacts-google-sync.tsx`
8. `lib/contacts/diagnostics.mjs`
9. `lib/contacts/google-integration.server.ts`

Material de regressão e rastreabilidade (não necessário para executar o bundle): `tests/contacts-agenda-regression.test.mjs`, este relatório e `ROADMAP_COMERCIAL.md`. Nenhuma migration integra a publicação corretiva.

## Encerramento

Com todas as validações locais solicitadas aprovadas, o parecer para a publicação corretiva é **GO**. Esta etapa S.5C.2 está encerrada. A publicação S.5C.3 aguarda autorização explícita.
