# ETAPA 10.09S.3A — Replanejamento do módulo Agenda de Contatos

## Estado desta etapa

Somente planejamento. O trabalho local da S.3 foi preservado integralmente, mas sua arquitetura, limitada a contatos somente leitura dentro do Gmail e vinculada à conexão Gmail, fica **pausada e não deve ser aplicada nem publicada**. A S.3A aguarda aprovação da arquitetura definitiva antes de qualquer implementação funcional.

Referências locais: [implementação S.3](ETAPA_10_09S_3_IMPLEMENTACAO_CONTATOS_GOOGLE.md), [configuração S.2](ETAPA_10_09S_2_CONFIGURACAO_GOOGLE_CLOUD.md), [migration preparada](supabase/migrations/202611300001_google_people_contacts.sql), [rollback preparado](supabase/migrations/rollback_202611300001_google_people_contacts.sql) e [roadmap](ROADMAP_COMERCIAL.md).

## 1. Arquitetura proposta

O módulo **Contatos** será uma agenda independente em `/contatos`, no grupo **Relacionamento**, imediatamente abaixo de Clientes. O CRM mantém uma agenda local como fonte de verdade para os campos próprios do módulo. A integração Google é uma conexão opcional, independente do Gmail, por conta Google e empresa. O Gmail apenas consome os contatos permitidos pelo autocomplete; não hospeda a agenda.

Quatro componentes com limites explícitos:

1. **Agenda local:** registros, métodos de contato, categorias, etiquetas, favoritos, notas e vínculos comerciais.
2. **Autorização Google:** identidade Google, escopos concedidos e tokens cifrados em armazenamento separado de `gmail_connections`.
3. **Espelho e mapeamento:** `resourceName`, `etag`, versão remota, origem Google e relação com um contato local.
4. **Sincronização:** cursores, fila de mutações, conflitos, exclusões/tombstones e histórico sem PII em logs.

Não deve existir sincronização Google obrigatória para usar a agenda local. Recusar ou desconectar a conta Google mantém a agenda CRM e o Gmail disponíveis.

## 2. Modelo de dados proposto

O desenho final deve ser consolidado em uma migration nova/revisada após aprovação e inspeção do histórico real do banco. Estruturas sugeridas:

| Estrutura | Responsabilidade e campos principais |
| --- | --- |
| `crm_contacts` | Registro independente: `id`, `company_id`, `created_by`, tipo pessoa/empresa, nome de exibição, empresa, responsável, cargo, departamento, observações, favorito, versão local, arquivamento/exclusão lógica e datas. Pode apontar para `people.id` quando representa uma pessoa já cadastrada; nesse caso os campos canônicos de pessoa são lidos do CRM, sem cópia silenciosa. |
| `crm_contact_methods` | Um registro por telefone/e-mail: contato, tipo, valor original, valor normalizado, rótulo, principal, posição e sinalizador WhatsApp. UNIQUE por contato/valor normalizado/tipo evita duplicatas no mesmo cartão, sem proibir número/e-mail compartilhado por pessoas diferentes. |
| `crm_contact_tags` e `crm_contact_tag_links` | Categorias/etiquetas por empresa, relação N:N e unicidade normalizada por empresa. |
| `crm_contact_links` | Relações opcionais e N:N com clientes, leads e contadores. Preferir FK composta `(id, company_id)` para impedir vínculo cruzado; criar índices únicos compostos de apoio apenas após validar duplicatas e o schema existente. Não apagar a entidade comercial ao remover uma relação. |
| `google_contacts_accounts` | Conta Google autônoma: empresa, usuário autorizador, Google `sub`, e-mail confirmado, estado e escopos concedidos, access/refresh tokens cifrados e timestamps. UNIQUE adequado à combinação aprovada de empresa, usuário e `sub`; não referenciar `gmail_connections`. |
| `google_contact_mappings` | Relação entre conta, contato local e contato Google: `resourceName`, origem (`contacts`/`other_contacts`), etag, update time, última versão local sincronizada, estado de vínculo e tombstone/supressão. Unicidade por conta/origem/resourceName e por contato/conta, com exceções explícitas para duplicatas em revisão. |
| `google_contact_sync_states` | Um cursor e estado por conta/origem. Guarda sync token cifrado, sync completo/incremental, snapshot, lease e datas. `Other contacts` mantém semântica de leitura/cópia, não de atualização remota. |
| `google_contact_sync_queue` | Outbox transacional para create/update/delete/copy/unlink. Guarda IDs internos, revisão do contato, sequência por conta, chave idempotente, status, tentativas, próximo retry e erro categorizado; não guarda corpo Google bruto nem tokens. Mutações para a mesma conta são executadas em série. |
| `google_contact_conflicts` | Campo(s) conflitantes, versão local/base e etag remoto, estado, decisão e ator. Evitar armazenar valores pessoais duplicados; carregar os valores atuais sob demanda para a tela de resolução. |
| `google_contact_sync_runs` | Histórico por conta/origem/ator, início/fim, tipo, contagens agregadas e resultado. Sem e-mails, telefones, tokens ou conteúdo no log. |

RLS deve exigir usuário ativo, empresa atual e permissão comercial aprovada em todas as tabelas. FKs compostas/validação transacional precisam impedir `company_id` divergente inclusive em fila e mapeamentos. Tokens e sync tokens ficam cifrados com a infraestrutura existente, nunca no navegador, cache persistente ou logs.

### Vínculos sem duplicar cadastros

O módulo não cria cópia de clientes, leads ou contadores. Se um contato representa uma pessoa já existente, associa-se a `people.id` e consulta os campos canônicos existentes. Um contato de outra pessoa da mesma empresa pode ser ligado ao cliente sem transformar aquela pessoa em cliente. Links são relações; desvincular ou excluir o contato da agenda nunca exclui cliente, lead, contador, atividade, proposta ou histórico. Alterações em campos canônicos de Clientes/Leads continuam sujeitas às permissões e fluxos atuais desses módulos.

## 3. Estrutura de telas

- **Lista:** pesquisa dinâmica por nome, empresa, pessoa, cargo, telefone, WhatsApp e e-mail; filtros Todos, Favoritos, categoria/etiqueta, Local, Google, Outros contatos e situação de sincronização; paginação real e seletor de quantidade.
- **Cartão/detalhe:** pessoa responsável e organização, meios de contato com ações rápidas, etiquetas, notas, vínculos CRM, origem/última sincronização e conflito pendente.
- **Cadastro/edição:** campos locais e múltiplos métodos com rótulo/principal, vínculo opcional aos cadastros CRM, categoria/etiquetas e favorito. Exibir claramente quando campos pertencem a um registro canônico do CRM.
- **Importar/exportar:** Excel/CSV e VCF com prévia, validação, mapeamento de colunas, deduplicação revisável e relatório de linhas rejeitadas. Exportação respeita filtro, permissão e tenant.
- **Sincronização:** conta conectada, escopos, última execução, contagens, fila/falhas, reautorização e conflitos. Ações separadas: sincronizar, reconectar, desvincular e desconectar.
- **Confirmação destrutiva:** diálogo explícito que distingue “excluir somente da agenda Nexo” de “excluir também no Google”; exibe a conta e o contato afetados e exige confirmação reforçada para mutação remota.

Usar tokens visuais de tema claro/escuro, layout responsivo e componentes do CRM. O novo item fica abaixo de Clientes no grupo Relacionamento. Alterar `sellerAllowedPaths` ou conceder acesso a vendedores não faz parte desta autorização; a matriz de acesso de Contatos precisa ser aprovada sem enfraquecer o gate seller.

## 4. Fluxos de sincronização

### Google → Nexo

1. Consentimento explícito por conta Google e empresa; salvar somente escopos efetivamente concedidos.
2. Carga completa de `people.connections.list` com nomes, e-mails, telefones, organizações/cargo e metadata necessários; criar/atualizar mapeamentos por `resourceName` e etag.
3. `otherContacts.list` permanece fonte somente leitura. Pode ser exibida como origem separada; só vira contato local mediante ação explícita. “Copiar para contatos Google” usa o método oficial de cópia.
4. Próximas execuções usam sync token separado por origem, tratamento de exclusões e paginação. Token expirado/rejeitado inicia nova carga para aquela fonte sem trocar o snapshot ativo até a conclusão.
5. Contatos encontrados sem e-mail ou telefone ainda podem ser importados; deduplicação por e-mail/telefone gera sugestão ou revisão, não descarta silenciosamente registros legítimos compartilhados.

### Nexo → Google

1. Criar/editar/excluir contato local grava uma revisão e uma operação na outbox na mesma transação.
2. Worker/consumidor executa operações por conta em ordem; create recebe `resourceName`/etag e grava o mapeamento; update envia máscara mínima e etag atual.
3. `contacts` concede leitura, criação, edição e exclusão da agenda principal. Como o escopo é amplo, a UI limita as operações por intenção explícita, mas não consegue restringir tecnicamente o grant por tipo de operação.
4. Repetições por falha de rede usam a mesma chave de operação. Para timeout ambíguo após create, marcar reconciliação pendente e procurar marcador opaco `clientData` da integração antes de qualquer nova criação; não repetir create às cegas. Se não houver resultado conclusivo, deixar em revisão/retry manual. O marcador deve conter apenas UUID aleatório interno, sem company ID, e sua inclusão exige revisão de privacidade.
5. A People API exige mutações sequenciais por usuário; evitar chamadas paralelas para a mesma conta. Retry limitado para 429/5xx, respeitando `Retry-After` quando disponível, backoff e quota de escrita confirmada no Cloud.

Os sync tokens People expiram após sete dias; ao receber token expirado, refazer full sync da origem e conservar a base válida até staging concluir. O Google informa também atraso de propagação de alguns minutos e quota adicional na primeira página do full sync. [people.connections.list](https://developers.google.com/people/api/rest/v1/people.connections/list/), [otherContacts.list](https://developers.google.com/people/api/rest/v1/otherContacts/list).

## 5. Conflitos, duplicatas e exclusões

- **Conflito:** comparar versão local com última versão sincronizada e etag/metadata remotos. Se apenas um lado mudou, aplicar esse lado. Mudanças em campos diferentes podem ser mescladas. Mudança simultânea no mesmo campo cria conflito visível; não usar “última gravação vence” em silêncio.
- **Etag:** cada update remoto lê a versão mais recente e envia etag. Em precondition failure, buscar versão nova, recalcular o diff e pedir decisão quando houver sobreposição. A API recomenda reutilizar o etag e rebasear mudanças concorrentes. [updateContact](https://developers.google.com/people/api/rest/v1/people.updateContact).
- **Deduplicação:** normalizar e-mail (trim/lowercase) e telefone (E.164 quando o país puder ser determinado). Matching sugere merge, mas não combina automaticamente registros por telefone/e-mail compartilhado. Conservar resourceNames e origem de cada correspondência.
- **Excluir somente no Nexo:** confirmação; arquivar/tombstone local, manter supressão do mapeamento para não reimportar o mesmo resourceName e preservar o contato Google.
- **Excluir Nexo e Google:** confirmação distinta e específica. Agendar `deleteContact` com resourceName/etag; não apagar a prova local antes do resultado. Em falha ambígua, reconciliar por sync/mapeamento e nunca emitir delete em loop. A falha mantém estado pendente e permite revisão.
- **Desvincular sincronização:** confirmação não destrutiva; manter contato Nexo, impedir que Google atualize esse registro e não enviar delete ao Google. Guardar tombstone mínimo de resourceName para evitar reimportação automática.
- **Excluir Outros contatos:** não oferecer exclusão remota; manter leitura e a ação separada de copiar para a agenda principal. A cópia requer `contacts.other.readonly` e `contacts`. [Google — migração e métodos de Outros contatos](https://developers.google.com/people/contacts-api-migration).
- **Histórico:** registrar operação, conta/origem, ator, contagens, estado e erro categorizado; nenhuma ação destrutiva automática em Google.

## 6. Integração com CRM e Central de E-mails

- Ações `tel:`, WhatsApp usando número validado, `mailto:`, abertura da Agenda existente e conversão em lead por ação confirmada e fluxo comercial existente.
- Conversão verifica vínculo/duplicidade antes de usar as ações atuais de Leads; não cria clientes/leads automaticamente a partir da sincronização Google.
- Autocomplete Gmail adiciona a agenda local como uma fonte, combina com cadastros CRM autorizados e fontes Google habilitadas, deduplica visualmente por e-mail e mantém as origens. O Contatos torna-se a interface principal; remover a lista dentro do Gmail somente em uma implementação aprovada posterior.
- Ações rápidas não copiam automaticamente campos nem alteram RLS ou dados dos módulos origem.

## 7. Permissões Google necessárias

- Já preparados/informados na S.2/S.3: `contacts.readonly` e `contacts.other.readonly` (leitura).
- Novo escopo para criar/editar/excluir contatos principais: `https://www.googleapis.com/auth/contacts`.
- Copiar um Other contact para a agenda principal requer `contacts.other.readonly` **e** `contacts`.
- `contacts` tem acesso amplo de leitura e escrita, inclusive exclusão; não há escopo separado de “somente criar” ou “sem delete”. O consentimento deve explicar este alcance e ocorrer em fluxo separado do Gmail, incremental e opcional. A documentação oficial lista a permissão como ver, editar, baixar e excluir contatos; operações de mutação exigem esse scope. [Scopes Google](https://developers.google.com/identity/protocols/oauth2/scopes), [createContact](https://developers.google.com/people/api/rest/v1/people/createContact), [deleteContact](https://developers.google.com/people/api/rest/v1/people/deleteContact).
- Solicitar revisão do Data Access/consent screen e verificar classificação sensível/verificação Google antes de produção. A documentação descreve criação de contatos como exemplo de escopo sensível; classificação final e requisito de verificação devem ser confirmados no projeto. [Verificação de escopos sensíveis](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification).
- Nenhum escopo Gmail muda. A S.3 não adicionou `contacts`; nenhuma autorização Google ou configuração Cloud foi modificada nesta S.3A.
- Configurar callback dedicado para separar o lifecycle Google da conexão Gmail. Valores propostos, sujeitos à aprovação/configuração futura:
  - Produção: `https://nexo-crm-comercial.vercel.app/api/contatos/google/callback`
  - Local: `http://localhost:3000/api/contatos/google/callback`
  A URL deve ser cadastrada exatamente no OAuth client usado, ou optar-se por cliente OAuth separado após decisão. Não foi registrada no Google Cloud.
- A configuração informada está em Testing; o token de teste expira em sete dias. Cota confirmada de leitura é 90 req/min/usuário; cota de escrita não foi informada e precisa ser conferida antes de ativar mutations. Google documenta contagem própria para writes e alerta para chamadas sequenciais. Nenhuma alteração de cota foi solicitada. [Google Cloud — Testing](https://support.google.com/cloud/answer/15549945?hl=en#publishing-status), [quota/mutação People API](https://developers.google.com/people/v1/contacts).

## 8. Segurança e permissões do CRM

- Vínculo por `company_id`, usuário ativo, conta Google identificada por `sub` e credenciais cifradas. Uma conta Google conectada a uma empresa não pode ser reutilizada por outra.
- RLS empresa/usuário em contatos, métodos, tags, links, OAuth, mapeamentos, fila, conflitos e histórico; endpoints repetem a autorização server-side. FKs compostas e RPCs verificam tenant em escrita e exclusão.
- Acesso de admin e vendedor deve corresponder à matriz atual de clientes/leads/contadores. Recomendação inicial: OAuth e gestão de conexões somente por administrador; leitura/edição da agenda conforme permissões explicitamente aprovadas. Nenhum seller gate é ampliado nesta etapa.
- OAuth state anti-CSRF, sessão, empresa e identidade Google verificados. Conexão de contatos desconecta/revoga localmente sem chamar `oauth2.revoke`; o Gmail permanece separado.
- Sem conteúdo pessoal em logs; respostas sem tokens; APIs privadas sem cache compartilhado; limites de upload/import, validação de VCF/CSV/XLSX e escape contra fórmula em exportação.
- Exclusão CRM não apaga vínculos/histórico comercial; exclusão Google exige confirmação explícita e fica auditada.

## 9. Etapas de implementação propostas

1. Aprovar modelo, matriz de permissões, contas Google por empresa, retenção e política de exclusão/conflitos.
2. Revisar/reformular a migration S.3 ainda não aplicada; criar modelo local, vínculos, tags, métodos, autorização desacoplada, mapeamentos, outbox, conflitos e histórico. Preparar rollback e testes de duas empresas/usuários em PostgreSQL local.
3. Implementar CRUD e navegação `/contatos`, RLS, pesquisa, paginação, favoritos, etiquetas, vínculos e responsividade/temas.
4. Implementar importação/exportação Excel, CSV e VCF com preview, dedupe assistida e proteções contra CSV injection.
5. Implementar callback OAuth independente e consentimento somente leitura; validar identidade, isolamento e não impacto no Gmail.
6. Implementar sync Google→Nexo completa/incremental, Other contacts somente leitura/copy, tombstones, histórico, quota e falhas.
7. Obter autorização do novo escopo `contacts`, configurar consentimento e callback no Google Cloud somente após aprovação; implementar outbox Nexo→Google com etags, idempotência e conflitos.
8. Integrar links/ações CRM e autocomplete da Central de E-mails respeitando as permissões atuais.
9. Executar testes isolados, testes RLS reais, OAuth de teste e homologação manual de create/update/delete/copy. Só então preparar publicação separada, com aprovação específica.

## 10. Impactos sobre a implementação S.3

### Reaproveitável como código/ideia

- Helpers People para paginação, normalização, mapeamento, state OAuth, limitação e tratamento de tokens expirados.
- Proteções de privacidade, respostas privadas, abort/debounce do autocomplete e consultas de contatos CRM por empresa.
- Experiência de seleção de múltiplos destinatários e origem nos campos Gmail; conteúdo vai continuar útil depois que a agenda independente existir.
- Testes de escopos, token, cursor, dedupe e autocomplete como regressão inicial.

### Não aplicar diretamente

- OAuth S.3 está acoplado à conexão `gmail_connections`, ao e-mail Gmail e a `/api/gmail/callback`; módulo independente precisa conta Google própria e callback dedicado.
- Escopos S.3 são read-only; não incluem `contacts`, filas de escrita, etag/conflict flow, exclusão ou cópia para contatos principais.
- `google_people_contacts` é um espelho de leitura em snapshots, não um cadastro de agenda local completo; não possui organização/responsável/cargo, categorias/tags, links CRM, etag de mapeamento, fila, histórico ou tombstones funcionais para escolhas de exclusão.
- `google_people_connections` FK para `gmail_connections` viola o desacoplamento pretendido.
- O painel `GmailContactsPanel` está dentro da Central de E-mails; no futuro a agenda será `/contatos`. Mantém-se apenas o autocomplete Gmail integrado à fonte local aprovada.

### Arquivos da S.3 já alterados e preservados

- `app/api/gmail/callback/route.ts`, `app/api/gmail/send/route.ts`, `app/email/page.tsx`.
- `app/api/gmail/people/connect/route.ts`, `contacts/route.ts`, `disconnect/route.ts`, `recipients/route.ts`, `sync/route.ts`.
- `components/gmail-workspace.tsx`, `components/gmail-workspace.module.css`, `components/gmail-contacts-panel.tsx`.
- `lib/gmail/people.mjs`, `people-oauth.mjs`, `people-oauth-server.ts`, `people-server.ts`, `message-mime.mjs`.
- `tests/gmail-people-api.test.mjs`, `tests/gmail-attachments.test.mjs`, `tests/gmail-workspace-ui.test.mjs`.
- `supabase/migrations/202611300001_google_people_contacts.sql` e `rollback_202611300001_google_people_contacts.sql`.
- `ETAPA_10_09S_2_CONFIGURACAO_GOOGLE_CLOUD.md`, `ETAPA_10_09S_3_IMPLEMENTACAO_CONTATOS_GOOGLE.md`, `ROADMAP_COMERCIAL.md`.

Na S.3A, somente este planejamento e o roadmap foram atualizados. Não foi alterado nenhum arquivo funcional, migration, OAuth, banco, Google Cloud ou configuração.

## 11. Revisão da migration preparada

A migration local S.3 separa conexão People, estados por origem e snapshot de contatos, e já prepara RLS, isolamento por empresa e cursor cifrado. São ideias úteis para reter. Porém ela vincula People ao Gmail por FK, autoriza o admin que conectou Gmail, modela contatos apenas em leitura, e não contém agenda local, `etag`, `clientData` idempotente, links comerciais, fila, conflito, histórico, tombstone de supressão ou operações `contacts`/Other contacts copy. **Não aplicar a migration atual.** Ela é um rascunho não executado; após aprovação, deve ser revisada integralmente e testada em banco descartável antes de qualquer aplicação.

## Pendências que dependem de aprovação de arquitetura

- Matriz admin/vendedores e compartilhamento de contatos por empresa.
- Uma ou múltiplas contas Google por empresa e quem pode autorizar/desconectar cada conta.
- Se contatos Google entram automaticamente no catálogo CRM ou exigem ação de importação.
- Valores e quotas de escrita na Cloud, consentimento para o escopo amplo `contacts` e eventual verificação Google.
- Política de retenção e dos três caminhos de remoção (somente Nexo, também Google, desvincular).
- Callback dedicado e URIs propostas a cadastrar.
- Regras de precedência dos campos canônicos existentes e associação de um contato a mais de um registro CRM.

Nenhum item acima foi implementado ou configurado nesta etapa.
