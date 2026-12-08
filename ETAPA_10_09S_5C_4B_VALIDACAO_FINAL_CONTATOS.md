# Etapa 10.09S.5C.4B — Validação final de Contatos

**Data:** 03/12/2026
**Escopo:** validações pendentes da S.5C.4A; sem commit, push, deploy ou alterações externas.

## Resultado e parecer

**GO para publicação corretiva.** O teste RPC isolado de isolamento multiempresa passou nos casos solicitados. A revisão estática pontual não encontrou outros problemas após a correção responsiva do checkbox. A homologação visual autenticada em navegador local não estava disponível; conforme o critério da etapa, pode ser concluída manualmente depois da publicação. A sincronização Google continua desabilitada.

## Teste isolado de isolamento

- Recuperado e verificado o cluster descartável anterior: PostgreSQL **17.11**, `data_directory` exatamente sob `%TEMP%\contacts-s5c4a-pg-24e3a10b6eaa4bdd9fcbb28d3f72e415`, loopback na porta `55439`. O banco-alvo `contacts_s5c4a_validation` foi criado apenas nesse cluster descartável, com dados fictícios. A instância existente na porta 5432 não foi consultada nem alterada; Docker não foi utilizado.
- Reutilizado o fixture `contacts-rpc-test.sql`, com schema reduzido e RPC `save_crm_contact_bundle`; nenhuma migration foi aplicada. O papel `authenticated` já existia no cluster, por isso a fixture foi executada sem as instruções iniciais de criação de schema `auth` e do papel. Os testes respeitaram tenant/usuário via claims de sessão fictícios.
- Inserção e edição base foram aprovadas: registro privado da empresa A, categoria da empresa A, telefone e WhatsApp, e-mail, favorito, etiqueta e vínculo a lead da mesma empresa.
- Vínculo a lead da empresa B foi rejeitado; a edição foi abortada e o contato original permaneceu `TESTE EDITADO`.
- Categoria da empresa B apresentada à empresa A foi rejeitada (`invalid contact category`); a quantidade de contatos permaneceu inalterada.
- Usuário administrador da empresa B tentou alterar o contato da empresa A: operação rejeitada (`contact not found`) e valores originais mantidos.
- Outro administrador da empresa A tentou alterar o contato privado criado pelo usuário A: operação rejeitada (`contact not found`) e valores originais mantidos.
- A política `crm_contacts_private_or_shared` da migration foi revisada estaticamente: o `SELECT` exige admin, tenant atual, registro não excluído e autor ou visibilidade `company`. **O SELECT sob RLS não foi executado** no fixture reduzido; o teste dinâmico de privacidade cobriu a guarda de atualização da RPC. Não foi feita homologação estrutural completa das migrations.
- O cluster temporário foi encerrado por `pg_ctl stop -m fast`; `pg_ctl status` confirmou `no server running`.

## Revisão visual direcionada

O inventário de computer use informou que o host de acesso ao navegador estava indisponível e não havia browsers acessíveis. Não foi iniciada sessão autenticada local, nem usados dados reais. Portanto, não declaro homologação visual em navegador.

Na revisão pontual dos componentes e estilos locais foram conferidos: tela principal; modal Novo/Editar; importação, mapeamento, prévia, duplicidades e resultado; exportação; detalhes; exclusão; fechamento dos diálogos; ações de telefone/e-mail; estados de pesquisa, lista vazia e paginação; categorias; vínculos; favoritos e WhatsApp; painel Google compacto.

Os diálogos compartilham o tema local `.dialog`; há variáveis explícitas para superfície, texto e campos no tema claro e tokens escuros em `.dark-theme`, incluindo cabeçalho, rodapé, botões, placeholders, opções de seleção, prévia e estado Google. Os estilos locais incluem layout de uma coluna e ajuste das linhas de método em viewport estreita.

**Problema encontrado e corrigido nesta etapa:** uma regra mobile antiga escondia o último checkbox de cada linha (`Principal` em e-mail, `WhatsApp` em telefone). Ela foi removida; ambos permanecem no grid responsivo. Foi incluído teste de regressão específico. O foco de pesquisa mantém uma única borda externa e o campo interno permanece sem borda. A revisão estática não detectou outro problema que exigisse alteração. As proporções e contraste reais em runtime continuam pendentes de conferência manual.

## Validações após a correção CSS

- Testes direcionados `node --test tests/contacts-agenda-regression.test.mjs`: **11/11 aprovados**.
- Suíte completa `node --test "tests/*.test.mjs"`: **392/392 aprovados**.
- Build `npm.cmd run build`: **aprovado**; compilação Next.js, fase TypeScript e geração das 60 páginas concluídas.
- ESLint direcionado ao teste de regressão: **aprovado, sem saída/erros**.
- `git diff --check`: **sem erros**; Git emitiu somente avisos de normalização LF/CRLF do working tree.
- As validações anteriores de TypeScript, build e 391 testes permanecem registradas na S.5C.4A. A etapa repetiu a suíte e o build porque a revisão encontrou e corrigiu a regra mobile; não executou novamente o `tsc` isolado (o build executou TypeScript).

## Limitações e restrições observadas

- Testes PostgreSQL usam schema sintético reduzido e função RPC da fixture; não equivalem ao PostgREST, ao RLS integral nem à produção.
- Sem browser host acessível, não houve homologação autenticada em temas claro/escuro. A conferência em navegador após publicar continua pendente.
- Não houve conexão à porta 5432, uso de Docker, SQL em produção, migrations, chamadas Google/OAuth/People API ou mudanças de configuração.
- Nenhum módulo fora de Contatos foi alterado nesta validação. Alterações locais preexistentes não relacionadas foram preservadas.

## Arquivos do snapshot corretivo

Arquivos de runtime necessários para a publicação:

1. `app/api/contatos/google/status/route.ts`
2. `app/contatos/actions.ts`
3. `components/contacts-google-sync.tsx`
4. `components/contacts-workspace.module.css`
5. `components/contacts-workspace.tsx`
6. `lib/contacts/contact-utils.mjs`
7. `lib/contacts/diagnostics.mjs`
8. `lib/contacts/google-integration.server.ts`

Arquivos de regressão e documentação do snapshot:

9. `tests/contacts-agenda-regression.test.mjs`
10. `ETAPA_10_09S_5C_4A_CORRECAO_FUNCIONAL_VISUAL_CONTATOS.md`
11. `ETAPA_10_09S_5C_4B_VALIDACAO_FINAL_CONTATOS.md`
12. `ROADMAP_COMERCIAL.md`

Não incluir nenhuma outra alteração local no snapshot. Nenhum commit, push ou deploy foi realizado. A publicação corretiva aguarda autorização separada.
