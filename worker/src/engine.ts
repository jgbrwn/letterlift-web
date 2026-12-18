// The engine in the Worker: the same letterlift.wasm and engine.js the page uses.
import wasm from "../public/letterlift.wasm";
import { loadEngine, type Engine } from "../public/engine.js";

let loading: Promise<Engine> | null = null;
export function engine(): Promise<Engine> {
  return (loading ??= loadEngine(wasm));
}
