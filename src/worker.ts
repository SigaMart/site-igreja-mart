// Ponto de entrada do Worker: o site (Astro), o MCP do painel (assistentes de IA) e o agendador (WhatsApp, notificações push, publicações agendadas e métricas das redes sociais).
import { handle } from '@astrojs/cloudflare/handler';
import { processarFila } from './lib/admin/fila';
import { publicarAgendados } from './lib/admin/publicacoes';
import { processarPush } from './lib/admin/push';
import { atualizarRedesAutomatico } from './lib/admin/redes';
import { atenderOauth } from './lib/mcp/oauth';
import { atenderMcp } from './lib/mcp/servidor';

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // MCP: responde aqui, fora do Astro (que exigiria barra no fim e recusaria formulários vindos de outros servidores)
    if (/^\/mcp\/?$/.test(url.pathname)) return atenderMcp(request, url);
    if (/^\/(oauth|\.well-known)\//.test(url.pathname)) {
      const r = await atenderOauth(request, url);
      if (r) return r;
    }
    // Link curto digitado sem a barra final (/l/cultos): atende direto, sem redirecionamento extra.
    // Mídia com nome de arquivo (/midia/<chave>/foto.jpg): o GoWA exige o link terminando na extensão.
    if (/^\/l\/[^/]+$/.test(url.pathname) || /^\/midia\/[^/]+\/[^/]+\.[^/]+$/.test(url.pathname)) {
      url.pathname += '/';
      request = new Request(url, request);
    }
    return handle(request, env, ctx);
  },
  async scheduled(_evento, env, ctx) {
    ctx.waitUntil(processarFila(env));
    ctx.waitUntil(publicarAgendados().catch((e) => console.error('publicação agendada', e)));
    ctx.waitUntil(processarPush().catch((e) => console.error('push', e)));
    // Aqui é preciso esperar: o Facebook responde devagar, e uma tarefa solta no waitUntil é cortada no meio.
    await atualizarRedesAutomatico().catch((e) => console.error('redes sociais', e));
  },
} satisfies ExportedHandler<Env>;
