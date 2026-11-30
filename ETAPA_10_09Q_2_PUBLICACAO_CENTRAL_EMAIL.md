# ETAPA 10.09Q.2 — Publicação da Central de E-mails

## Escopo

Publicação seletiva das melhorias de UI da Central de E-mails, correção de referências MIME para visualização e download de anexos, visualizador interno com worker de planilhas sob demanda e respectivos testes. A implementação não altera OAuth, credenciais, Supabase, migrations, permissões ou módulos comerciais.

## Arquivos preparados

- `app/api/gmail/messages/[id]/attachments/[attachmentId]/route.ts`
- `app/api/gmail/messages/[id]/route.ts`
- `app/email/page.tsx`
- `components/gmail-spreadsheet-preview.worker.ts`
- `components/gmail-workspace.module.css`
- `components/gmail-workspace.tsx`
- `lib/gmail/attachments.mjs`
- `lib/gmail/message-list.mjs`
- `tests/gmail-attachments.test.mjs`
- `tests/gmail-workspace-ui.test.mjs`
- `ETAPA_10_09Q_AUDITORIA_DESEMPENHO_GMAIL.md`
- `ETAPA_10_09Q_1_FINALIZACAO_VISUAL_E_ANEXOS_GMAIL.md`
- `ETAPA_10_09Q_2_PUBLICACAO_CENTRAL_EMAIL.md`
- `ROADMAP_COMERCIAL.md`

## Validações

- Base conferida: HEAD local e `origin/master` apontavam para `cf0743fd9f78aeff18c284d9907f638361d46599` antes da publicação.
- UTF-8 estrito: todos os 14 arquivos preparados decodificaram sem erro. Foi removido um BOM inicial redundante da rota de anexos.
- Snapshot: criado fora do workspace, a partir do HEAD mais o índice seletivo. Dependências copiadas fisicamente; `.env.local` e credenciais reais não foram copiados.
- Testes direcionados Gmail: **39 passaram, 0 falharam**.
- `npx.cmd tsc --noEmit`: passou no snapshot.
- `npm.cmd run build`: passou no snapshot com Next.js 16.3.1/Turbopack e variáveis exclusivamente fictícias.
- `git diff --cached --check`: passou; o Git emitiu somente avisos de conversão LF/CRLF.
- Worker: artefato `components_gmail-spreadsheet-preview_worker_ts_0wkqrzy._.js` encontrado no build.
- CSS compilado: seletores para as oito variantes de avatar, tema escuro, cabeçalho compacto, anexos, categorias, paginação e breakpoints responsivos presentes. A suíte também valida contraste dos avatares nos temas claro/escuro.
- Segurança e limites: revisão confirmou verificação da empresa da conexão e do identificador exato da mensagem/parte antes do anexo; limites de 3 MiB para envio e 4 MiB para consulta/download continuam aplicados no servidor. Os testes confirmam isolamento por empresa e referências pertencentes à mensagem.
- Desempenho: confirmação estática de que a carga da lista é iniciada independentemente da requisição `counts=1`. A auditoria da Etapa 10.09Q não foi repetida.

## Publicação

- Commit funcional: `ad8edf9d42b3b2b07168d2cb75344c572b4121b9` (`feat(gmail): publica central de emails e visualizador de anexos`).
- O push foi realizado para `origin/master`; o SHA remoto corresponde ao commit funcional.
- Deploy Vercel: `dpl_BD9xZGHQo978133tnsbELYSUaTjL`, estado **READY**, alvo production. Vercel associou o deploy ao commit `ad8edf9d42b3b2b07168d2cb75344c572b4121b9` e ao branch `master`.
- URL do deployment: https://nexo-crm-comercial-axvasnbnx-gestao-facil.vercel.app.
- Domínio: https://nexo-crm-comercial.vercel.app
- Alias do deployment confirmado no domínio oficial.
- Verificação anônima: `/login` respondeu HTTP 200; `/email` respondeu HTTP 307 e redirecionou para `/login?reason=session`. Não foram enviados cookies nem consultados dados privados.

## Limites e homologação

- Mantidos os limites implementados de 3 MiB combinados para envio e 4 MiB para consulta/download.
- Nenhum e-mail real foi enviado.
- A verificação manual de visualização com a conta Gmail de produção e de envio com anexos continua pendente de homologação.
- A pré-visualização real na conta conectada e o envio com anexos dependem da homologação manual do administrador.
- A auditoria de desempenho da Etapa 10.09Q não foi repetida; foi confirmado que o carregamento da lista continua independente dos contadores.
- Nenhum e-mail real foi enviado.
