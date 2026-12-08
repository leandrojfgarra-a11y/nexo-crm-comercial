# Etapa 10.09S.5C.4A — Correção funcional e padronização visual de Contatos

**Data:** 02/12/2026
**Escopo:** diagnóstico e alterações locais; nenhuma publicação ou alteração externa.

## Parecer

**NO-GO para publicação neste momento.** As validações automatizadas locais passaram, mas o erro original não pôde ser correlacionado a um evento de runtime específico em produção e a interface não foi homologada visualmente em navegador autenticado. O reparo local está pronto para revisão e depende de autorização e publicação separadas.

## Causa do salvamento

O campo de categoria do formulário novo apresentava a primeira categoria através de um fallback do `<select>`, embora `form.categoryId` continuasse vazio. Assim, ao salvar, o cliente enviava `p_category_id: ""` à RPC `save_crm_contact_bundle`, cuja assinatura recebe UUID. O PostgreSQL rejeita a conversão de string vazia para UUID com SQLSTATE `22P02`; a classificação anterior convertia esse caso em falha genérica de consulta, mostrada como “Não foi possível consultar os contatos”.

A reprodução local isolada confirmou `''::uuid` → `22P02`. A inicialização agora grava na forma o ID da categoria exibida e descarta IDs obsoletos. A ação também rejeita ausência de categoria antes da RPC e classifica `22P02` como identificador inválido. Um contato novo exclusivamente local não cria cliente de serviço Google nem executa preflight de histórico Google; a guarda que preserva mapeamentos e operações continua aplicada a edições com a integração desabilitada.

Foi executada em PostgreSQL isolado uma inserção e uma edição com a função `save_crm_contact_bundle` extraída da migration aplicada, usando schema mínimo correspondente e dados fictícios: ambos passaram, incluindo telefone/WhatsApp, e-mail, categoria, favorito, etiqueta e vínculo a lead do mesmo tenant. O teste de vínculo entre tenants não foi concluído nesta sessão, pois o cluster descartável não reiniciou. Este teste não equivale a PostgREST, ao banco de produção nem a uma validação integral de RLS.

## Causa do status Google

O caminho de status chamava `getContactsGoogleContext()` antes de verificar `CONTACTS_GOOGLE_SYNC_ENABLED`. Isso inicializava service client e consultava tabelas/armazenamento específicos da integração mesmo com sincronização desligada, podendo tornar indisponível um estado que deveria ser informativo e seguro.

O status agora primeiro autentica e resolve o tenant autorizado. Com a flag desligada, retorna o estado desabilitado e indicadores booleanos de requisitos sem instanciar o cliente de serviço nem consultar armazenamento Google. Com a flag ligada, mantém a verificação de configuração e armazenamento. Não há endpoint público novo; o status continua protegido pelo contexto administrativo do CRM. Nenhum valor de variável, credencial ou token é retornado.

**Limite da confirmação em produção:** a consulta somente leitura aos logs disponíveis do deployment não retornou registros de runtime nem respostas 5xx no intervalo consultado. Portanto, não foi possível atribuir a mensagem observada a um SQLSTATE ou falha de armazenamento específicos daquela requisição. A dependência indevida do serviço no caminho desligado foi confirmada por inspeção do código e removida localmente; a causa do evento original permanece sem confirmação por log.

## Alterações locais

- `components/contacts-workspace.tsx`: seleção de categoria efetiva, validação e estado de salvamento, mensagens distintas para falha de listagem e resultado de gravação incerto, organização compacta dos campos e indicação da atualização pós-gravação.
- `app/contatos/actions.ts`: validação de payload e categoria; novo contato local sem service client Google; preservação das guardas de histórico em edição; classificação por estágio e resultado; não reporta falha da revalidação como se a RPC tivesse falhado.
- `lib/contacts/contact-utils.mjs` e `lib/contacts/diagnostics.mjs`: resolução segura da categoria inicial e classificação/mensagens seguras para SQLSTATE de entrada e constraints.
- `lib/contacts/google-integration.server.ts` e `app/api/contatos/google/status/route.ts`: retorno desabilitado antes do acesso a armazenamento da sincronização, mantendo autenticação e escopo administrativo, e logging de código seguro para erro de status.
- `components/contacts-google-sync.tsx` e `components/contacts-workspace.module.css`: painel desabilitado compacto; ajustes locais de contraste, fundos, cabeçalho/rodapé, campos, botões, formulários por seção, listagem, filtros, métricas, estados, importação/exportação, prévia, duplicidades, responsividade e temas claro/escuro. Não foi alterado CSS global.
- `tests/contacts-agenda-regression.test.mjs`: regressões da categoria vazia, canais de teste, caminho local sem Google, status desabilitado e tratamento SQLSTATE.
- `ROADMAP_COMERCIAL.md`: atualizado com esta etapa.

## Validações efetivamente executadas

- Teste direcionado `node --test tests/contacts-agenda-regression.test.mjs`: **10/10 aprovados**.
- Suíte completa `node --test "tests/*.test.mjs"`: **391/391 aprovados**.
- TypeScript `node node_modules/typescript/bin/tsc --noEmit`: **aprovado**.
- Build `npm.cmd run build`: **aprovado**, incluindo compilação Next.js e geração das 60 páginas estáticas.
- ESLint direcionado nos arquivos de implementação e regressão: **0 erros; 1 aviso** (`window.location.assign()` em `components/contacts-workspace.tsx:294`, regra Next.js para navegação interna; já existente e fora do reparo desta etapa).
- `git diff --check`: **sem erros**; somente avisos Git de normalização LF/CRLF.
- RPC em PostgreSQL 17 isolado: inserção e edição fictícias aprovadas, conforme limite descrito acima.

## Limitações e pendências

- Não houve homologação visual via navegador autenticado; aparência em runtime nos temas claro/escuro ainda requer conferência manual.
- Sem log da requisição, a causa específica do aviso de status no deployment ativo não pôde ser confirmada; a condição de código que consultava armazenamento com a flag desligada foi corrigida.
- Não foi executado teste real de PostgREST, produção, Google OAuth ou People API. A feature flag permaneceu desligada; Gmail permaneceu sem alteração.
- Não houve alteração de banco, migration, Supabase, Vercel ou Google Cloud.
- As consultas ao PostgreSQL foram apenas no cluster descartável isolado com dados fictícios; o teste cross-tenant adicional não reiniciou e não é declarado como aprovado.
- Foram preservadas as alterações locais preexistentes e não relacionadas; o workspace contém outras modificações fora deste escopo.

## Publicação

**NO-GO por ora.** A revisão funcional automatizada e o build passaram, mas a homologação manual em navegador autenticado e a revisão/aprovação do snapshot são necessárias antes de solicitar uma etapa de publicação. Nenhum commit, push ou deploy foi realizado nesta etapa.
