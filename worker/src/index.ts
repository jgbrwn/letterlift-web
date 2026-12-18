// letterlift-web's Worker: the site's files (public/), and race rooms (room.ts)
// at /api/rooms. Everything is same-origin; no cookies, nothing stored about
// visitors.

export { Room } from "./room";
export { Matchmaker } from "./matchmaker";
import { parseSettings } from "./match";
import { createRoom } from "./rooms";
export { roomCode } from "./rooms";

export function securityHeaders(h: Headers, host: string) {
  h.set("Content-Security-Policy",
    `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; ` +
    `connect-src 'self' wss://${host}; manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'`);
  h.set("X-Content-Type-Options", "nosniff");
  h.set("Referrer-Policy", "no-referrer");
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  h.set("Cross-Origin-Resource-Policy", "same-origin");
  h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=(), screen-wake-lock=(self)");
  h.set("Strict-Transport-Security", "max-age=31536000");
  h.delete("Set-Cookie");
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}

/** Only this site's own pages may create or join rooms */
export function sameOrigin(req: Request, url: URL): boolean {
  return req.headers.get("Origin") === url.origin;
}

async function api(req: Request, env: Env, url: URL): Promise<Response> {
  const ip = req.headers.get("CF-Connecting-IP") || "local";
  if (url.pathname === "/api/rooms") {
    if (req.method !== "POST") return json({ error: "POST only" }, 405);
    if (!sameOrigin(req, url)) return json({ error: "forbidden" }, 403);
    if (!(await env.ROOM_LIMITER.limit({ key: ip })).success) return json({ error: "slow down" }, 429);
    const settings = parseSettings(await req.json().catch(() => null));
    if (!settings) return json({ error: "bad settings" }, 400);
    const code = await createRoom(env, settings, false);
    return code ? json({ code }) : json({ error: "try again" }, 503);
  }
  if (url.pathname === "/api/quick") {
    if (req.method !== "POST") return json({ error: "POST only" }, 405);
    if (!sameOrigin(req, url)) return json({ error: "forbidden" }, 403);
    if (!(await env.ROOM_LIMITER.limit({ key: ip })).success) return json({ error: "slow down" }, 429);
    const settings = parseSettings(await req.json().catch(() => null));
    if (!settings) return json({ error: "bad settings" }, 400);
    const r = await env.MATCHMAKER.get(env.MATCHMAKER.idFromName("quick")).fetch("https://matchmaker/", { method: "POST", body: JSON.stringify(settings) });
    return r.ok ? json(await r.json()) : json({ error: "try again" }, 503);
  }
  const info = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{4,12})$/);
  if (info && req.method === "GET") {
    if (!(await env.WS_LIMITER.limit({ key: ip })).success) return json({ error: "slow down" }, 429);
    const r = await env.ROOMS.get(env.ROOMS.idFromName(info[1])).fetch("https://room/info");
    return json({ exists: r.ok }, r.ok ? 200 : 404);
  }
  const m = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]{4,12})\/ws$/);
  if (m) {
    if (req.headers.get("Upgrade")?.toLowerCase() !== "websocket") return json({ error: "WebSocket only" }, 426);
    if (!sameOrigin(req, url)) return json({ error: "forbidden" }, 403);
    if (!(await env.WS_LIMITER.limit({ key: ip })).success) return json({ error: "slow down" }, 429);
    const stub = env.ROOMS.get(env.ROOMS.idFromName(m[1]));
    return stub.fetch(new Request("https://room/ws", req));
  }
  return json({ error: "not found" }, 404);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) {
      const r = await api(req, env, url);
      if (r.status === 101) return r;
      const out = new Response(r.body, r);
      securityHeaders(out.headers, url.host);
      return out;
    }
    if (req.method !== "GET" && req.method !== "HEAD") return new Response("Method not allowed", { status: 405 });
    // Pages are the app (index.html); the app reads the path
    const r = await env.ASSETS.fetch(req);
    const out = new Response(r.body, r);
    securityHeaders(out.headers, url.host);
    const type = out.headers.get("content-type") || "";
    // no-transform: Cloudflare injects nothing (e.g. a zone's Web Analytics beacon) into the pages
    if (type.startsWith("text/html") || url.pathname === "/sw.js") out.headers.set("Cache-Control", "no-cache, no-transform");
    return out;
  },
} satisfies ExportedHandler<Env>;
