// Never run by the default test suite: real inference and optional normal app data.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { pdfFixture } from '../fixture.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const argument = (name) => {
  const index = process.argv.indexOf(name);
  return index < 0 ? undefined : process.argv[index + 1];
};
const provider = argument('--opencode'),
  url = argument('--endpoint') || 'http://127.0.0.1',
  model = argument('--model');
assert.equal(process.platform, 'darwin', 'Actual Tauri/WKWebView test requires macOS.');
assert.ok(
  (provider || argument('--endpoint')) && model,
  'Explicit --endpoint or --opencode and --model required; this test makes real API requests.',
);
assert.ok(
  !provider || !process.argv.includes('--use-app-data'),
  'OpenCode tests require an isolated database',
);
const parsed = new URL(url);
assert.ok(
  parsed.protocol === 'https:' ||
    (parsed.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)),
  'Use HTTPS or an SSH loopback tunnel.',
);
if (!process.argv.includes('--no-build'))
  for (const [command, args, cwd] of [
    ['npm', ['run', 'build'], root],
    ['cargo', ['build', '--locked', '--features', 'desktop-smoke'], join(root, 'src-tauri')],
  ]) {
    const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
    assert.equal(result.status, 0);
  }
const base = join(root, 'test-results', 'native');
await mkdir(base, { recursive: true });
const directory = await mkdtemp(join(base, 'live-ai-')),
  file = join(directory, 'connection-test.pdf');
const proof = 'SR' + randomBytes(3).toString('hex').toUpperCase(),
  original = 'Quiet reading. Page 1.';
const replacement = ('Proof code: ' + proof + '.').padEnd(original.length, ' ');
assert.equal(replacement.length, original.length);
await writeFile(file, Buffer.from(pdfFixture(1).toString().replace(original, replacement)));
const useAppData = process.argv.includes('--use-app-data');
console.log(
  `Real API: ${url}; model: ${model}. ${useAppData ? 'Provider and test conversation will be retained in normal app data.' : 'Using isolated test SQLite.'} Only the generated PDF, quote and text fixture are sent. Reports: ${directory}`,
);
for (const reuse of [false, true]) {
  const report = join(directory, reuse ? 'restart.json' : 'first.json');
  const config = { url, model, proof, reuse, provider, name: argument('--name') || 'Live test' };
  const child = spawn(join(root, 'src-tauri', 'target', 'debug', 'smartreader-next'), [file], {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      ...(!useAppData ? { SMARTREADER_SMOKE_DATA: join(directory, 'data') } : {}),
      SMARTREADER_SMOKE_FILE: file,
      SMARTREADER_SMOKE_REPORT: report,
      SMARTREADER_SMOKE_MODE: 'cli',
      SMARTREADER_SMOKE_LIVE_CONFIG: JSON.stringify(config),
    },
  });
  const timer = setTimeout(() => child.kill('SIGTERM'), 310000);
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  });
  clearTimeout(timer);
  const result = JSON.parse(await readFile(report, 'utf8'));
  assert.equal(code, 0, JSON.stringify(result));
  assert.equal(result.ok, true, JSON.stringify(result));
}
console.log(
  `PASS: ${provider || 'direct API'}/${model} discovery, document context/citation, native replies, restart history, selected quote and file input. Reports: ${directory}`,
);
