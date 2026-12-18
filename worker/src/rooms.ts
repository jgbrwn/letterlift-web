// Making rooms (for /api/rooms and the matchmaker)

// Room codes: 6 characters with no look-alikes (0/O, 1/I/L)
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function roomCode(): string {
  let code = "";
  const b = new Uint8Array(16);
  while (code.length < 6) {
    crypto.getRandomValues(b);
    // Only bytes below a multiple of the alphabet's size, so every code is equally likely
    for (const x of b) if (x < 248 && code.length < 6) code += CODE_ALPHABET[x % CODE_ALPHABET.length];
  }
  return code;
}

/** Makes a room with a fresh code: its code, or null */
export async function createRoom(env: Env, settings: unknown, quick: boolean): Promise<string | null> {
  for (let i = 0; i < 4; i++) {
    const code = roomCode();
    const r = await env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(`https://room/init?code=${code}&quick=${quick ? 1 : 0}`, { method: "POST", body: JSON.stringify(settings) });
    if (r.ok) return code;
    if (r.status !== 409) return null;
  }
  return null;
}

