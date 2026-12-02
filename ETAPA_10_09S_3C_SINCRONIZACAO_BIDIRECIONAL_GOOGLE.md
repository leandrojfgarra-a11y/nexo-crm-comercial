# ETAPA 10.09S.3C — Sincronização bidirecional Google Contatos

**Status:** implementação local preparada para aprovação. A migration não foi aplicada. Nenhuma chamada real à Google People API, conta Google, banco de produção, Gmail, Google Cloud ou credencial real foi utilizada ou alterada. Não houve commit, push ou deploy. A sincronização e a prévia/importação ficam bloqueadas até aplicação e homologação da migration.

## Arquitetura implementada

- O módulo `/contatos` usa autorização Google própria, sem reutilizar a conexão ou tabela de credenciais Gmail. O OAuth valida sessão administrativa, empresa ativa, state vinculado ao usuário/empresa e identidade Google verificada (`sub` e e-mail confirmado). Tokens e cursores são cifrados e ficam em tabelas exclusivas da agenda. A desconexão remove somente o vínculo local de Contatos; não chama o endpoint de revogação Google e não afeta Gmail.
- Os escopos pedidos são `https://www.googleapis.com/auth/contacts` e `https://www.googleapis.com/auth/contacts.other.readonly`. Os escopos em `lib/gmail/server.ts` permaneceram intactos. A autorização `contacts` permite mutações e exclusão no escopo da agenda; a interface exige confirmação e o servidor valida a permissão novamente.
- O callback dedicado precisa ser cadastrado futuramente no OAuth client, sem alteração nesta etapa:
  - Produção: `https://nexo-crm-comercial.vercel.app/api/contatos/google/callback`
  - Desenvolvimento local: `http://localhost:3000/api/contatos/google/callback`
- O código requer `GOOGLE_CONTACTS_REDIRECT_URI`, e reutiliza os nomes existentes `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` e `GMAIL_TOKEN_ENCRYPTION_KEY`. O acesso servidor às tabelas privadas requer `SUPABASE_SECRET_KEY` ou `SUPABASE_SERVICE_ROLE_KEY`. Nenhum valor de ambiente foi alterado. Ambientes preview Vercel precisam de callback própria e URI exata antes de uso.
- Há chave de ativação `CONTACTS_GOOGLE_SYNC_ENABLED`, desligada por padrão. Enquanto não for explicitamente habilitada depois de aplicar e homologar a migration, sincronização, prévia/importação e reprocessamento retornam bloqueio. Nenhuma sincronização automática começa ao abrir a agenda.

## Importação e sincronização

- `people.connections.list` e `otherContacts.list` percorrem `pageToken` sequencialmente e guardam cursor independente por origem. A implementação solicita `requestSyncToken`, usa sincronização incremental e, ao receber token expirado, repete uma sincronização completa. O cursor só é atualizado após a leitura terminar; uma falha mantém o cursor anterior e a repetição é idempotente pelo `resourceName`.
- A primeira importação tem prévia com contagem, amostra e candidatos a duplicidade. A confirmação administrativa é explícita. Correspondências por e-mail/telefone são somente sugestões: não há mesclagem automática por nome, telefone compartilhado ou endereço genérico. Registros importados ficam privados e não criam clientes ou leads.
- Contatos Google salvos podem sincronizar nos dois sentidos. Outros contatos são importados somente para uso local e não são enviados, editados ou promovidos para a agenda principal automaticamente. A máscara oficial de `otherContacts.list` limita seus campos a nomes, e-mails, telefones e metadados; organização/cargo/responsável não estão disponíveis nessa origem. A máscara principal inclui nomes, organização, metadados, e-mails, telefones, `clientData` e `userDefined`.
- O campo responsável do CRM é representado no Google por `userDefined` com chave `Nexo CRM Responsible`. O marcador `clientData` liga uma criação CRM ao contato remoto e permite reconciliar uma resposta ambígua antes de tentar criar novamente. Atualizações usam `etag`, fazem reconciliação por campo e preservam organizações, nomes e campos `userDefined` não gerenciados pelo CRM.
- Sincronizações completas detectam mappings ausentes sem excluir automaticamente o contato CRM: se houve edição local, geram conflito; caso contrário, preservam o registro local como somente CRM e suprimem reimportação. Tombstones remotos seguem a mesma regra.
- A fila mantém estados pendente, processamento, reconciliação, concluído, falha e conflito; possui chave de idempotência, lease concorrente, limite de oito tentativas, backoff/`Retry-After` e ação autenticada de reprocessamento manual. Escritas sem resposta não são repetidas às cegas. Uma operação de criação ambígua primeiro procura o marcador remoto. Falhas de `etag` criam conflito para resolução.
- Há opções explícitas para remover somente do CRM, remover do CRM e solicitar exclusão Google, ou desvincular preservando os dois lados. A confirmação é necessária. Outros contatos não podem ser excluídos remotamente. Nenhuma opção apaga clientes, leads, contadores ou histórico comercial.
- O limitador distribuído usa tabela/RPC no banco e intervalo mínimo de 800 ms por conta e classe leitura/escrita: 75 solicitações/minuto por classe, abaixo da cota informada de 90/minuto/usuário. Chamadas são sequenciais. `429`, `Retry-After`, erros temporários, `401`, `403`, `410` e `412` recebem tratamento específico.

## Dados e segurança

A migration `202611300002_contacts_module.sql` e seu rollback foram revisados e complementados, mas permanecem não executados. A migration prepara contas, mappings por `resourceName`/origem/conta, snapshots e ETags, estados e cursor, fila, rate limits, conflitos e histórico. RLS é ativada nas novas tabelas; contas e colunas secretas não recebem grants de token para `authenticated`. Operações privadas usam service role somente depois de resolver contexto administrativo/empresa pela sessão. As consultas do servidor são limitadas por empresa, usuário e conta Google.

As rotas e o serviço não registram tokens, e-mails, telefones ou conteúdo de contatos em logs; respostas de erro ao cliente usam códigos genéricos.

O rollback foi atualizado para incluir limitador e funções de fila. **Risco:** depois do uso real, o rollback apaga os contatos da agenda, canais, categorias, vínculos da agenda, mappings, fila e histórico. Ele não remove cadastros nem histórico comercial. Exige backup e aprovação específica antes de qualquer uso.

O rascunho `202611300001_google_people_contacts.sql` e seu rollback foram movidos, sem apagar conteúdo, para `preparacao-migrations/archived-drafts/people-s3-v1/`. Isso impede que o rascunho acoplado ao Gmail entre na ordem automática de `supabase/migrations/`. O README do arquivo explica que ele não deve ser aplicado. O código S.3 legado permanece preservado, mas o módulo independente não o chama.

## Interface

`ContactsWorkspace` recebeu painel Google compacto, conexão/desconexão independente, conta conectada, métricas, última sincronização, prévias, confirmação, histórico recente, conflitos e ações de resolução. Contatos mantêm preferência local ou bidirecional, com validação final no banco. A exclusão apresenta as três escolhas; edição/exclusão preserva relacionamentos comerciais. O painel é compatível com tema claro/escuro. A ativação permanece desabilitada pelo gate descrito acima.

## Arquivos alterados ou criados

- Serviço e modelo: `lib/contacts/google-integration.server.ts`, `lib/contacts/google-people.mjs`.
- Rotas novas: `app/api/contatos/google/connect/route.ts`, `callback/route.ts`, `status/route.ts`, `sync/route.ts`, `import/preview/route.ts`, `import/confirm/route.ts`, `disconnect/route.ts`, `conflicts/[id]/route.ts`, `queue/reprocess/route.ts`.
- Agenda: `app/contatos/actions.ts`, `app/api/contacts/route.ts`, `components/contacts-workspace.tsx`, `components/contacts-workspace.module.css`, `components/contacts-google-sync.tsx`.
- Banco preparado: `supabase/migrations/202611300002_contacts_module.sql`, `supabase/migrations/rollback_202611300002_contacts_module.sql`.
- Arquivo histórico: `preparacao-migrations/archived-drafts/people-s3-v1/README.md` e os dois SQL do rascunho 001 movidos para essa pasta.
- Testes: `tests/contacts-google-sync.test.mjs`, ajustes de compatibilidade de arquivo em `tests/contacts-module.test.mjs` e `tests/gmail-people-api.test.mjs`.
- Documentação: este relatório e atualização de `ROADMAP_COMERCIAL.md`.

O código Gmail legado e os demais módulos não foram modificados como parte da lógica desta sincronização. A regressão executada inclui os testes Gmail existentes.

## Validação executada

- `node --test tests/gmail-*.test.mjs tests/contacts-*.test.mjs`: **92/92 passaram**, com fixtures simuladas e verificações estáticas. A suíte inclui paginação People em múltiplas páginas, cursor incremental expirado e comparação/mesclagem manual de conflitos.
- `tsc --noEmit`: passou.
- `npm run build`: passou no Next.js 16.3.1/Turbopack; as rotas Contatos e Gmail foram compiladas. O build também regenerou o worker Gmail já existente.
- Os testes cobrem escopos separados, normalização, payload, preservação de campos Google, conflitos por campo, sugestões de duplicidade sem merge automático, classificação de erros, isolamento/ACL por inspeção do SQL, ativação bloqueada, OAuth separado, e ausência de revogação Google.
- **Não executados:** SQL/RLS em PostgreSQL, chamadas reais à People API, autorização Google em navegador, teste real de tokens, teste cruzado em múltiplas empresas/usuários no banco, ou sincronização com contatos reais. Os testes de isolamento da nova sincronização são estáticos/simulados, não uma prova em banco.

## Limitações e configuração pendente

- A conta OAuth do projeto está em modo de teste; conforme configuração informada na etapa S.3.2, refresh tokens de usuários de teste podem expirar em sete dias e exigir reconexão.
- A implementação só fica operacional depois de validar/aplicar a migration 002 em ambiente local, testar RLS/rollback, cadastrar callback e escopos no Google Cloud em etapa autorizada, configurar as variáveis, confirmar autorização renovável e habilitar o gate de sincronização. Nada disso foi feito aqui.
- Não há cron nem worker externo de produção. A sincronização percorre páginas sequencialmente dentro da requisição; agendas muito grandes podem exceder o tempo de uma função serverless. Um processador de fundo deve ser avaliado antes da ativação para volumes grandes.
- A tela permite comparar CRM e Google lado a lado, revisar campos editáveis e confirmar a mesclagem; a homologação visual e o comportamento com respostas reais continuam pendentes.
- Não foi incluído autocomplete Gmail nem escrita de Outros contatos; ambos permanecem fora desta etapa e não alteram o Gmail homologado.
- A documentação oficial consultada confirma que sync tokens expiram após sete dias, exigem parâmetros estáveis e retornam tombstones; também define a máscara limitada de `otherContacts.list`: [people.connections.list](https://developers.google.com/people/api/rest/v1/people.connections/list), [otherContacts.list](https://developers.google.com/people/api/rest/v1/otherContacts/list), [People resource](https://developers.google.com/people/api/rest/v1/people).

**Próximo passo:** aprovação administrativa desta implementação local; depois, validação da migration em banco local isolado. A Etapa 10.09S.3D não foi iniciada.
