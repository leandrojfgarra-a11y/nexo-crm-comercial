# ETAPA 10.09S.5C.6B — Correção do retorno OAuth e diagnóstico Google Contatos

**Data:** 10/12/2026
**Commit base:** `01361b2f4025d111365312340ff328c710b1f10e`
**Deployment investigado:** `dpl_F8zG5Wn3jyVNceMTBVMc25SrEudW`
**Status de homologação:** aguarda uma única tentativa do usuário; Google Contatos não homologado.

## Resultado

O callback agora emite logs estruturados com identificador de correlação e etapas allow-list, sem valores OAuth, dados pessoais ou corpos de resposta. Inclui verificação somente leitura do acesso privilegiado e confirma a visibilidade da conta pelos filtros do cliente autenticado antes de retornar `google=connected`. A causa histórica ainda não é conhecida: os runtime logs das duas tentativas anteriores expiraram no plano Hobby.

A interface processa somente códigos conhecidos, mostra mensagens em português, atualiza `/api/contatos/google/status`, confirma sucesso somente com conta ativa `connected`/`partial` retornada pelo status e preserva parâmetros de URL não relacionados ao retirar os parâmetros processados.

## Alterações

- `lib/contacts/google-oauth-callback.mjs`: fluxo callback testável, ID de correlação e eventos para configuração, sessão, tenant/state, cliente privilegiado, troca/scopes/refresh token/identidade, criptografia, persistência, confirmação de visibilidade e redirect.
- `lib/contacts/google-integration.server.ts`: credencial server-only separada da sessão, probe de leitura mínima (`limit(0)`), classificação sanitizada de falhas de acesso/autenticação/armazenamento, filtros de empresa/usuário/subject e confirmação pela consulta autenticada. Não houve alteração de grants ou RLS.
- `lib/contacts/google-oauth-return.mjs` e `components/contacts-google-sync.tsx`: allow-list de resultados e mensagens; refresh após retorno; confirmação estrita de sucesso; remoção somente de `google` e `google_diagnostic_id` processados.
- Testes mockados cobrem êxito, cancelamento, state/sessão, token/scopes/refresh, identidade, persistência, invisibilidade no status, sanitização, query string e isolamento Gmail.

## Segurança e persistência

O cliente privilegiado é criado com `SUPABASE_SECRET_KEY` ou `SUPABASE_SERVICE_ROLE_KEY`, `persistSession:false`, sem passar bearer/cookies da sessão. A verificação privilegiada consulta apenas `id` com limite zero e não devolve conteúdo. `company_id`, `connected_by`, `google_subject`, `is_active` e `status` são mantidos nos respectivos filtros/checagens. Uma conta gravada mas invisível ao status autenticado não é apresentada como conectada. Policies e credenciais permanecem inalteradas.

Os eventos usam o prefixo `contacts.google-oauth.callback` e contêm somente `correlationId`, `stage`, `result`, código de erro allow-listed, SQLSTATE/PostgREST validado, HTTP status e duração. Não registram authorization code, state, tokens, cookies, headers, e-mail, subject, URLs com query ou corpos brutos.

## Validação

- Testes focados de Contatos, callback, status, segurança, agenda e Gmail: 66/66 aprovados.
- TypeScript (`tsc --noEmit`): aprovado.
- ESLint direcionado: aprovado com a regra preexistente `@typescript-eslint/no-explicit-any` desativada apenas neste comando; os usos legados no arquivo server já existiam.
- Suite exata do snapshot versionado: 384 testes, 380 aprovados e 4 falhas, todas por ausência de auxiliares locais não versionados (rollback SQL e arquivo de draft histórico). Execução complementar temporária, copiando também os prechecks históricos exigidos por uma dessas referências, sem incluí-los no commit: 388/388 aprovados.
- Build Next.js/Turbopack do snapshot isolado: aprovado (56 páginas; valores Supabase fictícios somente no processo local).
- `git diff --check`: aprovado; apenas avisos de normalização CRLF do Git.

## Publicação

Publicação do código concluída: commit `da20b0369b027ffbf6ff968c0af908172631f264` em `master`, push normal para `origin/master`. Deployment `dpl_DivNWRrEroymJazuBta1T47Qt5Nw` Production `READY`, associado ao mesmo SHA/ref `master`; alias oficial `https://nexo-crm-comercial.vercel.app` (também `https://nexo-crm-comercial-gestao-facil.vercel.app`).

## Próxima homologação

Após deployment Production READY, o usuário deve fazer **uma única tentativa** no painel de Contatos. Não iniciar nova autorização automaticamente. Assim que o usuário retornar com o horário/resultado, consultar imediatamente os logs runtime recentes da Vercel pelo deployment publicado e correlacionar o callback pelo `google_diagnostic_id` mostrado na mensagem do painel. Devido à retenção Hobby, consultar em seguida, idealmente dentro de 15 minutos:

```powershell
vercel.cmd logs runtime --deployment <DEPLOYMENT_ID> --environment production --since 15m --query contacts.google-oauth.callback --json --limit 1000
```

A consulta deve exibir apenas os objetos estruturados allow-listed; nunca imprimir a URL do callback ou parâmetros OAuth. O correlation ID exibido pela interface permite localizar as etapas do request.

Nenhuma tentativa OAuth, sincronização/importação, migration, SQL de escrita, mudança de credenciais/configuração, alteração de Google Cloud/Vercel, revogação, desconexão Gmail ou alteração Trello foi executada nesta etapa.