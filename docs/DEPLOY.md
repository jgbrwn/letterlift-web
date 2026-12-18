# Deploy your own letterlift-web

About 10 minutes on your own Cloudflare account. The site is static files plus a Durable Object per race room; it
needs no secrets, and solo play costs nothing but serving files.

## What you need

- A **Cloudflare account** (Workers Free works: SQLite-backed Durable Objects and rate limiting are on it; Paid only
  raises the limits) and, if you want one, a **domain on Cloudflare** (or use `<name>.<you>.workers.dev`).
- **Rust** with the WebAssembly target (`rustup target add wasm32-unknown-unknown`), **Node 22+**, `git`.
- A Cloudflare **API token** with Account · Workers Scripts: Edit, Account Settings: Read; Zone · Workers Routes: Edit
  (and DNS: Edit) for your domain. Or run `npx wrangler login` instead.

## Build

```sh
git clone https://github.com/jgbrwn/letterlift-web && cd letterlift-web
sh scripts/build.sh && sh scripts/check-parity.sh
(cd worker && npm ci && npx tsc && npx vitest run)
```

## Your config (kept out of this repository)

Copy `worker/wrangler.jsonc` beside the checkout (e.g. `../my-letterlift/wrangler.jsonc`) and set:

- `"main": "../letterlift-web/worker/src/index.ts"` and `assets.directory`: `"../letterlift-web/worker/public"`
  (relative to the config file);
- `"account_id"`, `"name"`;
- your domain: `"routes": [{ "pattern": "letterlift.example.com", "custom_domain": true }]`;
- rate limit `namespace_id`s unique in your account, and their limits (per IP per minute).

## Deploy

```sh
npx --prefix letterlift-web/worker wrangler deploy --config ../my-letterlift/wrangler.jsonc
(cd letterlift-web/test && npm ci && npx playwright install chromium && BASE=https://letterlift.example.com npx playwright test --project=desktop)
```

## Keeping it up to date

A private deployment repository works well: this repository as a submodule pinned at a commit, your
`wrangler.jsonc`, and a workflow that deploys when the pin changes (build: `rustup target add
wasm32-unknown-unknown && sh scripts/build.sh`; then `wrangler deploy --config wrangler.jsonc` with
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` as Actions secrets; then the smoke test). This repository's own
`upstream` workflow opens a pull request here when letterlift has a new release.
