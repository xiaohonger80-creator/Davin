import { readFile } from "node:fs/promises";
import { lintLayerSource } from "./layer-rules";

/** Usage: npm run lint:layers -- path/to/layer.tsx [...] */
const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("Usage: npm run lint:layers -- <layer.tsx> [...]");
  process.exit(2);
}
let failed = 0;
for (const file of files) {
  const issues = await lintLayerSource(await readFile(file, "utf8"), file);
  if (issues.length === 0) console.log(`✔ ${file}`);
  for (const i of issues) {
    failed++;
    console.log(`✖ ${file}:${i.line}:${i.column} ${i.message} (${i.rule})`);
  }
}
process.exit(failed ? 1 : 0);
