# ETAPA 10.09S.5A — Configuração definitiva Google Contatos

## Atualização ETAPA 10.09S.5A.1 — Correção OAuth (02/12/2026)

**Complemento posterior:** a configuração manual descrita abaixo foi concluída pelo administrador em 02/12/2026 conforme registro visual e confirmação. O callback foi cadastrado e `GOOGLE_CONTACTS_REDIRECT_URI` foi salva em Production; a flag continua ausente/desligada. O aviso da Vercel foi dispensado sem redeploy, então essa configuração ainda não chegou ao runtime publicado. Não houve consentimento real ou chamada People API. O roteiro foi concluído, e não autoriza iniciar consentimento, sync ou publicação.

Esta atualização substitui o bloqueio OIDC e o parecer da versão anterior. O pedido OAuth independente de Contatos agora inclui `openid`, `email`, `https://www.googleapis.com/auth/contacts` e `https://www.googleapis.com/auth/contacts.other.readonly`. Os dois primeiros e `contacts` são necessários; `contacts.other.readonly` é opcional e, quando não concedido, somente a importação de Outros contatos fica indisponível. Variações abreviadas e URLs canônicas dos escopos são normalizadas.

O callback exige sessão autenticada, state assinado associado à empresa/usuário/conexão e cookie válido, `sub` não vazio, e-mail com formato válido e `email_verified === true`. A conta é identificada por empresa, usuário e `google_subject`; o e-mail é atributo verificado, não chave de identidade. Tokens seguem cifrados via mecanismo existente. Gmail conserva seus próprios escopos e armazenamento. A flag desligada bloqueia tanto o início quanto o processamento do callback Contacts, antes de qualquer chamada OAuth/UserInfo/People API.

O callback definitivo continua sendo `https://nexo-crm-comercial.vercel.app/api/contatos/google/callback`. `GOOGLE_CONTACTS_REDIRECT_URI`, autorização e troca do código usam a mesma variável; o callback ainda confirma correspondência exata de origem e caminho. A implementação da correção não alterou os painéis Google Cloud/Vercel; a configuração manual posterior foi feita pelo administrador e está registrada no relatório S.5A.1.

**Parecer atualizado:** GO para configuração manual, concluída conforme registro administrativo ao final do relatório; NO-GO para consentimento real, ativação da flag e publicação até autorização administrativa e publicação consolidada. O roteiro e resultados finais estão em `ETAPA_10_09S_5A_1_CORRECAO_OAUTH_GOOGLE_CONTATOS.md`.

Data: 02/12/2026
Estado: correção local concluída; configuração manual Google Cloud/Vercel concluída pelo administrador; sem redeploy e sem consentimento real. Nenhuma alteração foi feita no Supabase e nenhuma migration/SQL foi executado. A sincronização permanece desligada.

## 1. Encerramento da aplicação da migration S.4B

O administrador confirmou aplicação manual bem-sucedida no projeto Supabase `qyqzkqgmutoajoxdxzlw` da migration `202611300002_contacts_module.sql`, SHA-256 `581A82D42624BA4DB072A19CE67BD8E8484CE696BD847B479FA9FCEF88D77216`. Resultado comunicado: PRECHECK PASS, backup validado, `INSERT 0 14`, COMMIT, exit code 0 e POSTCHECK PASS. Contagens comerciais foram preservadas, seller gate continua `false`, e nem a autorização Google nem `CONTACTS_GOOGLE_SYNC_ENABLED` foram alterados. **Não reaplicar a migration nem executar SQL de produção.**

Backup comunicado: `D:\BACKUP-NEXO-CRM\Etapa10.09S.4B\contacts_before_202611300002_20261202_044707Z.dump`; tamanho 755138 bytes; SHA-256 `B86A4BCE5FBD2F70EFAD073016CB5D45DF7FEDC050D604762461C1516197B75D`. Os relatórios S.4B e S.4B.2 foram complementados com esse encerramento. Os dados de execução são registro da confirmação administrativa, não uma verificação direta nesta etapa.

## 2. Fluxos implementados encontrados no código

- A integração independente da agenda usa `/api/contatos/google/connect` e callback dedicado em `app/api/contatos/google/callback/route.ts`.
- A configuração exige o mesmo client ID/secret OAuth usado pelo Gmail, `GMAIL_TOKEN_ENCRYPTION_KEY` e `GOOGLE_CONTACTS_REDIRECT_URI`. A URI é validada para o caminho `/api/contatos/google/callback` e o callback exige correspondência exata com a origem da requisição.
- O pedido de autorização atual solicita `https://www.googleapis.com/auth/contacts` e `https://www.googleapis.com/auth/contacts.other.readonly`, com `access_type=offline`, `prompt=consent` e `include_granted_scopes=true`.
- O callback valida state assinado, cookie, usuário e empresa da sessão; consulta Google UserInfo, exige `sub`, e-mail verificado, e grava a conta por `company_id`, `connected_by` e `google_subject`. Tokens de contatos ficam em `google_contacts_accounts`, separados dos tokens Gmail, cifrados com o mecanismo AES-256-GCM existente. A coordenação de refresh está chaveada por empresa/usuário/conta/fingerprint do token.
- A integração suporta conexões isoladas por usuário/empresa e mantém somente uma conexão ativa por usuário e empresa; a reconexão marca as anteriores desse mesmo par como inativas. Não há sobrescrita da tabela/conexão Gmail.
- `disconnectGoogleContacts()` invalida o cache local e remove somente a conta e os dados/mapeamentos da integração de contatos conforme o fluxo local; não chama endpoint de revogação Google. Isso é importante porque revogar o grant no Google pode interromper também Gmail quando se usa o mesmo OAuth client e concessão Google compartilhada.
- A flag `CONTACTS_GOOGLE_SYNC_ENABLED` é exigida pelas operações de sincronização/importação/mutação People API. As rotas de connect/callback não consultam essa flag; portanto, configurar o OAuth pode habilitar consentimento e persistência da conexão mesmo com a sincronização bloqueada. Manter a flag `false` não equivale a bloquear o botão Conectar. Antes de uma autorização real, testar em ambiente controlado e manter as ações de sincronização sem uso até aprovação.
- As rotas de sincronização usam People API, paginação/sync tokens, fila e confirmação explícita já implementadas. O fluxo não deve ser acionado automaticamente pela abertura da agenda. Outros contatos são leitura; escrita/exclusão é somente para contatos principais autorizados.

### Pendência identificada antes da S.5A.1: escopos OIDC ausentes no fluxo independente

O callback exige `sub`, `email` e `email_verified` da chamada a `https://openidconnect.googleapis.com/v1/userinfo`, mas `CONTACTS_GOOGLE_SCOPES` e a URL de autorização não solicitam `openid` nem `email`. Os escopos Gmail têm `openid` e `email`, porém o fluxo independente não deve depender de um grant Gmail anterior para verificar uma conta de Contatos. Isso pode fazer uma conexão Contacts-only falhar na verificação de identidade.

**Pendência resolvida na S.5A.1:** o pedido independente agora inclui `openid` e `email`, preserva os escopos Gmail e armazena somente os escopos People como permissões da integração. Os testes e o build estão registrados no relatório S.5A.1. Não iniciar consentimento real até a publicação autorizada do código corrigido.

## 3. Escopos e projeto Google Cloud

Projeto informado: **Nexo CRM Gmail**. A People API já foi ativada. Reutilizar o OAuth client web existente, aquele cujo client ID corresponde à variável `GMAIL_CLIENT_ID` no projeto Vercel; não criar outro client nem substituir credenciais.

Escopos do fluxo dedicado, conforme o código após a pendência OIDC:

| Escopo | Uso | Necessidade |
|---|---|---|
| `https://www.googleapis.com/auth/contacts` | Ler/criar/atualizar/excluir contatos da agenda principal, somente mediante ação explícita | Necessário à sincronização bidirecional implementada |
| `https://www.googleapis.com/auth/contacts.other.readonly` | Ler “Outros contatos”; sem editar/excluir esses registros | Necessário somente se a opção de importar Outros contatos for usada |
| `openid` | Obter identificador estável `sub` no UserInfo/OIDC | Necessário pelo callback atual |
| `email` | Obter e validar o e-mail Google associado à autorização | Necessário pelo callback atual |

Não solicitar `contacts.readonly` em conjunto com `contacts`: o escopo de escrita já cobre leitura da agenda principal. Não solicitar `profile`, permissões de escrita para Outros contatos, diretório corporativo, escopos Gmail adicionais ou acesso a dados não implementados. Os escopos atuais Gmail (`openid`, `email`, `gmail.readonly`, `gmail.send`) devem permanecer no fluxo Gmail sem remoção. O fluxo legado Gmail/People que usa os escopos de leitura não substitui a autorização independente da agenda.

People API documenta `contacts` para leitura e mutações da agenda e `contacts.other.readonly` para `otherContacts.list`. A lista de conexões permite paginação e sync token; sync tokens expiram em 7 dias. O escopo `contacts` é sensível: uso pessoal/de poucos usuários pode continuar em Testing, sujeito às restrições e avisos Google; tornar o app disponível amplamente requer avaliar verificação de escopo/branding e política antes de publicar.

## 4. Callback e variáveis

Callback implementado (rota confirmada no código):

```text
https://nexo-crm-comercial.vercel.app/api/contatos/google/callback
```

Variáveis necessárias no projeto Vercel para o runtime de produção:

| Variável | Situação/uso | Obrigatória |
|---|---|---|
| `GMAIL_CLIENT_ID` | Reaproveitar o OAuth client web existente; não revelar ou substituir | Sim |
| `GMAIL_CLIENT_SECRET` | Reaproveitar o client secret existente | Sim |
| `GMAIL_TOKEN_ENCRYPTION_KEY` | Reutilizar a chave atual; chave Base64 que decodifica para 32 bytes AES-256-GCM. **Não rotacionar** sem plano de recriptografia | Sim |
| `GOOGLE_CONTACTS_REDIRECT_URI` | Nova variável; definir exatamente para o callback HTTPS acima, sem barra final, query ou fragmento | Sim |
| `NEXT_PUBLIC_SUPABASE_URL` | URL pública do projeto de produção | Sim |
| `SUPABASE_SECRET_KEY` | Chave server-only usada pelo client de serviço; preferida pelo código | Sim para backend de contatos |
| `SUPABASE_SERVICE_ROLE_KEY` | Compatibilidade legada se `SUPABASE_SECRET_KEY` não estiver definida; nunca usar ambas com valores diferentes | Alternativa legada |
| `CONTACTS_GOOGLE_SYNC_ENABLED` | Feature flag server-side; manter ausente ou `false` até autorização e homologação | Opcional, deve ficar desligada |

O `.env.example` lista os nomes Gmail/Supabase e a chave criptográfica, mas ainda não lista `GOOGLE_CONTACTS_REDIRECT_URI` nem a flag Contacts. Os valores do ambiente de produção não foram lidos nem impressos nesta etapa; confirmar apenas presença/ambiente no painel. Não criar variável `NEXT_PUBLIC_*` para secrets, tokens ou flag.

Para obter o client key no Supabase, não use uma credencial diferente da existente sem avaliação separada. O módulo exige acesso server-side às tabelas/RPCs e a autorização de banco continua subordinada às políticas e verificações da aplicação.

## 5. Roteiro manual — somente após correção do escopo OIDC e autorização

### Google Cloud Console

1. Abra `Google Cloud Console` e selecione o projeto **Nexo CRM Gmail** correto.
2. Em **APIs & Services → Enabled APIs & services**, confirme **People API** habilitada; não altere Gmail API nem outros serviços.
3. Abra **Google Auth Platform → Data Access** (em projetos com a interface anterior: **APIs & Services → OAuth consent screen**). Adicione/declare os escopos `openid`, `email`, `contacts`, e `contacts.other.readonly`. Preserve os escopos Gmail existentes; não remova nem troque a seleção. A tela de Data Access declara os escopos do consentimento, mas o código também precisa solicitá-los.
4. Em **Google Auth Platform → Audience**, mantenha **External / Testing** para o ensaio pessoal controlado e confirme o usuário Google administrador na lista **Test users**. Não publique o app nesta etapa. O app em Testing é limitado aos test users; para escopos além da identidade básica, refresh tokens de contas externas expiram em 7 dias.
5. Em **Google Auth Platform → Clients**, abra o OAuth 2.0 Client ID do tipo **Web application** correspondente a `GMAIL_CLIENT_ID`. Em **Authorized redirect URIs**, acrescente exatamente `https://nexo-crm-comercial.vercel.app/api/contatos/google/callback`. Preserve a URI Gmail atual (`.../api/gmail/callback`) e quaisquer URIs já necessárias. Não cadastrar o callback de Contacts como JavaScript origin; é redirect URI.
6. Salve e confira que a URI aparece sem diferença de protocolo, domínio, caminho ou barra final. Não editar client ID/secret, branding, consentimento Gmail ou publicação para Production.

### Vercel

1. Abra Vercel → projeto Nexo CRM Comercial → **Settings → Environment Variables**.
2. Confira se as variáveis existentes (`GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_TOKEN_ENCRYPTION_KEY`, `NEXT_PUBLIC_SUPABASE_URL` e `SUPABASE_SECRET_KEY` ou a alternativa legada) estão definidas para **Production**. Não revelar/copiar os valores para chat, relatório ou terminal.
3. Adicione `GOOGLE_CONTACTS_REDIRECT_URI` com o callback exato acima, escopo **Production**. Não altere `GMAIL_REDIRECT_URI`.
4. Configure `CONTACTS_GOOGLE_SYNC_ENABLED` explicitamente como `false` ou deixe ausente, conforme a política operacional atual. Não habilitar para este teste de configuração.
5. Salvar mudanças de ambiente exige novo deployment para entrarem no runtime. **Não fazer redeploy nesta etapa**; aguardar uma futura autorização de publicação consolidada.

### Pré-checagem antes de qualquer autorização futura

- Revalidar que a migration 002 já consta aplicada; não executar scripts de migration.
- Confirmar correspondência de client id (sem exibir seu valor), cliente Web e ambas as redirect URIs.
- Confirmar API People habilitada, Audience External/Testing e conta do administrador na lista de test users.
- Conferir variáveis por presença, sem imprimir valores; confirmar que o encryption key não foi alterado e que a flag está `false`.
- Publicar a correção OIDC e executar testes simulados/callback antes do teste manual. Só então iniciar autorização com a conta de teste, conferir `sub`/e-mail correspondentes e status de escopos concedidos, sem disparar sync. Não usar a opção Google Account “remover acesso” enquanto Gmail e Contatos compartilham o OAuth client.

## 6. Consentimento, modo Testing e compartilhamento de grants

O modo atual **External / Testing** é adequado ao teste pessoal, desde que a conta esteja em Test users. Há tela de app em teste e limite de usuários; para escopos Contacts, refresh tokens emitidos nessa condição expiram após 7 dias. Isso pode exigir nova autorização repetida e não é um comportamento estável para operação. Não é necessário publicar o app para configurar o client/callback; aguardar homologação e avaliação de verificação antes de considerar produção ampla. A documentação Google também indica que escopos sensíveis podem exigir verificação para disponibilização pública; isso depende do público/exceção e do status do app.

Gmail e Contacts usam o mesmo OAuth client e `include_granted_scopes=true`, portanto grants incrementais podem aparecer como concessão acumulada para o usuário. Ainda assim, a persistência local e os refresh tokens são separados. Desconectar Contacts no CRM remove sua conexão local e não chama revogação Google; não revogar o app inteiro na página da Conta Google para “desconectar só contatos”, pois isso pode revogar a autorização compartilhada e quebrar Gmail.

## 7. Publicação consolidada futura

Não publicar nesta etapa. A futura revisão de staging deve agrupar, com allowlist exata e excluindo alterações preexistentes de outros módulos:

- rota/páginas/componentes do módulo Contatos e menu Relacionamento (`app/contatos`, `app/api/contacts`, `app/api/contatos`, `components/contacts-*`, `components/save-to-contacts-button.tsx`, navegação shell);
- serviços e helpers Google Contacts, consentimento/callback, sincronização, rate limit, import/export e vínculo Gmail/CRM (`lib/contacts`, integração em `lib/gmail` e `app/api/gmail/people`), testes associados;
- integração de autocomplete/editor Gmail e ações de Clientes, Leads e Contadores que criam vínculo/abrem prévia da agenda;
- migration `202611300002_contacts_module.sql` e rollback como artefatos de release, registrando explicitamente que a migration **já foi aplicada em produção** e não pode ser executada de novo pelo deploy;
- atualização da inicialização multiempresa de categorias e testes PostgreSQL correspondentes;
- correção Gmail RAR/7Z e ajustes de espaçamento dos botões do editor, preservando o limite total de anexos em **3 MiB**;
- `package.json`/lockfile apenas se o diff demonstrar dependências realmente requeridas; testes e relatórios da consolidação.

Arquivos dos módulos comerciais modificados devem ser revisados por hunks: incluir apenas a ponte de agenda aprovada e manter todas as demais alterações locais fora da publicação. Migration antiga `202611300001_google_people_contacts.sql`, diretórios temporários e SQL de testes não devem entrar no pacote. O snapshot e staging seletivo devem ser conferidos na etapa autorizada de publicação.

## 8. Pendências e parecer

1. **Bloqueador OIDC:** resolvido na S.5A.1; não usar o runtime publicado antes da publicação do código corrigido.
2. Configuração manual Google Cloud/Vercel: concluída pelo administrador conforme registro final abaixo; não houve redeploy.
3. Permanecem desligados os jobs/sync via `CONTACTS_GOOGLE_SYNC_ENABLED`; não houve chamada People API real.
4. Publicação consolidada ainda não foi autorizada nem preparada; a lista acima é orientação de escopo, não staging.
5. App segue Testing: refresh token de contatos expira em 7 dias; determinar necessidade de verificação/publicação antes de usuários fora da lista de teste.

**Parecer anterior supersedido:** GO para a configuração manual concluída; NO-GO para consentimento real, ativação da sincronização e publicação consolidada até autorização específica. O deployment ainda não ocorreu; não houve consentimento, People API, alteração Supabase, SQL ou migration nesta etapa.

## Referências oficiais

- [People API: people.connections.list e expiração de sync token](https://developers.google.com/people/api/rest/v1/people.connections/list/)
- [People API: escopos de Contacts e Other Contacts](https://developers.google.com/people/contacts-api-migration)
- [Google OpenID Connect: scopes e UserInfo](https://developers.google.com/identity/openid-connect/openid-connect)
- [OAuth 2.0: expiração de refresh tokens em Testing](https://developers.google.com/identity/protocols/oauth2)
- [Verificação de escopos sensíveis e exceções de uso pessoal/teste](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)
- [OAuth: redirect URIs para aplicação web](https://developers.google.com/identity/protocols/oauth2/web-server)

## Complemento 10.09S.5A.1 — correção pontual OAuth Google Contatos (02/12/2026)

Este complemento substitui a pendência de escopos OIDC descrita acima. A correção local já inclui `openid` e `email` no pedido OAuth independente de Contatos, mantendo `https://www.googleapis.com/auth/contacts` e `https://www.googleapis.com/auth/contacts.other.readonly`. O último escopo é opcional: a ausência dele não impede a conexão; a importação de Outros contatos fica indisponível. A autorização principal exige identidade OIDC e escopo `contacts`. Os escopos Gmail permanecem intactos.

Com `CONTACTS_GOOGLE_SYNC_ENABLED` diferente de `true` (incluindo variável ausente), tanto o início do consentimento quanto o callback param antes de trocar código/token; nenhuma autorização nem chamada People API é iniciada. A flag segue desligada. Nenhum valor de ambiente real foi lido ou alterado.

O callback exige state assinado e cookie correspondente, sessão autenticada e tenant resolvido; o state vincula empresa, usuário e conexão independente. UserInfo deve retornar `sub` não vazio, e-mail válido e `email_verified=true`. `sub` é o identificador da conta, e e-mail é somente atributo verificado. Ausência/inconsistência de claims e falta de permissões obrigatórias são rejeitadas. Escopos recebidos em formato curto ou URI Google são normalizados; somente permissões People são persistidas. Contas e tokens seguem isolados por empresa/usuário e em `google_contacts_accounts`; conexão Gmail não é sobrescrita. Tokens continuam cifrados AES-256-GCM e refresh coordenado. Não há logs de token, código OAuth, e-mail ou subject.

A rota implementada, `GOOGLE_CONTACTS_REDIRECT_URI`, parâmetro `redirect_uri` da autorização e parâmetro da troca do código correspondem a `https://nexo-crm-comercial.vercel.app/api/contatos/google/callback`. O callback compara URI configurada com origem e caminho efetivos.

### Roteiro manual atualizado (após autorização para configuração)

**Google Cloud — projeto `Nexo CRM Gmail`:** selecione o projeto no topo do Google Cloud Console. Abra **Google Auth Platform → Data Access** (interface antiga: **APIs & Services → OAuth consent screen**) e declare a lista completa: `openid`, `email`, `https://www.googleapis.com/auth/contacts` e `https://www.googleapis.com/auth/contacts.other.readonly`. O último é opcional para o usuário que não importar Outros contatos, embora possa ficar declarado no app. Confirme **People API** em **APIs & Services → Enabled APIs & services**. Em **Google Auth Platform → Clients**, abra o OAuth client Web Application correspondente ao `GMAIL_CLIENT_ID` e adicione em **Authorized redirect URIs** exatamente `https://nexo-crm-comercial.vercel.app/api/contatos/google/callback`. Não cadastrar como JavaScript origin. Em **Google Auth Platform → Audience**, manter **External / Testing** e incluir a conta de teste em **Test users**. Não publicar/alterar para Production nesta etapa.

Preserve no Data Access todos os escopos Gmail atuais (`openid`, `email`, `https://www.googleapis.com/auth/gmail.readonly`, `https://www.googleapis.com/auth/gmail.send`) e preserve no client a URI `https://nexo-crm-comercial.vercel.app/api/gmail/callback`. Não remover Gmail API, consentimento, client, credenciais ou callback Gmail.

**Vercel — projeto Nexo CRM Comercial → Settings → Environment Variables:** o procedimento manual foi concluído pelo administrador em Production. Foram reutilizadas sem alteração as variáveis existentes `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET`, `GMAIL_TOKEN_ENCRYPTION_KEY`, `NEXT_PUBLIC_SUPABASE_URL` e `SUPABASE_SECRET_KEY` (ou o fallback legado `SUPABASE_SERVICE_ROLE_KEY`). `GOOGLE_CONTACTS_REDIRECT_URI` foi adicionada com `https://nexo-crm-comercial.vercel.app/api/contatos/google/callback`. `CONTACTS_GOOGLE_SYNC_ENABLED` permanece ausente/desligada. Não exibir secrets ou tokens. Como não houve redeploy, a configuração ainda não chegou ao runtime publicado.

A flag só poderá ser ativada depois da publicação autorizada, validação do callback em ambiente controlado, aprovação explícita para conectar conta e homologação das permissões. Este complemento não autoriza configuração manual, consentimento real ou ativação.

### Escopo da futura publicação consolidada

Continuam dentro do escopo: módulo Contatos completo; sincronização Google bidirecional; importação/exportação CSV, XLS, XLSX e VCF; integrações com Clientes, Leads, Contadores e Gmail; inicialização multiempresa corrigida; migration já aplicada em produção (não reaplicar); correção Gmail RAR/7Z; ajustes visuais do editor Gmail. Nenhuma publicação foi feita.

**Parecer atualizado:** GO para a configuração manual concluída, mantendo a flag desligada. **NO-GO** para autorização OAuth real, ativação da sincronização e publicação consolidada até suas autorizações próprias. Não houve redeploy.
