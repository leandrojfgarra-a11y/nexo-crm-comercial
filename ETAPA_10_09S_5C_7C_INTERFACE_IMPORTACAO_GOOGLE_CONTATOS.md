# Etapa 10.09S.5C.7C — Interface de importação Google Contatos

**Estado:** implementação local concluída e validada; aguarda aprovação para publicação. Não publicada e sem importação real. A migration `20261211015259_contacts_google_import_jobs.sql` permanece preparada para aplicação controlada.

## Entrega

O painel Google Contatos ganhou uma interface de prévia e acompanhamento ligada ao motor persistente da etapa 7B. A prévia é montada em snapshot de páginas de até 500 conexões; a grade consulta somente 25, 50 ou 100 linhas por vez no PostgreSQL. Pesquisa por nome/telefone/e-mail, situação e seleção global são avaliadas sobre o snapshot inteiro no servidor. A seleção é persistida por `resource_name`, sem trafegar milhares de objetos pelo navegador.

O painel mantém a conta conectada, contadores de mapeados/sincronizados/pendentes/conflitos/erros, última sincronização, histórico, importação e sincronização manual. A confirmação informa a quantidade efetivamente selecionada. O progresso diferencia leitura do snapshot de importação, mostra contadores e permite pausar, retomar, cancelar e reprocessar erros elegíveis. As chamadas do navegador são sequenciais; fechar a janela interrompe novas chamadas, mas conserva a sessão para retomada pelo histórico. Não existe execução em segundo plano após o fim da requisição.

Mensagens de conexão OAuth mantêm confirmação pelo endpoint de status e usam apresentação verde suave no sucesso confirmado. Foram preservados o tema claro/escuro, os controles compactos e o restante da integração Gmail.

## Regra obrigatória de elegibilidade

Somente `people.connections.list` da agenda principal é usado. As chamadas agora especificam `sources=READ_SOURCE_TYPE_CONTACT`, evitando a inclusão do perfil do usuário; `otherContacts` é rejeitado pelas rotas, pelo serviço de sincronização e pelo motor de sessões. A referência Google confirma que a listagem é paginada, aceita `pageSize` até 1000, oferece `totalItems` e permite restringir `sources`; o motor usa página 500 e `totalItems` quando fornecido. [Referência oficial `people.connections.list`](https://developers.google.com/people/api/rest/v1/people.connections/list)

O backend normaliza telefones com a mesma regra de comprimento do validador de canais do CRM (7–15 dígitos), preserva os valores nacionais/internacionais e múltiplos telefones, e remove números inválidos. Contatos sem telefone e com telefones inválidos são contados separadamente e não entram no snapshot selecionável. O snapshot aceita somente itens que tenham telefone válido; o RPC de processamento também valida essa condição antes de criar contato. A sincronização posterior não cria novos registros sem telefone válido; quando um mapeamento existente vem sem telefone, os telefones CRM são preservados. E-mails e demais campos dos contatos elegíveis continuam no snapshot e são importados junto com o telefone. Não se presume WhatsApp, DDD ou DDI.

Como os itens sem telefone não são persistidos por minimização de dados, o filtro “Sem telefone” na tabela retorna zero linhas; o total de ignorados sem telefone aparece no indicador do snapshot. Telefones inválidos são apresentados em contador separado. A grade, por padrão, contém somente registros aptos; qualquer seleção e confirmação permanece sujeita à validação server-side.

## Contratos e persistência

- `POST /api/contatos/google/import/sessions`: cria ou reutiliza sessão ativa para evitar duplicatas por cliques/abas.
- `GET /api/contatos/google/import/sessions/[id]` e `/history`: status autenticado e histórico do usuário, empresa e conta.
- `POST /api/contatos/google/import/sessions/[id]/process`: avança uma página de snapshot ou um lote, com leases e progresso persistente.
- `GET /api/contatos/google/import/preview/page`: busca e pagina o snapshot por offset validado; não consulta toda a agenda a cada filtro.
- `POST /api/contatos/google/import/sessions/[id]/selection`: operações `page`, `filtered`, `all` e `clear`; a seleção global aplica os critérios no banco.
- `POST /api/contatos/google/import/confirm`: exige `sessionId` e confirmação explícita, e inicia a fase de lote.
- `POST /api/contatos/google/import/sessions/[id]/[action]`: pausa, retoma, cancela ou reprocessa falhas conforme o estado.
- `POST /api/contatos/google/sync`: só aceita a fonte principal `contacts` e recusa execução enquanto houver sessão de importação ativa.

A migration 7B preparada foi estendida para suportar o snapshot selecionável: fase `selection`, contadores de contatos encontrados/aptos/sem telefone/inválidos, filtro da seleção, índice de pesquisa, situação por item e seleção persistente. Origem da sessão/item é restringida a `contacts`. O checkpoint de duplicidade separa os predicados de e-mail e telefone para usar o índice existente por empresa/tipo/valor. O rollback seletivo também contempla as novas RPCs e recusa apagar dados de sessões existentes. **Não aplicada em produção.** As RPCs continuam sem EXECUTE para `anon`/`authenticated`; rotas autenticadas derivam usuário/empresa e o servidor valida conta/proprietário. RLS e isolamento por empresa permanecem ativos. Checkpoints usam a fonte `contacts`, não avançam token global de sincronização.

Não houve alteração de policies, grants de produção, OAuth, Gmail, contatos comerciais ou Google. A checagem de importação ativa impede início de sync pela rota e pelo serviço; o lease compartilhado no banco rejeita concorrência incompatível também em chamadas diretas ao processador.

## Arquivos alterados nesta etapa

- `components/contacts-google-sync.tsx` e `components/contacts-workspace.module.css`: painel, estado OAuth e estilos responsivos/temas.
- `components/contacts-google-import-manager.tsx`: tabela, pesquisa debounce, paginação, seleção, andamento e histórico.
- `lib/contacts/google-import-jobs.server.ts`: snapshot paginado, seleção persistente e contratos server-side.
- `lib/contacts/google-people.mjs`: elegibilidade por telefone e rótulo amigável para contatos sem nome.
- `lib/contacts/google-integration.server.ts`: sync principal explícito, bloqueio de `other_contacts`, filtro de novos contatos sem telefone e preservação dos telefones locais existentes.
- Rotas em `app/api/contatos/google/import/` e `app/api/contatos/google/sync/route.ts`.
- `supabase/migrations/20261211015259_contacts_google_import_jobs.sql` e `preparacao-migrations/contacts-google-import/rollback_20261211015259_contacts_google_import_jobs.sql`.
- Testes direcionados JS e fixtures PostgreSQL em `tests/contacts-google-import-*`; atualização do teste de contrato `tests/contacts-google-sync.test.mjs`.

Os helpers antigos de prévia integral e confirmação síncrona, sem callers ativos, foram removidos para que a interface/rotas não possam reativar acidentalmente o caminho de carregar toda a agenda numa requisição.

As alterações locais não relacionadas foram preservadas.

## Validação

Fixtures são sintéticas. Cobrem seleção e filtros globais sobre snapshot, contatos sem telefone/inválidos rejeitados no checkpoint, números internacionais e múltiplos, nome ausente, gravação idempotente, retry/falha parcial, isolamento, concorrência, Gmail preservado e fonte principal. Testes de interface validam contrato de paginação e respostas limitadas; não houve dados pessoais reais.

| Verificação | Resultado |
|---|---|
| Testes direcionados de importação e sync Google | PASS, 29/29 |
| Suíte `node --test` | PASS, 441/441 |
| TypeScript (`tsc --noEmit`) | PASS |
| ESLint em novos componentes, rotas, serviço e testes | PASS |
| ESLint em `google-integration.server.ts` | PASS com `no-explicit-any` desativado; lint estrito aponta 29 usos `any` legados no módulo compartilhado |
| Build Next.js 16.3.1 | PASS; rotas de importação compiladas e 63 páginas estáticas geradas |
| PostgreSQL 17 descartável | PASS; bootstrap, migration, volumes, comportamento, concorrência, rollback e reaplicação; sem Docker nem banco remoto |
| `git diff --check` | PASS; apenas avisos de normalização LF/CRLF |
| Teste funcional em navegador autenticado | não disponível neste ambiente sem sessão de usuário; não iniciado acesso OAuth |

### Métricas PostgreSQL local

Os números abaixo medem o RPC de processamento depois do snapshot. São dados sintéticos e **não estimam** Vercel, rede, People API ou Supabase remoto.

| Volume | Lote | RPCs | Tempo do processamento SQL |
|---:|---:|---:|---:|
| 100 | 25 | 4 | 44 ms |
| 1.000 | 25 | 40 | 390 ms |
| 1.000 | 50 | 20 | 843 ms |
| 1.000 | 100 | 10 | 791 ms |
| 5.000 | 25 | 200 | 3.905 ms |
| 8.880 | 25 | 356 | 12.723 ms |
| 10.000 | 25 | 400 | 17.084 ms |

No ensaio inicial, antes da correção do checkpoint, snapshots grandes ficaram CPU-bound e foram interrompidos somente no cluster descartável. A verificação de duplicidades foi separada em dois `EXISTS` indexáveis (e-mail e telefone). A execução completa posterior passou para 8.880 e 10.000 com lote 25. Lotes 50/100 foram medidos em 1.000 registros; o resultado não foi extrapolado para 10.000. O lote padrão permanece 25 até medição autorizada com latência real.

Os cenários PostgreSQL passaram por snapshot e seleção global, contatos sem telefone/inválidos rejeitados no checkpoint, nome ausente, dois telefones num contato, e-mail preservado, gravação idempotente, retry 429/503, retomada de lease, pause/resume/cancel, isolamento, falha transacional entre contato e mapping, concorrência entre claims, rollback e reaplicação da migration. Nenhuma tabela remota foi tocada.

## Limitações e sequência segura

1. Revisar o diff seletivo da migration, RPCs, rotas, painel e testes. As validações locais desta etapa foram concluídas.
2. Fazer backup/precheck conforme procedimento já homologado para migrations, aplicar `20261211015259_contacts_google_import_jobs.sql` uma única vez em produção e validar tabelas, constraints, RPCs e privilégios pelo postcheck correspondente. Esta etapa não executou esse procedimento.
3. Publicar depois o snapshot da aplicação compatível com essa migration; executar apenas deploy seletivo aprovado.
4. Validar visualmente com sessão autorizada e fixture/sandbox; somente após aprovação, planejar uma importação real pequena, acompanhada e explicitamente autorizada.

Não foram executados commit, push, deploy, migration remota, OAuth, sincronização real, importação real, alteração de contatos, Google Cloud ou configuração Vercel.
