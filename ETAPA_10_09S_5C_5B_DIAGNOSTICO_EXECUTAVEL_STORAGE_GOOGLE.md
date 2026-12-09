# Etapa 10.09S.5C.5B — diagnóstico executável do armazenamento Google Contatos

**Escopo:** instrumentação temporária, estritamente server-side, para a rota autenticada de status. Nenhuma consulta de produção foi realizada nesta etapa.

## Mudanças locais

- `lib/contacts/google-status-diagnostics.mjs`: logger de allow-list. Registra apenas UUID de correlação, etapa/tabela constantes, SQLSTATE ou código `PGRSTnnn` validado, HTTP status inteiro se disponível, resultado e booleanos de flag/configuração. Nunca serializa o objeto de erro; mensagens, details, hints, IDs de tenant/usuário, e-mails e tokens ficam fora do evento.
- `lib/contacts/google-integration.server.ts`: marca individualmente inicialização do service client, probe, conta e consultas de mappings, fila, conflitos, estados e histórico. Mantém os mesmos filtros de `company_id` e `connected_by`, mesma sessão/tenant, respostas e códigos públicos; não faz escrita. A configuração compartilhada não é impressa.
- `app/api/contatos/google/status/route.ts`: gera UUID por chamada; retorna-o somente no header `X-Contacts-Diagnostic-Id`, preservando o corpo genérico. Registra falha de request pelo mesmo logger sanitizado. Removido `diagnosticCode` do corpo de erros inesperados.
- `components/contacts-workspace.tsx` e `components/contacts-google-sync.tsx`: renomeado o prop `enabled` para `moduleReady` para refletir que ele significa prontidão da inicialização local, não o gate Google. Uma falha de status exibe o rótulo discreto “Status indisponível”, nunca “Desabilitado”. Mensagem de erro distingue falha de armazenamento da agenda local.
- `lib/contacts/diagnostics.mjs`: mensagem de `contacts_storage_unavailable` descreve indisponibilidade do armazenamento Google sem sugerir que a integração está desligada.
- Testes: novo `tests/contacts-google-status-diagnostics.test.mjs` cobre cada estágio e tabela, sanitização, flag/configuração, HTTP 503, estados visuais e filtros por empresa/usuário. `tests/contacts-agenda-regression.test.mjs` atualizado para a instrumentação e nome correto da prop.

## Divergência de estado e cache

`app/contatos/page.tsx` tem `dynamic = 'force-dynamic'` e lê a variável em runtime. O componente recebe `moduleReady={setupReady}`; não recebe a flag de ativação como prop para o status Google. A flag efetiva do painel vem do corpo da resposta de `/api/contatos/google/status`. Se o fetch falha com 503, o estado esperado é `communication_failed`; o painel agora usa “Status indisponível”. A flag desabilitada só é exibida após resposta válida com `activationReady: false`.

A rota não é cacheada por padrão no Next 16.3.1; o response mantém `Cache-Control: private, no-store, max-age=0` e o fetch usa `cache: 'no-store'`. Não há evidência de cache como causa. A comparação do prop local com resposta/API e a correção do rótulo removem a ambiguidade; o request correlacionado futuro mostrará o booleano confiável lido pelo endpoint. A interpretação equivocada registrada na S.5C.5A — de que o prop do painel era a flag Google — fica corrigida aqui.

## Validação local

- Testes direcionados iniciais: `tests/contacts-google-status-diagnostics.test.mjs` e `tests/contacts-agenda-regression.test.mjs`, **24/24 aprovados**.
- Snapshot exato do HEAD `9406bcc0a6dd9c3c2c655ce981a86b1fa0c942b2` mais nove arquivos staged; os nove blobs coincidiram com os hashes do snapshot. Sem `.env.local`; `node_modules` referenciado localmente.
- Suíte exata: **360/364 passaram; quatro testes falharam apenas por `rollback_202611300002_contacts_module.sql` e `archived-drafts/people-s3-v1/202611300001_google_people_contacts.sql` ausentes do snapshot versionado**.
- Validação complementar, copiando temporariamente quatro auxiliares previamente autorizados e hash-verified: **368/368 passaram**. Hashes: rollback `F1EE5F3A502C5D477B22691CBD3B87445F8D1D5476265D1FEF079F18434E6A77`; draft `A9453CA4752DA81FC01C9347BCBB9CB531ED4FAD85B066B78446DF63ED6B5E85`; precheck `714CA9599CDAF863C8EC6894BC260A650BEBD1A4C1AC012DEADF171F282BCDDB`; postcheck `4A1C673BCDEF8F46DDF7851F6E893D894B4EB5511EE3EE2C9248008AEE364671`. Cópias somente no snapshot temporário; nenhum SQL executado e nenhum auxiliar versionado.
- TypeScript no snapshot: `tsc --noEmit`, aprovado.
- Build de produção: aprovado em modo Webpack, **56 rotas/páginas** geradas. Foram usadas somente variáveis fictícias de Supabase/site, incluindo `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`; `.env.local` não foi copiado e nenhuma chamada a Supabase foi executada.
- ESLint direcionado com exceção somente para a regra legada `no-explicit-any` no arquivo extenso de integração: zero erros; um aviso preexistente `window.location.assign()` em `components/contacts-workspace.tsx:307`. Sem a exceção, o arquivo mantém 37 erros legados `no-explicit-any`, previamente registrados antes desta alteração; nenhuma linha nova usa `any`.
- `git diff --cached --check` aprovado; varredura dos nove arquivos staged sem padrões de secrets.
- Testes PostgreSQL e migrações não foram executados; nenhuma alteração de banco é necessária.

## Reprodução controlada futura

Após publicar uma única vez, o usuário fará uma consulta autenticada a `https://nexo-crm-comercial.vercel.app/api/contatos/google/status`. Enviará o valor do header `X-Contacts-Diagnostic-Id` e o HTTP status, sem cookies, headers de autenticação ou corpo com dados pessoais. Os logs server-side serão filtrados apenas por esse UUID e revelarão etapa/tabela/código técnico. Se não houver evento, não será feita outra publicação por tentativa; será apresentada alternativa de diagnóstico.

Esta publicação não habilita OAuth por si só: não altera `CONTACTS_GOOGLE_SYNC_ENABLED`, configuração Vercel, Google Cloud, migrations ou Supabase; não inicia OAuth, People API, importação ou sincronização. Após identificar e corrigir a falha, remover a instrumentação temporária em mudança autorizada.

## Publicação e resultado

**Validação concluída; publicação em andamento:** suite complementar, TypeScript e build aprovados conforme acima. SHA do commit, deployment Production READY e alias oficial serão acrescentados após o push e o deployment automático.
