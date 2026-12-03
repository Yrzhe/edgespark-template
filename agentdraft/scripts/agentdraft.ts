#!/usr/bin/env node
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { createReadStream, type ReadStream } from "node:fs";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir, hostname } from "node:os";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

type LocalFile = { path: string; hash: string; size: number; body: () => ReadStream | Buffer };
type Project = { slug: string; url: string; unlock_url?: string; access: string };
type AccessView = { url: string; unlock_url?: string; access: string; effectiveAccess?: string };
type Draft = {
  url: string; unlock_url?: string; version: string; status: string; expires_at: number | null;
};
type Pending = {
  slug: string; deploy_id: string; present: string[];
  uploads: Record<string, { uploadUrl: string; requiredHeaders: Record<string, string> }>;
};

const help = `AgentDraft CLI (Node 18+)
  agentdraft connect <code> --agent <id> --base <origin>
  agentdraft whoami
  agentdraft update
  agentdraft logout

  agentdraft publish <file-or-folder> [--title <title>] [--project <slug>]
  agentdraft publish <file-or-folder> --draft <slug>
  agentdraft data <slug> [collection] [--since 1h] [--page /index.html]
  agentdraft data add <slug> <collection> '<json>'
  agentdraft project new <title> [--password-file <path>]
  agentdraft access <draft-slug> --access <link|inherit|password> [--password-file <path>]
  agentdraft access --project <slug> --access <link|password> [--password-file <path>]

Publish options: --expires <days|never>, --access <link|inherit|password>,
                 --password-file <path>, --cover <path>, --note <text>, --include <glob>
                 (title, project, expiry and access apply when a draft is created;
                 change access on an existing draft or project with agentdraft access)
Global options: --base <origin>, --json, --help`;

const supportedFlags = new Set([
  "title", "project", "draft", "since", "page", "password-file", "expires", "access", "cover", "note", "base", "agent", "machine",
]);

function parseArguments(args: string[]) {
  const positional: string[] = [];
  const flags = new Map<string, string>();
  const includes: string[] = [];
  let json = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--json") {
      json = true;
    } else if (arg === "--") {
      positional.push(...args.slice(index + 1));
      break;
    } else if (arg.startsWith("--")) {
      const name = arg.slice(2);
      if (!(supportedFlags.has(name) || name === "include") || index + 1 === args.length ||
        args[index + 1].startsWith("--")) {
        throw new Error("Unknown or incomplete option " + arg);
      }
      const value = args[++index];
      if (name === "include") includes.push(value);
      else flags.set(name, value);
    } else {
      positional.push(arg);
    }
  }
  return { positional, flags, includes, json };
}

async function retryRequest(send: () => Promise<Response>) {
  for (let attempt = 1; ; attempt++) {
    let response: Response | undefined;
    try {
      response = await send();
    } catch (error) {
      if (attempt === 3 || !(error instanceof TypeError)) throw error;
    }
    if (response) {
      if (response.status < 500 || attempt === 3) return response;
      await response.body?.cancel().catch(() => undefined);
    }
    await delay(250 * 2 ** (attempt - 1));
  }
}

function createApi(origin: string, key: string) {
  return async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    const headers = new Headers({ Authorization: "Bearer " + key });
    if (body !== undefined) headers.set("Content-Type", "application/json");
    if (method === "POST") headers.set("Idempotency-Key", randomUUID());
    const url = new URL("/api/public/manage" + path, origin);
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const response = await retryRequest(() => fetch(url, { method, redirect: "error", headers, body: payload }));
    if (!response.ok) {
      const details = await response.json().catch(() => null);
      throw new Error(method + " " + path + " returned " + response.status +
        (details?.error?.message ? ". " + details.error.message : ""));
    }
    return await response.json() as T;
  };
}

async function localFile(path: string, urlPath: string) {
  const hash = createHash("sha256");
  let size = 0;
  for await (const chunk of createReadStream(path)) {
    size += chunk.length;
    hash.update(chunk);
  }
  return { path: urlPath, hash: hash.digest("hex"), size, body: () => createReadStream(path) };
}

type Candidate = { path: string; diskPath: string; size: number };

const secretName = /^(?:\.env.*|.*\.pem|.*\.key|id_rsa.*|.*credentials.*|.*secret.*|\.npmrc)$/i;

function pathPattern(rule: string, include = false) {
  const directory = rule.endsWith("/");
  const path = rule.replace(/^\.?\//, "").replace(/\/$/, "");
  if (!path) throw new Error("Expected a file or directory glob.");
  const pattern = path.replace(/\*\*\/|\*\*|\*|\?|[^*?]/g, token => {
    if (token === "**/") return "(?:.*/)?";
    if (token === "**") return ".*";
    if (token === "*") return "[^/]*";
    if (token === "?") return "[^/]";
    return token.replace(/[\\^$.+()[\]{}|]/g, "\\$&");
  });
  const prefix = /^\.?\//.test(rule) || path.includes("/") ? "^" : "(?:^|/)";
  return new RegExp(prefix + pattern + (directory ? "/" : include ? "$" : "(?:/|$)"));
}

async function walk(root: string, include: RegExp[]) {
  const rules = ((await optionalFile(join(root, ".agentdraftignore"))) ?? "").split(/\r?\n/)
    .map(line => line.trim()).filter(line => line && !line.startsWith("#"))
    .map(line => ({ negated: line.startsWith("!"), pattern: pathPattern(line.replace(/^!/, "")) })).reverse();
  const candidates: Candidate[] = [];
  const refused: string[] = [];
  async function visit(folder: string) {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if ([".git", "node_modules", ".agentdraftignore"].includes(entry.name)) continue;
      const diskPath = join(folder, entry.name);
      if (entry.isDirectory()) {
        await visit(diskPath);
      } else if (entry.isFile()) {
        const path = relative(root, diskPath).split(sep).join("/");
        const explicit = include.some(pattern => pattern.test(path));
        const matchingRule = rules.find(rule => rule.pattern.test(path));
        if (!explicit && matchingRule && !matchingRule.negated) continue;
        if (!explicit && path.split("/").some(part => secretName.test(part))) {
          refused.push(path);
          continue;
        }
        if (!explicit && path.split("/").some(part => part.startsWith("."))) continue;
        candidates.push({ path: "/" + path, diskPath, size: (await stat(diskPath)).size });
      }
    }
  }
  await visit(root);
  refuseFiles(refused);
  return candidates;
}

function refuseFiles(paths: string[]) {
  if (!paths.length) return;
  const names = paths.slice(0, 10).map(path => JSON.stringify(path)).join(", ");
  const more = paths.length > 10 ? " (and " + (paths.length - 10) + " more)" : "";
  throw new Error("Refusing secret-looking files: " + names + more +
    ". Exclude them in .agentdraftignore or explicitly approve paths with --include <glob>.");
}

function printFileSummary(files: Candidate[]) {
  const total = files.reduce((sum, file) => sum + file.size, 0);
  console.error("Publish: " + files.length + " files, " + total + " bytes. Largest files:");
  const largest = [...files].sort((a, b) => b.size - a.size || a.path.localeCompare(b.path)).slice(0, 5);
  for (const file of largest) console.error("  " + file.size + " bytes  " + JSON.stringify(file.path.slice(1)));
}

function singleFilePage(name: string) {
  const url = encodeURIComponent(name);
  const ext = extname(name).toLowerCase();
  const escaped = name.replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));
  let preview = `<a href="${url}" download>Download ${escaped}</a>`;
  if ([".mp4", ".webm", ".mov"].includes(ext)) preview = `<video controls playsinline src="${url}"></video>`;
  if ([".mp3", ".wav", ".m4a", ".ogg", ".flac"].includes(ext)) preview = `<audio controls src="${url}"></audio>`;
  if ([".jpg", ".jpeg", ".png", ".webp", ".avif", ".gif"].includes(ext)) preview = `<img alt="" src="${url}">`;
  const bytes = Buffer.from(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escaped}</title><style>body{margin:24px;font:16px system-ui}img,video{max-width:100%;max-height:85vh}</style><h1>${escaped}</h1>${preview}`);
  return bytes;
}

async function manifest(input: string, includes: string[]) {
  const path = resolve(input);
  const include = includes.map(rule => pathPattern(rule, true));
  if ((await stat(path)).isDirectory()) {
    const files = await walk(path, include);
    if (!files.some(file => file.path === "/index.html")) throw new Error("Place an index.html at the folder root.");
    printFileSummary(files);
    const entries: LocalFile[] = [];
    for (const file of files) entries.push(await localFile(file.diskPath, file.path));
    return entries;
  }
  const name = basename(path);
  if (secretName.test(name) && !include.some(pattern => pattern.test(name))) refuseFiles([name]);
  const extension = extname(path).toLowerCase();
  if (extension === ".html" || extension === ".htm") return [await localFile(path, "/index.html")];
  const page = singleFilePage(name);
  return [await localFile(path, "/" + name), {
    path: "/index.html", hash: createHash("sha256").update(page).digest("hex"),
    size: page.length, body: () => page,
  }];
}

async function uploadFiles(pending: Pending, files: LocalFile[], origin: string) {
  const byHash = new Map(files.map(file => [file.hash, file]));
  const queued = Object.entries(pending.uploads);
  let needsRefresh = false;
  async function worker() {
    for (;;) {
      const task = queued.shift();
      if (!task) return;
      const [hash, upload] = task;
      const file = byHash.get(hash);
      if (!file) throw new Error("The server requested a hash outside the manifest.");
      const headers = new Headers(upload.requiredHeaders);
      headers.set("Content-Length", String(file.size));
      const url = new URL(upload.uploadUrl, origin);
      const response = await retryRequest(() => fetch(url, {
        method: "PUT", headers, body: file.body(), duplex: "half", redirect: "error",
      } as RequestInit));
      if (response.status === 401 || response.status === 403 || response.status === 400 &&
        /expired|request time too skewed/i.test(await response.text())) {
        await response.body?.cancel().catch(() => undefined);
        needsRefresh = true;
      } else if (!response.ok) {
        throw new Error("Upload failed for " + file.path + " (" + response.status + ").");
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, queued.length) }, () => worker()));
  return needsRefresh;
}

async function passwordFromFile(flags: Map<string, string>) {
  const path = flags.get("password-file");
  return path ? (await readFile(path, "utf8")).replace(/[\r\n]+$/, "") : undefined;
}

function expiryFlag(value: string | undefined) {
  if (value === undefined || value === "never") return value === "never" ? null : undefined;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value))) throw new Error("--expires must be days or never.");
  return Number(value);
}

type Credentials = { base_url: string; key: string; key_name: string };
// The CLI lives in the harness skill folder next to SKILL.md and its credentials.
const installedDirectory = dirname(fileURLToPath(import.meta.url));
const credentialsPath = join(installedDirectory, "credentials.json");
const cliPlaceholder = "{{AGENTDRAFT_CLI}}";
const skillPaths: Record<string, string> = {
  amp: ".config/amp/skills/agentdraft/SKILL.md",
  antigravity: ".gemini/config/skills/agentdraft/SKILL.md",
  auggie: ".augment/skills/agentdraft/SKILL.md",
  "claude-code": ".claude/skills/agentdraft/SKILL.md",
  cline: ".cline/skills/agentdraft/SKILL.md",
  codebuddy: ".codebuddy/skills/agentdraft/SKILL.md",
  codex: ".agents/skills/agentdraft/SKILL.md",
  continue: ".continue/skills/agentdraft/SKILL.md",
  copilot: ".copilot/skills/agentdraft/SKILL.md",
  crush: ".agents/skills/agentdraft/SKILL.md",
  cursor: ".cursor/skills/agentdraft/SKILL.md",
  deepseek: ".dsh/skills/agentdraft/SKILL.md",
  devin: ".config/devin/skills/agentdraft/SKILL.md",
  droid: ".factory/skills/agentdraft/SKILL.md",
  "gitlab-duo": ".agents/skills/agentdraft/SKILL.md",
  goose: ".agents/skills/agentdraft/SKILL.md",
  "hermes-agent": ".hermes/skills/agentdraft/SKILL.md",
  junie: ".junie/skills/agentdraft/SKILL.md",
  "kilo-code": ".kilo/skills/agentdraft/SKILL.md",
  "kimi-code": ".kimi/skills/agentdraft/SKILL.md",
  kiro: ".kiro/skills/agentdraft/SKILL.md",
  openclaw: ".openclaw/skills/agentdraft/SKILL.md",
  opencode: ".config/opencode/skills/agentdraft/SKILL.md",
  openhands: ".agents/skills/agentdraft/SKILL.md",
  pi: ".agents/skills/agentdraft/SKILL.md",
  "qwen-code": ".qwen/skills/agentdraft/SKILL.md",
  "rovo-dev": ".rovodev/skills/agentdraft/SKILL.md",
  trae: ".trae/skills/agentdraft/SKILL.md",
  warp: ".agents/skills/agentdraft/SKILL.md",
  workbuddy: ".workbuddy/skills/agentdraft/SKILL.md",
  zed: ".agents/skills/agentdraft/SKILL.md",
  other: ".agentdraft/skill/SKILL.md",
};

function origin(value?: string) {
  if (!value) throw new Error("Run agentdraft connect, or pass the AgentDraft origin with --base.");
  const address = new URL(value);
  if (address.username || address.password || address.search || address.hash || address.pathname !== "/" ||
    address.protocol !== "https:" && !(address.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(address.hostname))) {
    throw new Error("Use the AgentDraft HTTPS origin, or an HTTP loopback origin for development.");
  }
  return address.origin;
}

async function optionalFile(path: string) {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function localConfig(): Promise<Credentials | undefined> {
  const text = await optionalFile(credentialsPath);
  if (!text) return undefined;
  const saved: Partial<Credentials> = JSON.parse(text);
  if (typeof saved.key !== "string" || !saved.key.startsWith("esk_") ||
    typeof saved.key_name !== "string" || typeof saved.base_url !== "string") {
    throw new Error("The local AgentDraft configuration is invalid. Connect again.");
  }
  return { key: saved.key, key_name: saved.key_name, base_url: origin(saved.base_url) };
}

async function credentials(flags: Map<string, string>): Promise<Credentials> {
  const key = process.env.AGENTDRAFT_API_KEY;
  const envBase = flags.get("base") ?? process.env.AGENTDRAFT_BASE_URL;
  if (key && envBase) return { key, base_url: origin(envBase), key_name: "Environment key" };
  const saved = await localConfig();
  if (!saved) throw new Error("Run agentdraft connect, or set AGENTDRAFT_BASE_URL and AGENTDRAFT_API_KEY.");
  if (flags.has("base") && origin(flags.get("base")) !== saved.base_url) {
    throw new Error("Connect to that origin before using its saved credentials.");
  }
  return saved;
}

async function atomicWrite(path: string, content: string, mode: number) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const draftPath = path + "." + randomUUID();
  try {
    await writeFile(draftPath, content, { flag: "wx", mode });
    await rename(draftPath, path);
  } finally {
    await rm(draftPath, { force: true });
  }
}

function selectedAgent(flags: Map<string, string>) {
  const agent = flags.get("agent");
  if (!agent || !Object.hasOwn(skillPaths, agent)) {
    throw new Error("--agent must be one of: " + Object.keys(skillPaths).join(", ") + ".");
  }
  return agent;
}

async function download(address: string, path: string, valid: (text: string) => boolean, label: string) {
  const response = await retryRequest(() => fetch(new URL(path, address), { redirect: "error" }));
  if (!response.ok) throw new Error(label + " download returned " + response.status + ".");
  const text = await response.text();
  if (!valid(text)) throw new Error("The site did not return the AgentDraft " + label.toLowerCase() + ".");
  return text;
}

const downloadSkill = (address: string) => download(address, "/api/public/agentdraft-skill.md",
  text => text.startsWith("---\n") && /^name: agentdraft$/m.test(text) && text.includes(cliPlaceholder), "Skill");
const downloadCli = (address: string) => download(address, "/api/public/agentdraft.mjs",
  text => text.startsWith("#!/usr/bin/env node\n"), "CLI");

async function skillDirectories(agent: string) {
  const directories = [dirname(join(homedir(), skillPaths[agent]))];
  if (agent === "trae") {
    const traeChinaHome = join(homedir(), ".trae-cn");
    const directory = await stat(traeChinaHome).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT") throw error;
    });
    if (directory?.isDirectory()) directories.push(join(traeChinaHome, "skills", "agentdraft"));
  }
  return directories;
}

async function installFiles(directory: string, cli: string, skill: string) {
  const cliPath = join(directory, "agentdraft.mjs");
  await atomicWrite(cliPath, cli, 0o755);
  await atomicWrite(join(directory, "SKILL.md"), skill.replaceAll(cliPlaceholder, cliPath), 0o644);
}

async function connect(code: string, flags: Map<string, string>) {
  const agent = selectedAgent(flags);
  const address = origin(flags.get("base") ?? process.env.AGENTDRAFT_BASE_URL ?? (await localConfig())?.base_url);
  // Fetch everything first so a failed download never spends the single-use code.
  const [cli, skill] = await Promise.all([readFile(fileURLToPath(import.meta.url), "utf8"), downloadSkill(address)]);
  const payload = JSON.stringify({ code, agent, machine: flags.get("machine") ?? hostname().split(".")[0] });
  const url = new URL("/api/public/connect", address);
  const response = await retryRequest(() => fetch(url, {
    method: "POST", redirect: "error", headers: { "Content-Type": "application/json" }, body: payload,
  }));
  if (response.status === 404) throw new Error("This setup code is unavailable. Ask the owner for a fresh prompt.");
  if (!response.ok) throw new Error("Connection failed (" + response.status + ").");
  const result = await response.json() as Credentials;
  if (origin(result.base_url) !== address || typeof result.key_name !== "string" ||
    typeof result.key !== "string" || !result.key.startsWith("esk_")) {
    throw new Error("The site returned an invalid connection.");
  }
  const saved = JSON.stringify({ base_url: address, key: result.key, key_name: result.key_name }, null, 2) + "\n";
  console.log("Connected to " + address + " as " + result.key_name);
  for (const directory of await skillDirectories(agent)) {
    // The ignore rule lands before the key so a synced skills repository never sees it unignored.
    await atomicWrite(join(directory, ".gitignore"), "credentials.json\n", 0o644);
    await atomicWrite(join(directory, "credentials.json"), saved, 0o600);
    await installFiles(directory, cli, skill);
    console.log("Installed AgentDraft at " + directory);
  }
  if (agent === "other") {
    console.log("Add to your agent instructions: Read the AgentDraft skill at " + join(homedir(), skillPaths.other) + ".");
  }
  if (agent === "gitlab-duo") console.log("Start GitLab Duo CLI with --enable-global-skills true to discover this skill.");
}

async function run() {
  const args = process.argv.slice(2);
  if (!args.length || args.includes("--help")) {
    console.log(help);
    return;
  }
  const { positional: [command, first, second, third, fourth], flags, includes, json } = parseArguments(args);
  if (command === "connect" && first) return await connect(first, flags);
  if (command === "logout") {
    await rm(credentialsPath, { force: true });
    console.log("Removed the local AgentDraft connection.");
    return;
  }
  const { base_url, key, key_name } = await credentials(flags);
  if (command === "update") {
    const [cli, skill] = await Promise.all([downloadCli(base_url), downloadSkill(base_url)]);
    await installFiles(installedDirectory, cli, skill);
    console.log("Updated AgentDraft at " + installedDirectory);
    return;
  }
  if (command === "whoami") {
    console.log(json ? JSON.stringify({ base_url, key_name }) : key_name + " at " + base_url);
    return;
  }
  const api = createApi(base_url, key);
  const segment = (value: string) => encodeURIComponent(value);
  if (command === "project" && first === "new" && second) {
    const project = await api<Project>("/projects", "POST", {
      title: second, access: flags.get("access"), password: await passwordFromFile(flags),
    });
    console.log(json ? JSON.stringify(project) : [project.slug, project.url, project.unlock_url].filter(Boolean).join("\n"));
    return;
  }
  if (command === "access") {
    const project = flags.get("project");
    if (Boolean(first) === Boolean(project)) throw new Error("access needs a draft slug or --project <slug>, not both.");
    const password = await passwordFromFile(flags);
    if (!flags.has("access") && password === undefined) throw new Error("access needs --access or --password-file.");
    const path = project ? "/projects/" + segment(project) : "/drafts/" + segment(first);
    const view = await api<AccessView>(path, "PATCH", { access: flags.get("access"), password });
    console.log(json ? JSON.stringify(view)
      : [view.url, view.unlock_url, "Access: " + (view.effectiveAccess ?? view.access)].filter(Boolean).join("\n"));
    return;
  }
  if (command === "publish" && first) {
    const existing = flags.get("draft");
    const creationOnly = ["title", "project", "expires", "access", "password-file"].filter(name => flags.has(name));
    if (existing && creationOnly.length) {
      throw new Error(creationOnly.map(name => "--" + name).join(", ") +
        " only applies when a draft is created. Change access with agentdraft access " + existing + ".");
    }
    const files = await manifest(first, includes);
    const suffix = existing ? "/" + segment(existing) + "/deploys" : "";
    const pending = await api<Pending>("/drafts" + suffix, "POST", {
      manifest: files.map(({ body: _body, ...file }) => file),
      cover: flags.get("cover"), note: flags.get("note"),
      ...(existing ? {} : {
        title: flags.get("title") ?? basename(resolve(first)),
        project: flags.get("project"), access: flags.get("access"),
        expires_in_days: expiryFlag(flags.get("expires")), password: await passwordFromFile(flags),
      }),
    });
    const deployment = "/drafts/" + segment(pending.slug) + "/deploys/" + segment(pending.deploy_id);
    let batch = pending;
    let stalled = 0;
    while (await uploadFiles(batch, files, base_url)) {
      const refreshed = await api<Pending>(deployment + "/uploads", "POST");
      stalled = refreshed.present.length > batch.present.length ? 0 : stalled + 1;
      if (stalled >= 5) throw new Error("Uploads remain forbidden after repeated URL refreshes.");
      batch = refreshed;
      if (stalled) await delay(250 * 2 ** (stalled - 1));
    }
    const draft = await api<Draft>(deployment + "/finalize", "POST");
    if (json) {
      console.log(JSON.stringify({ ...draft, slug: pending.slug }));
    } else {
      console.log([draft.url, draft.unlock_url, "Status: " + draft.status].filter(Boolean).join("\n"));
    }
    return;
  }
  if (command === "data" && first === "add" && second && third && fourth !== undefined) {
    const record = await api("/drafts/" + segment(second) + "/data/" + segment(third), "POST", { data: JSON.parse(fourth) });
    console.log(JSON.stringify(record, null, json ? undefined : 2));
    return;
  }
  if (command === "data" && first && first !== "add") {
    const query = new URLSearchParams();
    for (const name of ["since", "page"]) {
      const value = flags.get(name);
      if (value !== undefined) query.set(name, value);
    }
    const path = "/drafts/" + segment(first) + "/data" + (second ? "/" + segment(second) : "");
    const records = await api(path + (query.size ? "?" + query : ""));
    console.log(JSON.stringify(records, null, json ? undefined : 2));
    return;
  }
  throw new Error("Unrecognized command. Run agentdraft --help.");
}

run().catch(error => {
  console.error(error instanceof Error ? error.message : "AgentDraft command failed.");
  process.exitCode = 1;
});
