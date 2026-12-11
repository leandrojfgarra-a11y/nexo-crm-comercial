# Etapa 10.09S.5C.7B — Motor de importação Google Contatos

**Estado:** implementação local concluída; aguarda aprovação para a próxima etapa de interface e homologação. Nenhuma importação real, migration remota ou publicação foi executada.

## Arquitetura entregue

A confirmação de importação agora cria uma sessão persistente (`202 Accepted`) em vez de processar todos os contatos dentro da requisição original. O trabalho é conduzido por chamadas autenticadas e curtas à API: captura de uma página Google, gravação do checkpoint, processamento de um lote, consulta de progresso e comandos de controle. Não há worker em memória ou execução que dependa de continuar depois da resposta HTTP.

A migration incremental `supabase/migrations/20261211015259_contacts_google_import_jobs.sql` cria sessões e itens de snapshot. A sessão guarda empresa, conta, usuário proprietário, fonte, fase, cursor de página criptografado, tamanho do lote, lease, retry, timestamps e contadores. Os itens guardam `resource_name`, snapshot necessário para importação, estado e tentativas. A chave única por sessão/recurso e o `ON CONFLICT DO NOTHING` tornam a captura de página repetível. Uma sessão ativa por conta impede jobs incompatíveis simultâneos.

As RPCs reservam trabalho com locks e `SKIP LOCKED`, lease expirável e checkpoint transacional. A captura de cada página aceita no máximo 500 pessoas. O processamento de cada contato ocorre em subtransação PostgreSQL: contato, meios, mapping e estado do item são confirmados juntos ou desfeitos juntos. Erros temporários de banco recebem retry limitado; falhas permanentes e conflitos ficam registrados no item. Duplicidades por telefone/e-mail são importadas como conflito para revisão, sem mesclagem automática.

O fluxo grava os contatos como privados, preserva os meios existentes, não cria fila de gravação Google e deixa `sync_enabled=false` / `local_only`. Assim, essa etapa é unidirecional Google → CRM. Cancelamento interrompe checkpoints futuros e marca itens pendentes como cancelados; pausas e falhas podem ser retomadas. Token de página expirado descarta o snapshot parcial e reinicia a coleta do zero, sem remover contatos já importados.

## API local

- `POST /api/contatos/google/import/sessions`: inicia sessão com confirmação explícita e, opcionalmente, seleção validada de `resource_name`.
- `GET /api/contatos/google/import/sessions/[id]` e `/history`: progresso individual e histórico de sessões do usuário/conta.
- `POST /api/contatos/google/import/sessions/[id]/process`: avança uma página de snapshot ou um lote de banco. A função declara `maxDuration = 30`, mas retorna após uma unidade de trabalho.
- `POST /api/contatos/google/import/sessions/[id]/[action]`: pausa, retoma, cancela ou reprocessa falhas.
- `GET /api/contatos/google/import/preview/page`: contrato paginado para a futura interface de revisão.
- `POST /api/contatos/google/import/confirm`: agora inicia uma sessão para uma fonte por vez.

Todas as operações obtêm identidade e empresa pelo contexto autenticado, conferem o proprietário da conta e filtram leituras por empresa, conta e usuário. Snapshot e cursores só são lidos por código server-only. Respostas de status não incluem e-mail, token, snapshot ou cursor. As tabelas mantêm RLS e não concedem acesso direto a `anon`/`authenticated`; somente `service_role` recebe os privilégios das tabelas e RPCs desta migration.

## Lote e limites

Foram aceitos lotes de 25, 50 e 100. O padrão é **25** até medição de latência real de Supabase/Vercel. O banco local favoreceu tamanhos maiores em tempo total; o padrão conservador reduz o trabalho atômico por chamada e conserva margem para latência externa. O RPC para após 15 segundos, a chamada People tem timeout de 12 segundos e espera por rate limit limitada a 1 segundo. 429/`Retry-After` e 5xx liberam o lease e usam backoff persistente; GET da People não é repetido dentro da mesma função.

## Arquivos desta etapa

- `lib/contacts/google-import-jobs.server.ts` e rotas de sessões/processamento/prévia.
- `app/api/contatos/google/import/confirm/route.ts`: migração da confirmação para criação de sessão.
- `components/contacts-google-sync.tsx`: mensagem informa início do processamento e aponta o progresso para a próxima interface.
- `lib/contacts/google-integration.server.ts`: espera de rate limit configurável pelo motor, preservando o comportamento dos consumidores existentes.
- Migration e rollback seletivo em `preparacao-migrations/contacts-google-import/rollback_20261211015259_contacts_google_import_jobs.sql`.
- Fixtures PostgreSQL, testes de volume, comportamento, concorrência e memória em `tests/contacts-google-import-*`.

Nenhum arquivo de OAuth, credenciais, Gmail, Trello, clientes, leads, oportunidades, vendedores ou comissões foi alterado por esta etapa. As alterações locais não relacionadas que já estavam na árvore foram preservadas.

## Resultados de validação local

PostgreSQL 17 descartável foi iniciado em diretório TEMP e limitado a `127.0.0.1`; sem Docker e sem conexão remota. Fixtures usam exclusivamente identidades e contatos sintéticos. Foram aplicadas a migration e sua reversão **somente nesse cluster temporário**, e a migration foi reaplicada no mesmo cluster como teste. O cluster foi parado e removido pelo executor.

| Pessoas sintéticas | Lote | Chamadas de processamento | Tempo no PostgreSQL local |
|---:|---:|---:|---:|
| 100 | 25 | 4 | 46 ms |
| 1.000 | 25 | 40 | 360 ms |
| 5.000 | 25 | 200 | 3.146 ms |
| 8.880 | 25 | 356 | 8.840 ms |
| 10.000 | 25 | 400 | 12.434 ms |
| 10.000 | 50 | 200 | 9.417 ms |
| 10.000 | 100 | 100 | 8.032 ms |

O tempo é do processamento RPC no cluster local e não inclui criação da fixture, requisições HTTP, Google People API, rede, Supabase remoto ou Vercel. Não pode ser usado como previsão de duração de produção. Um teste separado manteve uma página sintética de até 500 pessoas por vez: processo Node observou RSS máximo de 87.339.008 bytes (baseline 57.753.600) e heap usado máximo de 21.467.976 bytes (baseline 4.405.048), percorrendo os cinco volumes. É medição do processo Node local, sem representar o runtime ou pico de memória Vercel.

Passaram também: disputa real entre dois processos `psql` (um lease e um `busy`); tentativa de acesso por outro usuário; expiração e recuperação de lease; pausa, retomada e cancelamento; backoff limitado (429/503); reinício após cursor expirado; falha injetada entre contato e mapping com rollback integral e retry idempotente; conflito sem mesclagem; contato sem nome/meios; e negação de leitura/RPC a papéis públicos. Rollback e reaplicação local da migration passaram.

| Validação | Resultado |
|---|---|
| Suíte disponível (`node --test`) | 439/439 passaram |
| Testes direcionados do motor | 5/5 passaram |
| TypeScript (`tsc --noEmit`) | passou |
| ESLint nas novas rotas, motor, componente e teste | passou |
| ESLint no arquivo legado de integração com `no-explicit-any` desativado | passou; o lint estrito identificou 35 usos `any` anteriores nesse arquivo compartilhado |
| Build Next.js 16.3.1 / Turbopack | passou; rotas novas geradas |
| `git diff --check` | passou; Git apenas reportou avisos preexistentes de normalização LF/CRLF |

## Limitações e próximos passos

- A migration está preparada, não aplicada em produção; precisa de revisão e aplicação controlada antes de homologar endpoints dependentes dela. O arquivo de rollback recusa remover sessões/itens existentes.
- A interface desta etapa ainda não apresenta tabela completa, seleção, barra de progresso, controles de pausa/cancelamento ou relatório final. A mensagem do botão foi ajustada para não sugerir que importação terminou; construir e homologar a experiência é a etapa seguinte.
- As medições de banco e Node são exclusivamente locais. Antes de escolher 50/100 como padrão, medir p95 com latência real em ambiente autorizado e avaliar quotas/tempo efetivo Vercel.
- A sessão registra o histórico e os contadores agregados; as falhas mantêm código sanitizado por item, sem corpo Google/Supabase ou dados pessoais em logs.
- Não houve leitura ou cópia dos 8.880 contatos reais, nova autorização OAuth, gravação em banco remoto, alteração Google, Gmail, publicação, commit ou push.

## Documentação consultada

- [Google People API — `people.connections.list`](https://developers.google.com/people/api/rest/v1/people.connections/list) e [Google People API — `otherContacts.list`](https://developers.google.com/people/api/rest/v1/otherContacts/list): paginação e sync tokens.
- [Vercel Functions — duração](https://vercel.com/docs/functions/configuring-functions/duration) e [limitações](https://vercel.com/docs/functions/limitations): orçamento por invocação e limites aplicáveis.
- [Supabase — funções PostgreSQL](https://supabase.com/docs/guides/database/functions): RPC, `SECURITY DEFINER` e restrição de privilégios.

**Conclusão:** o caminho de confirmação agora é incremental, persistente e testado localmente até 10.000 registros sintéticos. Não executar importação real nem considerar a função homologada em produção. Aguardar aprovação para a etapa seguinte de interface e homologação.
