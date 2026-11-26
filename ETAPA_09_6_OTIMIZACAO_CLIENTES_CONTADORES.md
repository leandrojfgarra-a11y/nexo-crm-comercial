# Etapa 09.6 — Otimização de Clientes e Contadores

## Escopo e segurança

Implementação local, limitada às páginas de Clientes e Contadores e ao carregamento do importador de contadores. Não houve conexão com Supabase, execução de SQL/migration, alteração de configuração, staging, commit, push ou deploy. O isolamento continua usando `company_id` no servidor e as verificações administrativas existentes. Nenhum cache global de dados privados foi introduzido.

## Gargalos e correções

### Clientes

- A lista já paginava 25 clientes no servidor. Na abertura padrão, porém, executava uma contagem total nas métricas e outra contagem para a paginação. A contagem filtrada agora também alimenta a métrica total quando não há busca, filtro de situação ou produto. Isso remove uma leitura no caso padrão.
- A primeira página e as contagens independentes agora começam em paralelo. Páginas posteriores continuam usando a contagem para limitar corretamente uma URL fora do intervalo.
- A consulta da contagem só inclui a relação `people` durante pesquisa e a relação `customer_products` quando há filtro de produto. A seleção da página continua limitada a 25 e mantém os campos usados pela tabela.
- A ficha 360 carregava consultas e verificações de schema de várias abas mesmo quando outra aba estava aberta. Agora solicita cada conjunto conforme a aba selecionada. O resumo inicial continua mostrando seus indicadores e histórico; documentos, contratos, propostas, relacionamentos e dados de contador continuam com os mesmos limites e controles de acesso.
- No caminho administrativo de visão geral, a contagem de chamadas cai de até 20 para até 8 quando todas as relações opcionais estão disponíveis e há dados relacionados; pode ser menor quando uma relação não tem registros. É uma contagem estrutural do código, não uma medição de tempo de banco.

### Contadores

- A lista carregava todos os campos de todos os contadores e filtrava as categorias na memória. Agora a consulta do resumo lê somente `relationship_type` (ou `id` quando o campo opcional não existe), em lotes de até 1.000, sempre limitada à empresa ativa. Os registros completos são filtrados e paginados no servidor em páginas de 50, com ordenação estável por nome e ID.
- As duas verificações de schema existentes seguem em paralelo e são executadas uma vez na abertura da página. O primeiro lote do resumo, a primeira página e a busca do registro em edição são paralelos. A consulta de edição permanece limitada a `company_id` e ID.
- A paginação preserva os totais das categorias e limita a transferência de campos cadastrais à página atual. Em conjuntos com mais de 1.000 registros, o resumo compacto faz leituras adicionais em lotes para não truncar os totais.
- O importador foi retirado do carregamento inicial da página: a tela mostra um acionador e o link para baixar o modelo; o workspace só é carregado ao abrir a importação. O parser `xlsx` só é importado quando um arquivo é selecionado. O endpoint do modelo continua sendo chamado apenas pelo clique de download e preserva sua autorização administrativa.

## Medições disponíveis

- Bundle inicial de JavaScript da rota `/contadores`, extraído do manifesto do build antes/depois desta alteração: **450.918 bytes → 56.306 bytes**, redução medida de **394.612 bytes (87,5%)** no conjunto de chunks de entrada. O build anterior era o artefato local existente antes da mudança; a comparação é de bundle local e não representa tempo de rede em produção.
- Os chunks contendo o código Excel continuam no build, mas não aparecem entre os chunks iniciais da rota. São carregados pelo importador sob demanda.
- A lista de Clientes mantém no máximo 25 registros de cliente por página; Contadores agora transfere os campos completos de no máximo 50 registros, além da projeção compacta do relacionamento para compor os totais.
- Não foi possível medir tempo de resposta autenticado, latência Supabase ou tempo de navegação com dados de produção porque esta etapa não acessou a produção. Não há alegação de ganho de tempo não medido.

## Arquivos alterados

- `app/clientes/page.tsx` — reutilização da contagem e paralelização da primeira página.
- `app/clientes/[id]/page.tsx` — consultas e verificações condicionadas à aba ativa; colunas e limites específicos do resumo.
- `app/contadores/page.tsx` — resumo compacto, paginação server-side e carregamento de 50 linhas.
- `components/accountant-import-launcher.tsx` — novo acionador com importação sob demanda e link direto do modelo.
- `components/accountant-import-workspace.tsx` — carregamento dinâmico do parser quando o arquivo é escolhido.
- `lib/accountant-pagination.mjs` e `lib/accountant-pagination.d.mts` — paginação e totais do resumo compacto.
- `tests/customer-accountant-performance.test.mjs` — novos checks de consultas, escopos e limites.
- `tests/accountant-pagination.test.mjs` e `tests/accountant-import.test.mjs` — cobertura de paginação e importação sob demanda.

## Validação

- Testes automatizados: **188 aprovados, 0 falhas**. Incluem importação fictícia XLSX, XLS e CSV, identificadores com zeros à esquerda, arquivos/formulas inválidos, limites, permissões administrativas, escopo empresarial e os novos checks de paginação/carregamento.
- TypeScript (`tsc --noEmit`): aprovado.
- Build de produção (`npm run build`, Next.js 16.3.1): aprovado; 44 páginas estáticas geradas e rotas dinâmicas compiladas.
- `git diff --check`: aprovado. Git pode emitir avisos de conversão de LF para CRLF já associados a arquivos modificados; sem erros de whitespace.
- Staging permanece vazio.

## Limitações

- O resumo categórico de Contadores lê uma coluna em lotes para manter totais corretos sem consultar cada categoria separadamente. Para volumes acima de 1.000, há mais de uma requisição serial de resumo; o tamanho dos registros completos permanece limitado a 50 por página.
- Os testes de consultas são estruturais e o build usa valores locais fictícios para configuração. Não substituem medição autenticada na produção.
- As demais alterações locais previamente existentes foram preservadas e não foram incluídas ou reorganizadas nesta etapa.

## Próximo passo

Revisar esta implementação e, após autorização, publicá-la separadamente. Depois da publicação, medir a abertura de Clientes, ficha 360 e Contadores com a mesma sessão administrativa e condições comparáveis, registrando no navegador o tempo de navegação e as requisições. Não ativar o gate comercial.
