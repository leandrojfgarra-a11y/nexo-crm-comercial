# Etapa 10.09S.5C.7D.1 — Preparação de migration e publicação Google Contatos

**Estado na etapa 7D.1:** preparação local concluída, sem conexão Supabase, consulta/SQL remoto, backup, migration ou publicação. Os eventos posteriores estão registrados nos complementos abaixo; a migration foi aplicada manualmente em produção na 7D.3, sem reaplicação.

## Regra comercial confirmada

A versão final, conforme a revisão de 7C, lê somente `people.connections.list` da agenda principal, restringida a `READ_SOURCE_TYPE_CONTACT`. Só entra no snapshot um contato com pelo menos um telefone válido (normalizado para 7–15 dígitos); números nacionais/internacionais e telefones múltiplos são preservados, assim como e-mails e os outros dados do contato elegível. Contato sem nome continua elegível se tiver telefone. Sem telefone ou com todos os números inválidos fica contabilizado e não é selecionável. `otherContacts` é rejeitado.

A confirmação, seleção, checkpoint e RPC de processamento repetem a regra no servidor. A sincronização `/api/contatos/google/sync` aceita exclusivamente `contacts`; o serviço também rejeita `other_contacts` e impede criar novo registro sem telefone válido. Para registros mapeados existentes, a ausência de telefone remoto não apaga telefones locais. O caminho integral antigo de prévia/confirm não possui chamadas e foi removido na 7C. Não há exclusão no Google nem no CRM por causa do filtro. Gmail e a autorização existente permanecem fora da migration.

## Revisão da migration final

- Arquivo: `supabase/migrations/20261211015259_contacts_google_import_jobs.sql`
- SHA-256 definitivo: `4E8C3CEF9B943C84260D98EF218BA17931AB2963B206181DDF995DCD68E1A985`
- Contém `BEGIN`/`COMMIT`; o executor verifica ambos e interrompe com `ON_ERROR_STOP` diante de falha.
- Dependências verificadas estaticamente: `auth.users`; `crm_companies`/`crm_company_members`; `crm_contacts`/`crm_contact_methods`; `google_contacts_accounts`, `google_contact_mappings` e `google_contact_sync_states` previamente criadas pela migration base Google Contatos; roles Supabase `anon`, `authenticated` e `service_role`; PostgreSQL 17.
- Cria somente `google_contact_import_sessions`, `google_contact_import_items`, três índices e nove RPCs `SECURITY DEFINER` com `search_path=''`. Não altera tabelas ou colunas comerciais, conta Google, tokens, OAuth, Gmail, políticas existentes, grants existentes, cursor/token global de sincronização ou registros de contato.
- RLS fica ativa nas duas tabelas novas; acesso direto é revogado para `anon`/`authenticated`, e tabela/RPCs são concedidas somente a `service_role`. As rotinas verificam empresa, ator, proprietário da conta e vínculo conta/empresa; FKs e unicidade de sessão/recurso reforçam isolamento e idempotência. Fonte é limitada a `contacts` e checkpoint SQL recusa contato sem telefone válido. Nenhuma policy RLS nova é necessária para a aplicação, pois usuários não têm acesso direto; o backend autenticado usa o cliente privilegiado.
- As alterações locais dos relatórios 7B/7C registram validação e rollback/reaplicação em PostgreSQL 17 descartável. O arquivo de rollback existe em `preparacao-migrations/contacts-google-import/rollback_20261211015259_contacts_google_import_jobs.sql`; ele não será aplicado em produção nesta etapa.
- Não há evidência local de aplicação anterior: o relatório 7C registra migration não aplicada, a migration continua em `supabase/migrations`, os objetos-alvo não aparecem no inventário local. Isso não prova por si só o estado remoto. O precheck remoto verifica ausência de ambas as tabelas, RPCs/índices-alvo e versão `20261211015259` no ledger, se disponível, e aborta se encontrar qualquer objeto ou versão existente.

### Artefatos de aplicação preparados

- `ETAPA_10_09S_5C_7D_PRECHECK.sql`: transação `READ ONLY`; valida PostgreSQL/banco, roles, dependências, colunas, baseline RLS/acesso Google Contacts e ausência de objetos/versão da migration. Não retorna linhas de negócio ou PII.
- `ETAPA_10_09S_5C_7D_POSTCHECK.sql`: transação `READ ONLY`; valida tabelas, índices, RLS, constraints tenant/conta/sessão, limite da origem, assinatura e `SECURITY DEFINER` das RPCs, privilégios `service_role` e negação para clientes. Confirma que objetos Google Contacts e Gmail preexistentes continuam presentes.
- `ETAPA_10_09S_5C_7D_APLICAR_IMPORTACAO_GOOGLE.ps1`: executor preparado para Windows PowerShell 5.1. Fixa o projeto `qyqzkqgmutoajoxdxzlw` e endpoint pooler registrado no executor homologado anterior, TLS `verify-full`, CA, PostgreSQL 17 e hash exato da migration. Solicita projeto e confirmação prévia para precheck/backup; a senha é solicitada pelo prompt protegido do cliente PostgreSQL e não é armazenada. Só após precheck faz backup custom-format de `public`, `auth` e `storage` em `D:\BACKUP-NEXO-CRM\Etapa10.09S.5C.7D`, valida inventário e leitura integral com `pg_restore`, calcula SHA-256 e grava evidência JSONL sanitizada. Uma segunda confirmação textual exata é exigida antes de executar a migration. Seguem postcheck e interrupção diante de erro; o script não tenta rollback automático.

O executor **não foi iniciado**. Na etapa autorizada, confirmar que o endpoint/CA e as ferramentas locais continuam corretos e que a pasta de backup existe antes de executar.

## Manifesto seletivo candidato

Itens runtime e migration a publicar, somente depois da migration aprovada:

- `app/api/contatos/google/import/confirm/route.ts`
- `app/api/contatos/google/import/preview/route.ts`
- `app/api/contatos/google/import/preview/page/route.ts`
- `app/api/contatos/google/import/sessions/route.ts`
- `app/api/contatos/google/import/sessions/history/route.ts`
- `app/api/contatos/google/import/sessions/[id]/route.ts`
- `app/api/contatos/google/import/sessions/[id]/process/route.ts`
- `app/api/contatos/google/import/sessions/[id]/selection/route.ts`
- `app/api/contatos/google/import/sessions/[id]/[action]/route.ts`
- `app/api/contatos/google/sync/route.ts`
- `components/contacts-google-import-manager.tsx`
- `components/contacts-google-sync.tsx`
- `components/contacts-workspace.module.css`
- `lib/contacts/google-import-jobs.server.ts`
- `lib/contacts/google-integration.server.ts`
- `lib/contacts/google-people.mjs`
- `supabase/migrations/20261211015259_contacts_google_import_jobs.sql`
- `preparacao-migrations/contacts-google-import/rollback_20261211015259_contacts_google_import_jobs.sql` (artefato operacional; não executar/publicar automaticamente como migration)

Testes/fixtures pertinentes para acompanhar o commit seletivo, sem serem deployables:

- `tests/contacts-google-import-jobs.test.mjs`
- `tests/contacts-google-sync.test.mjs`
- `tests/contacts-google-import-postgres17.ps1`
- `tests/contacts-google-import-postgres-bootstrap.sql`
- `tests/contacts-google-import-postgres-validation.sql`
- `tests/contacts-google-import-postgres-behavior.sql`
- `tests/contacts-google-import-postgres-concurrency.sql`
- `tests/contacts-google-import-memory.mjs`

Documentação relacionada: `ETAPA_10_09S_5C_7A_AUDITORIA_IMPORTACAO_GOOGLE_CONTATOS.md`, `ETAPA_10_09S_5C_7B_MOTOR_IMPORTACAO_GOOGLE_CONTATOS.md`, `ETAPA_10_09S_5C_7C_INTERFACE_IMPORTACAO_GOOGLE_CONTATOS.md`, este relatório e `ROADMAP_COMERCIAL.md`. Arquivos Gmail (`app/api/gmail/people/*`, `lib/gmail/people*`, `components/gmail-contacts-panel.tsx`), alterações pré-existentes de Gmail/UI e outros módulos não pertencem ao manifesto desta publicação. Preservar o index atual; não usar `git add .`/`-A`.

## Validação e limites

Não houve alteração de código da aplicação nesta etapa. Revalidação do workspace atual: `node --test` **441/441 PASS**, `tsc --noEmit` PASS, `npm.cmd run build` PASS (Next.js 16.3.1; 63 páginas estáticas; rotas da importação presentes), parser PowerShell PASS e `git diff --check` PASS, com apenas avisos de normalização LF/CRLF preexistentes. O primeiro acionamento de `npx` foi bloqueado pela Execution Policy do PowerShell; a chamada ao `tsc.cmd` local equivalente passou sem alterar a política.

Esses comandos foram executados no workspace compartilhado, que contém mudanças locais não relacionadas; não foi criado/staged um snapshot Git isolado. A validação 441/441 da 7C também está registrada no relatório dessa etapa. PostgreSQL 17 local havia passado volumes até 10.000, comportamento, concorrência, rollback e reaplicação; são resultados locais documentados em 7B/7C, sem benchmark repetido nesta etapa.

Esta etapa preparou apenas scripts/documentação. O workspace já continha alterações locais não relacionadas e muitos arquivos não versionados. Nenhum arquivo foi staged para evitar misturar o index existente. Assim, não existe commit ou SHA de snapshot Git isolado nesta etapa; o manifesto acima é a lista explícita a usar na preparação seletiva futura. A validação 441/441 da 7C é do snapshot de implementação testado naquele momento; não equivale à validação de um novo commit criado nesta etapa.

Validações desta preparação: hash da migration calculado; revisão estática das dependências/objetos/permissões e regra telefônica; parser PowerShell 5.1 do executor; whitespace dos artefatos novos; suíte, TypeScript, build e diff check. Não foi aberta conexão Supabase. A ausência definitiva da aplicação remota será demonstrada pelo precheck, durante a etapa autorizada.

## Sequência de homologação posterior

1. Com autorização específica, executar o precheck e backup protegidos; confirmar o postcheck.
2. Preparar e publicar seletivamente o manifesto 7B/7C após validar o snapshot exato; aguardar Vercel Production `READY` e confirmar alias oficial.
3. Confirmar que a conta Google conectada continua visível e abrir a prévia; conferir encontrados, elegíveis e ignorados.
4. Após autorização explícita para escrita real, selecionar cinco contatos elegíveis com telefone, validar nomes/telefones/e-mails e importar somente esses cinco.
5. Conferir integridade e ausência de duplicidades; exercitar progresso/retomada sem executar sync conflitante.
6. Somente após essa homologação, pedir autorização separada para o restante dos contatos elegíveis.

Não executar OAuth, importação ou sincronização real até lá.

## Comando preparado para a próxima etapa

Na pasta `D:\CRM-COMERCIAL`, após autorização explícita da etapa de aplicação, executar em PowerShell 5.1:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\ETAPA_10_09S_5C_7D_APLICAR_IMPORTACAO_GOOGLE.ps1
```

O executor para se projeto, hash, precheck, backup, confirmação ou postcheck não corresponderem ao esperado. Este relatório não autoriza sua execução agora.

## Complemento 7D.2B — precheck e cenários de histórico (11/12/2026)

O precheck agora consulta `supabase_migrations.schema_migrations` somente dentro de um `IF` externo que confirma `to_regclass(...) IS NOT NULL`. Sem schema/tabela de histórico, a verificação é ignorada; se a tabela existir, a versão `20261211015259` continua bloqueando reaplicação. O postcheck foi revisado e não consulta o ledger nem contém a condição problemática.

A verificação da permissão preexistente de usuário autenticado foi ajustada de privilégio de tabela para `has_column_privilege(...,'id','SELECT')`, coerente com a migration base, que concede leitura de colunas explícitas. A verificação de leitura do `service_role` permanece no nível da tabela. Isso preserva a checagem de baseline sem exigir um grant de tabela inteira que o modelo de colunas não concede.

O precheck mantém detecção independente de aplicação anterior/parcial: ambas as tabelas-alvo, as nove rotinas por nome e todos os três índices são verificados mesmo sem ledger. A validação local confirma ainda os bloqueios por tabela, rotina e índice individual.

Foi adicionado `tests/contacts-google-import-precheck-postcheck.ps1`, que inicia PostgreSQL 17 descartável em localhost, usa o bootstrap sintético Google Contatos, aplica a migration apenas no cluster temporário para exercitar o postcheck e remove o diretório TEMP ao terminar. A fixture cria `supabase_migrations.schema_migrations` somente nesse banco local para cobrir os casos de tabela presente; nenhum schema/tabela foi criado em produção.

Resultados pontuais:

- Histórico ausente: **PASS**, precheck permite prosseguir.
- Histórico presente sem versão desta migration: **PASS**, precheck permite prosseguir.
- Versão registrada no histórico: **PASS**, precheck bloqueia com `Migration already registered`.
- Tabela-alvo parcial: **PASS**, precheck bloqueia.
- Rotina-alvo parcial: **PASS**, precheck bloqueia.
- Índice-alvo parcial: **PASS**, precheck bloqueia.
- Objetos completos da migration sem linha de histórico: **PASS**, precheck bloqueia reexecução.
- Postcheck completo sobre os objetos/grants/RLS da migration no fixture: **PASS**.
- Runner encerrou e limpou o cluster temporário; nenhum Docker, Supabase remoto ou dado real foi usado.

O primeiro teste isolado revelou que a fixture não reproduzia leitura por coluna no modelo real; ela foi corrigida para conceder os grants de baseline esperados. A rodada final acima passou integralmente. O executor PowerShell, a migration e seu SHA-256 não foram alterados nesta correção.

## Complemento 7D.3 — migration aplicada em produção e publicação

Aplicação manual em produção informada e confirmada pelo usuário no projeto `qyqzkqgmutoajoxdxzlw`; migration `20261211015259_contacts_google_import_jobs.sql`, SHA-256 `4E8C3CEF9B943C84260D98EF218BA17931AB2963B206181DDF995DCD68E1A985`. PostgreSQL 17.11, TLS verify-full, PRECHECK PASS, backup custom-format de 894.802 bytes validado (`pg_restore`) com SHA-256 `4D86DB8C66F87354C3499804B4C7BFFB40BB5250701B83FD94D9B2A3F6794687`, duas tabelas, três índices, nove funções, COMMIT e POSTCHECK PASS. RLS está ativa nas tabelas novas; `service_role` tem leitura autorizada e `authenticated` não tem leitura/escrita direta. Não reaplicar.

Backup informado: `D:\BACKUP-NEXO-CRM\Etapa10.09S.5C.7D\google_contacts_import_before_20261211_153827Z.dump`. Evidência sanitizada: `D:\BACKUP-NEXO-CRM\Etapa10.09S.5C.7D\google_contacts_import_20261211_153401Z.evidence.jsonl`.

A publicação 7D.3 seleciona somente o manifesto Google Contatos 7B/7C/7D. A referência da produção anterior à publicação é `dpl_37LYnBXKEaK7isc49826njowQXj2`, commit `72e83e3d2a4eff3dea346d5e8dae6d055ecdc12d`, estado READY. Resultado do commit seletivo, deployment e testes exatos será registrado no relatório `ETAPA_10_09S_5C_7D_3_PUBLICACAO_IMPORTACAO_GOOGLE_CONTATOS.md`.
