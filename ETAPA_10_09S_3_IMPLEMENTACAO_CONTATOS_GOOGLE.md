# ETAPA 10.09S.3 — Implementação Google People API e contatos CRM

## Estado

Implementação preparada localmente com base no commit `87c8915e95d9a85bb53e94a6c2dc7610645b1208`. Aguarda aprovação administrativa para validar e aplicar a migration em ambiente de teste. **A migration não foi executada**, e nada foi publicado.

O resultado da homologação de desempenho 10.09R.2 informado pelo administrador foi registrado: 2 operações mais rápidas, 10 normais, nenhum erro ou lentidão relatada. É observação qualitativa, sem medições p50/p95. Ver [ETAPA_10_09R_2_HOMOLOGACAO_DESEMPENHO_GMAIL.md](ETAPA_10_09R_2_HOMOLOGACAO_DESEMPENHO_GMAIL.md).

## Arquitetura implementada

### OAuth opcional e isolado

- A ação **Conectar contatos Google** inicia consentimento adicional com somente `contacts.readonly` e `contacts.other.readonly`; não altera `GMAIL_SCOPES` nem o endpoint de conexão Gmail.
- O fluxo reutiliza o `GMAIL_REDIRECT_URI` e o callback `/api/gmail/callback`, diferenciando o callback People pelo cookie próprio. Não exige uma nova URI se o callback já cadastrado corresponder à configuração existente.
- State HMAC assinado é vinculado a usuário, empresa, conexão Gmail, nonce e validade de dez minutos; cookie é `HttpOnly`, `SameSite=Lax` e limitado ao callback.
- O retorno valida contexto de administrador/empresa ativa, state e identidade verificada do Google. O e-mail precisa coincidir com a conta Gmail vinculada.
- Tokens People são cifrados com a rotina de criptografia existente e persistidos em campos exclusivos. Refresh token é mantido separado; se o Google não devolver um token renovável na primeira autorização, a conexão People não é salva e o Gmail não é usado como fallback. Uma autorização anterior de People pode manter somente seu próprio refresh token.
- Consentimento parcial habilita somente a fonte concedida. Fonte sem permissão limpa seu espelho e cursor local. Recusa, expiração e desconexão de contatos não revogam o grant Google compartilhado e não afetam o Gmail.

### Sincronização

- `people.connections.list` e `otherContacts.list` são consultados somente por ação manual. Nenhuma sincronização acontece ao abrir a Central de E-mails ou ao digitar no autocomplete.
- Page size Google: 500. `pageToken` é percorrido sequencialmente e parâmetros/máscaras ficam estáveis entre as páginas; sync token é independente por origem.
- Uma sincronização completa ou incremental escreve em snapshot de staging. Para incremental, a base ativa é copiada e os deltas/deleções são aplicados ao staging. A troca do snapshot ativo só ocorre depois de todas as páginas e do novo `nextSyncToken`; falhas mantêm a última base completa.
- HTTP 410/`EXPIRED_SYNC_TOKEN` descarta somente o staging daquela fonte e reinicia uma carga completa. HTTP 401 exige nova autorização; 403 remove a permissão/fonte afetada; 429 e 5xx recebem até duas tentativas adicionais com espera de 500/1.000 ms. Falhas não publicam um snapshot incompleto.
- Leases de banco evitam sincronizações simultâneas da mesma fonte. A função `reserve_google_people_request` reserva slots na conexão e serializa chamadas entre instâncias, com 700 ms entre chamadas (~86/min), abaixo da cota de 90/min informada. Os parâmetros `requestSyncToken`, máscara e tipo de origem permanecem constantes em full/incremental sync.

### Persistência mínima e isolamento

`google_people_connections` mantém conexão, identidade, status, escopos concedidos e tokens cifrados. `google_people_sync_states` mantém cursor cifrado, datas/estado e controle de snapshot/lease por origem. `google_people_contacts` mantém somente nome, e-mails e telefones disponíveis, valores normalizados, `resource_name`, origem e datas. Não são armazenados fotos, endereços, aniversários, notas nem JSON bruto.

A migration preparada inclui chaves estrangeiras compostas company/conexão, índices de página e pesquisa, RLS em todas as tabelas e funções `SECURITY INVOKER`. As rotas resolvem o tenant no servidor; consultas e escritas filtram empresa, usuário administrador e conexão Gmail correspondente. O RPC de listagem combina CRM e Google, deduplica por e-mail normalizado antes da paginação e preserva as origens.

Desconectar contatos apaga somente sua conexão local, tokens, cursores e contatos via cascade, sem chamar OAuth revoke. Excluir/desconectar Gmail remove sua relação People pela chave estrangeira e preserva a regra existente de uma conexão Gmail por empresa.

### Interface e destinatários

- Opção **Contatos** é interna à Central de E-mails. A lista tem busca dinâmica com debounce/abort, paginação de 10/25/50/100, filtros Todos/Google/Outros contatos/CRM, origem, telefone, último sync e ações de conectar, sincronizar, desconectar e escrever.
- O autocomplete dos campos Para/Cc/Cco combina contatos Google locais, clientes, leads e contadores existentes, identifica origens e deduplica e-mails. Tem chips removíveis, digitação manual, teclado, debounce, limite de resultados e descarte de resposta obsoleta. Não chama People API por tecla e não cria registros CRM.
- Gmail continua operável sem a migration ou sem consentimento People. A tela só consulta contatos quando aberta; APIs People respondem `private, no-store`.

## Configuração Google Cloud

O estado informado pelo administrador está registrado em [ETAPA_10_09S_2_CONFIGURACAO_GOOGLE_CLOUD.md](ETAPA_10_09S_2_CONFIGURACAO_GOOGLE_CLOUD.md). Nenhuma credencial ou configuração Cloud foi alterada. Não é necessária uma nova URI callback se o `GMAIL_REDIRECT_URI` já cadastrado apontar para `/api/gmail/callback`. O modo **Testing** implica reautorização após sete dias para o usuário de teste.

## Arquivos incluídos nesta implementação local

- `app/api/gmail/callback/route.ts`, `app/api/gmail/send/route.ts`, `app/email/page.tsx`.
- `app/api/gmail/people/connect/route.ts`, `contacts/route.ts`, `disconnect/route.ts`, `recipients/route.ts`, `sync/route.ts`.
- `components/gmail-workspace.tsx`, `components/gmail-workspace.module.css`, `components/gmail-contacts-panel.tsx`.
- `lib/gmail/people.mjs`, `people-oauth.mjs`, `people-oauth-server.ts`, `people-server.ts`, `message-mime.mjs`.
- `supabase/migrations/202611300001_google_people_contacts.sql` e `supabase/migrations/rollback_202611300001_google_people_contacts.sql` (rascunhos, não executados).
- `tests/gmail-people-api.test.mjs` e ajustes dos testes Gmail `gmail-workspace-ui.test.mjs` e `gmail-attachments.test.mjs`.
- `ROADMAP_COMERCIAL.md`.

Arquivos anteriormente modificados por outras tarefas foram preservados. Não houve alteração de outros módulos nesta implementação.

## Migration e rollback

A migration foi revisada estaticamente para compatibilidade com o schema comercial existente: `crm_companies`, `gmail_connections`, `people`, `customers`, `leads`, `accountants`, `current_crm_company_id()` e `is_crm_admin()`. A migration verifica pré-requisitos, cria tabelas/índices/FKs, RLS, RPCs de sincronização, limitação distribuída e busca. Não foi executada em Supabase local, staging ou produção. O rollback preparado remove funções/tabelas exclusivas People e o índice auxiliar da FK. Deve ser avaliado antes de qualquer aplicação, pois remove o espelho local de contatos e tokens People.

Os testes desta etapa são automatizados com dados e respostas simuladas e leitura estática de políticas. **Não equivalem a execução PostgreSQL/RLS real** nem comprovam isolamento contra uma sessão de outra empresa em banco. Não acessar contatos reais foi deliberado.

## Validação

- **Suíte Gmail:** 73/73 testes passaram — os 58 testes existentes e 15 testes de People API/integração.
- **TypeScript:** `npx.cmd tsc --noEmit` passou.
- **Build:** `npm.cmd run build` passou com Next.js 16.3.1/Turbopack. O prebuild gerou `public/gmail-spreadsheet-preview.worker.js` (538.820 bytes); o artefato é gerado, ignorado pelo Git e não foi adicionado ao conjunto de alterações.
- **Diff:** `git diff --check` passou sem erros de whitespace. O Git mostrou apenas avisos de normalização LF/CRLF já associados a arquivos alterados no workspace.
- **Integridade:** varredura UTF-8 e espaços finais passou nos 24 arquivos Gmail, relatórios, migration, rollback e roadmap desta etapa.
- **Escopos:** teste estático confirmou que `GMAIL_SCOPES` mantém `openid`, `email`, `gmail.readonly` e `gmail.send`; People usa apenas os dois escopos de contatos.

Os testes usam payloads fictícios e verificações estáticas; não fizeram chamada autenticada à People API, leitura de contatos reais, execução de migration, teste RLS real em PostgreSQL ou envio de e-mail.

## Limitações e pendências

- Aprovação do administrador para testar a migration em banco isolado e inspecionar RLS com usuários de duas empresas.
- Aprovação para aplicação da migration; nenhuma migration de produção foi executada.
- Homologação OAuth People com o usuário de teste e confirmação manual da conta, escopos concedidos e callback registrado.
- No modo Testing, refresh tokens expiram em sete dias; a UI oferece reconexão de contatos independente do Gmail.
- Sincronizações extensas são executadas dentro da requisição manual. A quota é respeitada com slots distribuídos, mas o tempo máximo de execução para agendas muito grandes deverá ser validado antes de produção; não há job de background nesta entrega.
- A quota e o estado do app no Google Cloud foram fornecidos pelo administrador; não foram consultados via API nem alterados.

## Referência técnica

- [Google People API — people.connections.list](https://developers.google.com/people/api/rest/v1/people.connections/list/): exige parâmetros consistentes entre páginas/sync, expõe 410 após expiração e suporta máscara `personFields` e `requestSyncToken`.
- [Google People API — otherContacts.list](https://developers.google.com/people/api/rest/v1/otherContacts/list): campos e tokens de sincronização para outros contatos.
- [Google Cloud — audiência e status de publicação OAuth](https://support.google.com/cloud/answer/15549945?hl=en#publishing-status): usuários de teste e expiração de sete dias.


## Nota de atualização — escopo independente aprovado na S.3A

Este documento registra o protótipo People anterior acoplado ao Gmail e não descreve o fluxo independente atual do módulo Contatos. A implementação da S.3C não usa essas rotas/tabelas, não exige que a conta de Contatos corresponda à identidade Gmail e não altera a conexão Gmail. O código histórico foi preservado; o rascunho SQL 001 foi arquivado fora de `supabase/migrations/`. Consulte `ETAPA_10_09S_3C_SINCRONIZACAO_BIDIRECIONAL_GOOGLE.md`.
