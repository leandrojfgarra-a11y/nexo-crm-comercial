# ETAPA 10.09S.5C.5G — aplicação dos privilégios Google Contatos

**Data:** 10/12/2026
**Resultado:** aplicação manual pelo usuário confirmada. Esta documentação consolida o registro; a migration não foi reaplicada nesta etapa.

## Evidência consultada

Registro: `D:\BACKUP-NEXO-CRM\Etapa10.09S.5C.5F\run_20261210_012418_950Z\application-record.txt`.

- Projeto Supabase: `qyqzkqgmutoajoxdxzlw`; PostgreSQL 17.11; TLS `verify-full`.
- Migration: `202612090001_contacts_google_service_role_grants.sql`.
- SHA-256 aplicado: `93519FE196D3DF5B55A470237275B393EA308F471E3773ADB7A649ED50B67F6F`.
- Precheck PASS: 10/12/2026 01:24:18 UTC.
- Backup PASS: 10/12/2026 01:25:01 UTC; 893606 bytes; SHA-256 `5742EBD431A237A6DFA14DE93FE5B90A1E4E208D1610FD7B9A6EA818CD983A27`; `pg_restore` list/read válido.
- Migration executada com exit code 0 e COMMIT confirmado às 01:27:14 UTC.
- Postcheck PASS às 01:29:28 UTC.

## Privilégios confirmados após aplicação

O postcheck registrou owner `postgres`, RLS habilitada e não forçada nas dez relações consultadas. `service_role` tem `SELECT` em `crm_contact_categories`; CRUD em `crm_contacts`, `crm_contact_methods` e `google_contacts_accounts`; `SELECT/INSERT/UPDATE` em mappings, fila, estados, runs e conflitos. Não tem privilégio direto em `google_contacts_rate_limits`. As policies, owners, RLS e grants de RPC não foram modificados; não houve OAuth ou sync.

O backup e o registro permanecem no diretório de produção citado acima; nenhum deles foi copiado para o repositório. Nenhuma senha ou segredo foi registrada neste relatório.

## Parecer

**Aplicação S.5C.5G concluída**, baseada na confirmação do executor e registro consultado. A identidade efetiva da chave de serviço utilizada no runtime Vercel ainda precisa ser distinguida da validação PostgreSQL de `service_role`; a consulta autenticada do status valida somente o cliente da sessão. Não declarar Google Contatos totalmente homologado até a verificação segura dessa identidade e os testes da etapa S.5C.6.
