import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import { base, local, manage, request, testIdentity } from './s1.mjs';

const identity = await testIdentity();
const { token, key, headers } = identity;
const mint = (agent, status = 201, bearer = token) => request(manage + '/connect-codes', {
  method: 'POST', key: bearer, status, body: { agent },
});
const redeem = (code, agent = 'claude-code', status = 200, machine) => request('/api/public/connect', {
  method: 'POST', status, body: { code, agent, machine },
});
const getStatus = async id => (await request(manage + '/connect-codes/' + id, { headers })).json();
let home;
try {
  home = mkdtempSync(join(tmpdir(), 'agentdraft-connect-'));
  const docs = await request('/llms.txt');
  assert.match(docs.headers.get('content-type'), /^text\/plain/);
  const rootDocs = Buffer.from(await docs.arrayBuffer());
  const workerDocs = Buffer.from(await (await request('/api/public/llms.txt')).arrayBuffer());
  assert(rootDocs.equals(workerDocs), 'Root and worker llms.txt differ.');
  assert.match(rootDocs.toString('utf8'), /agentdraft.*connect.*--agent "\$AGENT"/);
  assert.match(rootDocs.toString('utf8'), /GitLab Duo CLI.*--enable-global-skills true/);
  console.log('Root and worker llms.txt match byte for byte and document harness selection.');
  const script = await (await request('/install.sh')).text();
  const hosted = await (await request('/api/public/agentdraft.mjs')).text();
  assert.match(hosted, /^#!\/usr\/bin\/env node\n/);
  assert(!hosted.includes('node agentdraft.ts'));
  const env = { PATH: [join(home, '.local', 'bin'), process.env.AGENTDRAFT_TEST_NODE_DIR, process.env.PATH].filter(Boolean).join(':'), HOME: home, ...(local ? { NODE_OPTIONS: '--dns-result-order=ipv4first' } : {}) };
  const nodeVersion = execFileSync('node', ['--version'], { env, encoding: 'utf8' }).trim();
  const cli = join(home, '.agentdraft', 'bin', 'agentdraft');
  for (let index = 0; index < 2; index++) {
    execFileSync('sh', ['-s', '--', base], { input: script, env, stdio: ['pipe', 'pipe', 'pipe'] });
    assert.equal(readFileSync(cli, 'utf8'), hosted);
  }

  await mint('claude-code', 403, key);
  const retiredAgent = ['gemini', 'cli'].join('-');
  const unsupportedAgent = await (await mint('unknown-agent', 400)).json();
  const tryInstall = agent => spawnSync(cli, ['skill', 'install', '--agent', agent], { encoding: 'utf8', env });
  const unsupportedInstall = tryInstall('unknown-agent');
  assert.equal(unsupportedInstall.status, 1);
  assert.match(unsupportedInstall.stderr, /--agent must be one of/);
  for (const agent of [retiredAgent, 'trae-cn']) {
    assert.deepEqual(await (await mint(agent, 400)).json(), unsupportedAgent);
    const retiredInstall = tryInstall(agent);
    assert.equal(retiredInstall.status, 1);
    assert.equal(retiredInstall.stderr, unsupportedInstall.stderr);
  }
  console.log('AD-34 and AD-38 Retired IDs receive the standard unknown-agent error from the server and CLI.');
  const expired = await (await mint('claude-code')).json();
  const fresh = await (await mint('claude-code')).json();
  assert.match(fresh.code, /^[A-Z0-9]{4}(?:-[A-Z0-9]{4}){2}$/);
  assert(fresh.expires_at > Date.now() + 890000);
  assert(fresh.prompt.includes(base + '/install.sh') && fresh.prompt.includes(fresh.code));
  assert(!fresh.prompt.includes('esk_'));
  assert.deepEqual(await getStatus(fresh.id), { status: 'pending' });

  const invoke = (...args) => {
    const result = spawnSync(join(home, '.local', 'bin', 'agentdraft'), args, { encoding: 'utf8', env });
    assert.equal(result.status, 0, 'AgentDraft ' + args[0] + ' failed.');
    return result.stdout;
  };
  const connection = invoke('connect', fresh.code, '--agent', 'claude-code');
  const file = join(home, '.agentdraft', 'config.json');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  const config = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(config.base_url, base);
  assert(config.key.startsWith('esk_') && config.key_name.startsWith('Claude Code · '));
  assert(!connection.includes(config.key));
  const remoteKeys = async () => (await (await request(manage + '/keys', { headers })).json()).keys;
  const generated = (await remoteKeys()).find(row => config.key.startsWith(row.prefix));
  identity.trackKey(generated.id);
  const who = JSON.parse(invoke('whoami', '--json'));
  assert.deepEqual(who, { base_url: base, key_name: config.key_name });
  const skill = await (await request('/api/public/agentdraft-skill.md')).text();
  assert.equal(readFileSync(join(home, '.claude', 'skills', 'agentdraft', 'SKILL.md'), 'utf8'), skill);
  const targets = {
    amp: '.config/amp/skills/agentdraft/SKILL.md',
    antigravity: '.gemini/config/skills/agentdraft/SKILL.md',
    auggie: '.augment/skills/agentdraft/SKILL.md',
    'claude-code': '.claude/skills/agentdraft/SKILL.md',
    cline: '.cline/skills/agentdraft/SKILL.md',
    codebuddy: '.codebuddy/skills/agentdraft/SKILL.md',
    codex: '.agents/skills/agentdraft/SKILL.md',
    continue: '.continue/skills/agentdraft/SKILL.md',
    copilot: '.copilot/skills/agentdraft/SKILL.md',
    crush: '.agents/skills/agentdraft/SKILL.md',
    cursor: '.cursor/skills/agentdraft/SKILL.md',
    deepseek: '.dsh/skills/agentdraft/SKILL.md',
    devin: '.config/devin/skills/agentdraft/SKILL.md',
    droid: '.factory/skills/agentdraft/SKILL.md',
    'gitlab-duo': '.agents/skills/agentdraft/SKILL.md',
    goose: '.agents/skills/agentdraft/SKILL.md',
    'hermes-agent': '.hermes/skills/agentdraft/SKILL.md',
    junie: '.junie/skills/agentdraft/SKILL.md',
    'kilo-code': '.kilo/skills/agentdraft/SKILL.md',
    'kimi-code': '.kimi/skills/agentdraft/SKILL.md',
    kiro: '.kiro/skills/agentdraft/SKILL.md',
    openclaw: '.openclaw/skills/agentdraft/SKILL.md',
    opencode: '.config/opencode/skills/agentdraft/SKILL.md',
    openhands: '.agents/skills/agentdraft/SKILL.md',
    pi: '.agents/skills/agentdraft/SKILL.md',
    'qwen-code': '.qwen/skills/agentdraft/SKILL.md',
    'rovo-dev': '.rovodev/skills/agentdraft/SKILL.md',
    trae: '.trae/skills/agentdraft/SKILL.md',
    warp: '.agents/skills/agentdraft/SKILL.md',
    workbuddy: '.workbuddy/skills/agentdraft/SKILL.md',
    zed: '.agents/skills/agentdraft/SKILL.md',
    other: '.agentdraft/skill/SKILL.md',
  };
  for (const [agent, path] of Object.entries(targets)) {
    const filePath = join(home, path);
    // Clear the previous install when two harnesses share a directory.
    rmSync(filePath, { force: true });
    const output = invoke('skill', 'install', '--agent', agent);
    assert(output.includes(filePath), 'The CLI did not report the install path for ' + agent);
    assert.equal(readFileSync(filePath, 'utf8'), skill);
    if (agent === 'other') assert.match(output, /instructions/);
    if (agent === 'gitlab-duo') assert.match(output, /--enable-global-skills true/);
  }
  console.log('AD-35 Verified all ' + Object.keys(targets).length + ' skill install targets in a temporary HOME.');

  const traeHome = join(home, '.trae-cn');
  const primaryTraeSkill = join(home, targets.trae);
  const secondaryTraeSkill = join(traeHome, 'skills', 'agentdraft', 'SKILL.md');
  assert.throws(() => statSync(traeHome), { code: 'ENOENT' });
  mkdirSync(traeHome);
  writeFileSync(primaryTraeSkill, 'Outdated skill');
  const traeInstall = invoke('skill', 'install', '--agent', 'trae').trim().split('\n');
  assert.deepEqual(traeInstall, [primaryTraeSkill, secondaryTraeSkill].map(path => 'Installed AgentDraft skill at ' + path));
  assert.equal(readFileSync(primaryTraeSkill, 'utf8'), skill);
  assert.equal(readFileSync(secondaryTraeSkill, 'utf8'), skill);
  console.log('AD-38 TRAE installed into its primary home and added the second path only after that home existed.');

  for (const agent of ['amp', 'antigravity', 'codebuddy', 'deepseek', 'openclaw', 'opencode', 'trae', 'workbuddy']) {
    const setup = await (await mint(agent)).json();
    assert(setup.prompt.includes('--agent ' + agent + ' '), 'Setup prompt uses the wrong agent ID.');
  }
  console.log('Setup prompts preserved IDs for all eight sampled harnesses.');

  const folder = join(home, 'draft');
  mkdirSync(folder);
  writeFileSync(join(folder, 'index.html'), '<p>Connected agent</p>');
  const draft = JSON.parse(invoke('publish', folder, '--title', 'Connect E2E', '--json'));
  identity.track('drafts', draft.slug);
  assert.equal(await (await request(draft.url)).text(), '<p>Connected agent</p>');
  assert.deepEqual(await getStatus(fresh.id), { status: 'connected', key_name: config.key_name });

  const second = await redeem(fresh.code, 'claude-code', 404);
  const wrong = await redeem('0000-0000-0000', 'claude-code', 404);
  assert.equal(await second.text(), await wrong.text());
  const raced = await (await mint('claude-code')).json();
  const machine = config.key_name.slice('Claude Code · '.length);
  const results = await Promise.all([redeem(raced.code, 'claude-code', [200, 404], machine),
    redeem(raced.code, 'claude-code', [200, 404], machine)]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 404]);
  const raceWinner = await results.find(result => result.ok).json();
  assert.notEqual(raceWinner.key_name, config.key_name);
  identity.trackKey((await remoteKeys()).find(row => raceWinner.key.startsWith(row.prefix)).id);

  invoke('logout');
  assert.throws(() => statSync(file), { code: 'ENOENT' });
  if (local) {
    const dir = fileURLToPath(new URL('../.edgespark/state/d1/miniflare-D1DatabaseObject/', import.meta.url));
    const db = join(dir, readdirSync(dir).find(name => /^[a-f0-9]{64}\.sqlite$/.test(name)));
    assert.match(expired.id, /^[A-Za-z0-9]{24}$/);
    execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, "update agent_connect_codes set expires_at=0 where id='" + expired.id + "'"]);
  } else {
    await setTimeout(Math.max(0, expired.expires_at - Date.now()) + 1000);
  }
  assert.deepEqual(await getStatus(expired.id), { status: 'expired' });
  const ended = await redeem(expired.code, 'claude-code', 404);
  assert.equal(await ended.text(), await (await redeem('0000-0000-0000', 'claude-code', 404)).text());
  console.log('AD-29 Installer, 0600 credentials, official skill locations, whoami, publish, and logout passed on Node ' + nodeVersion + '.');
  if (local) {
    for (let attempt = 1; attempt <= 16; attempt++) {
      const response = await request('/api/public/connect', { method: 'POST', status: attempt === 16 ? 429 : 404,
        headers: { 'CF-Connecting-IP': '2001:db8:a29:1::' + attempt },
        body: { code: '0000-0000-0000', agent: 'claude-code' } });
      if (attempt === 16) assert(Number(response.headers.get('retry-after')) > 0);
    }
    console.log('AD-29 Redemption rate limit applies to an entire IPv6 /64.');
  }
  console.log('AD-29 Status polling, atomic single-use redemption, unique key naming, and uniform 404 passed.');
} finally {
  if (home) rmSync(home, { force: true, recursive: true });
  await identity.cleanup();
}
