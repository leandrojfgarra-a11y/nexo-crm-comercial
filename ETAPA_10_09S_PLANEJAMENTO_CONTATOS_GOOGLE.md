# ETAPA 10.09S — Planejamento de contatos Google

## Escopo

Esta etapa registra somente diagnóstico e planejamento. Não houve alteração do OAuth, escopos, Google Cloud, banco de dados, migrations ou interface de contatos. A implementação deverá ocorrer em etapa futura, após aprovação dos escopos e da estratégia de armazenamento.

## Avaliação técnica

- `people.connections.list` pode listar os contatos da conta Google. Deve solicitar apenas os campos necessários (`names`, `emailAddresses`, `metadata`) e usar `pageToken` em todas as páginas.
- `otherContacts.list` expõe registros encontrados por interações que ainda não constam na agenda. A integração deve pedir apenas endereço e metadados necessários.
- A API de contatos usa `contacts.readonly`; para outros contatos é necessário `contacts.other.readonly`. Nenhum dos escopos foi adicionado nesta etapa.
- O consentimento Gmail existente não concede automaticamente acesso à People API. O caminho planejado é pedir autorização incremental no contexto da conta conectada, explicando o novo acesso e solicitando novo consentimento. O fluxo de OAuth Gmail atual não foi alterado.
- As sincronizações incrementais usam sync tokens. A documentação registra expiração após sete dias; uma resposta `EXPIRED_SYNC_TOKEN` deve descartar somente o cursor daquela fonte e reiniciar a sincronização completa, sem apagar outras fontes.
- As duas coleções devem manter cursores, paginação e última sincronização separados. Guardar tokens de sincronização como estado protegido associado à empresa e à conexão Google; nunca compartilhá-los entre empresas ou contas.
- Armazenar apenas o nome exibido, endereços, origem, identificador Google e data de atualização, se a aprovação da política de retenção permitir. Tokens OAuth e quaisquer segredos permanecem cifrados conforme a infraestrutura existente.
- Deduplicar por endereço normalizado, preservando as origens e identificadores necessários para atualizar ou remover cada contato. Não criar clientes ou leads automaticamente.

## Experiência futura proposta

O autocomplete combinará Contatos Google, Outros contatos Google, Clientes, Leads e Contadores já cadastrados. Resultados devem indicar a origem, priorizar correspondências exatas por e-mail e evitar requisições por tecla sem debounce. A pasta **Contatos** deve oferecer pesquisa e sincronização manual, além de exibir a última atualização e erros recuperáveis. Nenhum registro Google deve virar cliente ou lead automaticamente.

## Segurança e operação

As rotas propostas devem exigir o contexto comercial central, administrador autorizado, empresa ativa e conexão Google pertencente à empresa. A chave de deduplicação e sincronização deve incluir empresa e conta Google. Não usar cache compartilhado entre contas/empresas. Aplicar limites de concorrência e não registrar endereços ou conteúdo privado em logs.

## Dependências para uma etapa de implementação

1. Aprovar os dois escopos OAuth adicionais e o texto de consentimento.
2. Definir política mínima de persistência e retenção dos dados de contatos.
3. Definir destino de armazenamento e mecanismo de sincronização, inclusive o tratamento de revogação de acesso.
4. Projetar testes de isolamento multiempresa, cursores expirados, duplicatas e atualização manual.

## Referências oficiais

- [People API — `people.connections.list`](https://developers.google.com/people/api/rest/v1/people.connections/list)
- [People API — `otherContacts.list`](https://developers.google.com/people/api/rest/v1/otherContacts/list)
- [Google OAuth — escopos](https://developers.google.com/identity/protocols/oauth2/scopes)
- [Google OAuth — autorização incremental para aplicações web](https://developers.google.com/identity/protocols/oauth2/web-server)
- [People API — sincronização de outros contatos](https://developers.google.com/people/v1/other-contacts)
