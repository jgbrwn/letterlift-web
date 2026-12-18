declare module "*.wasm" {
  const module: WebAssembly.Module;
  export default module;
}

interface Env {
  ASSETS: Fetcher;
  ROOMS: DurableObjectNamespace;
  MATCHMAKER: DurableObjectNamespace;
  ROOM_LIMITER: RateLimit;
  WS_LIMITER: RateLimit;
}
