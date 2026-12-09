# ETAPA 10.09S.5C.4E — CORREÇÃO DIRECIONADA DE EDIÇÃO E FAVORITOS

**Data:** 08/12/2026
**Base homologada:** `247c3e829c1510376c2bf82d4419fb7262aa0e51`
**Escopo:** diagnóstico e correções locais de edição, favoritos e ajustes visuais pontuais. Sem commit, push ou deploy.

## Resultado da homologação recebida

- 14 testes aprovados, 2 com erro (editar contato privado e alterar favorito), 10 não realizados.
- Os oito testes visuais foram aprovados.
- Cadastro, categoria padrão, telefones, WhatsApp, e-mails, visualização e exclusão foram reportados como funcionais; essas funcionalidades não foram reimplementadas.

## Causa e rastreamento

### Edição

`components/contacts-workspace.tsx` chama `saveContact` em `app/contatos/actions.ts`. Com Google desabilitado e `input.id` preenchido, `saveContact` inicializa o service client e consulta `google_contact_mappings`, `google_contact_sync_queue` e a preferência atual antes de chamar `save_crm_contact_bundle`. Erro no preflight encerra a operação; quando uma consulta falha, a ação agora registra somente a origem da consulta (`mappings` ou `queue`), classe e código técnico sanitizados, e informa que nenhum dado foi alterado. A falha ao ler a preferência também interrompe a operação.

A mensagem apresentada na homologação é associada em `lib/contacts/diagnostics.mjs` à classe de permissão SQLSTATE `42501`. Ela pode ser produzida por erro de autorização no caminho de gravação ou numa consulta anterior, mas os logs de produção somente leitura disponíveis não retornaram o evento correspondente. Assim, não foi possível confirmar a consulta específica nem atribuir a causa efetiva de runtime a RLS. Não registramos SQL com mensagem bruta, dados pessoais, tokens ou credenciais.

A política da tabela de mapeamentos limita leitura autenticada às contas conectadas pelo usuário. Logo, uma consulta de sessão sem resultados não pode provar que não existe histórico Google de outra conta na mesma empresa. O RPC atual, ao salvar preferência local, também cancela certas operações e suprime mapeamentos. Remover a guarda ou tratar uma consulta indisponível como histórico vazio poderia desfazer proteções e histórico.

**Correção segura de edição pendente:** é necessária uma RPC transacional `SECURITY DEFINER` (nova migration) que derive empresa e usuário da sessão, valide proprietário/visibilidade, confira o histórico no escopo da empresa, rejeite alterações que possam afetar histórico/filas e realize a edição na mesma transação. A ação atual permanece fail-closed. Nenhuma migration, SQL ou política foi alterada ou aplicada. Esta parte aguarda autorização técnica separada.

### Favoritos

A listagem usava o mesmo `saveContact` com o objeto inteiro reconstruído a partir do contato. Além de depender do preflight da edição, isso regravava outros campos quando a intenção era alternar um único booleano. O novo `setContactFavorite` usa a sessão autenticada e atualiza somente `is_favorite`, restringindo por ID, `company_id` do tenant e registro não excluído. A RLS existente continua sendo aplicada; sem uma linha retornada, a ação não declara sucesso. O frontend atualiza a listagem somente após persistência confirmada. A rota/formulário não adiciona outro caminho de mutação de favorito.

## Segurança preservada

- Nenhum uso novo de service role para contornar permissão de usuário.
- Favorito é atualizado pelo cliente de sessão, sob tenant e RLS existentes.
- Edição permanece bloqueada quando não é possível confirmar o histórico Google.
- Não foram removidas checagens de proprietário, visibilidade, empresa ou histórico.
- Não houve alteração de banco, migration, política RLS, Google Cloud, Vercel, OAuth ou People API.

## Ajustes visuais pontuais

- Ícones de ações da listagem alinhados ao padrão SVG local; botões receberam `title`, `aria-label` contextual e estado `aria-pressed` no favorito.
- “Adicionar categoria” recebeu estilo de ação primária e ícone; gerenciamento de categorias ganhou contraste local.
- Borda superior da paginação e checkbox de seleção receberam ajuste no tema escuro.
- Favorito marcado e desmarcado têm cor/realce distintos nos temas claro e escuro.
- Modais e demais elementos aprovados foram preservados; não houve alteração global de estilo.

## Arquivos alterados nesta etapa

- `app/contatos/actions.ts`
- `components/contacts-workspace.tsx`
- `components/contacts-workspace.module.css`
- `lib/contacts/diagnostics.mjs`
- `tests/contacts-agenda-regression.test.mjs`
- `ROADMAP_COMERCIAL.md`
- `ETAPA_10_09S_5C_4E_CORRECAO_EDICAO_FAVORITOS_CONTATOS.md`

## Validações e limitações

- Regressões direcionadas `node --test tests/contacts-agenda-regression.test.mjs`: **17/17 aprovadas**.
- Testes PostgreSQL não repetidos, conforme instrução. Os novos testes de regressão verificam contratos por inspeção estática; não simulam uma sessão autenticada nem uma transação PostgREST/RLS.
- Logs do deployment consultados em modo somente leitura não permitiram correlacionar o erro. Não houve homologação visual nova em navegador; os oito resultados visuais são os informados pelo administrador.
- Suíte completa `node --test "tests/*.test.mjs"`: **398/398 aprovados**.
- TypeScript `node node_modules/typescript/bin/tsc --noEmit`: **aprovado**.
- Build `npm.cmd run build`: **aprovado**, compilação otimizada e 60 páginas estáticas geradas.
- ESLint direcionado em `app/contatos/actions.ts`, `components/contacts-workspace.tsx`, `lib/contacts/diagnostics.mjs` e `tests/contacts-agenda-regression.test.mjs`: **0 erros; 1 aviso preexistente** para `window.location.assign()` em `components/contacts-workspace.tsx:307`.
- `git diff --check`: **sem erros**; apenas avisos de normalização LF/CRLF do working tree.
- Nenhum commit, push ou deploy; alterações locais não relacionadas preservadas.

## Parecer

**NO-GO para publicação corretiva completa.** Favoritos e ajustes visuais estão corrigidos localmente, mas edição segura de contatos locais com Google desabilitado depende da RPC transacional em migration descrita acima. É necessária autorização separada antes de alterar o banco. A publicação permanece aguardando autorização.
