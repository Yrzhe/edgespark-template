import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, readdirSync, writeFileSync } from 'node:fs';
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
  // The CLI reports paths resolved from its own location, so compare against the real path.
  home = realpathSync(mkdtempSync(join(tmpdir(), 'agentdraft-connect-')));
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
  const skill = await (await request('/api/public/agentdraft-skill.md')).text();
  assert.match(hosted, /^#!\/usr\/bin\/env node\n/);
  assert(!hosted.includes('node agentdraft.ts'));
  assert(skill.includes('{{AGENTDRAFT_CLI}}'), 'The served skill names the CLI through its placeholder.');
  const env = { PATH: [process.env.AGENTDRAFT_TEST_NODE_DIR, process.env.PATH].filter(Boolean).join(':'), HOME: home, ...(local ? { NODE_OPTIONS: '--dns-result-order=ipv4first' } : {}) };
  const nodeVersion = execFileSync('node', ['--version'], { env, encoding: 'utf8' }).trim();
  const install = (...args) => spawnSync('sh', ['-s', '--', ...args], { input: script, env, encoding: 'utf8' });
  const incomplete = install(base);
  assert.equal(incomplete.status, 1);
  assert.match(incomplete.stderr, /setup code and agent ID/);
  const bareCli = join(home, 'agentdraft.mjs');
  writeFileSync(bareCli, hosted);
  const tryConnect = agent => spawnSync(process.execPath, [bareCli, 'connect', '0000-0000-0000', '--agent', agent, '--base', base], { encoding: 'utf8', env });

  await mint('claude-code', 403, key);
  const retiredAgent = ['gemini', 'cli'].join('-');
  const unsupportedAgent = await (await mint('unknown-agent', 400)).json();
  const unsupportedConnect = tryConnect('unknown-agent');
  assert.equal(unsupportedConnect.status, 1);
  assert.match(unsupportedConnect.stderr, /--agent must be one of/);
  for (const agent of [retiredAgent, 'trae-cn']) {
    assert.deepEqual(await (await mint(agent, 400)).json(), unsupportedAgent);
    const retiredConnect = tryConnect(agent);
    assert.equal(retiredConnect.status, 1);
    assert.equal(retiredConnect.stderr, unsupportedConnect.stderr);
  }
  console.log('AD-34 and AD-38 Retired IDs receive the standard unknown-agent error from the server and CLI.');
  const expired = await (await mint('claude-code')).json();
  const fresh = await (await mint('claude-code')).json();
  assert.match(fresh.code, /^[A-Z0-9]{4}(?:-[A-Z0-9]{4}){2}$/);
  assert(fresh.expires_at > Date.now() + 890000);
  assert(fresh.prompt.includes("curl -fsSL '" + base + "/install.sh' | sh -s -- '" + base + "' " + fresh.code + ' claude-code'));
  assert(!fresh.prompt.includes('esk_') && !fresh.prompt.includes('.agentdraft'));
  assert.deepEqual(await getStatus(fresh.id), { status: 'pending' });

  const installed = install(base, fresh.code, 'claude-code');
  assert.equal(installed.status, 0, installed.stderr);
  const folder = join(home, '.claude', 'skills', 'agentdraft');
  const cli = join(folder, 'agentdraft.mjs');
  const file = join(folder, 'credentials.json');
  assert.equal(readFileSync(cli, 'utf8'), hosted);
  assert.equal(statSync(cli).mode & 0o100, 0o100, 'The CLI is executable.');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(readFileSync(join(folder, '.gitignore'), 'utf8'), 'credentials.json\n');
  assert.equal(readFileSync(join(folder, 'SKILL.md'), 'utf8'), skill.replaceAll('{{AGENTDRAFT_CLI}}', cli));
  assert.deepEqual(readdirSync(folder).sort(), ['.gitignore', 'SKILL.md', 'agentdraft.mjs', 'credentials.json']);
  for (const leftover of [join(home, '.agentdraft'), join(home, '.local', 'bin', 'agentdraft')]) {
    assert.throws(() => statSync(leftover), { code: 'ENOENT' });
  }
  const skills = join(home, '.claude', 'skills');
  execFileSync('git', ['init', '-q', skills]);
  assert.equal(execFileSync('git', ['-C', skills, 'status', '--porcelain', '--untracked-files=all'], { encoding: 'utf8' }),
    '?? agentdraft/.gitignore\n?? agentdraft/SKILL.md\n?? agentdraft/agentdraft.mjs\n');
  console.log('Installer put the CLI, skill and 0600 credentials in one skill folder; a git repository there ignores the credentials.');
  const config = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(config.base_url, base);
  assert(config.key.startsWith('esk_') && config.key_name.startsWith('Claude Code · '));
  assert(!installed.stdout.includes(config.key) && !installed.stderr.includes(config.key));

  const invoke = (...args) => {
    const result = spawnSync(cli, args, { encoding: 'utf8', env });
    assert.equal(result.status, 0, 'AgentDraft ' + args[0] + ' failed: ' + result.stderr);
    return result.stdout;
  };
  const remoteKeys = async () => (await (await request(manage + '/keys', { headers })).json()).keys;
  const generated = (await remoteKeys()).find(row => config.key.startsWith(row.prefix));
  identity.trackKey(generated.id);
  const who = JSON.parse(invoke('whoami', '--json'));
  assert.deepEqual(who, { base_url: base, key_name: config.key_name });
  writeFileSync(join(folder, 'SKILL.md'), 'Outdated skill');
  writeFileSync(cli, hosted + '\n// outdated\n');
  assert.match(invoke('update'), new RegExp('Updated AgentDraft at ' + folder));
  assert.equal(readFileSync(cli, 'utf8'), hosted);
  assert.equal(readFileSync(join(folder, 'SKILL.md'), 'utf8'), skill.replaceAll('{{AGENTDRAFT_CLI}}', cli));
  console.log('agentdraft update refreshed the CLI and skill in place.');

  // A loopback stand-in for the connect endpoint checks every harness folder without spending real codes.
  const stub = createServer((incoming, outgoing) => {
    if (incoming.url === '/api/public/agentdraft-skill.md') return outgoing.end(skill);
    if (incoming.url === '/api/public/connect') {
      outgoing.setHeader('Content-Type', 'application/json');
      return outgoing.end(JSON.stringify({ base_url: stubOrigin, key: 'esk_stub', key_name: 'Stub' }));
    }
    outgoing.statusCode = 404;
    outgoing.end();
  });
  await new Promise(resolve => stub.listen(0, '127.0.0.1', resolve));
  const stubOrigin = 'http://127.0.0.1:' + stub.address().port;
  const stubConnect = async agent => {
    const child = spawn(process.execPath, [bareCli, 'connect', '0000-0000-0000', '--agent', agent, '--base', stubOrigin], { env });
    let output = '';
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    const code = await new Promise(resolve => child.once('close', resolve));
    assert.equal(code, 0, 'Stub connect failed for ' + agent + ': ' + output);
    return output;
  };
  const targets = {
    amp: '.config/amp/skills/agentdraft',
    antigravity: '.gemini/config/skills/agentdraft',
    auggie: '.augment/skills/agentdraft',
    'claude-code': '.claude/skills/agentdraft',
    cline: '.cline/skills/agentdraft',
    codebuddy: '.codebuddy/skills/agentdraft',
    codex: '.agents/skills/agentdraft',
    continue: '.continue/skills/agentdraft',
    copilot: '.copilot/skills/agentdraft',
    crush: '.agents/skills/agentdraft',
    cursor: '.cursor/skills/agentdraft',
    deepseek: '.dsh/skills/agentdraft',
    devin: '.config/devin/skills/agentdraft',
    droid: '.factory/skills/agentdraft',
    'gitlab-duo': '.agents/skills/agentdraft',
    goose: '.agents/skills/agentdraft',
    'hermes-agent': '.hermes/skills/agentdraft',
    junie: '.junie/skills/agentdraft',
    'kilo-code': '.kilo/skills/agentdraft',
    'kimi-code': '.kimi/skills/agentdraft',
    kiro: '.kiro/skills/agentdraft',
    openclaw: '.openclaw/skills/agentdraft',
    opencode: '.config/opencode/skills/agentdraft',
    openhands: '.agents/skills/agentdraft',
    pi: '.agents/skills/agentdraft',
    'qwen-code': '.qwen/skills/agentdraft',
    'rovo-dev': '.rovodev/skills/agentdraft',
    trae: '.trae/skills/agentdraft',
    warp: '.agents/skills/agentdraft',
    workbuddy: '.workbuddy/skills/agentdraft',
    zed: '.agents/skills/agentdraft',
    other: '.agentdraft/skill',
  };
  const stubHome = join(home, 'stub-home');
  mkdirSync(stubHome);
  env.HOME = stubHome;
  try {
    for (const [agent, path] of Object.entries(targets)) {
      const target = join(stubHome, path);
      // Clear the previous install when two harnesses share a directory.
      rmSync(target, { force: true, recursive: true });
      const output = await stubConnect(agent);
      assert(output.includes('Installed AgentDraft at ' + target), 'The CLI did not report the install folder for ' + agent);
      assert.equal(readFileSync(join(target, 'SKILL.md'), 'utf8'), skill.replaceAll('{{AGENTDRAFT_CLI}}', join(target, 'agentdraft.mjs')));
      assert.equal(readFileSync(join(target, 'agentdraft.mjs'), 'utf8'), hosted);
      assert.equal(JSON.parse(readFileSync(join(target, 'credentials.json'), 'utf8')).key, 'esk_stub');
      if (agent === 'other') assert.match(output, /instructions/);
      if (agent === 'gitlab-duo') assert.match(output, /--enable-global-skills true/);
    }
    console.log('AD-35 Verified all ' + Object.keys(targets).length + ' harness install folders in a temporary HOME.');

    const traeHome = join(stubHome, '.trae-cn');
    const primaryTrae = join(stubHome, targets.trae);
    const secondaryTrae = join(traeHome, 'skills', 'agentdraft');
    rmSync(primaryTrae, { force: true, recursive: true });
    assert.throws(() => statSync(traeHome), { code: 'ENOENT' });
    assert.equal((await stubConnect('trae')).match(/Installed AgentDraft at .*/g).length, 1);
    mkdirSync(traeHome);
    const traeInstall = (await stubConnect('trae')).match(/Installed AgentDraft at .*/g);
    assert.deepEqual(traeInstall, [primaryTrae, secondaryTrae].map(path => 'Installed AgentDraft at ' + path));
    assert.equal(readFileSync(join(secondaryTrae, 'SKILL.md'), 'utf8'), skill.replaceAll('{{AGENTDRAFT_CLI}}', join(secondaryTrae, 'agentdraft.mjs')));
    console.log('AD-38 TRAE installed into its primary home and added the second folder only after that home existed.');
  } finally {
    env.HOME = home;
    stub.close();
  }

  for (const agent of ['amp', 'antigravity', 'codebuddy', 'deepseek', 'openclaw', 'opencode', 'trae', 'workbuddy']) {
    const setup = await (await mint(agent)).json();
    assert(setup.prompt.includes("' " + setup.code + ' ' + agent + '\n'), 'Setup prompt uses the wrong agent ID.');
  }
  console.log('Setup prompts preserved IDs for all eight sampled harnesses.');

  const draftFolder = join(home, 'draft');
  mkdirSync(draftFolder);
  writeFileSync(join(draftFolder, 'index.html'), '<p>Connected agent</p>');
  const draft = JSON.parse(invoke('publish', draftFolder, '--title', 'Connect E2E', '--json'));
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
  console.log('AD-29 Installer, 0600 credentials in the skill folder, whoami, update, publish, and logout passed on Node ' + nodeVersion + '.');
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
