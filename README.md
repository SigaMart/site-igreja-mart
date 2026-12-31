# Site da Igreja MART

Site institucional da **Igreja MART (Ministério Apostólico Restauração do Templo)**, em São Caetano do Sul.
Feito com [Astro](https://astro.build) e preparado para publicar na **Cloudflare**.

## Como rodar no computador

Precisa do [Node.js](https://nodejs.org) 22 ou mais novo.

```bash
npm install      # só na primeira vez (ou quando mudar de computador)
npm run dev      # abre o site em http://localhost:4321
```

Para gerar a versão final (pasta `dist/`): `npm run build`.

## Onde editar cada coisa

| O que | Onde |
|---|---|
| Nome, endereço, redes sociais, **horários dos cultos**, WhatsApp | `src/config/site.ts` |
| Perguntas frequentes (aparecem no site, no Google e para as IAs) | `src/lib/faq.ts` |
| Lista de versículos da **Palavra do dia** | `src/lib/palavra.ts` |
| **Devocionais** (um arquivo por devocional) | `src/content/devocionais/` |
| **Blog** (um arquivo por texto) | `src/content/blog/` |
| **Ministérios** (um arquivo por ministério) | `src/content/ministerios/` |
| Fotos | `src/assets/fotos/` |
| Cores e fontes | `src/styles/global.css` |

### Criar um devocional novo

Copie um arquivo de `src/content/devocionais/`, renomeie (o nome do arquivo vira o endereço da página)
e troque o texto. O versículo é buscado automaticamente na Bíblia pelo campo `versiculo`
(ex.: `Salmos 23:1-3`). Use `rascunho: true` para esconder enquanto escreve.

## Bíblia

O texto é da **Bíblia Livre** (atualização da tradução de João Ferreira de Almeida),
licença Creative Commons BY 4.0 (exige os créditos, que aparecem nas páginas da Bíblia).
Arquivo original em `dados/biblia-livre.txt`; para regenerar: `npm run biblia`.
Correções feitas pelo painel ficam em `src/data/biblia-correcoes.json` e valem para o site inteiro.

## Publicação

- Código no GitHub (conta **SigaMart**).
- Site na **Cloudflare Workers** (conta da igreja). Configuração em `wrangler.jsonc`.
- A cada envio (`git push`) para o GitHub, a Cloudflare gera o site (`npm run build`) e publica sozinha.

## Painel administrativo (/admin)

Em `/admin/` a equipe gerencia o site sem mexer em código:

| Área | O que faz | Onde fica salvo |
|---|---|---|
| Calendário | Vários calendários de conteúdo (WhatsApp, Instagram, Dia a Dia…) e lembretes por WhatsApp | Banco D1 |
| WhatsApp | Mensagens para grupos ou contatos (texto formatado, imagem, vídeo, áudio, arquivo), agora ou agendadas | Banco D1 + mídias no KV |
| Membros | Cadastros do formulário `/cadastro/` (só por link ou QR code; salvo a cada etapa, endereço pelo CEP; foto opcional, visível só no painel), famílias, cargos na igreja, dashboard, mapa de conexões e pessoas afastadas, possíveis duplicados, planilha CSV, convite do grupo e proteção contra robôs (Cloudflare Turnstile) | Banco D1 |
| Contatos | Pessoas, etiquetas e importação em lote | Banco D1 |
| Pedidos de oração | Pedidos enviados pelo site | Banco D1 |
| Stories | Web Stories do site (aparecem na hora) | Banco D1 |
| Devocionais e Blog | Textos do site | GitHub (o site atualiza em ~2 min) |
| Bíblia | Correção de versículos | `src/data/biblia-correcoes.json` no GitHub |
| Configurações | Números de WhatsApp (Evolution API ou GoWA), token do GitHub, IA (OpenAI), assistentes conectados (MCP), usuários | Banco D1 |
| Estatísticas | Visitas, visitantes únicos, páginas, stories e origem das visitas (sem cookies) | Banco D1 |
| Link bio | Página `/links/` para a bio do Instagram: apresentação, aviso em destaque e botões em ordem | Banco D1 |
| Encurtador | Links curtos `/l/codigo/` com métricas de cada clique (data/hora, IP, cidade, aparelho, sistema, navegador, origem) e planilha CSV | Banco D1 |

**Publicação na hora:** ao salvar, o texto vai para o GitHub (cópia definitiva) e para a tabela `textos` do banco. O Worker monta a página
do blog ou dos devocionais com ele até a Cloudflare terminar de gerar o site (`src/lib/ao-vivo.ts`). Página inicial, RSS e sitemap esperam o site novo.

**Publicação agendada:** devocionais e textos do blog com data futura só aparecem no site na hora marcada.
Dá para agendar no editor, no relógio de cada card da lista ou pelo MCP (`conteudo_agendar`). A mensagem de WhatsApp
que divulga um texto fica ligada a ele (`envios.conteudo`): é adiada se a publicação mudar para depois dela e cancelada
se o texto virar rascunho ou for excluído (`src/lib/admin/divulgacao.ts`).
O agendador grava `src/data/publicacao.json` no GitHub nessa hora, e a Cloudflare gera o site de novo.

**Assistente de IA:** nos devocionais e no blog, formata o texto e sugere título, resumo, versículo,
oração, pergunta e a mensagem de WhatsApp (`src/lib/admin/ia.ts`).

**Primeiro acesso:** na Cloudflare, em Workers → igreja-mart → Settings → Variables and Secrets,
crie o segredo `ADMIN_CODIGO` com um código qualquer. Ele é pedido só para criar o primeiro usuário.

**Envios de WhatsApp:** o agendador roda a cada minuto e envia aos poucos, com intervalo entre
as mensagens, para proteger o número contra bloqueio. As integrações ficam em `src/lib/admin/whatsapp.ts`.

**No computador:** crie um arquivo `.dev.vars` com `ADMIN_CODIGO=um-codigo` e rode `npm run dev`.
As tabelas do banco são criadas sozinhas no primeiro acesso (`src/lib/admin/db.ts`).

### Assistentes de IA (MCP)

O endereço `https://igrejamart.com.br/mcp` deixa um assistente (Claude, ChatGPT e outros que aceitam MCP) administrar o painel inteiro: todas as áreas da tabela acima têm ferramentas.

- **Conectar:** no assistente, adicione um conector com esse endereço, entre com o login do painel e escolha *Acesso total* ou *Só consulta*. No Claude Code: `claude mcp add --transport http painel-mart https://igrejamart.com.br/mcp`.
- **Acompanhar ou encerrar:** Configurações → Assistentes (MCP). Trocar a senha ou excluir o usuário também encerra as conexões dele.
- **Confirmação:** enviar mensagens, excluir e outras ações sem volta só acontecem na segunda chamada, com `confirmar=true`, depois de o assistente mostrar o que vai fazer.
- **Orientações:** a ferramenta `orientacoes` ensina ao assistente o tom, os campos e o passo a passo de blog, devocionais, mensagens e stories. Para mudar, edite `src/lib/mcp/orientacoes.ts` (o estilo geral fica em `src/lib/admin/ia.ts`).
- **Código:** `src/lib/mcp/` (`oauth.ts`: login; `servidor.ts`: protocolo; `ferramentas/`: uma por área). As ferramentas usam as mesmas funções das telas (`src/lib/admin/`). Função nova no painel: crie a ferramenta no arquivo da área.
- **Testar no computador:** `npm run build` e `npx wrangler dev -c dist/server/wrangler.json`. No `astro dev`, os endereços `/mcp` e `/oauth/*` não respondem.

## SEO e IAs (GEO)

- Dados estruturados (Schema.org): igreja, horários, eventos, perguntas, artigos e navegação
- `sitemap-index.xml`, `robots.txt` (libera buscadores e IAs), `rss.xml`
- `llms.txt`: resumo em texto para assistentes de IA
- Uma página para cada capítulo da Bíblia (1.189 páginas)

## Próximos passos

- [x] GitHub e publicação na Cloudflare
- [x] Apontar o domínio igrejamart.com.br
- [x] Pedido de oração gravado no banco
- [x] Painel administrativo
