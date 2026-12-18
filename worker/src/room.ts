// A race room: a Durable Object per room code, holding the room's state and
// its players' WebSockets (hibernating between messages). Nothing personal is
// kept: a name typed in, the ladders, and a random token per player that lets
// them rejoin. The room deletes itself after ROOM_IDLE_MS without activity.

import { DurableObject } from "cloudflare:workers";
import * as M from "./match";
import { engine } from "./engine";

export const ROOM_IDLE_MS = 2 * 60 * 60 * 1000;
const MAX_MESSAGE = 512;
const MAX_PER_SECOND = 20;

interface Attachment { slot: number | null }

export function randomToken(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export function freshSeed(): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] % 1_000_000;
}

export class Room extends DurableObject {
  private room: M.RoomState | null | undefined;
  private rate = new WeakMap<WebSocket, { second: number; count: number }>();

  private async load(): Promise<M.RoomState | null> {
    if (this.room === undefined) this.room = (await this.ctx.storage.get<M.RoomState>("room")) ?? null;
    return this.room;
  }

  private async save() {
    const r = this.room!;
    r.active = Date.now();
    await this.ctx.storage.put("room", r);
    await this.ctx.storage.setAlarm(r.active + ROOM_IDLE_MS);
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/init" && req.method === "POST") {
      if (await this.load()) return new Response("taken", { status: 409 });
      const settings = M.parseSettings(await req.json().catch(() => null));
      if (!settings) return new Response("bad settings", { status: 400 });
      this.room = M.newRoom(url.searchParams.get("code") || "", settings, Date.now(), url.searchParams.get("quick") === "1");
      await this.save();
      return new Response("ok");
    }
    if (url.pathname === "/info") return new Response(null, { status: (await this.load()) ? 200 : 404 });
    if (url.pathname === "/claim" && req.method === "POST") {
      // The matchmaker offers this room to someone: only while its one player
      // is still here, and to one taker at a time (they have 30 s to join)
      const r = await this.load();
      const now = Date.now();
      const ok = r && r.quick && r.phase === "lobby" && r.players.length === 1 && this.connected().has(0) && !(r.claimed && now - r.claimed < 30_000);
      if (!ok) return new Response("no", { status: 409 });
      r.claimed = now;
      await this.save();
      return new Response("ok");
    }
    if (url.pathname === "/ws") {
      if (!(await this.load())) return new Response("No such room", { status: 404 });
      if (this.ctx.getWebSockets().length >= 8) return new Response("Too many connections", { status: 429 });
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1]);
      pair[1].serializeAttachment({ slot: null } satisfies Attachment);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    return new Response("not found", { status: 404 });
  }

  private connected(except?: WebSocket): Set<number> {
    const s = new Set<number>();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except || ws.readyState !== WebSocket.OPEN) continue;
      const a = ws.deserializeAttachment() as Attachment | null;
      if (a?.slot != null) s.add(a.slot);
    }
    return s;
  }

  private async broadcast(except?: WebSocket) {
    const r = this.room;
    if (!r) return;
    const e = await engine();
    const connected = this.connected(except);
    const now = Date.now();
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      const a = ws.deserializeAttachment() as Attachment | null;
      if (a?.slot == null) continue;
      try {
        ws.send(JSON.stringify(M.view(r, a.slot, connected, now, e)));
      } catch {}
    }
  }

  private limited(ws: WebSocket): boolean {
    const second = Math.floor(Date.now() / 1000);
    const r = this.rate.get(ws);
    if (!r || r.second !== second) {
      this.rate.set(ws, { second, count: 1 });
      return false;
    }
    return ++r.count > MAX_PER_SECOND;
  }

  async webSocketMessage(ws: WebSocket, data: string | ArrayBuffer) {
    if (typeof data !== "string" || data.length > MAX_MESSAGE) return ws.close(1009, "Message too big");
    if (this.limited(ws)) return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(data);
    } catch {
      return ws.close(1003, "Bad message");
    }
    const r = await this.load();
    if (!r) return ws.close(4404, "No such room");
    const e = await engine();
    const a = ws.deserializeAttachment() as Attachment;
    const now = Date.now();
    const send = (o: unknown) => ws.send(JSON.stringify(o));
    try {
      if (msg.t === "join") {
        const { slot, token } = M.join(r, typeof msg.token === "string" ? msg.token : undefined, msg.name, randomToken);
        // One connection per player: an older one (another tab) is closed
        for (const other of this.ctx.getWebSockets()) {
          if (other !== ws && (other.deserializeAttachment() as Attachment | null)?.slot === slot) other.close(4000, "Opened elsewhere");
        }
        ws.serializeAttachment({ slot } satisfies Attachment);
        send({ t: "welcome", slot, token });
        M.startIfFull(r, now, e, freshSeed());
      } else {
        if (a?.slot == null) return send({ t: "error", message: "Join first" });
        const slot = a.slot;
        switch (msg.t) {
          case "name": M.setName(r, slot, msg.name); break;
          case "settings": M.setSettings(r, msg.settings); break;
          case "ready": M.setReady(r, slot, !!msg.ready, now, e, freshSeed()); break;
          case "rematch": M.setRematch(r, slot, now, e, freshSeed()); break;
          case "step": {
            const res = M.step(r, slot, msg.word, now, e);
            if (!res.ok) {
              send({ t: "rejected", error: res.error, word: msg.word, id: msg.id });
              return;
            }
            send({ t: "accepted", id: msg.id });
            break;
          }
          case "undo": M.undo(r, slot, now); break;
          case "hint": send({ t: "hint", word: M.hint(r, slot, now, e) }); break;
          case "giveup": M.giveUp(r, slot, now); break;
          case "end": M.endAbandoned(r, slot, this.connected(), now); break;
          case "ping": return send({ t: "pong", now });
          default: return send({ t: "error", message: "Unknown message" });
        }
      }
    } catch (err) {
      if (err instanceof M.RaceError) {
        send({ t: "error", message: err.message });
        // Their view may be stale: send the room as it is
        if (a?.slot != null) send(M.view(r, a.slot, this.connected(), now, e));
        return;
      }
      throw err;
    }
    await this.save();
    await this.broadcast();
  }

  async webSocketClose(ws: WebSocket, code: number) {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, "bye");
    } catch {}
    if (await this.load()) await this.broadcast(ws);
  }

  async webSocketError(ws: WebSocket) {
    if (await this.load()) await this.broadcast(ws);
  }

  async alarm() {
    const r = await this.load();
    if (r && Date.now() - r.active < ROOM_IDLE_MS) {
      await this.ctx.storage.setAlarm(r.active + ROOM_IDLE_MS);
      return;
    }
    for (const ws of this.ctx.getWebSockets()) ws.close(4410, "Room closed");
    await this.ctx.storage.deleteAll();
    this.room = null;
  }
}
