# Security

## Reporting

Please report vulnerabilities privately with GitHub's **Report a vulnerability** (Security → Advisories) on this
repository, not in public issues. Problems in letterlift's engine belong upstream at https://github.com/pravin/letterlift.

## Design

- **Nothing personal on the server.** No accounts, cookies or analytics. Statistics and games in progress stay in the
  visitor's browser (localStorage). The Worker removes any `Set-Cookie`.
- **Strict page policy**: CSP `default-src 'self'` with no inline script or style (`'wasm-unsafe-eval'` only, for
  WebAssembly), `connect-src` this site only, `frame-ancestors 'none'`, `base-uri 'none'`, `form-action 'none'`;
  COOP `same-origin`, CORP `same-origin`, `nosniff`, `no-referrer`, HSTS. Nothing is loaded from another origin.
  Text from other players (names) is only ever set as text, never as HTML.
- **Races**: the API (`/api/rooms`, `/api/quick`, the room WebSocket) accepts only this site's own pages (an exact
  `Origin` check) and is rate-limited per IP. A room is a Durable Object holding the names typed in (cleaned, 20
  characters at most), the ladders, and a random 128-bit token per player that lets them rejoin; tokens are never
  sent to the other player. At most two players and eight connections per room; messages are at most 512 bytes and
  20 a second per connection. The server replays and checks every step with letterlift's engine, so step counts,
  hints and times can't be faked (a player could still use a solver: the engine is public). The other player's
  words are not sent until the race is over, only which letters match the goal. Rooms delete themselves after two
  hours unused. Room codes are 6 characters from 31 (about 887 million), random.
- **Supply chain**: the engine is upstream's source at a pinned commit (`upstream.lock`, checked against its tag) with
  this repository's patches; `scripts/check-parity.sh` checks the WebAssembly build gives upstream's exact puzzles.
  The page has no third-party code at all; the Rust engine's dependencies are locked (`engine/Cargo.lock`). GitHub
  Actions are pinned by commit SHA with least-privilege tokens.
- **Secrets**: the site needs none. Deploy credentials live only in a private deployment repository's CI secrets.
