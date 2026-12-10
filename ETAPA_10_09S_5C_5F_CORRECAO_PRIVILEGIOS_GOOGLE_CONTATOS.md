# ETAPA 10.09S.5C.5F — correção definitiva dos privilégios Google Contatos

**Data:** 09/12/2026
**Escopo:** matriz de permissões, migration incremental local e preparação de aplicação. Nenhuma alteração foi executada em produção.
**Parecer:** **GO condicionado para futura aplicação controlada** somente se o precheck e backup do executor passarem. A identidade efetiva da chave configurada na Vercel ainda não foi confirmada; o precheck do banco não valida a credencial da aplicação.

## Diagnóstico de partida

O diagnóstico read-only S.5C.5E do projeto `qyqzkqgmutoajoxdxzlw`, PostgreSQL 17.11, confirmou que `service_role` existe, tem `BYPASSRLS` e `USAGE` em `public`, mas não tem `CREATE`. O papel não tinha `SELECT`, `INSERT`, `UPDATE` ou `DELETE` efetivos em nenhuma das sete tabelas Google; nenhuma coluna tinha `SELECT` efetivo. As RPCs `reserve_google_contacts_request(uuid,text)` e `claim_google_contacts_sync_queue(uuid,uuid,integer)` eram executáveis por `authenticated`, não por `service_role`. Os campos de token continuavam sem leitura para `anon` e `authenticated`.

A ausência de grants é a causa de banco comprovada do `42501` em `google_contacts_accounts`. O evento de produção demonstrou que o cliente usado naquela requisição não podia ler a relação. Ainda não demonstra se a chave server-side atual da Vercel é efetivamente mapeada para `service_role`; a verificação do papel SQL foi feita com credencial administrativa PostgreSQL.

## Matriz de operações e permissões

| Tabela | Operações do cliente privilegiado | Colunas usadas pelo fluxo | Concessão proposta a `service_role` | Justificativa |
|---|---|---|---|---|
| `google_contacts_accounts` | SELECT, INSERT, UPSERT/UPDATE, DELETE | Identidade/tenant (`id`, `company_id`, `connected_by`, subject/e-mail, estado, scopes); access/refresh tokens cifrados e expiração; timestamps | SELECT, INSERT, UPDATE, DELETE | OAuth/callback consulta conta anterior, desativa contas anteriores somente do usuário/empresa autenticados, grava tokens cifrados e scopes; renovação atualiza token/estado; desconexão apaga somente a conta da empresa e do proprietário atual. `select('*')` requer SELECT completo ao papel de servidor. |
| `google_contact_mappings` | SELECT, UPSERT/INSERT, UPDATE | IDs/tenant/conta/contato, source, resource, ETag, snapshot, última versão/observação, `sync_enabled`, `suppressed`, timestamps | SELECT, INSERT, UPDATE | Importação/sync reconciliam vínculos, fazem upsert e atualizam ETag/snapshot/estado de supressão. Nenhum DELETE é usado. |
| `google_contact_sync_queue` | SELECT, INSERT, UPDATE | IDs/tenant/conta/contato, operação, versão/idempotência, status/tentativas/erro, lease e timestamps | SELECT, INSERT, UPDATE | Enfileiramento, reprocessamento, transições da execução, reconciliação e finalização. Não há DELETE direto. Claim da fila usa RPC autenticada. |
| `google_contact_sync_states` | SELECT, UPSERT/INSERT, UPDATE | IDs/tenant/conta/source, sync token cifrado, status, snapshot ativo, lease, datas de sync | SELECT, INSERT, UPDATE | OAuth cria estados por source; sync adquire lease, lê/renova cursor e finaliza estado. Nenhum DELETE é usado. |
| `google_contact_sync_runs` | SELECT, INSERT, UPDATE | IDs/tenant/conta/ator, source/operação/status, contagens, código de erro sanitizado e timestamps | SELECT, INSERT, UPDATE | Registro de início, resultado, falha e histórico. Nenhum DELETE é usado. |
| `google_contact_conflicts` | SELECT, INSERT, UPDATE | IDs/tenant/conta/contato, campos em conflito, versão/ETag, estado e resolução | SELECT, INSERT, UPDATE | Criação/leitura/resolução de conflitos. O resolver usa `select('*')` interno; a resposta à UI é projetada e não contém credenciais. Nenhum DELETE é usado. |
| `google_contacts_rate_limits` | Nenhuma operação direta do cliente privilegiado | A RPC lê/escreve conta, empresa, bucket, próxima execução e timestamp | **Nenhuma concessão** | `reserve_google_contacts_request` é chamada por `context.session.rpc`; a função `SECURITY DEFINER` aplica o limite. O papel `service_role` não recebe EXECUTE nem DML nessa tabela. |
| `crm_contact_categories` | SELECT | `id`, filtrado por empresa, categoria padrão ativa | SELECT | A importação localiza a categoria padrão do tenant. Nenhuma escrita é necessária. |
| `crm_contacts` | SELECT, INSERT, UPDATE, DELETE condicional | Dados de perfil necessários à reconciliação, tenant/proprietário, categoria, visibilidade, versão, estado/preferência de sync, soft-delete | SELECT, INSERT, UPDATE, DELETE | Importação cria/atualiza contatos, reconcilia alterações e preserva contato local. DELETE só ocorre se uma remoção remota for confirmada e o contato já estiver `deleted_at IS NOT NULL`; é a limpeza de tombstone implementada. |
| `crm_contact_methods` | SELECT, INSERT, UPDATE, DELETE | Empresa/contato, tipo/valor normalizado, marca Google, principal, WhatsApp, rótulo e posição | SELECT, INSERT, UPDATE, DELETE | Importação/sync criam métodos, desmarcam propriedade Google ou substituem somente métodos Google-managed. Nenhum método manual é removido pelo filtro `is_google_managed=true`. |

As tabelas de importação, tags, links, oportunidades, clientes e demais módulos não são acessadas pelo cliente privilegiado deste fluxo e ficaram fora da migration. Não são concedidos privilégios por schema nem privilégios padrão.

### RPCs e acesso autenticado preservado

`reserve_google_contacts_request` e `claim_google_contacts_sync_queue` continuam executadas pelo cliente da sessão (`context.session.rpc`). A migration não altera EXECUTE, proprietário, `SECURITY DEFINER`, `search_path`, políticas RLS ou suas funções. O precheck exige `EXECUTE` de `authenticated` e ausência de EXECUTE de `service_role`; não concede permissão às demais RPCs.

## Segurança do cliente privilegiado e escopo tenant

`createContactsServiceClient()` está em módulo `server-only`, cria um cliente independente de `@supabase/supabase-js`, usa `SUPABASE_SECRET_KEY` ou a alternativa legada `SUPABASE_SERVICE_ROLE_KEY`, desabilita persistência/refresh de sessão e não recebe `Authorization`, cookie ou cliente Supabase da sessão nos headers. Portanto não herda o bearer autenticado. A leitura de status S.5C.5D continua no cliente autenticado e não foi migrada para service role.

Antes da criação do cliente privilegiado, `getContactsGoogleContext()` obtém o usuário com `auth.getUser()` e resolve membership ativo, empresa ativa e papel owner/admin por `resolveTenantContext()`, sem aceitar `company_id` do navegador. A consulta da conta filtra `company_id` e `connected_by`; operações subsequentes usam `context.tenant.companyId`, `context.tenant.userId` e `context.account.id`. O state OAuth associa usuário e empresa no começo e é conferido novamente no callback. IDs de conflito enviados pela rota são sempre combinados com tenant, conta e estado aberto antes de alterar dados.

Como `service_role` tem BYPASSRLS, essas verificações server-side são essenciais. A migration não muda RLS nem reduz a segurança dos contatos para `anon`/`authenticated`; não amplia acesso a tokens. A revisão foi de código e testes estáticos, não de uma execução HTTP autenticada da aplicação. A identidade efetiva da variável Vercel precisa ser confirmada após a aplicação por uma validação segura autorizada; nenhum segredo foi lido ou registrado.

Nenhum valor de conta ou token cifrado é incluído nas respostas de status, import preview, conflito ou sincronização. O endpoint de status continua usando allow-list de colunas sem token. Nenhum objeto de erro do banco ou valor secreto é registrado na instrumentação sanitizada existente.

## Migration e artefatos de aplicação futura

Nova migration cronológica: `supabase/migrations/202612090001_contacts_google_service_role_grants.sql`.

SHA-256 selado: `93519FE196D3DF5B55A470237275B393EA308F471E3773ADB7A649ED50B67F6F`.

Ela concede somente operações observadas e à role `service_role` nas nove relações que o código acessa. Não concede `DELETE` a mappings, fila, estados, runs ou conflitos; não dá acesso direto a rate limits; não inclui RPC `EXECUTE`, `GRANT ALL`, `PUBLIC`, `anon` ou `authenticated`; não toca RLS, policies, ownership, dados ou outras relações.

Pacote em `preparacao-migrations/contacts-s5c5f/` contém rollback transacional que revoga somente os grants da etapa, precheck PostgreSQL read-only, postcheck de grants/tokens/policies/RPCs, postcheck do rollback e manifesto SHA-256. O precheck recusa execução se algum grant relevante já existir e tornar a reversão ambígua; também para se houver acesso direto do serviço a rate limits, EXECUTE indevido, estado incompatível de token/RPC, RLS ou versão divergentes. O rollback não apaga dados nem objetos.

O executor Windows PowerShell 5.1 `ETAPA_10_09S_5C_5F_APLICAR_PRIVILEGIOS_GOOGLE.ps1` fixa projeto e conexão Session Pooler `aws-0-us-east-1.pooler.supabase.com:5432`, `sslmode=verify-full`, certificado confiável, senha por prompt `psql -W`, backup `pg_dump` custom-format em `D:\BACKUP-NEXO-CRM\Etapa10.09S.5C.5F`, validação por `pg_restore`, precheck, confirmação literal e postcheck. Ele interrompe em divergências e não executa rollback automaticamente. Não foi rodado contra produção nesta etapa.

Confirmação literal exigida:

```text
APLICAR 202612090001_contacts_google_service_role_grants.sql NO PROJETO qyqzkqgmutoajoxdxzlw
```

Comando futuro após autorização expressa:

```powershell
& '.\ETAPA_10_09S_5C_5F_APLICAR_PRIVILEGIOS_GOOGLE.ps1'
```

## Validação PostgreSQL 17 isolada

Executada em cluster descartável separado, porta local dinâmica vinculada somente a `127.0.0.1`, sem conexão ao PostgreSQL existente em 5432, Supabase, segredos, OAuth ou People API. O fixture usa nomes/valores fictícios e estrutura mínima das relações/roles/policies envolvidas.

- Baseline reproduziu ausência de SELECT em `google_contacts_accounts`; a operação falhou com **SQLSTATE 42501** antes da migration.
- Precheck read-only passou com grants ausentes e PostgreSQL **17.11**.
- Migration aplicou atomicamente no cluster; postcheck passou.
- Como `service_role` real do fixture, INSERT/SELECT/UPDATE/DELETE de conta e operações de leitura/escrita em mappings, fila, estados, runs, conflitos, contatos, métodos e categoria funcionaram. Os três campos de tokens receberam somente strings fictícias rotuladas como cifradas; não houve cifra ou token Google real.
- `reserve_google_contacts_request` e `claim_google_contacts_sync_queue` foram chamados com `SET ROLE authenticated` e funcionaram; `service_role` continuou sem EXECUTE e sem acesso direto à tabela de rate limit.
- Leituras de access/refresh/sync token por `authenticated` e `anon` foram recusadas com `42501`; os privilégios de token não foram concedidos a esses papéis.
- RLS permaneceu habilitada e o inventário de 12 policies do fixture foi preservado; owners mantiveram-se `postgres`.
- Rollback passou, removeu grants e preservou policies/objetos; migration reaplicou e postcheck/testes passaram novamente. O cluster e sua pasta temporária foram encerrados/removidos.

Limitações: o fixture representa a ACL de produção reportada, mas usa DDL mínimo, sem todas as FKs/triggers/migrations do sistema. Não prova execução de uma requisição Vercel, que a credencial atual do runtime assume `service_role`, nem isolamento multiempresa em cada operação por chamada real. O isolamento da aplicação foi revisado no código e coberto por teste estrutural direcionado; homologação autenticada continua futura. Nenhuma operação People API foi feita.

## Validação da aplicação

- Testes direcionados de segurança e migration: **4/4 aprovados**.
- Suíte automatizada completa: **410/410 aprovados**.
- TypeScript (`tsc --noEmit`): aprovado.
- Build de produção Next.js 16.3.1/Turbopack: aprovado; 60 rotas/páginas. `NEXT_PUBLIC_SUPABASE_URL`, chaves públicas e URL do site foram fictícias somente no processo. O `.env.local` não foi copiado nem exibido; nenhuma conexão com Supabase ocorreu.
- ESLint direcionado dos dois testes novos: aprovado sem erros.
- `git diff --check`: aprovado; a varredura adicional de whitespace dos novos artefatos também passou. Git emitiu apenas avisos de conversão LF/CRLF em arquivos modificados preexistentes.
- PostgreSQL: somente o fixture novo da S.5C.5F foi executado; nenhum teste de banco das etapas anteriores foi repetido. Sem navegador/homologação visual.

## Ordem segura futura

1. Revisar hashes/manifesto, estado `master` e staging; preservar toda alteração alheia.
2. Antes de publicação do runtime ou OAuth, executar o executor autorizado: backup íntegro, precheck read-only, confirmação literal, migration atômica e postcheck.
3. Confirmar por caminho server-side controlado que a chave Vercel realmente resolve para `service_role`, sem imprimir ou alterar segredo. A rota de status S.5D usa a sessão e não serve como prova.
4. Somente depois dessa confirmação, planejar publicação do código/instrumentação correspondente e homologar conexão/sync por autorização separada. Não importar/sincronizar contatos reais nesta etapa.

## Parecer

Arquivos da etapa: migration, executor PowerShell, rollback/precheck/postcheck/rollback-postcheck, manifesto, fixture e harness PostgreSQL, testes estruturais de segurança/privilégios, este relatório e roadmap.

**GO condicionado** para a futura aplicação da migration: diagnóstico de grants ausentes está confirmado e a migration passou em cluster PostgreSQL 17 isolado, inclusive rollback/reaplicação. A aplicação fica bloqueada se qualquer precheck/backup falhar. A confirmação do papel da credencial Vercel permanece pendente e será necessária antes de declarar a integração ativa ou testar OAuth/sync. Nenhuma migration de produção, SQL de produção, credencial, variável, Google Cloud, OAuth, People API, Gmail, WhatsApp, agenda local ou Trello foi alterado. Sem commit, push ou deploy.
