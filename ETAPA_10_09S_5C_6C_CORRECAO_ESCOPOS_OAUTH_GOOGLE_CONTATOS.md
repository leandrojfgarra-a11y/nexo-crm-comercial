# ETAPA 10.09S.5C.6C — Correção dos escopos OAuth Google Contatos

**Data:** 10/12/2026
**Deployment que produziu a evidência:** `dpl_ArqE2YnkHDtHohN5dWReoLEMR2uk`
**Referência diagnóstica informada:** `a3a29e95-bb2e-4458-a9cb-e1dc0f209668`
**Estado:** correção publicada em Production; aguarda a próxima homologação manual.

## Evidência e causa

As duas tentativas reportadas passaram por callback, configuração, sessão/tenant, cliente privilegiado, state e troca de token. Ambas foram negadas em `scope_validation`, sem SQLSTATE. Os logs da S.5C.6B registravam apenas a etapa e não guardaram as métricas necessárias para saber quais escopos o Google devolveu. Portanto, a evidência confirma a rejeição na validação de scopes, mas não permite afirmar retrospectivamente quais permissões vieram na resposta.

A causa de código comprovada é uma normalização incompleta: o fluxo reconhecia apenas o token OpenID curto `email`, filtrando os scopes retornados contra a lista de scopes pedidos. A forma Google `https://www.googleapis.com/auth/userinfo.email` não era reconhecida e podia ser descartada antes de validar a identidade. A documentação Google alerta que o campo `scope` da resposta pode diferir do `scope` solicitado e exemplifica escopos mapeados entre si. Como as tentativas antigas não registraram presença/contagem/permissões, não é possível provar que essa forma específica foi a resposta delas; a instrumentação abaixo permitirá distinguir isso na nova tentativa.

Fontes oficiais: [OAuth 2.0 — examinar os escopos concedidos e diferenças entre pedido/resposta](https://developers.google.com/identity/protocols/oauth2), [OpenID Connect — scopes `openid` e `email` e UserInfo](https://developers.google.com/identity/openid-connect/openid-connect), [Google OAuth scopes — `contacts`, `contacts.readonly`, `contacts.other.readonly` e `userinfo.email`](https://developers.google.com/identity/protocols/oauth2/scopes), [People API `people.connections.list` — scopes aceitos para leitura](https://developers.google.com/people/api/rest/v1/people.connections/list), [migração da antiga Contacts API e scopes](https://developers.google.com/people/contacts-api-migration).

## Correção

- A autorização continua solicitando `openid`, `email`, `https://www.googleapis.com/auth/contacts` e `https://www.googleapis.com/auth/contacts.other.readonly`, como conjunto opcional.
- `URLSearchParams` codifica a lista como valores separados por espaço; foram preservados `access_type=offline`, `prompt=consent` e `include_granted_scopes=true`. Esses parâmetros já estavam corretos; não foi necessário alterar a configuração Google Cloud.
- A validação aceita `email` ou `https://www.googleapis.com/auth/userinfo.email` para a parte de identidade, mas exige `openid` e o escopo de escrita completo `https://www.googleapis.com/auth/contacts`. `contacts.readonly` indica leitura, nunca satisfaz escrita. A autorização de outros contatos é opcional.
- O scope antigo `https://www.google.com/m8/feeds/`, quando retornado como alias legado documentado, normaliza para o scope People `contacts`. O filtro de persistência mantém somente scopes conhecidos de Contatos/identidade; scopes Gmail trazidos por autorização incremental não entram na decisão nem no armazenamento de scopes dessa conexão.
- Quando o token exchange não inclui `scope`, o fluxo consulta tokeninfo e usa somente os scopes retornados com HTTP de sucesso. Não assume que os scopes pedidos foram concedidos. Falha/ausência no tokeninfo resulta em conjunto vazio e diagnóstico sem conceder permissões.
- Gmail permanece sem alterações: callback, tabela, scopes e tokens próprios permanecem isolados.

## Diagnóstico sanitizado

O evento da etapa `scope_validation` agora contém somente presença booleana do campo `scope`, contagem de scopes reconhecidos, permissões `contacts` de leitura/escrita, outros contatos, identidade, lista limitada (`openid`, `email`, `contacts`) de obrigatórios ausentes e HTTP status do tokeninfo quando consultado. O sanitizer ignora chaves adicionais, nomes desconhecidos e valores brutos. Nenhuma URL, token, authorization code, cookie, state, e-mail ou resposta externa é emitida.

## Validação

- Testes direcionados de OAuth Contatos, scopes, segurança, status, agenda e Gmail: 90/90 aprovados.
- TypeScript: aprovado.
- ESLint direcionado: aprovado; `@typescript-eslint/no-explicit-any` foi desativada somente no comando de lint para os usos legados já existentes no arquivo de integração.
- Suite exata do snapshot versionado mais as alterações desta etapa: 389/393 aprovados. Quatro falhas são referências a artefatos históricos não versionados (rollback SQL, draft People antigo e pre/postchecks S.5C.4A). Execução complementar no mesmo snapshot, com cópias temporárias desses auxiliares fora do índice: 397/397 aprovados.
- Build Next.js/Turbopack do snapshot exato: aprovado, 56 páginas, com variáveis Supabase fictícias definidas somente no processo local.
- `git diff --check`: aprovado; o Git reportou somente avisos de normalização CRLF em arquivos com alterações locais preexistentes.

## Publicação

Commit seletivo `6945b03d67d26e99f88ed99f67d5a9815725f68a` publicado por push normal em `master`. Deployment funcional `dpl_AsCV1dY1ZmcWajR4bfKS3FcHJcUM` está Production `READY`, SHA/ref `master` confirmados, alias oficial `https://nexo-crm-comercial.vercel.app`. Nenhuma configuração Supabase, Google Cloud, Gmail ou Vercel foi alterada.

## Próxima homologação

Depois de Production READY, fazer uma única tentativa pelo botão Conectar Google Contatos. Na tela do Google, conferir que a autorização solicitada inclui gerenciamento de Contatos e aceitar essa permissão; a importação de “outros contatos” pode ser recusada sem bloquear a conexão principal. Não revogar acesso Google nem desconectar Gmail. Após o retorno, informar horário e a referência de diagnóstico exibida no painel; consultar imediatamente os logs runtime recentes da deployment corrente, pela retenção curta Hobby:

```powershell
vercel.cmd logs runtime --deployment <DEPLOYMENT_ID> --environment production --since 15m --query contacts.google-oauth.callback --json --limit 1000
```

Google Contatos continua **não homologado** até confirmação manual de conta conectada e status.