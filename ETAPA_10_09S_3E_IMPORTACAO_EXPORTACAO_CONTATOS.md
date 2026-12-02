# ETAPA 10.09S.3E — Importação e exportação da Agenda de Contatos

**Status:** implementação local concluída para revisão administrativa. Nenhuma migration, commit, push ou deploy foi executado.

## O que foi implementado

- Assistente de importação no módulo Contatos: seleção, identificação de formato/cabeçalhos, mapeamento manual, validação, prévia, revisão por registro de duplicidades, confirmação explícita, progresso e resultado por estado.
- XLSX, XLS, CSV UTF-8, CSV do Google Contatos e VCF/vCard 2.1/3.0. A leitura de `xlsx` e das tabelas de codepage XLS é dinâmica e ocorre somente quando o usuário escolhe planilha.
- Campos: contato, empresa/fantasia, responsável, cargo, departamento, telefones, WhatsApp, e-mails, categoria, etiquetas, observações e favorito. Canais adicionais podem ser separados por `;` ou mapeados de várias colunas. Telefones são mantidos como texto.
- Modelos Excel e CSV sem dados privados, mais instruções. A planilha XLSX já formata como texto as colunas telefônicas do modelo. O CSV explica como manter números como texto ao abrir no Excel.
- Exportação XLSX, CSV no layout Google Contatos e VCF. Escopos: todos os contatos visíveis, pesquisa/filtros atuais e contatos selecionados; filtros adicionais por categoria, favoritos e sincronização. Limite de 5.000 contatos por arquivo.
- Seleção de contatos por checkbox na lista. As regras de visibilidade atuais do CRM/RLS limitam o conjunto exportado.

## Duplicidades e gravação

- A prévia consulta somente e-mails e telefones normalizados da empresa e da sessão autorizada. Nome/empresa são contexto para revisão; não causam mesclagem automática.
- O administrador pode ignorar, manter separado ou selecionar um contato existente para atualização. Atualizar só preenche campos recebidos não vazios, acrescenta métodos/etiquetas e preserva categoria, favorito já marcado, vínculos comerciais, mapeamentos Google e demais dados não importados.
- Quando a atualização local atingir contato com mapeamento Google, a linha permanece no CRM, o mapeamento é preservado e o estado local passa a `conflict`; não é enviada alteração ao Google.
- Novos contatos são privados. O padrão é somente CRM. A opção de marcar futura sincronização altera apenas a preferência local: nenhuma chamada People API é feita e `CONTACTS_GOOGLE_SYNC_ENABLED` não foi ativado.
- Gravação em lotes sequenciais de 50. Cada linha passa por validação server-side e usa chave idempotente por empresa, usuário, operação e número da linha. Uma operação repetida retorna o resultado salvo; mudança do conteúdo sob a mesma chave é recusada. Falhas de linhas não cancelam as demais; a interface mostra falhas e permite repetir o mesmo identificador sem duplicar linhas já confirmadas.

## Limites e segurança

- Arquivo: 5 MB; até 2.000 registros e 100 colunas; XLSX limitado a 500 entradas ZIP, 10 MB por entrada e 30 MB descompactados; lotes de 50; corpo HTTP de importação até 2 MB; exportação de até 5.000 contatos.
- O parser confirma assinatura/formato, limita linhas/colunas, recusa células com fórmulas e não executa macros nem fórmulas. Saídas CSV/XLSX escapam texto com prefixos de fórmula. VCF trata escape de linhas e campos quoted-printable sem executar conteúdo.
- Importação e exportação exigem contexto comercial autorizado, company scope e RLS. O endpoint de importação também confere pertencimento da categoria e, ao atualizar duplicado, o escopo do contato destino. Exportação não inclui tokens, credenciais ou identificadores internos. Logs de falhas registram somente códigos técnicos, sem valores de contatos.
- Anexos, People API, Gmail e WhatsApp não são acionados pelo fluxo de importação/exportação.

## Arquivos criados ou alterados nesta etapa

- `components/contacts-workspace.tsx` — ativa Importar/Exportar e seleção de contatos.
- `components/contacts-import-export.tsx` — assistente e opções de exportação.
- `components/contacts-workspace.module.css` — interface local, responsiva e compatível com tema escuro.
- `lib/contacts/import-export.mjs` — parser, validações, normalização e serializadores.
- `app/api/contacts/import/route.ts` — prévia limitada de duplicidades e gravação autenticada por lotes.
- `app/api/contacts/export/route.ts` — modelos e exportações privadas.
- `supabase/migrations/202611300002_contacts_module.sql` — tabela de ledger idempotente com RLS e RPC transacional por linha.
- `supabase/migrations/rollback_202611300002_contacts_module.sql` — rollback atualizado para remover RPC e ledger junto à migration de Contatos.
- `tests/contacts-import-export.test.mjs` — regressões simuladas de arquivos, canais, fórmulas, segurança, idempotência e exportação.
- `ROADMAP_COMERCIAL.md` — status da etapa.
- `ETAPA_10_09S_3E_IMPORTACAO_EXPORTACAO_CONTATOS.md` — este relatório.

## Componentes reaproveitados

O padrão de carregamento sob demanda, prévia local, limites e tratamento de fórmulas segue o importador de Contadores (`accountant-import-workspace.tsx` e `accountant-import-file.mjs`). A autenticação/tenant reutiliza `requireTenantContext`, o cliente Supabase de sessão e as políticas/RLS já preparadas para a Agenda. Os arquivos existentes de Clientes e Contadores não foram modificados nesta etapa.

## Validação

- **Testes automatizados simulados:** 132 testes combinados Gmail, Contatos, exportação de Clientes e importação de Contadores; dados fictícios, nenhuma conta Google/Gmail real.
- **TypeScript:** `tsc --noEmit` aprovado.
- **Build de produção:** `npm.cmd run build` aprovado com Next.js 16.3.1/Turbopack; rotas `/api/contacts/import`, `/api/contacts/export` e `/contatos` incluídas no build.
- **`git diff --check`:** aprovado. O Git exibiu avisos de conversão LF/CRLF em arquivos preexistentes modificados fora do escopo; não foram relatados erros de whitespace.
- **Validação de banco:** não executada. A migration e rollback foram revisados estaticamente, mas nenhum PostgreSQL/Supabase foi acessado. Isolamento/RLS e comportamento transacional ainda precisam ser exercitados depois da aplicação autorizada em ambiente local.
- **Validação visual no navegador:** não realizada; a validação desta etapa foi automatizada/estática.

## Limitações e homologação pendente

1. A agenda permanece em modo indisponível para gravação/importação/exportação enquanto `202611300002_contacts_module.sql` não for aplicada em ambiente de teste e homologada. Não apliquei a migration.
2. O reconhecimento automático cobre cabeçalhos usuais em português/inglês e Google CSV; para planilhas particulares, o administrador deve revisar o mapeamento antes de confirmar.
3. XLS legado depende de sua codificação original; UTF-8/Unicode e codepages XLS estão habilitados, mas arquivos corrompidos ou codificações fora do formato são recusados.
4. Exportação acima de 5.000 contatos exige filtros ou exportação em partes.
5. Nenhuma operação Google é executada. A preferência “futura sincronização” não cria chamadas nem fila externa nesta etapa.
6. Pendentes: aplicar/homologar migration em ambiente local; validar RLS/transações com usuários/empresas simulados no banco; homologar visualmente modelos e arquivos em navegador/Excel/Google Contacts com dados fictícios; revisão administrativa.

**Não houve alteração do banco de produção, acesso a contatos Google reais, envio de mensagens, mudança OAuth/Google Cloud, commit, push ou deploy. A Etapa 10.09S.4 não foi iniciada.**
