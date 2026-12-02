# Etapa 10.09S.3D — Integração da agenda com Gmail e relacionamento comercial

**Status:** implementação local concluída para revisão administrativa. Nenhuma migration, commit, push ou deploy foi executado.

## Resultado

- O autocomplete existente do Gmail (Para, Cc e Cco) passou a incluir contatos da agenda independente, além das fontes CRM/Google já existentes. A pesquisa limitada no servidor consulta nome, nome fantasia/empresa, responsável, e-mail e telefone; não carrega a agenda inteira, respeita o contexto Supabase/RLS da sessão, aceita endereços adicionais do contato, deduplica por e-mail normalizado e agrega as origens. O componente Gmail mantém o debounce, cancelamento de respostas antigas, chips e inclusão manual que já existiam.
- A agenda deixou de buscar até 500 registros de cada tabela comercial durante a renderização. O vínculo opcional do formulário agora pesquisa clientes, leads e contadores sob demanda, com debounce, limite e cancelamento.
- Contatos da agenda oferecem escolha de e-mail e telefone quando há mais de um canal. Na seleção, a pessoa pode abrir o editor Gmail, iniciar uma ligação, abrir WhatsApp ou copiar cada endereço/número. E-mail abre `/email?compose=1&to=...` e inicia uma nova mensagem para edição. Nenhuma mensagem é enviada automaticamente. Quando Gmail não está conectado, a Central de E-mails apresenta seu fluxo normal de conexão.
- Clientes, leads e contadores ganharam a ação **Salvar na agenda**. Ela apresenta uma prévia editável de nome, empresa, responsável, telefone, WhatsApp, e-mail e categoria, mostra possíveis duplicidades e permite vincular um contato existente sem mesclar seus dados. A gravação cria um contato local e vincula somente o cadastro de origem.
- A ficha do contato identifica os vínculos, oferece navegação para o cadastro comercial e permite removê-los separadamente. A exclusão do vínculo atua somente em `crm_contact_links`; os cadastros e históricos comerciais não são excluídos.
- O botão WhatsApp permite escolher telefones válidos, normaliza DDD com o mesmo padrão brasileiro usado nos módulos comerciais e apenas abre o endereço `wa.me`; não envia mensagens.
- As ações locais usam CSS Module da agenda, com cores por ação (WhatsApp verde, e-mail azul, visualizar roxo, editar azul, excluir vermelho, favorito amarelo), estados de foco visíveis e variantes para tema escuro. Não foi alterado CSS global.
- A ação comercial fica visível somente para administradores nas telas de Clientes e Leads; a tela de Contadores já exige contexto administrativo. Não houve mudança no gate de vendedores.

## Segurança e limites

- APIs de pesquisa usam `requireTenantContext`, `company_id`, sessão autenticada, respostas `private, no-store` e limite pequeno de registros. A pesquisa de destinatários usa o cliente Supabase da conexão Gmail existente; não usa service role para ler contatos da agenda.
- Os contatos privados continuam sujeitos às políticas RLS já preparadas. O autocomplete não contorna RLS e não pesquisa diretamente a People API. Contatos Google entram somente quando já disponíveis localmente e visíveis ao usuário.
- A criação e os vínculos comerciais requerem contexto administrativo e validação do registro de destino no tenant atual. A remoção de vínculo não altera a linha do registro comercial.
- A busca do Gmail falha de forma compatível quando as tabelas da agenda ainda não existem: resultados Gmail/CRM legados continuam disponíveis e as sugestões da agenda ficam vazias. A tela de Contatos também não pré-carrega cadastros comerciais.
- `CONTACTS_GOOGLE_SYNC_ENABLED` permanece sem alteração e a sincronização Google não foi ativada. Nenhum escopo OAuth, credencial, token, configuração Google Cloud ou módulo WhatsApp externo foi alterado.

## Arquivos relacionados a esta etapa

- `app/api/gmail/people/recipients/route.ts` — inclui contatos locais visíveis no autocomplete e mantém fontes existentes.
- `app/api/contacts/commercial-options/route.ts` — pesquisa limitada para vínculos comerciais no editor.
- `app/api/contacts/categories/route.ts` — categorias necessárias à prévia e criação comercial.
- `app/api/contacts/route.ts` — inclui nomes dos registros relacionados na resposta paginada.
- `app/contatos/page.tsx` — remove as consultas iniciais de até 1.500 opções comerciais.
- `app/contatos/actions.ts` — liga/desliga um vínculo isolado, validando tenant e registros.
- `components/contacts-workspace.tsx` — seleção de canais, navegação de vínculos e pesquisa sob demanda.
- `components/contacts-workspace.module.css` — cores locais e estados de foco/hover para claro e escuro.
- `components/save-to-contacts-button.tsx` — prévia editável e ação para clientes, leads e contadores.
- `app/clientes/page.tsx`, `app/leads/page.tsx`, `app/contadores/page.tsx` — ações de origem comercial, sem alteração dos cadastros.
- `app/email/page.tsx`, `components/gmail-workspace.tsx` — transferência de destinatário para o editor Gmail.
- `tests/contacts-gmail-relationship.test.mjs` — regressões estáticas para escopo, isolamento e fluxos.
- `ROADMAP_COMERCIAL.md` — status da S.3D registrado.

Esses arquivos convivem com alterações locais anteriores das etapas S.3 e outras alterações pré-existentes do workspace. Elas foram preservadas; não houve staging.

## Validação

- **189/189 testes direcionados** passaram: Gmail, Contatos, autocomplete, agenda, Clientes, Leads, Contadores e autorização comercial. O novo arquivo de regressão contém nove verificações estáticas de integração e segurança.
- `tsc --noEmit`: passou.
- `npm run build`: passou com Next.js 16.3.1/Turbopack; as rotas `/api/contacts/categories`, `/api/contacts/commercial-options`, `/api/contacts` e `/email` foram incluídas no build.
- `git diff --check`: passou. O Git reportou apenas avisos de conversão LF/CRLF em arquivos já modificados no workspace.

## Limitações e homologação pendente

- Não houve sessão autenticada de navegador nem consulta ao Supabase. A segurança foi verificada por código, escopo tenant/RLS e testes estáticos/simulados; não é uma execução real multiempresa.
- Não houve consulta a contatos Google reais, envio Gmail, abertura de WhatsApp ou alteração de dados comerciais reais.
- O teste de duplicidade sugere registros semelhantes e deixa a decisão ao usuário; não faz fusão automática.
- A opção WhatsApp está disponível para números com formato telefônico válido; a validade final da conta/WhatsApp só pode ser confirmada pelo serviço ao abrir a conversa. A ligação usa `tel:` e depende do dispositivo do usuário.
- Aplicação/homologação da migration `202611300002_contacts_module.sql` permanece pendente e não foi necessária nem tentada nesta etapa. O Gmail continua preservado caso o schema de Contatos não esteja aplicado.
- Homologação visual e funcional autenticada nos temas claro/escuro permanece pendente do administrador.

## Próximos passos

Validar manualmente sugestões Para/Cc/Cco, seleção de endereços adicionais, editor sem envio, ações comerciais com prévia, prevenção de duplicidades, navegação/desvinculação e abertura WhatsApp. Aplicar ou publicar qualquer alteração somente mediante autorização separada.
