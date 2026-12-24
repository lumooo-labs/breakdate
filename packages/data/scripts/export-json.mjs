// Writes dist/events.json after tsup builds dist/index.js.
import { writeFileSync } from "node:fs";
const mod = await import(new URL("../dist/index.js", import.meta.url));
writeFileSync(new URL("../dist/events.json", import.meta.url), JSON.stringify({ asOf: mod.DATA_AS_OF, events: mod.events }, null, 2) + "\n");
console.log(`wrote dist/events.json with ${mod.events.length} events`);
