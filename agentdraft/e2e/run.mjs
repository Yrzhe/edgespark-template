import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { finished } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { ownerSession } from './s1.mjs';

const all = ['s1', 's1-review', 's2', 's2-s3-review', 's3', 's4', 's4-quota', 's4-review', 's5', 's6-connect', 's7-publish-safety'];
const selected = process.argv.slice(2);
const suites = selected.length ? selected : all;
if (suites.some(name => !all.includes(name))) throw new Error('Choose known AgentDraft E2E suites.');
const cookie = await ownerSession();
for (const suite of suites) {
  const log = createWriteStream(new URL('./' + suite + '.log', import.meta.url));
  const child = spawn(process.execPath, [fileURLToPath(new URL('./' + suite + '.mjs', import.meta.url))], {
    env: { ...process.env, AGENTDRAFT_E2E_OWNER_COOKIE: cookie },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  function forward(chunk) {
    process.stdout.write(chunk);
    log.write(chunk);
  }
  child.stdout.on('data', forward);
  child.stderr.on('data', forward);
  const result = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', code => resolve(code));
  });
  log.end();
  await finished(log);
  if (result !== 0) {
    process.exitCode = 1;
    break;
  }
}
