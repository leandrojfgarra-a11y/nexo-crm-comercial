# Etapa 10.09S.5C.4F — RPC segura para edição de Contatos

**Data:** 08/12/2026
**Escopo:** correção transacional de edição, preservando os favoritos e os ajustes visuais aprovados na S.5C.4E.

## Causa e análise direcionada

A RPC original `public.save_crm_contact_bundle` é `SECURITY DEFINER`, mantém a assinatura chamada pela aplicação e está concedida a `authenticated`. Ela deriva empresa e usuário por `current_crm_company_id()` e `auth.uid()`, respectivamente, e faz validações de categoria, vínculo e métodos. A RLS existente limita leitura e alteração de contatos à empresa atual e ao proprietário ou a contatos compartilhados; as tabelas privadas Google têm RLS por usuário/conta e não concedem acesso direto amplo a `authenticated`.

Na edição, a aplicação consultava mapeamentos e filas por um service client antes da RPC. Isso exigia inicializar um serviço exclusivo do Google para decidir a segurança de uma operação local e a visibilidade de usuário não permitia provar que não havia histórico de outra conta autorizada. A RPC original também podia cancelar filas e suprimir/desvincular mapeamentos na edição local. Assim, uma falha ao confirmar o histórico era corretamente bloqueante, mas impedia editar contatos sem Google; a consulta externa e a gravação ainda não formavam uma única transação.

O SQLSTATE `42501` associado à mensagem vista em produção **não foi confirmado nos logs**. Os logs somente leitura disponíveis não permitiram recuperar o erro PostgreSQL/PostgREST original; portanto, não se afirma que RLS tenha sido a causa efetiva observada.

## Solução implementada

A migration substitui a RPC existente mantendo a assinatura e compatibilidade do cliente. Não foi criada RPC adicional. A autorização usa a sessão (`auth.uid()`), o contexto seguro já existente (`current_crm_company_id()`), a verificação administrativa existente e membership ativo `owner`/`admin` em empresa ativa. A operação bloqueia os registros de membership e empresa durante a autorização, deriva empresa/usuário no banco e não confia em identificadores de empresa, proprietário ou declarações de histórico do navegador.

Na edição, a função bloqueia a linha do contato no tenant, exige proprietário ou visibilidade compartilhada e consulta mapeamentos, filas e métodos Google sob um executor que consiga enxergar todo o histórico. Se as tabelas/SELECT ou a capacidade de contornar RLS do proprietário da função não puderem ser confirmados, retorna `P0C06` e falha fechada. Mapeamentos e filas associados são bloqueados em ordem estável; fila em processamento retorna `P0C02`. Edições locais prosseguem somente quando preferência, origem e estado são locais e não existem mapeamentos, itens de fila ou métodos gerenciados pelo Google. Histórico incompatível retorna erro controlado. A edição não cancela filas, altera mapeamentos, apaga histórico ou muda preferências para contornar a proteção.

Contatos com histórico são bloqueados para edição local. Na modalidade bidirecional, a edição exige conta autorizada atual e vínculo compatível; outras contas, `Other Contacts`, mapeamento desabilitado/suprimido ou estado inconsistente são recusados. Isso preserva dados e impede desvinculação silenciosa. A rotina de criação mantém o contrato e os campos já homologados; o caminho de criação não foi redesenhado.

O escopo `SECURITY DEFINER` é a função existente: `search_path` fixo (`pg_catalog, public, auth`), referências qualificadas, checagens explícitas de identidade/tenant/permissão, `EXECUTE` revogado de `PUBLIC`, `anon` e `service_role` e concedido somente a `authenticated`. Nenhum grant direto, RLS ou política das tabelas Google foi ampliado.

### Favoritos

A ação aprovada na S.5C.4E foi preservada. Ela altera somente `is_favorite` via cliente de sessão, filtrado pelo tenant e por contato não excluído. O grant de atualização da coluna e a política RLS de contato existente autorizam somente o administrador autenticado da empresa e o proprietário/contato compartilhado. Sem linha retornada, a ação não sinaliza sucesso. Os testes confirmaram que adicionar/remover favorito deixa os demais campos inalterados. Não foi necessária RPC de favorito nem grant novo.

## Arquivos desta etapa

- `supabase/migrations/202612080001_contacts_transactional_local_edit.sql` — substituição incremental da função; sem alteração da migration histórica aplicada.
- `preparacao-migrations/contacts-s5c4f/rollback_202612080001_contacts_transactional_local_edit.sql` — restaura apenas a função anterior e seus grants, sem apagar dados.
- `preparacao-migrations/contacts-s5c4f/precheck_readonly.sql`, `postcheck.sql`, `rollback_postcheck.sql` — verificações somente leitura/assertivas.
- `preparacao-migrations/contacts-s5c4f/manifest-sha256.txt` — hashes do pacote de migration e harness.
- `tests/contacts-s5c4f-postgres-bootstrap.sql`, `contacts-s5c4f-postgres-validation.sql`, `contacts-s5c4f-concurrency-setup.sql`, `contacts-s5c4f-concurrency-holder.sql`, `contacts-s5c4f-concurrency-claim.sql`, `contacts-s5c4f-postgres-local.ps1` — fixture fictício e executor descartável PostgreSQL.
- `app/contatos/actions.ts` — remoção do preflight externo Google da gravação; favorite action da etapa E preservada.
- `lib/contacts/diagnostics.mjs` — mensagens e classificação de códigos controlados da RPC.
- `tests/contacts-agenda-regression.test.mjs` — regressões de contrato da RPC e favoritos.
- `ROADMAP_COMERCIAL.md` e este relatório.

Não foram alterados outros módulos, estilos aprovados, a migration original ou arquivos de configuração externos. As alterações preexistentes fora deste escopo foram preservadas.

## Validação PostgreSQL local

Executado pelo harness `tests/contacts-s5c4f-postgres-local.ps1` em PostgreSQL 17.11, cluster descartável isolado em loopback/porta 55447, sem conexão à instância da porta 5432 e sem credenciais de produção. O cluster foi encerrado e removido após os testes.

Sob o papel efetivo de aplicação `authenticated` e claims de sessão fictícios, passaram: criação local; edição de notas, telefone, e-mail e categoria; alternância de favorito sem regravar os outros campos; bloqueio de contato privado por usuário não autorizado; bloqueio cross-tenant, de categoria e vínculo de outra empresa; membership inativo; falha segura quando uma tabela histórica fica indisponível; preservação de mapeamento e fila concluídos de outra conta autorizada; bloqueio de `Other Contacts`; bloqueio durante processamento; grants de favorito; edição concorrente com claim `SKIP LOCKED`; rollback não destrutivo, reaplicação e postcheck.

O harness usa fixture reduzido que reproduz as colunas, constraints, políticas e contratos relevantes das migrations aplicadas. Não é um clone completo de Supabase/PostgREST. Não houve OAuth, Google Cloud, People API, dados reais ou teste em produção.

## Validações finais

- Teste direcionado `node --test tests/contacts-agenda-regression.test.mjs`: **20/20 aprovados**.
- PostgreSQL 17 isolado: **aprovado**, conforme os casos descritos acima.
- Suíte automatizada completa `node --test "tests/*.test.mjs"`: **401/401 aprovados**; os 398 testes existentes foram preservados e três regressões foram acrescentadas.
- TypeScript `node node_modules/typescript/bin/tsc --noEmit`: **aprovado**.
- Build `npm.cmd run build`: **aprovado**, com compilação otimizada e 60 páginas geradas.
- ESLint direcionado: **0 erros e 1 aviso preexistente** de navegação interna por `window.location.assign()` em `components/contacts-workspace.tsx:307`.
- `git diff --check`: **aprovado**, sem erros; Git emitiu apenas avisos de normalização LF/CRLF para arquivos do workspace.
- Homologação visual em navegador nesta etapa: não executada; a interface aprovada na S.5C.4E foi preservada.

## Procedimento futuro e ordem segura

1. Antes de qualquer aplicação, executar `precheck_readonly.sql` no ambiente autorizado e revisar os resultados contra as premissas do relatório.
2. Aplicar a migration incremental `supabase/migrations/202612080001_contacts_transactional_local_edit.sql` em janela controlada e executar `postcheck.sql`. A migration não apaga nem transforma dados.
3. Publicar em seguida a versão da aplicação que remove o preflight Google e reconhece os códigos controlados. Não habilitar sincronização Google como parte desta etapa.
4. Se for necessário rollback após publicar o código novo, primeiro reverter o código para a versão S.5C.4E, que ainda possui preflight compatível; então executar o rollback e `rollback_postcheck.sql`. O rollback restaura a função anterior, mas não modifica contatos, categorias, vínculos, filas ou histórico.

O manifesto registra SHA-256 dos arquivos de migration, rollback, checks e harness para conferência antes de uma aplicação futura.

## Parecer

**GO técnico local para revisão e preparação futura. NO-GO para aplicação da migration agora**, conforme a autorização desta etapa. Não houve SQL em produção, alteração do Supabase, commit, push ou deploy. A aplicação depende de autorização separada. O SQLSTATE `42501` de produção continua sem confirmação por logs.
