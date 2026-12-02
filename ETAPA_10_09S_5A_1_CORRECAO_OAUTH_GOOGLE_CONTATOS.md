# ETAPA 10.09S.5A.1 — Correção pontual OAuth Google Contatos

Data: 02/12/2026
Status: correção local implementada e validada. Configuração manual de Google Cloud e Vercel concluída pelo administrador conforme registro abaixo. Nenhuma alteração em Supabase. Nenhuma migration reaplicada ou SQL executado. Nenhuma chamada real ao Google. Flag de sincronização mantida desligada. Sem commit, push ou deploy.

## Correção

- Fluxo independente solicita `openid`, `email`, `https://www.googleapis.com/auth/contacts` e `https://www.googleapis.com/auth/contacts.other.readonly`.
- `contacts` continua necessário para a agenda principal. `contacts.other.readonly` é opcional; quando não concedido, conexão segue disponível e a importação de Outros contatos não é habilitada.
- Escopos curtos equivalentes (`contacts`, `contacts.other.readonly`) e URIs completas do Google são normalizados. Só escopos People são armazenados como permissões da integração.
- Callback valida state assinado/cookie e vinculação com usuário e empresa da sessão autenticada; obtém `sub` e e-mail verificado pelo UserInfo; rejeita subject/e-mail ausente ou inválido e e-mail não verificado. `sub` identifica a conta; e-mail não é chave definitiva.
- A conta é localizada por empresa, usuário responsável e `google_subject`; tokens ficam na tabela independente de Contatos, sem gravar ou substituir conexão Gmail. Criptografia AES-256-GCM e renovação coordenada existentes foram preservadas.
- Se `CONTACTS_GOOGLE_SYNC_ENABLED` não for `true`, início OAuth e callback retornam antes de iniciar consentimento, trocar código ou chamar UserInfo/People API. A feature flag continua desligada.
- Não há logging de tokens ou dados sensíveis no fluxo.
- Callback de código, variável `GOOGLE_CONTACTS_REDIRECT_URI`, redirect da autorização e troca do código correspondem a `https://nexo-crm-comercial.vercel.app/api/contatos/google/callback`.
- Escopos/rotas/credenciais Gmail permaneceram inalterados.

## Testes e validação

Os testes usam dados e respostas simulados; nenhuma chamada Google real foi feita. A suíte direcionada `node --test tests/contacts-google-sync.test.mjs` passou com **17/17** testes: escopos OIDC usados na URL de autorização e escopos People preservados; escopos opcionais e aliases; identidade válida, ausente/inválida e e-mail não verificado; state adulterado/expirado e replay entre usuários/empresas; sessão/tenant; isolamento Gmail/Contatos; bloqueio pela flag; URI de callback; criptografia e renovação separadas.

**Regressão completa:** `node --test tests/*.test.mjs` passou com **381/381** testes. Uma execução anterior em paralelo com a checagem de build teve 380/381 porque o teste existente do worker recebeu erro transitório `EBUSY` ao escrever o arquivo local. O teste do worker passou isoladamente e a regressão completa foi repetida com 381/381 aprovados.

**TypeScript:** `npx.cmd tsc --noEmit` passou (exit code 0). O build Next compilou TypeScript internamente também.

**Build de produção:** `npm.cmd run build` passou incluindo `prebuild`; compilação otimizada em 16,7 s, TypeScript interno em 1,7 s e geração das 60 páginas concluída. A rota `/api/contatos/google/callback` consta no resumo. O worker local tinha SHA-256 `5C06DECB31314AB8769BA84D5232F7FCD31DDC6C884B732A4550E1CF941634E0` e 538820 bytes antes do build; a saída gerada pelo `prebuild` tem o mesmo hash e tamanho. O arquivo foi regenerado com conteúdo idêntico, preservando os bytes locais.

As tentativas anteriores paradas em “Creating an optimized production build” não se reproduziram nos dois builds desta validação (32,2 s com lifecycle ignorado e 16,7 s no build integral). O Windows não permitiu consultar a linha de comando de um processo Node antigo, então a causa histórica do travamento não pôde ser confirmada.

**`git diff --check`:** passou sem erros de whitespace. Git emitiu somente avisos LF/CRLF para arquivos locais já modificados. A checagem complementar dos relatórios também não encontrou whitespace inválido.

Não houve homologação PostgreSQL, conforme solicitado.

## A. Roteiro manual — Google Cloud

1. Acessar o projeto **Nexo CRM Gmail** no seletor do topo do Google Cloud Console.
2. Confirmar **People API** habilitada em **APIs & Services → Enabled APIs & services**.
3. Abrir **Google Auth Platform → Data Access** (interface antiga: **APIs & Services → OAuth consent screen**) e cadastrar a lista completa: `openid`, `email`, `https://www.googleapis.com/auth/contacts`, `https://www.googleapis.com/auth/contacts.other.readonly`. A permissão `contacts.other.readonly` pode não ser concedida pelo usuário se a função opcional de importar Outros contatos não for usada.
4. Em **Google Auth Platform → Audience**, manter **External / Testing** e adicionar a conta Google de teste em **Test users**. Não publicar o app nesta etapa.
5. Em **Google Auth Platform → Clients**, abrir o OAuth client **Web application** cujo ID corresponde à variável `GMAIL_CLIENT_ID`. Em **Authorized redirect URIs**, acrescentar exatamente `https://nexo-crm-comercial.vercel.app/api/contatos/google/callback`. Não cadastrar em JavaScript origins.
6. Preservar intactos os escopos Gmail existentes (`openid`, `email`, `https://www.googleapis.com/auth/gmail.readonly`, `https://www.googleapis.com/auth/gmail.send`), a Gmail API, o OAuth client e o redirect Gmail `https://nexo-crm-comercial.vercel.app/api/gmail/callback`. Não remover nem substituir credenciais ou configuração Gmail.

## B. Roteiro manual — Vercel

Projeto **Nexo CRM Comercial → Settings → Environment Variables**. Configure para **Production**:

| Variável | Ação | Valor não confidencial |
|---|---|---|
| `GMAIL_CLIENT_ID` | Reutilizar existente | Não exibir; OAuth Web client já usado pelo Gmail |
| `GMAIL_CLIENT_SECRET` | Reutilizar existente | Secret existente; não exibir |
| `GMAIL_TOKEN_ENCRYPTION_KEY` | Reutilizar existente, sem rotação | Secret existente; não exibir |
| `NEXT_PUBLIC_SUPABASE_URL` | Reutilizar existente | URL pública do Supabase de produção |
| `SUPABASE_SECRET_KEY` | Reutilizar existente | Secret server-only; não exibir |
| `SUPABASE_SERVICE_ROLE_KEY` | Somente fallback legado se a anterior estiver ausente | Secret server-only; não exibir |
| `GOOGLE_CONTACTS_REDIRECT_URI` | Nova variável | `https://nexo-crm-comercial.vercel.app/api/contatos/google/callback` |
| `CONTACTS_GOOGLE_SYNC_ENABLED` | Já reconhecida pelo código; manter desligada | `false` ou ausente |

Não criar variável pública para secrets, tokens ou feature flag. Alterações de ambiente exigem deployment para chegar ao runtime; aguardar a publicação consolidada autorizada. Só ativar `CONTACTS_GOOGLE_SYNC_ENABLED=true` depois da publicação autorizada e das homologações e autorizações próprias. A configuração manual foi feita pelo administrador e está registrada abaixo; esta etapa não executou redeploy.

## Publicação consolidada futura

Preservar no escopo informado: módulo Contatos completo; sincronização bidirecional Google; importação/exportação CSV, XLS, XLSX e VCF; integrações com Clientes, Leads, Contadores e Gmail; inicialização multiempresa corrigida; migration já aplicada em produção (não reaplicar); correção de anexos RAR/7Z; ajustes visuais do editor Gmail. Nenhum deploy/publicação foi feito.

## Parecer

**GO** para a configuração manual após autorização do administrador, seguindo o roteiro, mantendo Testing e a flag desligada. **NO-GO** para iniciar consentimento real, ativar sync ou publicar a consolidação até as autorizações específicas e homologações posteriores.

## Registro de configuração manual — 02/12/2026

Com base nas capturas e confirmação do administrador: People API aparece ativada no projeto `Nexo CRM Gmail`; Audience está `External / Testing` e a conta administrativa aparece entre os usuários de teste; Data Access mantém os escopos Gmail e inclui `userinfo.email`, `contacts`, `contacts.readonly` e `contacts.other.readonly`; o OAuth client mantém os callbacks Gmail e recebeu `https://nexo-crm-comercial.vercel.app/api/contatos/google/callback`; a variável `GOOGLE_CONTACTS_REDIRECT_URI` foi salva em Production com o callback correspondente. Nenhum valor secreto foi solicitado ou reproduzido. A feature flag segue ausente/desligada.

O administrador dispensou o aviso de sucesso da Vercel sem acionar **Redeploy**. Nenhum deployment foi executado, portanto a configuração ainda não chegou ao runtime publicado e o callback corrigido não foi homologado no ambiente live. Nenhum consentimento OAuth real, chamada People API, alteração de banco, migration ou SQL foi feito.

**Parecer atualizado:** GO para a configuração manual, concluída conforme evidências visuais fornecidas; NO-GO para consentimento real, ativação da sincronização e publicação consolidada até autorização específica. A publicação permanece pendente.
