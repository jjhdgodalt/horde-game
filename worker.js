/**
 * HORDE — Infinite Survival
 * Cloudflare Worker: serves the game HTML and relays WebSocket messages
 * between host and guest via the GameRoom Durable Object.
 *
 * Deploy:  npx wrangler deploy
 * Play at: https://horde-game.<your-subdomain>.workers.dev
 */

import indexHtml from './index.html';

// ── Durable Object: pure WebSocket relay, zero game logic ─────────────────────
export class GameRoom {
  constructor(state, env) {
    this.state = state;
    this.env   = env;
  }

  async fetch(request) {
    const url  = new URL(request.url);
    const role = url.searchParams.get('role') === 'guest' ? 'guest' : 'host';

    if (request.headers.get('Upgrade') !== 'websocket') {
      const hosts  = this.state.getWebSockets('host');
      const guests = this.state.getWebSockets('guest');
      return Response.json({ hasHost: hosts.length > 0, hasGuest: guests.length > 0 });
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.state.acceptWebSocket(server, [role]);

    if (role === 'guest') {
      for (const h of this.state.getWebSockets('host')) {
        try { h.send(JSON.stringify({ type: 'guest_joined' })); } catch {}
      }
    } else {
      for (const g of this.state.getWebSockets('guest')) {
        try { g.send(JSON.stringify({ type: 'host_reconnected' })); } catch {}
      }
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws, message) {
    const [role] = this.state.getTags(ws);
    const other  = role === 'host' ? 'guest' : 'host';
    for (const w of this.state.getWebSockets(other)) {
      try { w.send(message); } catch {}
    }
  }

  async webSocketClose(ws) {
    const [role] = this.state.getTags(ws);
    const other  = role === 'host' ? 'guest' : 'host';
    for (const w of this.state.getWebSockets(other)) {
      try { w.send(JSON.stringify({ type: 'disconnect', role })); } catch {}
    }
  }

  async webSocketError(ws) {
    try { ws.close(); } catch {}
  }
}

// ── Main Worker: route /ws/* to the DO, serve game HTML for everything else ───
export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/ws/')) {
      const parts = url.pathname.split('/');
      const code  = (parts[2] || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
      if (!code) return new Response('Room code required', { status: 400 });
      if (!env.GAME_ROOMS) return new Response('GAME_ROOMS binding missing', { status: 503 });
      const id   = env.GAME_ROOMS.idFromName(code);
      const room = env.GAME_ROOMS.get(id);
      return room.fetch(request);
    }

    return new Response(indexHtml, {
      headers: { 'content-type': 'text/html;charset=UTF-8' }
    });
  }
};
