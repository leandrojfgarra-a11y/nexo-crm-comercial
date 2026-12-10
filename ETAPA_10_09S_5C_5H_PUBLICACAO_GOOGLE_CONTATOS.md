# ETAPA 10.09S.5C.5H — publicação consolidada Google Contatos

**Data:** 10/12/2026
**Estado:** publicada em Production; aguardando homologação autenticada do usuário.

## Migration S.5C.5G confirmada

A aplicação manual foi confirmada pelo registro `D:\BACKUP-NEXO-CRM\Etapa10.09S.5C.5F\run_20261210_012418_950Z\application-record.txt`. Projeto `qyqzkqgmutoajoxdxzlw`, PostgreSQL 17.11 e TLS verify-full. A migration `202612090001_contacts_google_service_role_grants.sql` foi aplicada com SHA-256 `93519FE196D3DF5B55A470237275B393EA308F471E3773ADB7A649ED50B67F6F`; precheck PASS, backup PASS (893606 bytes; SHA-256 `5742EBD431A237A6DFA14DE93FE5B90A1E4E208D1610FD7B9A6EA818CD983A27`; `pg_restore` válido), COMMIT e postcheck PASS. Não foi reaplicada.

## Arquivos no snapshot seletivo

Foram staged 21 caminhos explícitos: correção autenticada do status S.5C.5D, testes de status e privilégios, migration S.5C.5F e seu pacote de precheck/postcheck/rollback/manifesto, executor, relatórios S.5C.5D/5F/5G/5H e apenas os registros S.5C.5G/5H do roadmap. A instrumentação sanitizada S.5C.5B permanece no código publicado anterior.

- `ETAPA_10_09S_5C_5D_CORRECAO_STORAGE_GOOGLE_CONTATOS.md`
- `ETAPA_10_09S_5C_5F_APLICAR_PRIVILEGIOS_GOOGLE.ps1`
- `ETAPA_10_09S_5C_5F_CORRECAO_PRIVILEGIOS_GOOGLE_CONTATOS.md`
- `ETAPA_10_09S_5C_5G_APLICACAO_PRIVILEGIOS_GOOGLE_CONTATOS.md`
- `ETAPA_10_09S_5C_5H_PUBLICACAO_GOOGLE_CONTATOS.md`
- `ROADMAP_COMERCIAL.md` (somente registros 5G e 5H)
- `lib/contacts/google-integration.server.ts`
- `supabase/migrations/202612090001_contacts_google_service_role_grants.sql`
- `preparacao-migrations/contacts-s5c5f/manifest-sha256.txt`
- `preparacao-migrations/contacts-s5c5f/postcheck.sql`
- `preparacao-migrations/contacts-s5c5f/precheck_readonly.sql`
- `preparacao-migrations/contacts-s5c5f/rollback_202612090001_contacts_google_service_role_grants.sql`
- `preparacao-migrations/contacts-s5c5f/rollback_postcheck.sql`
- `tests/contacts-agenda-regression.test.mjs`
- `tests/contacts-google-status-diagnostics.test.mjs`
- `tests/contacts-google-privilege-migration.test.mjs`
- `tests/contacts-google-service-security.test.mjs`
- `tests/contacts-google-privileges-bootstrap.sql`
- `tests/contacts-google-privileges-before.sql`
- `tests/contacts-google-privileges-postgres17.ps1`
- `tests/contacts-google-privileges-validation.sql`

Gmail, WhatsApp, Trello, componentes compartilhados, backups, registros privados e as demais alterações locais do roadmap ficaram fora do staging. A migration staged mantém o hash aplicado.

## Validação

- Snapshot exato do índice: `node --test tests/*.test.mjs` encontrou 369 testes, 364 aprovados e 5 falhas de preparação: arquivos de rollback/precheck/postcheck/rascunho histórico ausentes do snapshot e um teste que executa `git show HEAD`. Nenhuma falha indicou regressão de runtime Google.
- Validação complementar: com metadado Git e cópias temporárias dos auxiliares históricos ausentes somente no diretório isolado, sem adicioná-los ao índice, suíte 373/373 aprovada. Os quatro arquivos auxiliares foram o rollback antigo `supabase/migrations/rollback_202611300002_contacts_module.sql`, `ETAPA_10_09S_4A_PRECHECK.sql`, `ETAPA_10_09S_4A_POSTCHECK.sql` e `preparacao-migrations/archived-drafts/people-s3-v1/202611300001_google_people_contacts.sql`.
- TypeScript (`tsc --noEmit`): aprovado no snapshot.
- Build de produção: aprovado no snapshot em `D:` com Next.js 16.3.1/Turbopack, 56 páginas estáticas e rotas dinâmicas geradas. Usou somente URL/chaves públicas fictícias (`127.0.0.1`, chave publicável/anon de placeholder e `localhost`); `.env.local` não foi copiado e não houve acesso ao Supabase. A primeira tentativa em `C:` foi rejeitada pelo Turbopack por junction de `node_modules` entre unidades; o snapshot na mesma unidade resolveu a limitação.
- ESLint direcionado: aprovado com o config local `eslint.config.mjs` e a regra `@typescript-eslint/no-explicit-any` desativada somente para esta execução. Sem essa exceção, o arquivo amplo preexistente `google-integration.server.ts` apresentou 37 usos de `any`. O config não foi incluído no commit.
- `git diff --cached --check`: aprovado após remover espaços finais dos relatórios staged.
- Verificações estáticas indicam ausência de dependências de runtime ausentes: o build completo do snapshot concluiu. Nenhum backup, arquivo `.env` ou segredo foi incluído.
- Sem repetir PostgreSQL, diagnóstico de produção, migration, OAuth, People API ou sincronização.

## Segurança e validação de produção

O status segue usando o cliente da sessão autenticada, com filtros de empresa/usuário/conta e projeções explícitas. Isso não verifica a identidade efetiva da credencial privilegiada usada por OAuth/sync. Nenhum fallback privilegiado foi adicionado ao endpoint; nenhuma permissão/RLS foi alterada nesta publicação.

Commit seletivo: `36c44162e0373f4f9859c1c63a685fc4d13520bd` (`fix(contacts): publica status e permissoes google`), em `master` e `origin/master`. Deployment Vercel `dpl_84Ze96Yw7e383rYQ2BnfxF6sw19W` ficou Production `READY`, associado ao mesmo SHA e branch. Alias oficial: `https://nexo-crm-comercial.vercel.app`.

Verificação sem sessão e sem credenciais: `/login` HTTP 200; `/contatos` HTTP 307; `/api/contatos/google/status` HTTP 307. O redirecionamento confirma a proteção das rotas; não substitui a consulta autenticada do status nem produz confirmação sobre o `42501` depois da aplicação da migration.

O usuário deverá consultar autenticado `https://nexo-crm-comercial.vercel.app/api/contatos/google/status`. Compartilhar apenas HTTP e campos booleanos/estado; omitir e-mail e outros dados pessoais. `HTTP 200`, `activationReady: true`, `configurationReady: true`, `connected: false` e `account: null` significa habilitada aguardando autorização, sem conta conectada; não é erro.

Não será criado endpoint público de diagnóstico. Não executar OAuth, People API, importação ou sincronização nesta etapa. A confirmação operacional do cliente privilegiado e a homologação Google permanecem pendentes da S.5C.6.

## Parecer

**Publicação concluída; GO para homologação autenticada controlada.** Ainda não há evidência da resposta autenticada após esta publicação, nem validação operacional da identidade da credencial privilegiada. A integração Google permanece **não homologada** até essa confirmação e os testes reais autorizados da etapa S.5C.6.
