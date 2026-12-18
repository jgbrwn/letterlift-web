// node scripts/parity.mjs <public dir> <dump file>: see check-parity.sh
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const [dir, dump] = process.argv.slice(2);
const { loadEngine } = await import(pathToFileURL(`${dir}/engine.js`).href);
const e = await loadEngine(readFileSync(`${dir}/letterlift.wasm`));
let n = 0, bad = 0;
for (const line of readFileSync(dump, "utf8").trim().split("\n")) {
  const [len, d, seed] = line.split(" ");
  const g = e.generate(+len, +d, +seed);
  g.reveal();
  const s = g.state();
  g.free();
  const got = `${len} ${d} ${seed} ${s.start} ${s.goal} ${s.par} ${s.route.join(" ")}`;
  n++;
  if (got !== line) {
    bad++;
    console.log(`upstream: ${line}\nwasm:     ${got}`);
  }
}
console.log(bad ? `parity FAILED: ${bad} of ${n} puzzles differ` : `parity ok: ${n} puzzles`);
process.exit(bad ? 1 : 0);
