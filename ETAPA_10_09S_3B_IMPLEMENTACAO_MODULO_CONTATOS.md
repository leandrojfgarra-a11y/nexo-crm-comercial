# ETAPA 10.09S.3B — Implementação local do módulo Contatos

**Status:** implementação local concluída para revisão administrativa. Nenhuma migration foi executada; não houve acesso ou alteração de contatos Google, OAuth, banco de produção, commit, push ou deploy.

## Arquivos criados e alterados

- `app/contatos/page.tsx` — rota `/contatos`, autorização do contexto comercial e carregamento de categorias e opções de vínculos CRM.
- `app/contatos/actions.ts` — ações autenticadas para salvar, excluir localmente e administrar categorias. Usa as funções transacionais protegidas do banco; erros de banco são registrados somente pelo código e não expõem conteúdo pessoal.
- `app/api/contacts/route.ts` — listagem privada com pesquisa, filtros, ordenação, paginação e indicadores; `Cache-Control: private, no-store`.
- `components/contacts-workspace.tsx` e `components/contacts-workspace.module.css` — interface responsiva, cartões, formulário, detalhes, categorias, contatos privados/compartilhados e ações locais.
- `components/app-shell.tsx` — item Contatos em Relacionamento, imediatamente abaixo de Clientes, e ícone próprio. A lista de rotas permitidas a vendedores não foi ampliada.
- `lib/contacts/contact-utils.mjs` — validação de canais, normalização, paginação, deduplicação de e-mails e regra de visibilidade testável.
- `supabase/migrations/202611300002_contacts_module.sql` — migration definitiva preparada, ainda não aplicada.
- `supabase/migrations/rollback_202611300002_contacts_module.sql` — rollback específico, ainda não executado.
- `tests/contacts-module.test.mjs` — testes unitários e estáticos da etapa.
- `ROADMAP_COMERCIAL.md` — status atualizado.

O código Gmail prévio de S.3 foi preservado sem ligação funcional com a nova agenda. As rotas e credenciais Google People existentes não são usadas pelo módulo independente.

## Funcionalidades locais

- Indicadores para total, sincronizados, somente locais, pendentes e favoritos. Valores indisponíveis aparecem como traço.
- Pesquisa dinâmica por nome, empresa, responsável, cargo, telefone e e-mail; filtros por categoria, origem e estado; ordenação alfabética e páginas de 10, 25, 50 ou 100.
- Cadastro independente de cliente/lead, com organização, pessoa responsável, cargo, departamento, vários telefones e e-mails, WhatsApp, categoria, etiquetas, notas, favorito, visibilidade e vínculo opcional com cliente, lead ou contador.
- Categorias padrão preparadas: Clientes, Potenciais clientes, Contadores, Fornecedores, Parceiros, Pessoais e Outros. Categorias personalizadas podem ser criadas, renomeadas pelo criador e arquivadas sem excluir os contatos.
- Contatos pessoais começam privados. A opção explícita “Compartilhar com a empresa” habilita sua leitura pelos demais administradores autorizados.
- Ações de detalhes, edição, favorito, copiar telefone/e-mail, iniciar `mailto:`, abrir WhatsApp apenas em número marcado e exclusão local com confirmação explícita.
- A exclusão local não exclui clientes, leads, contadores nem histórico comercial. Ela remove somente o contato e seus dados próprios; a função preparada também suprime o mapeamento Google e cancela fila futura para prevenir reimportação.
- Sincronização, importação e exportação aparecem desabilitadas, aguardando etapas aprovadas posteriores. Nenhuma operação automática ou escrita Google é executada.

## Banco e segurança

A migration nova cria cadastro, canais, categorias, etiquetas, vínculos comerciais, conta/mapeamento Google, estado de sincronização, fila, conflitos e histórico. Chaves estrangeiras compostas incluem `company_id`, e vínculos apontam aos cadastros CRM sem dependência do ciclo de vida do contato. Apagar o contato exclui o vínculo, nunca o registro comercial vinculado.

Todas as tabelas novas recebem RLS. As políticas de dados comerciais exigem empresa ativa e identidade administrativa; contatos `private` são visíveis apenas ao criador, enquanto `company` exige compartilhamento explícito. Um trigger torna imutáveis a empresa e o criador do contato. A rota e as server actions resolvem o tenant no servidor e ignoram empresa enviada pelo navegador. Vendedores continuam fora do menu e `requireTenantContext` não autoriza seu acesso à rota/API.

Tokens/cursor Google ficam em colunas de armazenamento criptografado preparadas, sem qualquer token existente copiado. As permissões autenticadas não recebem leitura dessas colunas nem escrita direta nas tabelas de autorização/cursor. A função de salvamento nesta etapa rejeita preferência bidirecional e só grava `local_only`.

O rascunho `202611300001_google_people_contacts.sql` foi lido e **não foi aplicado**. Ele permanece no diretório de migrations como artefato anterior; antes de qualquer execução futura ordenada das migrations, deve ser retirado ou formalmente substituído para evitar aplicação involuntária. A nova migration também não foi aplicada.

### Risco do rollback

O rollback apaga definitivamente os dados da agenda e das estruturas Google/fila/conflitos/histórico criados por esta migration. Ele não exclui registros comerciais existentes. Após uso efetivo, a execução exige export/backup e aprovação específica; não foi executado.

## Resultados de validação

- `node --test tests/contacts-module.test.mjs tests/gmail-*.test.mjs`: **80 aprovados, 0 falhas**. Inclui validações/normalização/paginação, verificações estáticas das ações/tenant e testes Gmail preexistentes.
- `tsc --noEmit`: **aprovado**.
- `npm run build`: **aprovado** com Next.js 16.3.1/Turbopack; `/contatos` e `/api/contacts` aparecem como rotas dinâmicas. O worker Gmail existente também foi gerado no `prebuild`.
- `git diff --check`: executado sem erros de whitespace em arquivos rastreados.
- A inspeção do código/migration confirmou escopo administrativo, RLS, chaves multiempresa, visibilidade privada, proteção de tokens e exclusão limitada à agenda.

Os testes de RLS/isolamento e integridade dos vínculos são estáticos e simulados. Não houve conexão a um PostgreSQL para aplicar a migration ou executar testes transacionais reais, de acordo com as restrições desta etapa. A homologação visual em navegador e a validação com usuários de teste permanecem pendentes.

## Instruções para validação local futura

1. Usar banco local descartável e revisar primeiro a migration antiga S.3 para impedir que entre no lote de aplicação.
2. Aplicar somente a migration `202611300002_contacts_module.sql` após confirmar que o schema comercial e as funções `current_crm_company_id()` e `is_crm_admin()` estão presentes.
3. Iniciar o app com as variáveis locais já existentes, autenticar como administrador e abrir `/contatos`.
4. Testar criação privada e compartilhada, pesquisa, filtros, canais, vínculos e exclusão; conferir que os registros comerciais permanecem.
5. Testar com um segundo usuário administrativo e outra empresa para verificar RLS real. Não conectar Google nesta fase.
6. Não executar o rollback sem autorização e sem cópia de segurança da agenda.

## Pendências

- Aplicação e testes transacionais da migration em banco local, ainda não autorizados.
- Homologação visual e funcional manual com sessão administrativa.
- Etapa 10.09S.3C: integração People API e sincronização, mediante aprovação separada; importação/exportação também permanecem para etapa posterior.
- A implementação S.3 Gmail de contatos existente continua preservada e separada; nenhum comportamento Gmail foi alterado pela agenda.


## Correção de status após a Etapa 10.09S.3C — 01/12/2026

O parágrafo histórico que dizia que `202611300001_google_people_contacts.sql` permanecia em `supabase/migrations/` foi supersedido: ambos os arquivos do rascunho foram preservados em `preparacao-migrations/archived-drafts/people-s3-v1/` para impedir aplicação ordenada indevida. A S.3C acrescentou autorização e sincronização independentes da conexão Gmail; nenhum escopo/callback Gmail ou dado de produção foi alterado. Consulte `ETAPA_10_09S_3C_SINCRONIZACAO_BIDIRECIONAL_GOOGLE.md` para o status atual.
