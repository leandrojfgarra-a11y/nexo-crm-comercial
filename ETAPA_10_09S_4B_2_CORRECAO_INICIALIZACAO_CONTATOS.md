# Etapa 10.09S.4B.2 — Correção da inicialização multiempresa de Contatos

**Resultado:** correção local concluída e homologada em PostgreSQL 17.11 isolado. A migration continua sem aplicação em produção. Aguarda autorização administrativa para a nova execução manual.

## Complemento — aplicação manual confirmada (02/12/2026)

O administrador confirmou que a migration corrigida foi aplicada manualmente ao projeto `qyqzkqgmutoajoxdxzlw`, SHA-256 `581A82D42624BA4DB072A19CE67BD8E8484CE696BD847B479FA9FCEF88D77216`. Resultado informado: PRECHECK PASS, backup validado, `INSERT 0 14`, COMMIT, exit code 0 e POSTCHECK PASS. As categorias foram criadas para as empresas elegíveis no estado existente no momento da aplicação; a empresa sem owner/admin elegível não bloqueou a transação. Contagens comerciais preservadas e seller gate permaneceu `false`.

Backup informado: `D:\BACKUP-NEXO-CRM\Etapa10.09S.4B\contacts_before_202611300002_20261202_044707Z.dump` (755138 bytes; SHA-256 `B86A4BCE5FBD2F70EFAD073016CB5D45DF7FEDC050D604762461C1516197B75D`). Registro baseado na confirmação administrativa; não houve consulta nem reaplicação. **Não reaplicar a migration.**

## Causa

O bloqueio vinha de duas regras desalinhadas. O precheck exigia que toda empresa tivesse algum membro ativo, incluindo empresas sem usuários e empresas inativas. O seed, por sua vez, selecionava a primeira membership ativa sem restringir a owner/admin nem confirmar que o usuário tinha a identidade administrativa reconhecida pelo CRM. A empresa Garra Automação Comercial, ativa e sem memberships, interrompia o precheck mesmo sem possuir registros comerciais além de produtos.

O diagnóstico de produção informado pelo administrador terminou com `ROLLBACK`, sem alterações. Esta execução não acessou o Supabase e não rodou SQL remoto.

## Solução

- O seed da migration considera somente empresas ativas com membership ativa de papel `owner` ou `admin` e `auth.users.raw_app_meta_data.crm_admin = true`.
- Havendo candidatos múltiplos, prioriza `owner`; dentro do papel, escolhe pelo UUID crescente para produzir resultado determinístico. Vendedores, memberships inativas, claims não administrativos e empresas de outra tenant não entram no seed.
- Empresas sem responsável elegível são ignoradas e não bloqueiam a transação. O `ON CONFLICT (company_id, normalized_name) DO NOTHING` impede duplicação e não altera categoria existente.
- Foi criada a RPC `public.ensure_crm_contact_categories()`. Ela recebe nenhum identificador de usuário ou empresa: deriva ambos da sessão Supabase, confirma `is_crm_admin()`, empresa ativa, membership ativa owner/admin do usuário autenticado e claim administrativa. Insere as sete categorias com proteção da constraint única e pode ser repetida ou executada concorrentemente.
- A página `/contatos` e a rota de categorias chamam a RPC antes de ler as categorias. Assim, uma empresa inicialmente sem responsável recebe categorias quando um administrador autorizado passar a acessar o módulo.
- Grants limitam a execução a `authenticated`; `public` e `anon` não recebem acesso. A função é `SECURITY DEFINER` com `search_path=pg_catalog,public,auth`.
- O rollback remove a nova RPC antes das tabelas de Contatos.

O postcheck exige as sete categorias para cada empresa que esteja ativa e possua owner/admin ativo com claim administrativa no momento do postcheck. Empresas não elegíveis são permitidas. O precheck agora lista empresa, estado, membros ativos, owners/admins elegíveis e o resultado do seed, sem falhar pela falta de responsável.

## Arquivos alterados

- `supabase/migrations/202611300002_contacts_module.sql`
- `supabase/migrations/rollback_202611300002_contacts_module.sql`
- `ETAPA_10_09S_4A_PRECHECK.sql`
- `ETAPA_10_09S_4A_POSTCHECK.sql`
- `ETAPA_10_09S_4A_APLICAR_MIGRATION.ps1`
- `app/contatos/page.tsx`
- `app/api/contacts/categories/route.ts`
- `tests/contacts-category-initialization.test.mjs`
- `tests/contacts-category-seed-postgres.ps1`
- `ROADMAP_COMERCIAL.md`

O teste PowerShell cria um cluster PostgreSQL descartável em localhost, restaura somente o schema do backup local já utilizado na S.4A, executa migrations-base e usa fixtures inventadas. O cluster é encerrado e o diretório temporário removido ao final. Não reutiliza, modifica ou encerra o serviço PostgreSQL preexistente.

## Homologação direcionada em PostgreSQL

PostgreSQL 17.11 isolado, em `127.0.0.1:55443`, banco `contacts_category_lab`. Foram usados oito tenants e identidades fictícios antes da migration. Resultado:

- Empresas ativa com owner e ativa somente com admin: 7 categorias cada.
- Empresa sem membros, seller-only, empresa inativa, membership inativa e membership administrativa cujo Auth claim não é administrativo: 0 categorias cada e sem bloqueio.
- Empresa com dois owners e um admin: 7 categorias, vinculadas ao owner de UUID determinístico; a prioridade owner prevaleceu sobre admin.
- A migration e o precheck/postcheck passaram. O precheck enumerou elegíveis e não elegíveis. O postcheck manteve o gate seller em `false`.
- Empresa inicialmente sem membro recebeu admin posteriormente. A primeira chamada criou seis categorias porque uma categoria personalizada preexistente de mesmo nome foi preservada; a repetição criou zero, sem duplicar nem sobrescrever essa categoria.
- Seller não conseguiu inicializar. Um administrador de outra empresa não conseguiu criar categorias na empresa sem membership. A execução por `anon` não está concedida.
- Duas sessões autenticadas concorrentes inicializaram a mesma empresa; a constraint e o `ON CONFLICT` produziram exatamente sete categorias sem duplicidades.
- O rollback retirou as estruturas de Contatos/RPC e preservou `crm_companies` e `customers`. A migration foi aplicada novamente no mesmo clone e o postcheck passou.

Não foram repetidos os benchmarks de 10.000 contatos, pois essa correção não altera consultas nem índices. Nenhuma operação alterou dados comerciais; todos os registros da homologação eram artificiais e o cluster descartável foi removido.

## Testes de aplicação

- `node --test tests/*.test.mjs`: **378 aprovados, 0 falhas**.
- `tsc --noEmit`: passou, código de saída 0.
- `npm run build`: passou; Next.js 16.3.1/Turbopack gerou o build de produção e o worker Gmail.
- `git diff --check`: passou. Foram emitidos apenas avisos Git de conversão LF/CRLF em arquivos locais.
- Parser do Windows PowerShell 5.1: executor sem erros de sintaxe; BOM UTF-8 preservado.
- A validação local incluiu isolamento de tenant e privilégio da RPC. Não houve migração em produção, acesso Gmail, Google OAuth/People API ou alteração do gate seller.

## SHA-256 validados

| Arquivo | SHA-256 |
|---|---|
| Migration definitiva | `581A82D42624BA4DB072A19CE67BD8E8484CE696BD847B479FA9FCEF88D77216` |
| Rollback | `F1EE5F3A502C5D477B22691CBD3B87445F8D1D5476265D1FEF079F18434E6A77` |
| Precheck | `714CA9599CDAF863C8EC6894BC260A650BEBD1A4C1AC012DEADF171F282BCDDB` |
| Postcheck | `4A1C673BCDEF8F46DDF7851F6E893D894B4EB5511EE3EE2C9248008AEE364671` |
| Executor PowerShell | `233B68CC7177493E1A643660624B5349441BD93752CA10D232A849E850A2B7C1` |

O executor foi atualizado para os hashes atuais e permaneceu em UTF-8 com BOM para Windows PowerShell 5.1. A conexão configurada mantém TLS `verify-full` e o caminho do certificado com caractere acentuado construído de modo compatível. Os checks e executor passaram somente na validação local; não foram usados para conectar à produção.

## Resultado esperado para o diagnóstico informado

Se a elegibilidade não mudar antes da aplicação, o resultado ilustrativo no projeto `qyqzkqgmutoajoxdxzlw` será:

- Base de testes: 7 categorias.
- Empresa Teste: 7 categorias.
- Garra Automação Comercial: 0 categorias até que possua membership ativa owner/admin autorizada.
- Total: 14 categorias iniciais.

Esses nomes, IDs e quantidades não estão codificados. Seed e postcheck consultam o estado vigente no momento de cada execução.

## Comando para execução manual futura

Após autorização administrativa específica para aplicar a migration, e somente então, executar em PowerShell:

```powershell
& 'D:\CRM-COMERCIAL\ETAPA_10_09S_4A_APLICAR_MIGRATION.ps1'
```

O executor verifica os hashes, pede a referência exata do projeto, faz precheck read-only, captura baseline de contagens, exige backup validado e uma confirmação final antes da migration. Não executá-lo sem a nova autorização. Não aplicar `202611300001_google_people_contacts.sql` nem outras migrations pendentes.

## Segurança e limites

- Nenhuma consulta, alteração ou conexão ao Supabase de produção nesta etapa.
- Nenhuma empresa, usuário, membership, permissão ou registro comercial foi alterado.
- Nenhuma credencial, escopo OAuth, Google Cloud, Gmail, sincronização Google ou configuração Vercel foi modificada.
- A migration segue transacional e não habilita sincronização de contatos.
- A execução manual continuará sujeita a backup e checks; se membership/claim mudar entre precheck e postcheck, o postcheck refletirá o estado atual e poderá exigir inspeção antes de qualquer repetição.

## Recomendação

**GO condicionado** para uma nova aplicação manual, após autorização administrativa específica e confirmação do backup, dos hashes registrados e do destino Supabase pelo operador. O projeto não foi conectado nesta etapa. Aguardar autorização do administrador antes de executar o comando acima.
