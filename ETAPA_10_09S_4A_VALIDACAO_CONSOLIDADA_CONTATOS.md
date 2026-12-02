# ETAPA 10.09S.4A — Validação consolidada do módulo Contatos

**Resultado:** validação técnica local concluída em PostgreSQL isolado. Nenhuma conexão, SQL, migration, leitura ou gravação foi feita em produção. A migration não está autorizada para aplicação nesta etapa.

## Ambiente e escopo

- Cluster PostgreSQL **17.11** independente, iniciado somente em `127.0.0.1:55439`, na pasta temporária `.nexo-s3-4a-pg-lab` do workspace. Não foi usado Docker nem instalado outro projeto Supabase. O serviço PostgreSQL instalado não foi utilizado nem alterado.
- Base preparada com **schema-only** do backup local `nexo_crm_20261124_153153.dump`; nenhuma linha do backup foi restaurada. SHA-256 conferido: `7A0233F25052A66A12E317D2B83C1F7E032E507F6F8EB08C9CECB266BCF8B321`.
- Foram aplicadas no clone as migrations-base conhecidas até `202611270001_customers_people_rls_initplan.sql`; em seguida, todos os dados de teste foram fictícios e isolados em transações ou removidos após os testes.
- `202611300001_google_people_contacts.sql` não está em `supabase/migrations/`. O arquivo histórico permanece em `preparacao-migrations/archived-drafts/people-s3-v1/` com README que proíbe sua aplicação.
- A migration S.4A validada criou 14 tabelas próprias do módulo, índices e relações de suporte; não alterou linhas das tabelas comerciais. Acrescenta quatro índices compostos/únicos às tabelas existentes para FKs tenant-safe.

## Correções feitas durante a validação

1. A execução real encontrou uma vírgula final inválida na lista de constraints de `crm_contact_import_rows`. A vírgula foi removida antes da aplicação aprovada no clone.
2. O primeiro rollback real falhou porque tentava remover `guard_crm_contact_owner_fields()` enquanto o trigger ainda dependia dela. O rollback agora remove `crm_contacts_owner_fields_immutable` antes da função; rollback e reaplicação passaram.
3. Revisando o caso exigido de resposta perdida em `people:createContact`, encontrei uma repetição possível: a fila procurava `clientData`, mas poderia emitir novo POST quando o marcador ainda não estivesse visível; o reprocessamento manual também apagava o código de ambiguidade. O fluxo agora adota o recurso quando encontra o marcador e mantém a operação em reconciliação/revisão quando não encontra, sem novo POST cego. O reprocessamento preserva esse estado. Foi incluído teste de regressão. Nenhuma chamada à People API real foi feita.
4. A suíte completa tinha uma expectativa de navegação anterior à inclusão da rota `/contatos`. O teste foi atualizado para exigir Contatos logo após Clientes em Relacionamento.

## Migration, transação e rollback

SHA-256 calculados após as correções:

- `supabase/migrations/202611300002_contacts_module.sql`: `E2E4EBF8612F3ED7CBFA40A75035BD760F0730FEE2D6111FF7D83CE9A568A414`.
- `supabase/migrations/rollback_202611300002_contacts_module.sql`: `34838C21F93993C08ED8C3247E70DD59DB60E08AA6D4677A7C633D3A7F2699AE`.

Resultados reais no PostgreSQL isolado:

- Migration executada com sucesso. Um teste adicional com duas empresas fictícias criadas antes da aplicação confirmou as sete categorias iniciais independentes por empresa (14 no total).
- Tentativa de reaplicação foi recusada por objeto já existente, como esperado para esta migration não idempotente; a transação preservou as sete tabelas de contatos e o RPC. Não se deve reaplicar sem verificar o estado.
- Uma cópia temporária da migration recebeu uma falha deliberada antes do `COMMIT`. A execução falhou e reverteu inclusive os índices adicionados às tabelas-base: atomicidade confirmada. A migration original foi reaplicada depois.
- Rollback corrigido removeu as estruturas do módulo e manteve `people`, `customers`, `is_crm_admin()` e as relações comerciais. A migration foi reaplicada e o postcheck passou.
- O rollback é destrutivo depois que a agenda tiver dados: apaga contatos, canais, categorias, vínculos da agenda, autorizações/mapeamentos, fila, conflitos, import ledger e histórico. Não apaga clientes, leads, contadores, oportunidades ou histórico comercial. Depois de entrar em uso, preferir desativação funcional pelo gate, sem executar rollback.

## Segurança e operações exercitadas

O script [contacts-postgres-validation.sql](tests/contacts-postgres-validation.sql) executou em transação com duas empresas e quatro identidades fictícias (dois administradores da primeira empresa, vendedor e administrador da segunda). Foram aprovados:

- RLS de contato privado, compartilhado dentro da empresa e invisível entre empresas/usuários; o vendedor não acessa contatos nem pode chamar a RPC administrativa.
- Derivação da empresa por membership, mesmo com claims manipuláveis; tentativa de alterar `company_id`/`created_by` é rejeitada.
- Rejeição de vínculo comercial de outra empresa; telefones são normalizados; e-mail, categoria, etiquetas, favorito e vínculo de cliente persistem.
- `delete_crm_contact(...,'crm_only')` remove a agenda, mas deixa cliente e pessoa comercial intactos.
- Token OAuth não é selecionável por `authenticated`; acesso anônimo a tabela e RPC é negado. As RPCs `SECURITY DEFINER` inspecionadas usam `search_path` fixo `pg_catalog, public, auth` e grants explícitos.
- Importação do RPC cria um registro privado; reenvio com mesmo `run_id/row/hash` retorna replay sem duplicar; hash diferente para a mesma chave é rejeitado.
- Teste concorrente com duas sessões PostgreSQL e chamada simultânea ao mesmo RPC confirmou o lock advisory: primeiro resultado não replay, segundo replay, exatamente um contato e uma linha ledger.

O comportamento de cadastro/edição foi exercitado pelas RPCs na validação; a suíte automatizada cobre as actions e o fluxo de formulários. As tabelas CRM de cliente, lead e contador existentes foram preservadas. O teste real verificou o vínculo de cliente e rejeitou vínculo de cliente de outra empresa.

## Sincronização Google e importação/exportação

- **Simulado/automatizado:** paginação inicial, cursores incrementais, cursor expirado, tombstones, normalização, ETags/conflitos, deduplicação como sugestão, erros/quota/backoff, escopos independentes, desconexão sem revogação Google, importação por arquivo e exportação segura são cobertos pelos testes do módulo.
- **Resposta de criação perdida:** teste de regressão confirma a decisão `adopt_remote` se o marcador aparece e `hold_for_review` se permanece ausente; código do worker e reprocessamento preservam esse resultado ambíguo.
- **Não executado:** nenhuma chamada Google, refresh token, alteração remota ou contato real. Criação/atualização/exclusão Google não foram simuladas em PostgreSQL end-to-end; essas rotas têm testes de unidade/inspeção e dependem de respostas People API simuladas no código.
- O `import_crm_contact_row` foi exercitado realmente no PostgreSQL, incluindo replay e concorrência. Parser de XLS/XLSX/CSV/VCF, proteção de fórmula, limites de 5 MB/2.000 registros, exportação por escopo e bloqueio de chamada Google são cobertos por testes automatizados; não foram consultadas APIs de produção.
- A conexão Gmail não foi alterada ou desconectada. `CONTACTS_GOOGLE_SYNC_ENABLED` não foi ativado.

## Desempenho sintético

O script [contacts-postgres-performance.sql](tests/contacts-postgres-performance.sql) inseriu dados fictícios progressivamente, analisou as tabelas e executou `EXPLAIN (ANALYZE, BUFFERS)`; toda a carga foi revertida:

| Volume | Consulta medida | Tempo PostgreSQL | Observação |
|---:|---|---:|---|
| 100 | página ordenada de 25 | 0,072 ms | seq scan + top-N sort |
| 1.000 | página de 25 com offset 975 | 0,270 ms | seq scan + sort |
| 5.000 | pesquisa `ILIKE '%Contact 04%'` e count | 1,820 ms | seq scan; encontrou 1.000 registros |
| 10.000 | página ordenada de 100 | 2,131 ms | seq scan + top-N sort |
| 10.000 | igualdade de e-mail normalizado | 0,014 ms | índice `crm_contact_methods_search_idx` |

São medições locais de execução PostgreSQL, não latência HTTP, Supabase ou produção. Não criei índices adicionais: os planos e tempos não justificaram alteração.

## Testes e checks

- Suíte integral `node --test tests/*.test.mjs`: **372 aprovados, 0 falhas**.
- Testes direcionados Gmail/Contatos/People/import-export: **56 aprovados, 0 falhas**.
- PostgreSQL isolado: migration, seed por empresa, RLS, RPC, idempotência, concorrência, falha transacional, reaplicação recusada, rollback e reaplicação final passaram.
- `tsc --noEmit`: passou.
- `npm run build`: passou em Next.js 16.3.1/Turbopack; worker Gmail gerado. Rotas `/contatos`, import/export e APIs Gmail/Contatos constaram no build.
- `git diff --check`: passou; Git apresentou somente avisos LF/CRLF em arquivos locais.
- O gate de vendedores não foi modificado. O teste automatizado manteve a rota `/contatos` fora do allow-list de vendedores.

## Arquivos desta validação

- Migration e rollback de Contatos corrigidos.
- `lib/contacts/google-integration.server.ts` e `lib/contacts/google-people.mjs`: reconciliação segura de criação Google ambígua.
- `tests/contacts-google-sync.test.mjs` e `tests/app-shell-sidebar.test.mjs`: regressões.
- `tests/contacts-postgres-validation.sql`, `tests/contacts-postgres-concurrency.sql`, `tests/contacts-postgres-performance.sql`: testes reais no clone descartável.
- `ETAPA_10_09S_4A_PRECHECK.sql`, `ETAPA_10_09S_4A_POSTCHECK.sql` e `ETAPA_10_09S_4A_APLICAR_MIGRATION.ps1`: preparo de verificação e aplicação futura; o runner **não foi executado**.
- `ROADMAP_COMERCIAL.md` e este relatório.

## Aplicação futura: backup, preflight, aplicação e recuperação

1. Obter aprovação administrativa específica para a migration, separada desta homologação. Antes de conectar, conferir o projeto Supabase esperado `qyqzkqgmutoajoxdxzlw` na tela administrativa e obter backup/PITR concluído, com horário e status confirmados. Manter backup na plataforma, sem baixar linhas privadas para a máquina local.
2. Conferir migration e arquivos de pre/postcheck por SHA-256 contra este relatório; confirmar que o rascunho 001 continua arquivado, as tabelas `crm_contacts`/`google_contacts_accounts` não existem e que o estado/schema remoto atende aos pré-requisitos.
3. O script PowerShell preparado requer digitar a referência exata do projeto e a confirmação textual explícita; limpa e restaura variáveis `PG*`, conecta via Session Pooler TLS `verify-full` com CA existente, aplica lock/statement timeout e deixa `psql -W` pedir a senha sem registrá-la. O script executa precheck read-only, migration com `BEGIN/COMMIT` e postcheck read-only numa sessão `ON_ERROR_STOP`.
4. Se a sessão falhar após o `COMMIT`, **não repetir** nem aplicar rollback automaticamente. Consultar primeiro o estado pelos pre/postchecks e backups. A migration bloqueia uma segunda aplicação por objetos existentes.
5. Para recuperar sem perder dados, manter as tabelas e desligar funcionalmente os endpoints pelo gate/configuração, preservando o restante do CRM. O rollback destrutivo exige backup/restauração e aprovação futura própria.

Hashes dos checks locais preparados:

- Precheck: `7C2D930FD15407526C59FDDC10EF9B6EC9B33FADA804C45276571D242FB7C80F`.
- Postcheck: `B9A776A4E93878F71EB29D8CF489E9DE137CE8589A0A1F3C792F9705FE6D96A9`.

Os pre/postchecks e o runner foram validados com o clone local. Não foram executados contra Supabase. Pendências operacionais: confirmação do backup, autorização própria de aplicação e validação da configuração/consentimento Google em etapa futura. Sem mudanças em Google Cloud, OAuth, credenciais, banco remoto, vendedores ou gate.

## Recomendação

**GO condicionado para a aplicação futura da migration**, após backup confirmado, revisão dos hashes, aprovação administrativa específica e precheck remoto bem-sucedido. A recomendação não autoriza a execução nesta etapa e não substitui a validação pós-migration no banco alvo. A sincronização Google deve continuar desligada até homologação de configuração e fluxos autorizada separadamente.

**Estado de encerramento S.4A:** concluída localmente; aguardando autorização do administrador para qualquer aplicação em produção. S.4B não iniciada.
