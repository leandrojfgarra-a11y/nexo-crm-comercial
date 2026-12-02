# ETAPA 10.09T — Correção de anexos compactados e ajustes visuais do Gmail

Data: 01/12/2026
Status: implementação local concluída; aguarda aprovação administrativa. Não houve commit, push ou deploy.

## Causa e correções

A causa da rejeição de `XMLsNFCE_01-11-2026_30-11-2026.rar` foi a lista compartilhada de extensões permitidas, que aceitava ZIP, mas não RAR ou 7Z. A seleção do navegador também não oferecia essas extensões. O envio já valida extensões no servidor e monta MIME com tipos definidos pelo próprio servidor.

Foram incluídos RAR e 7Z na allowlist. A extensão, normalizada sem distinção entre maiúsculas/minúsculas, determina o MIME canônico: `application/vnd.rar` e `application/x-7z-compressed`. A seleção também reconhece variantes usuais de MIME de ZIP/RAR, sem confiar no MIME informado pelo navegador. Os formatos previamente aceitos foram preservados; extensões executáveis e formatos perigosos continuam bloqueados. Nenhum arquivo é descompactado no servidor.

O editor agora mostra ícone por formato, nome, extensão, tamanho individual, total combinado e ação de remoção. As mensagens de excesso indicam o arquivo ou total e o limite. Erros HTTP de tamanho/formato reportados pelo Gmail recebem orientação para reduzir os anexos. Os botões Voltar e Fechar receberam espaçamento, dimensões compactas, alinhamento de ícones, borda e estados hover/focus usando tokens do tema local.

## Limite efetivo e avaliação técnica

O teto atual continua sendo **3 MiB para o conjunto de arquivos anexados**, aplicado na interface, no validador compartilhado e na rota de envio. Não foi aumentado.

O limite padrão documentado para o corpo de requisições de Vercel Functions é 4.5 MB. O request recebido inclui multipart/form-data, campos da mensagem e eventualmente a logomarca; deixar o arquivo consumir todo esse teto causaria rejeições antes ou durante o processamento. Para 3 MiB de arquivos, a codificação Base64 do MIME cresce para aproximadamente 4 MiB; o `raw` Base64URL enviado à Gmail API volta a crescer para aproximadamente 5.33 MiB, além dos headers e corpo. Esse segundo tamanho é um request de saída do Function e também aumenta cópias temporárias e uso de memória.

A documentação do Gmail indica limite total de mensagem/anexos de aproximadamente 25 MB. Upload resumível da Gmail API transfere em partes um recurso completo `message/rfc822`; ele não remove o limite total da mensagem nem o limite do request de entrada da Vercel. Aproximar-se de 25 MB requer uma alteração arquitetural (por exemplo, composição/transferência em streaming e infraestrutura compatível) e avaliação específica dos limites da Vercel. A documentação anuncia uma opção de corpos de request maiores em beta com configuração e requisitos de runtime/plano próprios; ela não foi ativada. Não foram alteradas variáveis Vercel ou infraestrutura.

Fontes oficiais consultadas:

- [Limitações de Vercel Functions](https://vercel.com/docs/functions/limitations)
- [Vercel Functions: request bodies maiores (beta)](https://vercel.com/changelog/vercel-functions-now-support-request-bodies-up-to-20mib)
- [Uploads da Gmail API](https://developers.google.com/workspace/gmail/api/guides/uploads)
- [Limites de envio do Gmail](https://support.google.com/mail/answer/6584)

## Arquivos alterados

- `lib/gmail/attachments.mjs` — allowlist de RAR/7Z.
- `app/api/gmail/send/route.ts` — tipos MIME canônicos e erro claro para rejeição de tamanho/formato pelo Gmail.
- `components/gmail-workspace.tsx` — seleção de extensões/MIME, cartões dos anexos selecionados, tamanhos e total.
- `components/gmail-workspace.module.css` — ícones dos anexos selecionados e cabeçalho/botões Voltar e Fechar.
- `tests/gmail-attachments.test.mjs` — regressão de extensões, bloqueio de formatos, MIME e interface.
- `ROADMAP_COMERCIAL.md` — status da etapa.
- `ETAPA_10_09T_CORRECAO_ANEXOS_COMPACTADOS_GMAIL.md` — este relatório.

## Validação

- Testes Gmail e Contatos: **116/116 aprovados**, com dados simulados e verificações estáticas; nenhum envio real foi executado.
- TypeScript (`tsc --noEmit`): aprovado.
- Build de produção: aprovado com Next.js 16.3.1/Turbopack; o pré-build gerou `public/gmail-spreadsheet-preview.worker.js` (538820 bytes), compilação e geração das 60 páginas concluídas.
- TypeScript executado separadamente e também durante o build: aprovado.
- `git diff --check`: aprovado; Git exibiu somente avisos de normalização LF/CRLF em arquivos já modificados.
- Não foram acessados banco, Google People API, conta Gmail ou contatos reais. Nenhuma migration, configuração OAuth/Vercel ou processo de homologação foi alterado.

## Pendências e decisão

O teto de 3 MiB permanece até aprovação de uma solução de infraestrutura/arquitetura capaz de receber, compor e enviar anexos maiores dentro dos limites reais. A mensagem fiscal RAR pode ser anexada quando estiver abaixo do limite combinado. Não houve navegador interativo para inspeção visual; CSS local usa tokens de tema e focus-visible, e a confirmação visual em claro/escuro e homologação de envio real permanecem com o administrador. Etapa concluída localmente e aguardando aprovação; não publicar antes dela.
