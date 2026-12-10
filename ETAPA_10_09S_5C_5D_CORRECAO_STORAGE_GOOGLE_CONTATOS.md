# ETAPA 10.09S.5C.5D — Correção do acesso ao armazenamento Google Contatos

**Data:** 09/12/2026
**Escopo:** leitura autenticada do endpoint de status; sem alteração de banco/configuração nem execução de OAuth/People API.
**Parecer:** **NO-GO para publicação consolidada da integração Google** até resolver e validar separadamente o acesso privilegiado dos fluxos OAuth/sync. A correção local restrita ao status está implementada e validada estaticamente.

## Diagnóstico de referência

Na publicação diagnóstica S.5C.5B, logs correlacionados à rota `/api/contatos/google/status` confirmaram: `storage_probe`, tabela `google_contacts_accounts`, SQLSTATE `42501`, resposta HTTP 503; flag ativa, configuração disponível, cliente e resolução autenticada de empresa concluídos. O erro acontece antes de consultar se há conta conectada. Esta etapa não repetiu a consulta de produção.

## Correção implementada

`getContactsGoogleStatus` agora usa o cliente Supabase da sessão autenticada para todas as leituras de status. A resolução de usuário e empresa ocorre antes das consultas. Com flag desabilitada, continua retornando antes de acessar as tabelas Google. Com flag ativa:

1. Faz probe autenticado somente em `google_contacts_accounts.id`.
2. Consulta uma conta ativa com colunas explicitadas (`id`, empresa, usuário conectado, e-mail da conta, status, scopes e data de autorização), filtrada por `company_id`, `connected_by` e `is_active`.
3. Se nenhuma conta visível ao usuário dono for retornada, apresenta aguardando autorização; RLS limita a leitura a `connected_by=auth.uid()` e à empresa do contexto.
4. Se houver conta, lê mappings, fila, conflitos, estados e histórico com o mesmo cliente autenticado, filtros de empresa e `google_account_id`, e colunas explicitadas. Contagens usam `HEAD`/`COUNT` em `id` sem baixar linhas desnecessárias.
5. Qualquer erro de consulta continua produzindo falha de armazenamento; não há fallback para service role nem conversão de erro em “sem registros”.

O endpoint de status não seleciona `access_token_encrypted`, `refresh_token_encrypted` nem outras colunas de credenciais. As operações privilegiadas continuam separadas em `getContactsGoogleContext` e `createContactsServiceClient`.

## Grants e RLS verificados por leitura estática

A migration existente `202611300002_contacts_module.sql` revoga os grants gerais de `authenticated` nas tabelas Google e concede leitura somente de colunas específicas. As consultas do status usam colunas cobertas pelos grants existentes:

- `google_contacts_accounts`: `id`, `company_id`, `connected_by`, `google_email`, `status`, `is_active`, `granted_scopes`, `authorized_at`.
- `google_contact_mappings`: `id` e `contact_id` para filtros.
- `google_contact_sync_queue`: `id` e `status`.
- `google_contact_conflicts`: `id`, `contact_id`, `changed_fields`, `local_version`, `created_at`.
- `google_contact_sync_states`: `source`, `status`, timestamps do último sync.
- `google_contact_sync_runs`: `id`, operação, origem, status, contagens, código sanitizado e timestamps.

Policies RLS existentes ligam conta e tabelas relacionadas ao tenant autenticado; conta exige `connected_by=auth.uid()`. Queue restringe também `created_by=auth.uid()`, e sync runs `actor_id=auth.uid()`. O fluxo de enqueue observado grava `created_by` com o usuário do contexto. Assim, contagens e listas não consultam dados de outra empresa/usuário; invisibilidade por RLS não é convertida em histórico comprovadamente inexistente porque a resposta só descreve a conta daquele usuário autenticado e uma falha de query aborta o status.

Não foi feita execução autenticada contra PostgreSQL/PostgREST. A confirmação das permissões efetivas na instância de produção depende de publicar e fazer uma única consulta de status, ainda não autorizada.

## Verificação direcionada de OAuth e sincronização

Os fluxos de conexão OAuth, callback, renovação de token, importação/sync, mappings, fila, conflitos e histórico continuam usando `createContactsServiceClient` por meio de `getContactsGoogleContext`. Essa função ainda faz probe de `google_contacts_accounts` usando a chave privilegiada configurada e lê colunas/token para executar as operações de servidor. A evidência de produção `42501` demonstra que o cliente atual não tem permissão efetiva para o probe nessa relação.

Portanto, a mesma negação pode impedir o início da autorização, callback e outras operações que entram nesse contexto antes de concluir a operação. As colunas de escrita da conta/mappings/fila/estados também não têm grants diretos ao papel `authenticated`; não podem ser acessadas migrando esses fluxos para o cliente da sessão sem uma arquitetura adicional. O erro de SELECT não prova por si só qual escrita falharia, mas impede considerar tais fluxos funcionais.

**Correção adicional mínima para aprovação separada:** verificar, fora deste escopo, qual papel a chave server-side atual efetivamente representa e se conserva as permissões de serviço esperadas. Corrigir apenas a configuração/identidade efetiva se comprovadamente divergente, sem conceder privilégios amplos a `authenticated`, sem contornar RLS e sem reutilizar chave pública. Se a chave já tiver identidade e permissões corretas, coletar diagnóstico read-only dos privilégios efetivos antes de propor alteração de banco. Nenhuma credencial foi lida, substituída ou solicitada; nenhum grant/RLS foi alterado.

## Arquivos modificados

- `lib/contacts/google-integration.server.ts` — leitura de status pelo cliente autenticado, colunas explícitas e contagem sem materializar rows.
- `tests/contacts-google-status-diagnostics.test.mjs` — regressões de sessão, grants/RLS declarados e exclusão do cliente privilegiado/`select('*')` no status.
- `tests/contacts-agenda-regression.test.mjs` — verifica que status desabilitado evita as tabelas e status ativo não usa service client.
- `ETAPA_10_09S_5C_5D_CORRECAO_STORAGE_GOOGLE_CONTATOS.md` — este relatório.
- `ROADMAP_COMERCIAL.md` — registro da etapa.

Instrumentação sanitizada S.5C.5B preservada para a confirmação de produção futura.

## Validação executada

- Testes direcionados de Contatos/Google: **42/42 aprovados** durante a implementação.
- Suíte automatizada completa: **406/406 aprovados**.
- TypeScript (`tsc --noEmit`): aprovado.
- Build de produção Next.js 16.3.1/Turbopack: aprovado, 60 rotas/páginas geradas. O processo neutralizou variáveis listadas em arquivos `.env*` e usou somente URL/chave Supabase públicas fictícias; nenhum valor foi exibido ou escrito.
- ESLint dos três arquivos de runtime/teste alterados: aprovado ao desativar somente `@typescript-eslint/no-explicit-any`, já presente em usos legados do arquivo amplo de integração. Sem essa exceção, o arquivo contém muitos erros preexistentes de `any`; a primeira execução também apontou `prefer-const` introduzido nesta mudança, corrigido antes da validação final.
- `git diff --check`: concluído após relatório/roadmap, sem erros de whitespace; Git apenas avisou sobre conversão LF/CRLF no próximo toque.
- Sem testes PostgreSQL novos: não foi necessária alteração de schema; testes de banco das etapas anteriores não foram repetidos. Sem navegador/homologação visual nova.

## Limitações e parecer

- A correção de status foi validada por testes de regressão estáticos e revisão contra os grants/policies versionados, mas ainda não por sessão autenticada/PostgREST real.
- OAuth/sync permanecem potencialmente bloqueados pela falha confirmada do cliente de serviço. Não ativar nem declarar integração Google plenamente corrigida até validar esse ponto.
- **NO-GO para publicação consolidada/ativação Google neste momento.** A mudança local de status está pronta para publicação seletiva após aprovação; a operação de conexão e sincronização exige diagnóstico/correção de configuração do cliente privilegiado em etapa separada.
- Nenhum SQL, migration, RLS, grant, variável, credencial, Google Cloud, OAuth, People API, Gmail, WhatsApp, Contatos local ou Trello foi alterado/executado. Sem commit, push ou deploy.
