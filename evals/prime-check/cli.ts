// Runs the priming's checks against a server.
//   npm run prime:check -- --config prime-check.json
// See README.md for what the config holds and how to make one.
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { CheckConfig, failed, runChecks } from "./check.js";
import { mcpConnect } from "./mcp.js";

const { values } = parseArgs({ options: { config: { type: "string" }, json: { type: "boolean", default: false } } });
if (!values.config) {
  console.error("usage: npm run prime:check -- --config <file.json> [--json]");
  process.exit(2);
}
const config = CheckConfig.parse(JSON.parse(await readFile(values.config, "utf8")));
const results = await runChecks(mcpConnect(config.mcp), config);
if (values.json) console.log(JSON.stringify(results, null, 2));
else {
  for (const r of results) console.log(`${r.status.toUpperCase().padEnd(4)}  ${r.promise.padEnd(6)}  ${r.check}${r.detail ? ` (${r.detail})` : ""}`);
  const count = (s: string) => results.filter((r) => r.status === s).length;
  console.log(`\n${count("pass")} passed, ${count("fail")} failed, ${count("skip")} skipped`);
}
process.exit(failed(results) ? 1 : 0);
