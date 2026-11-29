import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(new URL("../server/package.json", import.meta.url));
const ts = require("typescript");
const [source, skill, docs] = await Promise.all([
  readFile(new URL("./agentdraft.ts", import.meta.url), "utf8"),
  readFile(new URL("./agentdraft-skill.md", import.meta.url), "utf8"),
  readFile(new URL("./llms.txt", import.meta.url), "utf8"),
]);
const { outputText: cli, diagnostics } = ts.transpileModule(source, {
  fileName: "agentdraft.ts",
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022, newLine: ts.NewLineKind.LineFeed },
  reportDiagnostics: true,
});
if (diagnostics.length) throw new Error(ts.flattenDiagnosticMessageText(diagnostics[0].messageText, "\n"));
const bundle = new URL("../server/src/lib/agentAssets.json", import.meta.url);
const publicDocs = new URL("../web/public/llms.txt", import.meta.url);
await Promise.all([
  writeFile(bundle, JSON.stringify({ cli, skill, docs }, null, 2) + "\n"),
  writeFile(publicDocs, docs),
]);
