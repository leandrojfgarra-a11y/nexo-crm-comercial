# Etapa 10.09S.5C.4G — aplicação controlada da RPC segura de Contatos

**Data da aplicação:** 09/12/2026
**Projeto:** `NEXO-CRM-COMERCIAL` (`qyqzkqgmutoajoxdxzlw`)
**Migration:** `202612080001_contacts_transactional_local_edit.sql`

## Resultado efetivo

A aplicação manual foi confirmada pelo registro do executor em `D:\BACKUP-NEXO-CRM\Etapa10.09S.5C.4G\run_20261209_020538_488Z\application-record.txt`.

- PostgreSQL **17.11**; conexão ao projeto indicado via TLS `verify-full`.
- Migration SHA-256: `863C55AF82A595FA8225DEC10728C7DF998888744722A4671D355251EDD637D2`, igual ao artefato versionável.
- Precheck: **PASS**; assinatura preservada; proprietário `postgres`; `SECURITY DEFINER`; `search_path=pg_catalog, public, auth`; EXECUTE para `authenticated`, negado a `anon` e `service_role`; owner com SELECT e capacidade de bypass RLS para as tabelas históricas. Grants diretos de histórico e policies mantidos.
- Backup custom-format validado antes da confirmação final: `D:\BACKUP-NEXO-CRM\Etapa10.09S.5C.4G\run_20261209_020538_488Z\nexo_crm_pre_contacts_rpc_20261209_020538_488Z.dump`; **889380 bytes**; SHA-256 `395890C5BB5D9724A16D0E9EB81B83C2CAAC3BA523A6FA7917B8B8E5199B628C`; inventário e leitura integral com `pg_restore` aprovados. Sidecars `.toc.txt` e `.sha256` acompanham o dump. Nenhum backup anterior foi substituído.
- Confirmação literal do projeto/migration ocorreu no executor. Aplicação executada uma vez: `BEGIN`, `CREATE FUNCTION`, `REVOKE`, `GRANT`, `COMMIT`; exit code 0.
- Postcheck: **PASS**; assinatura, SECURITY DEFINER, search_path, grants, histórico, policies e RLS aprovados.
- Baseline anterior e posterior idêntico. Valores agregados: 3 empresas, 854 clientes, 61 leads, 26 produtos, 4 oportunidades, 2 propostas, 0 contatos, 14 categorias, 0 telefones, e-mails, vínculos, favoritos, contas/mapeamentos/filas/estados/conflitos/execuções Google; gate comercial `false`. Manifestos de policies e grants comerciais/Google também coincidem. Nenhum dado pessoal foi incluído neste relatório.
- Conclusão do executor: **09/12/2026 02:08:49 UTC**. Integração Google e variáveis externas não foram modificadas; a flag de runtime não foi consultada.

## Compatibilidade, escopo e segurança

A RPC mantém a assinatura usada pela aplicação publicada `247c3e829c1510376c2bf82d4419fb7262aa0e51`. A migration aplicada substitui somente `save_crm_contact_bundle`; não reaplica nem altera `202611300002_contacts_module.sql`, não altera tabelas, policies ou grants diretos das tabelas privadas Google e não modifica registros comerciais. O código atualmente publicado preserva seu preflight legado; a edição local corrigida e os novos diagnósticos entram em vigor com a publicação consolidada S.5C.4H.

Não houve alteração em Google Cloud ou Vercel, ativação da integração, OAuth ou chamada à People API. Não houve rollback.

## Artefatos e rastreabilidade

- Migration aplicada: `supabase/migrations/202612080001_contacts_transactional_local_edit.sql` — SHA-256 acima.
- Rollback não destrutivo: `preparacao-migrations/contacts-s5c4f/rollback_202612080001_contacts_transactional_local_edit.sql` (não executado).
- Precheck: `preparacao-migrations/contacts-s5c4f/precheck_readonly.sql`.
- Postcheck: `preparacao-migrations/contacts-s5c4f/postcheck.sql`.
- Rollback postcheck: `preparacao-migrations/contacts-s5c4f/rollback_postcheck.sql`.
- Manifesto: `preparacao-migrations/contacts-s5c4f/manifest-sha256.txt`.
- Executor Windows PowerShell 5.1: `ETAPA_10_09S_5C_4G_APLICAR_RPC_CONTATOS.ps1`.

Os artefatos conferem no manifesto; migration não foi alterada após validação. Os 401 testes automatizados, os 20 testes direcionados e o PostgreSQL descartável da S.5C.4F não foram repetidos nesta etapa.

## Parecer

**GO para publicação consolidada da aplicação**, sujeito à validação seletiva da S.5C.4H. Migration aplicada com sucesso e sem alteração de baseline. A homologação funcional de edição/favoritos permanece para o usuário após a publicação.
