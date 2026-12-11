# ETAPA 10.09S.5C.7A — Auditoria de importação Google Contatos em grande volume

**Data:** 10/12/2026
**Estado:** auditoria concluída; implementação e publicação não autorizadas nesta etapa.
**Escopo:** inspeção estática do fluxo, leitura das migrations existentes e benchmark local sintético. Nenhum OAuth, importação, banco de produção ou sincronização foi executado.

## Conclusão executiva

A listagem paginada e a prévia percorreram 8.880 registros, conforme a evidência da homologação. O código mantém a coleta da prévia limitada a uma página de 500 contatos por vez e devolve no máximo 50 itens de exemplo. O benchmark local do coletor confirmou paginação e consumo dos cinco volumes fictícios solicitados.

Isso **não comprova** que a confirmação de importação de 8.880 contatos terminará dentro do limite de uma função Vercel. A confirmação chama `runPull` e processa cada contato sequencialmente, com várias idas ao Supabase por registro; executa todas as páginas numa única requisição HTTP e não salva checkpoint por página/contato. Em falha, contatos persistidos antes do erro permanecem no banco, mas o cursor de sincronização só é gravado no final. A repetição é parcialmente protegida pelo mapeamento Google, porém existe uma janela de gravação incompleta entre inserir o contato, seus meios e o mapping.

**Recomendação:** não confirmar os 8.880 contatos com o endpoint atual antes de implementar processamento retomável em lotes e contadores persistentes, ou demonstrar por ensaio integrado representativo que o endpoint atual conclui com margem segura. A homologação OAuth e a prévia não são homologação da importação.

## Fluxo e capacidade observados no código

Referências principais: `lib/contacts/google-integration.server.ts` (`fetchAllSource`, `applyImportedPerson`, `runPull`, `previewGoogleContactsImport`, `importGoogleContactsAfterConfirmation`), rotas `app/api/contatos/google/import/{preview,confirm}/route.ts`, `lib/contacts/google-people.mjs` e `components/contacts-google-sync.tsx`.

| Área | Implementação atual | Avaliação para 8.880 |
|---|---|---|
| People API | `fetchAllSource` usa `pageSize=500`, `pageToken` e consome sequencialmente todas as páginas. Para conexões, solicita sync token no full sync. | 18 respostas de página para 8.880. O volume está dentro do limite documentado de até 1.000 por página. |
| Prévia | Percorre todas as páginas; busca mappings por página; busca possíveis matches de método por identifiers em chunks implícitos de página (até 1.000 identifiers) e limita resultados a 5.000. Mantém só 50 exemplos em memória. | Faz várias consultas e varre todo o volume antes de responder. A resposta HTTP não carrega os 8.880 registros. Busca de duplicidade pode omitir identificadores além do primeiro conjunto de 1.000 por página; limite `5.000` pode truncar correspondências. |
| Confirmação | Corpo contém apenas fontes e confirmação booleana. Chama `runPull`, que pagina e processa cada pessoa sequencialmente. | Não há envio de milhares de registros pelo cliente; o gargalo é a duração das chamadas externas e sequenciais servidor a servidor. |
| Gravações por contato novo | Consulta mapping; consulta categoria; insere contato; insere meios (se houver); upsert mapping. Há ainda consultas/atualizações para itens existentes e renovação da lease a cada 50 itens. | Ordem de grandeza de 4–5+ operações Supabase por contato novo, sem contar a reconciliação de full sync e as páginas Google. Para 8.880, potencialmente dezenas de milhares de round trips. Não foi medido contra um banco. |
| Memória | No callback de página, `fetchAllSource` não acumula `rows`; o lote de página é processado e descartado. A prévia retém 50 amostras e contadores. | Uso de memória do algoritmo de paginação é aproximadamente limitado por página, mas há objetos da resposta de até 500 pessoas e payloads transitórios. Não foi medida memória de runtime Vercel. |
| Timeout | Rotas não definem `maxDuration`; `vercel.json` só declara cron. Plano e Fluid Compute do deployment não foram consultados nesta auditoria. | Limite efetivo de produção permanece incerto. Documentação atual distingue Fluid Compute (Hobby até 300 s) de projetos sem Fluid Compute (Hobby default 10 s, máximo configurável 60 s). Uma só função para 8.880 itens é arriscada em qualquer cenário sem medição. |
| Resposta | Preview devolve até 50 exemplos; confirmação devolve resumo agregado das fontes. | Ambos estão muito abaixo do limite geral de 4,5 MB para resposta documentado pela Vercel; confirmação não envia os contatos importados de volta. |
| Erros parciais | Exceção interrompe o loop completo; registra a execução como erro e libera lease. `summary.errors` não é incrementado no caminho observado. Não há checkpoint de página nem erro individual por contato. | Gravações anteriores não sofrem rollback. O usuário não recebe resultado por item e não consegue distinguir inseridos antes da falha de pendentes. |
| Retomada | Novo full pull relê a fonte. A lease de 5 min é renovada a cada 50 pessoas. `sync_token_encrypted`/snapshot só são atualizados após completar a coleta. | É possível tentar de novo após expirar/liberar lease, mas não é retomada do ponto de interrupção. Pode repetir leituras e gravações. |
| Idempotência | `google_contact_mappings` tem unicidade por `(google_account_id, source, resource_name)`; contatos já mapeados são atualizados no replay. | Protege o caminho normal contra importar de novo um resource já mapeado. Não torna atômicos contato + métodos + mapping: falha antes do mapping pode deixar contato órfão e o retry criar outro contato. |
| Isolamento | Contexto deriva tenant do usuário autenticado; consultas/gravações operacionais incluem `company_id`, conta Google e fonte, e as policies existentes restringem a conta vinculada a `connected_by`. | Isolamento por empresa/usuário está presente no fluxo revisado; preservar os filtros ao implementar lotes. |
| Gmail | Google Contatos tem OAuth, tabela de conta, rotas e tokens separados; a importação usa `google_contacts_*` e `crm_contacts`. | Não alterar fluxo/tokens Gmail. |

### Riscos concretos

1. **Timeout e resposta perdida:** a requisição única pode exceder o tempo de função após já ter gravado parte dos contatos. O browser só recebe sucesso/erro final e não há API de progresso.
2. **Persistência parcial:** cada pessoa requer múltiplas operações separadas. Falha entre insert de CRM, insert de meios e upsert de mapping pode deixar dados incompletos; a execução não tem transação por pessoa nem compensação.
3. **Retry não equivale a retomada:** o cursor incremental e o snapshot só são gravados ao final. Reiniciar volta a ler a fonte inteira. Mappings tornam o replay em geral recuperável, mas não cobrem a janela anterior ao mapping.
4. **Contagem e duplicidades da prévia:** há amostra de 50 sem paginação/pesquisa/seleção. A detecção consulta no máximo 1.000 identifiers distintos por página e aplica `.limit(5000)` na busca CRM; os números exibidos podem não refletir todos os casos em páginas com muitos meios por pessoa ou CRM muito grande.
5. **Operações de reconciliação sem paginação explícita:** no full sync inicial de `contacts`, a busca de mappings não vistos é carregada numa consulta única antes da reconciliação. Em contas grandes, o limite do endpoint Data API/paginação pode afetar a conclusão, além do processamento por item.
6. **Quota Google:** o código reserva slots e classifica/retry de GETs para 429/5xx; as chamadas de listagem somam 18 páginas para 8.880. O limite numérico efetivo depende das quotas do projeto Google Cloud e do tipo de operação. A documentação informa quota adicional fixa na primeira página do full sync que não pode ser aumentada; não foi consultado o console e nenhum número específico é afirmado.

## Interface atual e proposta

O modal existente exibe o total, totais já vinculados/possíveis duplicidades e até 50 registros, sem lista completa. Não oferece busca, paginação, filtros de telefone/e-mail ou seleção por linha; confirmar a ação usa `window.confirm` para todo o total. A evidência de 0 vinculados e 0 duplicidades pode ser exibida, mas o usuário não consegue revisar os 8.880 individualmente antes da confirmação. A interface também mostra mensagem geral de conclusão, embora a resposta tenha totais agregados por sync, e não relatório item a item. O retorno OAuth usa a mesma classe de aviso âmbar para sucessos e falhas, então a proposta diferencia sucesso com cor verde.

Proposta para etapa de implementação:

- Modal com resumo separado: novos, já vinculados, possíveis duplicidades e sem dados de contato.
- Tabela acessível com nome (fallback “Contato sem nome”), e-mail, telefone e situação; valores apresentados com escape/renderização normal de React.
- Pesquisa dinâmica local sobre a página carregada; filtros de presença de telefone/e-mail; paginação de 25/50/100.
- Seleção individual e “selecionar resultados filtrados”, incluindo total selecionado explícito; itens duplicados inicialmente desmarcados para revisão, sem mesclagem automática.
- Sucesso OAuth em estilo verde separado de mensagens de erro/aviso; preservar contraste claro/escuro e atualizar status conforme padrão atual.
- Não carregar todos os 8.880 detalhes no browser para seleção: API de preview deve usar paginação/cursor e a seleção deve ser enviada ao job de importação em referência compacta ou persistida no servidor.

## Arquitetura recomendada para alto volume

Manter Next.js/React/TypeScript, Supabase e Vercel. Introduzir, após aprovação, um job persistente de importação e endpoint de início/status/continuação, usando tabelas/estrutura já disponível quando compatível, ou propor migration nova apenas se necessário e sujeita a homologação separada.

1. Criar execução com `company_id`, `google_account_id`, `source`, usuário, estado, contadores, lease e cursor de página; validar identidade/tenant em todas as leituras e atualizações.
2. Processar lotes limitados (por exemplo, 100–250 itens ou limite por duração), com deadline interno e checkpoints depois de cada lote. Não prender o trabalho a uma única requisição do navegador.
3. Tornar a gravação de cada contato atômica/idempotente: chave de origem estável (`account + source + resource_name`), transação/RPC segura ou fluxo staged que reconcilie os órfãos. Não usar nome/e-mail como chave única nem mesclar duplicados automaticamente.
4. Persistir resultados por lote e contadores: importados, atualizados, já vinculados/ignorados, duplicidades para revisão, pendentes e erros sanitizados. Manter erro específico por item sem salvar dados pessoais nos logs.
5. Retomar de forma segura pelo cursor Google e checkpoint do lote; só publicar o sync token final após ciclo completo. Definir comportamento de token expirado e retomada sem reprocessamento destrutivo.
6. Limitar concorrência/rate por usuário e respeitar `Retry-After`/429. Medir chamadas e observar quota no console Google Cloud antes de alterar configuração.
7. UI consulta progresso, permite cancelamento cooperativo e mostra relatório final. Cancelamento não deve deixar lease presa nem marcar sync token como concluído.
8. Prévia usa identificação de duplicidade em lote paginado completo, com limites explícitos, sem truncar silenciosamente; seleção persiste no servidor ou referencia IDs de recursos validados.

Antes de definir tamanho final do lote, fazer benchmark integrado de staging com latência realista de Supabase/People, falhas simuladas e volume 10k. Escolher lote por p95 de duração, memória e quotas, deixando margem grande para o limite máximo da função.

## Teste local sintético realizado

Executado localmente no coletor atual `collectGooglePeoplePages`, com pessoas totalmente fictícias (`people/fake-N`, e-mail `.invalid`, telefone sintético), páginas simuladas de 500 e `nextSyncToken` fictício. O script temporário ficou fora do repositório e foi removido após execução.

| Contatos | Consumidos | Páginas simuladas | Tempo local do coletor | Delta observado de heap |
|---:|---:|---:|---:|---:|
| 100 | 100 | 1 | 0,20 ms | 212.272 bytes |
| 1.000 | 1.000 | 2 | 0,21 ms | 264.864 bytes |
| 5.000 | 5.000 | 10 | 1,23 ms | 32.560 bytes |
| 8.880 | 8.880 | 18 | 1,00 ms | 1.031.232 bytes |
| 10.000 | 10.000 | 20 | 1,40 ms | 145.720 bytes |

Esses valores medem somente um loop mock em Node no ambiente local; o delta do heap é uma amostra sujeita a GC/JIT e não uma medição de pico. Não cobre serialização real de Google, latência/limites Supabase, gravações, quota Google, Vercel, concorrência, falhas nem throughput de rede. Logo, serve como verificação funcional do paginador com volumes artificiais, não como prova de capacidade do endpoint de confirmação.

## Documentação externa consultada

- Google People API `people.connections.list`: `pageSize` válido de 1 a 1.000; token de sync expira após sete dias; a primeira página de full sync tem quota adicional fixa não aumentável; páginas subsequentes devem manter parâmetros consistentes. [Documentação oficial](https://developers.google.com/people/api/rest/v1/people.connections/list/)
- Limites de execução Vercel variam conforme Fluid Compute e configuração; sem Fluid, limites Hobby menores. Respostas têm limite geral de 4,5 MB. Há anúncio de beta pública para corpo de requisição até 20 MiB mediante opt-in e configuração de memória específica, não habilitado nesta auditoria e desnecessário para o corpo pequeno da confirmação. [Limites de Functions](https://vercel.com/docs/functions/limitations), [duração máxima](https://vercel.com/docs/functions/configuring-functions/duration), [beta de request body](https://vercel.com/changelog/vercel-functions-now-support-request-bodies-up-to-20mib)
- A quota efetiva da People API é conferida no projeto Google Cloud; não há valor numérico presumido neste relatório. As operações de listagem e sincronização não constituem um único custo constante por contato.
- Supabase JS aceita operações em array/bulk upsert, mas isto não basta para atomicidade entre tabelas CRM/mapping nem substitui validação de tamanho de payload e constraints. [Referência JS upsert](https://supabase.com/docs/reference/javascript/upsert)

## Validações e limites desta etapa

- Benchmarks artificiais de paginação para 100, 1.000, 5.000, 8.880 e 10.000 executados e concluídos sem perda de contagem.
- Nenhum teste foi feito contra banco, Google ou Vercel; não houve consulta externa autenticada, importação real, migration, build ou alteração de implementação.
- Snapshot do código e estado local foram preservados. A árvore já continha muitas alterações locais não relacionadas antes desta etapa.

## Plano de implementação sujeito à aprovação

1. Corrigir a prévia para paginação completa de mapeamentos e duplicidades e aprimorar tabela/seleção, sem carregar a lista inteira no cliente.
2. Implementar job persistente e retomável em lotes, contadores por estado, lease/checkpoint e relatório final.
3. Tornar insert de contato, meios e mapping consistente e idempotente sob retry, com testes de falha em cada fronteira de gravação.
4. Criar testes unitários/integrados fictícios para 100/1k/5k/8.88k/10k, latência e falhas parciais; medir payload, memória e duração no staging.
5. Homologar isolação por empresa/usuário e preservação Gmail; qualquer mudança de schema exigirá plano/migration e autorização própria. Não executar sincronização/importação real até o aceite do usuário.

**Estado final:** aguardar autorização antes de alterar código. Não considerar importação de 8.880 contatos homologada.
