# Roadmap comercial

### Encerramento da Etapa 10.09S.4B e preparação 10.09S.5A — 02/12/2026

- **S.4B — aplicação da migration Contatos:** encerrada com base na confirmação do administrador para o projeto Supabase `qyqzkqgmutoajoxdxzlw`. Migration `202611300002_contacts_module.sql`, SHA-256 `581A82D42624BA4DB072A19CE67BD8E8484CE696BD847B479FA9FCEF88D77216`; PRECHECK PASS, backup validado, `INSERT 0 14`, COMMIT/exit code 0 e POSTCHECK PASS. Backup `D:\BACKUP-NEXO-CRM\Etapa10.09S.4B\contacts_before_202611300002_20261202_044707Z.dump`, 755138 bytes, SHA-256 `B86A4BCE5FBD2F70EFAD073016CB5D45DF7FEDC050D604762461C1516197B75D`. Nenhuma reaplicação feita. Seller gate permaneceu false; Google Contacts sync e autorização não foram alterados. Registro baseado na confirmação administrativa.
- **S.5A — configuração definitiva Google Contacts:** documentação concluída em `ETAPA_10_09S_5A_CONFIGURACAO_DEFINITIVA_GOOGLE_CONTATOS.md`; configuração manual Google Cloud/Vercel concluída pelo administrador conforme complemento S.5A.1. `CONTACTS_GOOGLE_SYNC_ENABLED` permanece desligado e ainda não houve redeploy.
- **Pendência OIDC resolvida na S.5A.1:** o pedido independente agora inclui `openid email` junto aos escopos People; não iniciar consentimento real até publicação autorizada do código corrigido. OAuth client e chave Gmail permanecem preservados; callbacks Gmail e Contatos são separados.
- **Modo Google:** manter External/Testing para ensaio restrito. Refresh tokens para escopos Contacts expiram após 7 dias em Testing; verificar exigências de consentimento/escopos sensíveis antes de abrir a usuários fora dos test users.
- **Publicação consolidada:** pendente. Na etapa autorizada, incluir módulo Contatos, integrações, migration já aplicada (sem reaplicá-la), inicialização multiempresa, correção Gmail RAR/7Z e ajustes do editor. Preservar limite agregado de anexos em 3 MiB. Não incluir o draft antigo `202611300001_google_people_contacts.sql`.

## Próximas etapas planejadas

### Encerramento da Etapa 10.09S.5A.1 — 02/12/2026

- Corrigido o OAuth independente de Contatos: autorização inclui `openid`, `email`, `https://www.googleapis.com/auth/contacts` e `https://www.googleapis.com/auth/contacts.other.readonly`. `contacts.other.readonly` é opcional; a identidade/escopo principal é validada e escopos abreviados e URLs canônicas são normalizados.
- Callback continua em `https://nexo-crm-comercial.vercel.app/api/contatos/google/callback`; autorização, troca de código, variável `GOOGLE_CONTACTS_REDIRECT_URI` e caminho implementado foram conferidos. Identidade ligada a `sub`, empresa e usuário; e-mail verificado não é identificador único.
- `CONTACTS_GOOGLE_SYNC_ENABLED` permanece desligado. Connect e callback são bloqueados antes de chamadas OAuth enquanto desabilitado. Escopos Gmail preservados e conexões/tokens permanecem independentes. Nenhuma alteração em Google Cloud, Vercel, Supabase ou produção.
- Homologação automatizada, TypeScript, build e `git diff --check`: resultados detalhados no relatório `ETAPA_10_09S_5A_1_CORRECAO_OAUTH_GOOGLE_CONTATOS.md`. **GO** para configuração manual concluída, com a flag desligada; **NO-GO** para consentimento real, ativação e publicação até autorização administrativa.
- Publicação consolidada futura permanece incluindo o módulo Contatos completo, sincronização Google, importação/exportação CSV/XLS/XLSX/VCF, integrações CRM/Gmail, inicialização multiempresa, migration já aplicada (sem reaplicação), correção RAR/7Z e ajustes visuais do editor Gmail.


- **10.09R — Otimização de desempenho da Central de E-mails.** Reduzir latência e chamadas repetidas da API Gmail, coordenar renovação OAuth e usar cache efêmero com isolamento por usuário, empresa e conta. **Status:** publicada no commit `87c8915e95d9a85bb53e94a6c2dc7610645b1208`; homologada na Etapa 10.09R.2: 2 operações mais rápidas, 10 normais, nenhum erro ou lentidão relatada. Resultado qualitativo informado pelo administrador, sem telemetria p50/p95.

As etapas abaixo estão registradas como pendências futuras. Nenhuma delas foi implementada como parte da Etapa 10.09Q.1.

- **10.09S — Agenda Contatos e integração Google People API.** Construir módulo independente em Relacionamento, com cadastro local, vínculos CRM e sincronização Google bidirecional. **Status:** implementação local read-only da S.3 preservada e pausada; a migration S.3 não foi aplicada. O escopo foi ampliado e replanejado na S.3A; aguarda aprovação da arquitetura, permissões e política de exclusão. Nenhum escopo de escrita foi solicitado e nenhum código do novo módulo foi implementado.
- **10.09S.3A — Planejamento da Agenda de Contatos.** Arquitetura do módulo independente, modelo de dados, UI, sincronização, conflitos, exclusões e integrações CRM. **Status:** planejamento concluído em `ETAPA_10_09S_3A_PLANEJAMENTO_AGENDA_CONTATOS.md`; aguarda aprovação antes da implementação. Callback, escopo `contacts` e Google Cloud não foram alterados.

- **10.10A — Salvamento de oportunidades e produtos adicionais.** Corrigir o salvamento de oportunidades e dos produtos adicionais. **Status:** planejada.
- **10.10B — Leads e cadastro de clientes.** Implementar exclusão segura de leads, consulta de CNPJ e nome do contato no cadastro de clientes. **Status:** planejada.
- **10.10C — Edição e composição de propostas.** Permitir edição de propostas salvas, seleção de serviços sem valores individuais, configuração do regime tributário e lançamento simplificado de instalação, mensalidade e taxas extras. **Status:** planejada.
- **10.10D — Apresentação comercial.** Modernizar a apresentação interna e o PDF comercial. **Status:** planejada.
- **10.10E — Publicação comercial.** Publicar e homologar as melhorias comerciais. **Status:** planejada.

### Atualização da Etapa 10.09S.3B — 30/11/2026

- **10.09S.3A — Arquitetura Agenda de Contatos:** aprovada para implementação local pelo administrador.
- **10.09S.3B — Módulo independente Contatos:** implementação local concluída para revisão; rota `/contatos`, navegação Relacionamento, lista pesquisável/paginada, formulário, categorias, ações locais, vínculos comerciais, políticas RLS e estruturas preparatórias de sincronização. Migration `202611300002_contacts_module.sql` e rollback estão preparados, sem aplicação no banco.
- **Segurança e escopo:** contatos começam privados; vendedores continuam fora do menu/rota; nenhuma permissão ou escopo OAuth mudou. Sincronização Google, importação e exportação estão desabilitadas e ficam para a Etapa 10.09S.3C ou etapas posteriores aprovadas.
- **Validação:** 80 testes Gmail/Contatos passaram, TypeScript e build de produção passaram. A migration não foi executada em PostgreSQL; validações de RLS e isolamento foram estáticas/simuladas e ainda requerem homologação no banco local antes de qualquer aplicação.
- **Migração anterior:** `202611300001_google_people_contacts.sql` permanece como artefato local não aplicado. Deve ser revisada/retirada do fluxo de aplicação antes da primeira execução ordenada das migrations, para não aplicar o rascunho S.3 por acidente.


### Atualização da Etapa 10.09S.3C — 01/12/2026

- **10.09S.3C — Sincronização bidirecional Google Contatos:** implementação local preparada para aprovação. OAuth independente, importação inicial com prévia/consentimento, sync completo/incremental, fila, ETags/conflitos, exclusão em três modos, métricas/histórico e controles do módulo Contatos estão no código. A Etapa 10.09S.3D não foi iniciada.
- **Ativação:** migration `202611300002_contacts_module.sql` e rollback continuam sem aplicação. O gate `CONTACTS_GOOGLE_SYNC_ENABLED` permanece desativado por padrão; rotas de leitura/importação/sync exigem ativação após homologar a migration. Nenhum contato real foi acessado e nenhuma configuração Google Cloud/OAuth foi alterada.
- **Segurança/escopos:** callback dedicado preparado em `/api/contatos/google/callback`, usando `contacts` e `contacts.other.readonly`; os escopos Gmail continuam intactos. A autorização Google não revoga Gmail. RLS/multiempresa foi revisado estaticamente; falta executar validação em PostgreSQL local.
- **Rascunho legado:** `202611300001_google_people_contacts.sql` e rollback foram preservados em `preparacao-migrations/archived-drafts/people-s3-v1/`, fora do diretório de migrations ordenadas. Não aplicar o rascunho.
- **Validação local:** 90/90 testes Gmail/Contatos simulados passaram; `tsc --noEmit` e `npm run build` passaram. Nenhuma migração, chamada Google real, commit, push ou deploy foi executado. Implementação aguarda aprovação administrativa e validação isolada do banco.


### Complemento da validação S.3C — 01/12/2026

- A validação final ampliada totalizou **92/92 testes** Gmail/Contatos simulados, TypeScript e build de produção aprovados. A anotação de 90/90 imediatamente acima é o resultado intermediário e foi substituída por este total final. A mesclagem revisada foi incluída na interface; homologação visual permanece pendente.

### Atualização da Etapa 10.09S.3D — 01/12/2026

- **10.09S.3D — Integração da Agenda com Gmail e relacionamento comercial:** implementação local concluída para revisão. O autocomplete Gmail passou a pesquisar contatos independentes visíveis ao usuário, com busca limitada no servidor, deduplicação por e-mail e origens; a agenda deixou de pré-carregar listas de clientes, leads e contadores.
- A agenda oferece seleção de e-mail/telefone por contato, com ações para abrir editor Gmail, ligar por `tel:`, WhatsApp e copiar. Autocomplete pesquisa nome, empresa/nome fantasia, responsável, e-mail e telefone no servidor, com limites e sem chamadas de People API. A ação de e-mail abre `/email` com destinatário preenchido para edição, sem envio; contatos comerciais possuem ação explícita “Salvar na agenda”, prévia editável, alerta de possíveis duplicidades e opção de vincular contato existente. Fichas mostram vínculos, abrem cadastros e permitem remover somente o vínculo.
- Ações da agenda usam cores locais para WhatsApp, e-mail, visualização, edição, exclusão e favoritos, com foco visível nos temas claro/escuro. Cópia de todos os canais disponíveis é oferecida ao selecionar o contato.
- Os vínculos e buscas continuam tenant-scoped e dependem das permissões administrativas/RLS existentes. A ação comercial é ocultada para vendedores; nenhum gate ou permissão foi expandido. `CONTACTS_GOOGLE_SYNC_ENABLED` não foi alterado e a sincronização Google permanece bloqueada.
- **Validação local:** 189/189 testes direcionados Gmail, Contatos e módulos comerciais afetados passaram; TypeScript, build de produção e `git diff --check` passaram. Não houve acesso ao banco, à People API, a contas Gmail/WhatsApp reais, nem execução de migrations. A homologação ponta a ponta com sessão e dados autorizados permanece pendente. Nenhum commit, push ou deploy foi feito.

### Atualização da Etapa 10.09S.3E — 01/12/2026

- **10.09S.3E — Importação e exportação da Agenda de Contatos:** implementação local concluída para revisão. Assistente com prévia, mapeamento manual, XLSX/XLS/CSV/VCF, duplicidades revisáveis, gravação em lotes idempotentes, modelos e exportação XLSX/CSV Google/VCF.
- **Banco:** migration `202611300002_contacts_module.sql` recebeu ledger/RPC para reenvio idempotente, com isolamento e RLS; rollback correspondente foi ampliado. Nenhuma migration foi executada. Importar/exportar permanece indisponível até a migration ser aplicada e homologada.
- **Segurança:** novos contatos privados por padrão; validação server-side, 5 MB/2.000 linhas, limite de descompactação XLSX, bloqueio de fórmulas, saída protegida contra formula injection, lotes de 50 e sem dados pessoais em logs. Marcar sincronização futura não faz chamadas Google e `CONTACTS_GOOGLE_SYNC_ENABLED` não foi alterado.
- **Status:** código e testes locais aprovados; pendentes validação em banco local após aplicação autorizada da migration e homologação administrativa. Sem commit, push ou deploy. Etapa 10.09S.4 não iniciada.

### Atualização da Etapa 10.09S.4A — 01/12/2026

- As referências de status anteriores sobre S.3A–S.3E foram supersedidas: o desenvolvimento funcional S.3A–S.3E está encerrado e a validação consolidada local da S.4A foi concluída.
- Migration `202611300002_contacts_module.sql` e rollback foram validados em PostgreSQL 17.11 isolado com backup schema-only e dados fictícios. A vírgula inválida da migration e a ordem de remoção do trigger no rollback foram corrigidas. SHA da migration: `E2E4EBF8612F3ED7CBFA40A75035BD760F0730FEE2D6111FF7D83CE9A568A414`; SHA do rollback: `34838C21F93993C08ED8C3247E70DD59DB60E08AA6D4677A7C633D3A7F2699AE`.
- Testes PostgreSQL locais cobriram RLS multiempresa/usuário, privacidade, RPCs, vínculos comerciais, import ledger idempotente e concorrência, falha transacional, reapplication refusal, rollback/reaplicação e volumes sintéticos até 10.000 registros. A aplicação de categorias foi confirmada com dois tenants fictícios.
- A suíte completa passou em **372/372**, TypeScript, build de produção e `git diff --check` passaram. A criação People API com resposta ambígua foi endurecida para impedir POST repetido sem marcador confirmado.
- **Recomendação:** GO condicionado para futura aplicação apenas após backup confirmado, verificação de hashes, autorização específica e precheck remoto aprovado. O script de aplicação e pre/postchecks estão preparados, validados somente no clone e não foram executados em produção. A sincronização Google permanece desligada; nenhuma chamada Google real ocorreu.
- Rollback depois da entrada de dados é destrutivo para a agenda e sincronização local; preferir desativação funcional sem perda. Etapa S.4B não iniciada.

### Atualização da Etapa 10.09T — 01/12/2026

- Correção local do envio Gmail aprovada para futura publicação: allowlist preserva formatos existentes e inclui RAR/7Z; validação de extensão ocorre no cliente e servidor e o MIME é definido pelo servidor. Código permanece local, sem commit/deploy.
- Teto combinado de anexos mantido em 3 MiB. Melhoria futura: avaliar envio seguro de anexos maiores, até cerca de 25 MB, após desenho de infraestrutura compatível com Vercel/Gmail e autorização específica.

### Atualização da Etapa 10.09S.4B — 01/12/2026

- Preparação final da migration `202611300002_contacts_module.sql` concluída; SHA-256 permanece `E2E4EBF8612F3ED7CBFA40A75035BD760F0730FEE2D6111FF7D83CE9A568A414`. Executor e pre/postchecks foram revisados e reforçados com backup obrigatório, contagens/gate antes/depois, RLS, privilégios, índices, constraints e categorias.
- Pasta `D:\BACKUP-NEXO-CRM\Etapa10.09S.4B` criada e vazia. Nenhuma conexão ou SQL de produção foi executado; backup será criado e verificado pelo executor somente após autorização final e antes da migration.
- Destino configurado para projeto `qyqzkqgmutoajoxdxzlw` com TLS verify-full; confirmação remota ao vivo permanece para o executor na aplicação manual. `CONTACTS_GOOGLE_SYNC_ENABLED` permanece desligado. Aguardando autorização final de aplicação; S.4B não aplicou migration.

### Atualização da Etapa 10.09S.4B.1 — 01/12/2026

- O executor de aplicação foi bloqueado pelo precheck porque existe pelo menos uma empresa sem membership ativa; a mensagem não identifica as empresas. O precheck aplica essa exigência a todas as empresas, inclusive inativas, enquanto o seed da migration inclui somente empresas com alguma membership ativa.
- Preparados diagnóstico SQL e executor PowerShell 5.1 somente leitura para listar por empresa status, memberships/roles ativas e contagens comerciais, sem identidades de usuários. Nenhuma conexão/consulta de produção foi realizada; aguarda execução manual autorizada e análise das empresas retornadas.
- Revisão futura possível: seed e postcheck alinhados a owner/admin ativos, seleção determinística e inicialização idempotente para empresa autorizada posteriormente. Migration permanece inalterada até receber o diagnóstico e aprovação da solução.

### Atualização da Etapa 10.09S.4B.2 — 02/12/2026

- **Causa confirmada:** o precheck anterior exigia membro ativo em toda empresa; o seed escolhia qualquer membership ativa, sem exigir owner/admin com identidade CRM administrativa autorizada. A empresa Garra Automação Comercial sem membros bloqueava a migration inteira.
- **Correção local:** o seed e o postcheck agora consideram somente empresas ativas com owner/admin ativo e `crm_admin=true` em `auth.users`, priorizam owner e desempataram pelo UUID. Empresas sem elegível, inactive ou com apenas seller ficam sem categorias iniciais e não bloqueiam outras.
- Foi adicionada a RPC `ensure_crm_contact_categories()`, invocada na página Contatos e no endpoint de categorias. A função deriva usuário/empresa da sessão, valida membership ativa owner/admin e claim administrativa, não recebe IDs de tenant, preserva conflitos/categorias existentes e usa `ON CONFLICT` para concorrência segura.
- **Homologação local PostgreSQL 17.11:** seed e checks, cenários owner/admin/sem membro/seller-only/empresa inativa/membership inativa/claim inválido/múltiplos owners e admins, inicialização posterior, preservação de categoria personalizada, idempotência, isolamento por tenant, negação a seller/anon, chamadas concorrentes em duas sessões, rollback e reaplicação passaram. Somente o cluster descartável local foi usado; nenhum acesso ou SQL de produção foi executado.
- **Validação automatizada:** 378/378 testes passaram; TypeScript, build de produção e `git diff --check` passaram. Gate seller permaneceu false no postcheck local. A migration antiga `202611300001_google_people_contacts.sql` não foi aplicada.
- Novos SHA-256: migration `581A82D42624BA4DB072A19CE67BD8E8484CE696BD847B479FA9FCEF88D77216`; rollback `F1EE5F3A502C5D477B22691CBD3B87445F8D1D5476265D1FEF079F18434E6A77`; precheck `714CA9599CDAF863C8EC6894BC260A650BEBD1A4C1AC012DEADF171F282BCDDB`; postcheck `4A1C673BCDEF8F46DDF7851F6E893D894B4EB5511EE3EE2C9248008AEE364671`; executor PowerShell `233B68CC7177493E1A643660624B5349441BD93752CA10D232A849E850A2B7C1` (UTF-8 BOM, TLS `verify-full`).
- **Resultado esperado na fotografia diagnóstica de produção:** 7 categorias para Base de testes, 7 para Empresa Teste e 0 para Garra Automação Comercial enquanto não tiver administrador/proprietário elegível (14 iniciais). Essa expectativa é ilustrativa; a consulta e seed são dinâmicos e o postcheck observa a elegibilidade efetiva no momento da execução.
- **Status:** aguardando autorização administrativa para nova execução manual do executor. Nenhuma alteração em produção, migration, usuário, empresa, permissão, OAuth, Gmail, Google Cloud ou gate seller foi feita nesta etapa.

### Etapa 10.09S.5A.1 — correção pontual OAuth Google Contatos (02/12/2026)

- Fluxo OAuth independente de Contatos agora solicita `openid`, `email`, `https://www.googleapis.com/auth/contacts` e `https://www.googleapis.com/auth/contacts.other.readonly`; a permissão de Outros contatos é opcional. Gmail permanece inalterado.
- Callback mantém state/cookie vinculado à sessão autenticada, empresa e usuário; valida `sub`, e-mail verificado e permissões obrigatórias; usa `sub` como identidade estável. Persistência, criptografia/refresh e conexões Gmail/Contatos permanecem separadas.
- Com `CONTACTS_GOOGLE_SYNC_ENABLED` desligado, não inicia consentimento, callback de troca de código nem People API. Callback definitivo: `https://nexo-crm-comercial.vercel.app/api/contatos/google/callback`; variável necessária `GOOGLE_CONTACTS_REDIRECT_URI` usa a mesma URL.
- Novo relatório com roteiro e registro da configuração manual Google Cloud/Vercel: `ETAPA_10_09S_5A_1_CORRECAO_OAUTH_GOOGLE_CONTATOS.md`. A correção local não alterou painéis externos; a configuração manual foi concluída pelo administrador conforme complemento abaixo. GO para a configuração concluída; NO-GO para consentimento real, ativação ou publicação até autorizações específicas.
- A publicação consolidada futura permanece com o escopo: Contatos completo e sincronização bidirecional; CSV/XLS/XLSX/VCF; integrações Clientes, Leads, Contadores e Gmail; inicialização multiempresa corrigida; migration já aplicada (não reaplicar); correção Gmail RAR/7Z e ajustes visuais do editor Gmail.

### Complemento S.5A.1 — configuração manual registrada (02/12/2026)

- O administrador confirmou por capturas a People API ativa, OAuth em External/Testing com usuário de teste, escopos de identidade/Contatos adicionados preservando Gmail e o callback de Contatos cadastrado ao lado dos callbacks Gmail.
- `GOOGLE_CONTACTS_REDIRECT_URI` foi adicionada em Production com a URI aprovada. A feature flag continua ausente/desligada. Nenhum secret foi exibido.
- O aviso de sucesso da Vercel foi dispensado sem redeploy. Não houve consentimento real, chamada People API, SQL, alteração Supabase ou migration. A configuração depende de uma futura publicação para alcançar o runtime.
- Atualizar parecer da etapa: GO para a configuração manual concluída; NO-GO para consentimento real, ativação e publicação até autorização específica. Ver registro detalhado em `ETAPA_10_09S_5A_1_CORRECAO_OAUTH_GOOGLE_CONTATOS.md`.

### Etapa 10.09S.5C.2 — correção funcional Contatos (02/12/2026)

- Causa confirmada nas consultas da agenda e das opções comerciais: projeção de `leads.company_name`/`leads.contact_name`, colunas inexistentes. Consultas alinhadas ao relacionamento existente `leads.person_id -> people`, com nomes de `people.trade_name`/`people.name`, tratamento da relação opcional e escopo por empresa.
- Erros de consulta e inicialização de categorias são classificados por códigos técnicos seguros; a interface não equipara falha genérica à ausência de migration. Indicadores booleanos OAuth permanecem apenas no endpoint de status autenticado e sob o gate administrativo do tenant.
- Agenda local segue disponível com `CONTACTS_GOOGLE_SYNC_ENABLED` desligada; novas gravações ficam `local_only`, mutações locais de registros com vínculo/operação Google são bloqueadas quando necessário para preservar estado, e não se iniciam OAuth ou chamadas People API.
- Validações locais finais: suíte completa 386/386; TypeScript aprovado; build de produção aprovado (60 páginas estáticas); `git diff --check` sem erros. ESLint: aviso preexistente de navegação interna em `components/contacts-workspace.tsx`; helper Google legado contém 37 erros `no-explicit-any`, confirmados também em `HEAD`, sem regressão nesta etapa.
- Relatório: `ETAPA_10_09S_5C_2_CORRECAO_FUNCIONAL_CONTATOS.md`. Migration aplicada permaneceu inalterada; nenhuma migration nova ou alteração externa. Nenhum commit, push ou deploy.
- Parecer **GO para publicação corretiva**. S.5C.2 encerrada; publicação executada na S.5C.3. Runtime publicado aguarda homologação manual da agenda local pelo administrador. OAuth real e ativação da sincronização permanecem bloqueados até a homologação e autorização própria.

### Etapa 10.09S.5C.3 — publicação corretiva Contatos (02/12/2026)

- Snapshot seletivo de 12 arquivos revisado e commitado: `57efe36d9b34d48ff231faa1888f912d5eee1bfe` (`fix(contacts): publish agenda query correction`). Incluiu apenas os nove arquivos de runtime S.5C.2, o teste de regressão e os relatórios/roadmap relacionados. `git diff --cached --check` passou. Alterações locais não relacionadas permaneceram fora do commit.
- Commit enviado para `origin/master`. Vercel Production deployment `dpl_FkMW6YjsmHA28Mv3BRLevHgnyny5`, estado **READY**; deployment URL `https://nexo-crm-comercial-65a3dtiw8-gestao-facil.vercel.app`; alias oficial `https://nexo-crm-comercial.vercel.app` confirmado.
- Sem alteração em Supabase, migrations, Google Cloud, variáveis de ambiente ou Gmail. Sincronização Google permanece desabilitada. Nenhuma chamada Google/OAuth foi executada.
- Registro e roteiro de homologação: `ETAPA_10_09S_5C_3_PUBLICACAO_CORRETIVA_CONTATOS.md`. Aguardar a homologação manual da agenda local no navegador. Não iniciar ativação Google antes da confirmação do administrador.

### Etapa 10.09S.5C.4A — correção funcional e visual de Contatos (02/12/2026)

- **Cadastro:** causa reproduzida — o seletor mostrava a primeira categoria sem gravar seu ID no estado do formulário; a RPC recebia UUID vazio (`22P02`) e a interface mascarava como erro genérico de consulta. Estado inicial agora acompanha a opção exibida, ação valida categoria e o diagnóstico separa identificador inválido. Cadastro novo local não inicializa service client Google; guardas de histórico continuam para edição.
- **Status Google:** contexto autenticado/tenant é resolvido antes do ramo desligado. Com `CONTACTS_GOOGLE_SYNC_ENABLED` desligada, informa estado e indicadores booleanos sem cliente de serviço ou consultas às tabelas de sincronização. Autorização administrativa permanece. O log consultável do deployment não tinha eventos runtime/5xx; não foi possível confirmar o erro específico observado em produção.
- **Interface:** ajustes locais em Contatos para formulários, detalhes/listagem, categorias, filtros, indicadores, estados vazios, paginação, importação/exportação e painel Google compacto nos temas claro/escuro. Nenhum estilo global alterado.
- **Validação local:** 10/10 regressões direcionadas e 391/391 testes completos; TypeScript e build aprovados; ESLint direcionado com zero erros e um aviso de navegação interna preexistente; `git diff --check` sem erros. PostgreSQL 17 descartável aprovou inserção/edição fictícias pela RPC extraída; não equivale a PostgREST/RLS em produção e o teste cross-tenant adicional não foi concluído.
- **Limites:** sem homologação visual em navegador autenticado, sem chamada Google/OAuth, sem alteração externa. Migration, Supabase, Vercel, Google Cloud, Gmail, Leads, clientes, produtos e vendedores não foram modificados. Alterações locais não relacionadas foram preservadas.
- **Parecer:** **NO-GO para publicação até revisão e homologação visual manual**. Relatório completo: `ETAPA_10_09S_5C_4A_CORRECAO_FUNCIONAL_VISUAL_CONTATOS.md`. Nenhum commit, push ou deploy.

### Etapa 10.09S.5C.4B — validação final de Contatos (03/12/2026)

- PostgreSQL 17.11 isolado no cluster descartável anterior, loopback/porta 55439, com schema reduzido e dados fictícios. Inserção/edição RPC base passou; atualização por tenant B, categoria B e vínculo a lead B foram rejeitados para contato da empresa A. Tentativa de outro usuário alterar contato privado da empresa A também foi rejeitada; o registro original permaneceu intacto em todas as tentativas. A instância da porta 5432 não foi acessada; Docker não foi utilizado. Cluster temporário encerrado.
- Revisão CSS/componentes direcionada encontrou regra mobile que ocultava o último checkbox da linha; regra removida e regressão adicionada. **Não houve navegador local acessível**, portanto não se declara homologação visual autenticada; revisar manualmente após publicar.
- Após a correção: testes direcionados 11/11, suíte completa 392/392, build com TypeScript aprovado, ESLint direcionado sem erros e `git diff --check` sem erros.
- **Parecer GO para publicação corretiva** conforme critério da etapa; a homologação visual autenticada permanece pendente para o administrador após publicação. Sincronização Google continua desabilitada. Nenhum commit, push, deploy, acesso à porta 5432 ou alteração externa ocorreu.
- Snapshot exato e limites estão em `ETAPA_10_09S_5C_4B_VALIDACAO_FINAL_CONTATOS.md`; inclui oito arquivos runtime, teste de regressão e os dois relatórios/roadmap listados. Aguardando autorização separada para publicar.

### Etapa 10.09S.5C.4C — publicação corretiva de Contatos (03/12/2026)

- Preparado e staged snapshot seletivo de 12 caminhos autorizados sobre `57efe36d9b34d48ff231faa1888f912d5eee1bfe`; hashes staged conferidos, `git diff --cached --check` aprovado, sem secrets, migrations ou arquivos de ambiente.
- Validação isolada: TypeScript passou; suíte teve 347/351 aprovados e quatro falhas por depender de rollback/arquivo de migration local não versionado que não podia integrar o snapshot autorizado; build compilou, mas falhou no prerender por ausência de variáveis públicas Supabase no ambiente isolado sem `.env.local`.
- Conforme o bloqueio definido, **não houve commit, push, deploy ou verificação HTTP de deployment**. Nenhuma alteração externa. Política RLS privada revisada estaticamente, não executada no fixture reduzido; homologação visual autenticada permanece para depois de eventual publicação.
- **NO-GO para publicação** até a validação ser reproduzível dentro do escopo autorizado, sem acrescentar arquivos vedados ou valores reais. Detalhes e roteiro estão em `ETAPA_10_09S_5C_4C_PUBLICACAO_CORRETIVA_FINAL_CONTATOS.md`.

### Complemento S.5C.4C.1 — publicação corretiva concluída (08/12/2026)

- Snapshot seletivo dos 12 arquivos autorizados validado: TypeScript passou; build de produção passou em Webpack com variáveis fictícias Supabase loopback e gerou 56 páginas. O modo Turbopack não aceitou a junction externa de `node_modules`; nenhum arquivo de ambiente real foi copiado ou usado.
- Suíte do snapshot exato: 347/351 passaram; quatro testes falharam por fixtures auxiliares ausentes. Suíte complementar com quatro cópias temporárias dessas fixtures: 355/355 passaram. Os SQLs não foram executados, e nenhum auxiliar foi commitado ou staged. `git diff --cached --check` passou.
- Commit `247c3e829c1510376c2bf82d4419fb7262aa0e51` (`fix(contacts): corrige cadastro local e padroniza interface`) enviado para `origin/master` em `leandrojfgarra-a11y/nexo-crm-comercial`.
- Vercel Production deployment `dpl_6EqndUmMRNa2d1SbzWkyxdkswLQP`: **READY**, commit conferido. Domínio oficial `https://nexo-crm-comercial.vercel.app` aponta para o novo deployment. `/login` respondeu 200; `/contatos`, `/api/contacts` e `/api/contatos/google/status` sem sessão redirecionaram para login (307).
- Não houve alterações em Supabase/migrations, Google Cloud ou variáveis Vercel; sem OAuth/People API. A sincronização Google permanece desligada. Não houve homologação visual autenticada; aguardar a verificação manual do administrador no navegador.
- O snapshot commitado contém apenas os 12 caminhos aprovados. O relatório S.5C.4C.1 atualizado e a complementação deste roadmap permanecem locais e fora do staging para preservar as alterações não staged preexistentes; staging final vazio.
- **GO publicado; aguardar homologação manual no navegador.** Relatório: `ETAPA_10_09S_5C_4C_PUBLICACAO_CORRETIVA_FINAL_CONTATOS.md`.

### Etapa 10.09S.5C.4E — correção direcionada de edição e favoritos (08/12/2026)

- Homologação da publicação `247c3e829c1510376c2bf82d4419fb7262aa0e51`: 14 aprovados, 2 erros (edição/favoritos), 10 não realizados; oito verificações visuais aprovadas. Cadastro e funções aprovadas foram preservados.
- A edição local com Google desligado continua protegida pelo preflight de mapeamentos, fila e preferência: falha ao confirmar o histórico interrompe a gravação. A mensagem observada corresponde ao mapeamento do SQLSTATE `42501`, mas os logs somente leitura não permitiram confirmar se surgiu no preflight ou na RPC. A visibilidade RLS do histórico é por conta conectada ao usuário; ausência de linhas numa sessão não prova ausência empresarial.
- A RPC existente pode cancelar fila e suprimir mapeamentos ao salvar como local. Portanto, não removemos as guardas. Para habilitar edição local com prova transacional de ausência/histórico e autorização de proprietário/empresa será necessária RPC `SECURITY DEFINER` em migration. Nenhuma migration/SQL/política foi alterada; edição permanece bloqueada até autorização separada.
- Favorito passa por ação autenticada e tenant-scoped que modifica apenas `is_favorite`, revalida a listagem e evita sucesso falso. Foram adicionadas verificações de regressão estática para o escopo e o estado visual.
- Ajustes pontuais locais: ícones padronizados com identificadores acessíveis, contraste de categorias, borda da paginação e checkbox no tema escuro, e distinção de favorito ligado/desligado. Modais aprovados foram preservados.
- Testes direcionados: 17/17 aprovados. Nenhum teste PostgreSQL repetido; sem banco autenticado dinâmico. Suíte completa 398/398; TypeScript e build (60 páginas) aprovados; ESLint direcionado sem erros e com um aviso preexistente de `window.location.assign()`; `git diff --check` sem erros (avisos LF/CRLF).
- **NO-GO para publicação corretiva completa** até autorização e implementação da RPC segura de edição. Nenhum commit, push ou deploy; alterações alheias preservadas.
- Relatório: `ETAPA_10_09S_5C_4E_CORRECAO_EDICAO_FAVORITOS_CONTATOS.md`.

### Etapa 10.09S.5C.4F — RPC transacional segura para edição de Contatos (08/12/2026)

- A causa técnica do bloqueio foi a combinação do preflight de histórico Google via service client na aplicação com visibilidade por conta, fora da transação da gravação. A RPC anterior também cancelava filas e podia suprimir/desvincular mapeamentos ao converter um registro em local. O SQLSTATE `42501` observado pelo usuário continua **não confirmado por logs de produção**; não foi atribuído a RLS sem evidência.
- Preparada migration incremental `supabase/migrations/202612080001_contacts_transactional_local_edit.sql`, substituindo `save_crm_contact_bundle` sem alterar sua assinatura. A autorização valida sessão, empresa derivada pelo contexto seguro existente, permissão administrativa e membership ativo proprietário/administrador. Verificação completa de mapeamentos, fila e métodos ocorre sob lock na mesma transação. Contato sem histórico pode ser editado localmente mesmo com Google desabilitado; histórico, inconsistência ou indisponibilidade de verificação bloqueiam a operação. Não há cancelamento de fila, desvinculação ou limpeza de histórico.
- Mantidos SECURITY DEFINER com `search_path` fixo e checagens explícitas; execução restrita a `authenticated`. Nenhum grant direto ou política RLS das tabelas Google foi ampliado. Favorito continua sendo update autenticado apenas de `is_favorite`, protegido pelo grant de coluna e RLS existentes.
- PostgreSQL 17.11 descartável/isolado aprovou os testes transacionais de criação/edição local, campos/categoria, favoritos, privacidade/tenant, categoria/vínculo cross-tenant, membership inativo, falha segura de histórico indisponível, histórico de outra conta, fila em processamento, concorrência com claim `SKIP LOCKED`, rollback, reaplicação e postcheck. O harness usa fixture reduzido e claims sintéticos; não substitui Supabase/PostgREST nem valida runtime de produção. Cluster encerrado; porta 5432 não utilizada.
- Teste direcionado: 20/20 aprovado; suíte completa: 401/401 aprovado, preservando os 398 testes existentes e acrescentando três regressões; TypeScript e build aprovados (60 páginas); ESLint direcionado: zero erros e um aviso preexistente de `window.location.assign()` em `components/contacts-workspace.tsx:307`; `git diff --check` sem erros (avisos LF/CRLF). Não houve homologação visual nova; correções e layout aprovados na S.5C.4E foram preservados.
- Pacote futuro inclui rollback não destrutivo, precheck somente leitura, postcheck, verificação pós-rollback e manifesto SHA-256 em `preparacao-migrations/contacts-s5c4f/`. Migration e aplicação estão apenas preparadas localmente.
- Ordem futura: precheck autorizado → migration incremental → postcheck → publicação da aplicação compatível. Rollback: reverter primeiro a aplicação para S.5C.4E → restaurar função anterior → postcheck de rollback. Nenhuma migration foi aplicada, e não houve alteração Supabase, Google, commit, push ou deploy.
- **GO técnico local para revisão; NO-GO para aplicação da migration até autorização separada.** Relatório: `ETAPA_10_09S_5C_4F_RPC_SEGURA_EDICAO_CONTATOS.md`.

### Etapa 10.09S.5C.4G — aplicação controlada da RPC segura de Contatos (09/12/2026)

- Aplicação manual concluída em **09/12/2026 02:08:49 UTC** no projeto `qyqzkqgmutoajoxdxzlw`, PostgreSQL 17.11. Precheck PASS; backup custom-format PASS, 889380 bytes, SHA-256 `395890C5BB5D9724A16D0E9EB81B83C2CAAC3BA523A6FA7917B8B8E5199B628C`; migration `202612080001_contacts_transactional_local_edit.sql`, SHA-256 `863C55AF82A595FA8225DEC10728C7DF998888744722A4671D355251EDD637D2`, aplicada uma vez com `BEGIN/CREATE FUNCTION/REVOKE/GRANT/COMMIT`, exit code 0; postcheck PASS.
- Baseline pré/pós idêntico: 3 empresas, 854 clientes, 61 leads, 26 produtos, 4 oportunidades, 2 propostas, zero contatos/canais/vínculos/favoritos e zero contas/histórico/filas Google; 14 categorias; gate comercial false. Manifestos de policies e grants preservados. Owner da RPC `postgres`, SECURITY DEFINER, search_path fixo, execução autenticada e histórico visível para verificação completa. Flag de runtime não consultada; Google e variáveis externas não alterados.
- Backup e registro ficam em `D:\BACKUP-NEXO-CRM\Etapa10.09S.5C.4G\run_20261209_020538_488Z`. Evidência: `ETAPA_10_09S_5C_4G_APLICACAO_RPC_CONTATOS.md` e registro `application-record.txt`. Nenhum rollback foi feito.
- **GO para publicação consolidada da aplicação**, após validação seletiva S.5C.4H. Nenhum commit, push ou deploy foi feito nesta etapa de aplicação de banco.

### Etapa 10.09S.5C.5G — aplicação dos privilégios Google Contatos (10/12/2026)

- Aplicação manual confirmada pelo registro do executor no projeto `qyqzkqgmutoajoxdxzlw`, PostgreSQL 17.11, TLS verify-full. Migration `202612090001_contacts_google_service_role_grants.sql`, SHA-256 `93519FE196D3DF5B55A470237275B393EA308F471E3773ADB7A649ED50B67F6F`; precheck PASS, backup PASS (893606 bytes; SHA-256 `5742EBD431A237A6DFA14DE93FE5B90A1E4E208D1610FD7B9A6EA818CD983A27`; pg_restore valid), COMMIT e postcheck PASS. **Não reaplicada** nesta etapa.
- O postcheck preservou owners, RLS/policies e grants das RPCs; aplicou apenas ACLs previstas às relações Google/CRM necessárias. Sem OAuth ou sync. A identidade efetiva da chave Vercel ainda requer validação runtime controlada. Relatório: `ETAPA_10_09S_5C_5G_APLICACAO_PRIVILEGIOS_GOOGLE_CONTATOS.md`.

### Etapa 10.09S.5C.5H — publicação consolidada Google Contatos (10/12/2026)

- Publicação seletiva concluída: leitura autenticada de status S.5C.5D, testes correspondentes, migration/artefatos de S.5C.5F já aplicada, relatórios S.5C.5D/5F/5G/5H e somente estas entradas do roadmap. A instrumentação sanitizada S.5C.5B continua preservada.
- Snapshot exato: 364/369 testes passaram; cinco falhas decorreram de auxiliares históricos/metadata Git ausentes. Validação complementar, com cópias temporárias fora do índice: 373/373. TypeScript, build Next/Turbopack com valores públicos fictícios, ESLint direcionado (regra legacy `no-explicit-any` desativada) e `git diff --cached --check` aprovados.
- Commit `36c44162e0373f4f9859c1c63a685fc4d13520bd` publicado em `master`. Deployment `dpl_84Ze96Yw7e383rYQ2BnfxF6sw19W` Production READY, associado ao mesmo SHA/branch, alias oficial `https://nexo-crm-comercial.vercel.app`. Sem sessão: `/login` 200; `/contatos` e `/api/contatos/google/status` 307.
- A aplicação S.5C.5G foi confirmada pelo registro; migration SHA-256 `93519FE196D3DF5B55A470237275B393EA308F471E3773ADB7A649ED50B67F6F`, sem reaplicação. Aguarda-se consulta autenticada do usuário e confirmação operacional do cliente privilegiado. Não declarar integração plenamente homologada antes da S.5C.6.
- Relatórios: `ETAPA_10_09S_5C_5G_APLICACAO_PRIVILEGIOS_GOOGLE_CONTATOS.md` e `ETAPA_10_09S_5C_5H_PUBLICACAO_GOOGLE_CONTATOS.md`.

### Etapa 10.09S.5C.6B - correção do retorno OAuth e diagnóstico Google Contatos (10/12/2026)

- O retorno OAuth agora mapeia códigos permitidos para mensagens em português, atualiza o status e só confirma sucesso após encontrar conta ativa conectada pelos filtros autenticados. Parâmetros de resultado processados são removidos sem apagar outros parâmetros legítimos.
- Callback instrumentado por etapas com correlation ID e logs allow-list sanitizados. Cliente privilegiado independente da sessão; probe somente leitura; persistência validada também pela visibilidade autenticada. Sem alteração de grants/RLS/credenciais. Causa histórica continua a confirmar na próxima tentativa porque os runtime logs anteriores expiraram.
- Testes focados 66/66, TypeScript, ESLint direcionado e build aprovados. Snapshot exato 380/384 (4 ausências de auxiliares históricos locais); complementar 388/388. Commit `da20b0369b027ffbf6ff968c0af908172631f264` publicado em `master`; deployment `dpl_DivNWRrEroymJazuBta1T47Qt5Nw` Production READY, SHA/ref confirmados, alias oficial ativo. Aguardar uma tentativa OAuth do usuário e consultar runtime logs imediatamente; Google Contatos permanece não homologado.
- Relatório: `ETAPA_10_09S_5C_6B_CORRECAO_RETORNO_OAUTH_GOOGLE_CONTATOS.md`.
### Etapa 10.09S.5C.6C - correção dos escopos OAuth Google Contatos (10/12/2026)

- Evidência da S.5C.6B confirma rejeição na validação dos scopes, mas os logs anteriores não continham seus detalhes. Código reconhecia `email`, mas não `https://www.googleapis.com/auth/userinfo.email`; essa incompatibilidade é comprovada e podia descartar o scope de identidade. Não há prova retrospectiva de qual string o Google retornou.
- Corrigida normalização/validação: exige `openid`, identidade por `email` ou `userinfo.email`, e Contacts completo com leitura/escrita; `contacts.readonly` e scopes Gmail não autorizam escrita; `contacts.other.readonly` permanece opcional. Mantidos consentimento explícito, autorização incremental e acesso offline.
- Adicionado diagnóstico allow-list de presença/contagem/permissões/missing-required e HTTP status do tokeninfo; scopes brutos e dados sensíveis não são registrados. Gmail permanece inalterado.
- Testes focados 90/90, TypeScript, ESLint direcionado, snapshot, validação complementar e build aprovados. Commit `6945b03d67d26e99f88ed99f67d5a9815725f68a`; deployment `dpl_AsCV1dY1ZmcWajR4bfKS3FcHJcUM` Production READY, SHA/ref confirmados e alias oficial ativo. Aguardar uma tentativa OAuth manual; Google Contatos não homologado.
- Relatório: `ETAPA_10_09S_5C_6C_CORRECAO_ESCOPOS_OAUTH_GOOGLE_CONTATOS.md`.