// Quick races: one Matchmaker (a single Durable Object) remembers, for each
// length and difficulty, the room someone is waiting in. The next player asks
// it for a room and gets that one, if its player is still there, or a new one
// to wait in. Nothing else is kept, and only in memory.

import { DurableObject } from "cloudflare:workers";
import { parseSettings } from "./match";
import { createRoom } from "./rooms";

export class Matchmaker extends DurableObject<Env> {
  private waiting = new Map<string, string>();

  async fetch(req: Request): Promise<Response> {
    const settings = parseSettings(await req.json().catch(() => null));
    if (!settings) return new Response("bad settings", { status: 400 });
    const key = `${settings.length}-${settings.difficulty}`;
    const code = this.waiting.get(key);
    if (code) {
      this.waiting.delete(key);
      const r = await this.env.ROOMS.get(this.env.ROOMS.idFromName(code)).fetch("https://room/claim", { method: "POST" });
      if (r.ok) return Response.json({ code, matched: true });
    }
    const made = await createRoom(this.env, settings, true);
    if (!made) return new Response("try again", { status: 503 });
    this.waiting.set(key, made);
    return Response.json({ code: made, matched: false });
  }
}
