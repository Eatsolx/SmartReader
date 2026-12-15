import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { pdfFixture } from '../fixture.ts';

if (process.platform !== 'darwin') throw new Error('Desktop integration tests currently require macOS.');
const root = fileURLToPath(new URL('../../', import.meta.url));
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, stdio: 'inherit', ...options });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, `${command} ${args.join(' ')} failed`);
}
if (!process.argv.includes('--no-build')) {
  run('npm', ['run', 'build']);
  run('cargo', ['build', '--locked', '--features', 'desktop-smoke'], { cwd: join(root, 'src-tauri') });
}
const results = join(root, 'test-results', 'native');
await mkdir(results, { recursive: true });
const directory = await mkdtemp(join(results, 'run-'));
const file = join(directory, 'quiet.pdf');
await writeFile(file, pdfFixture());
const binary = join(root, 'src-tauri', 'target', 'debug', 'smartreader-next');
for (const mode of ['picker', 'cancel', 'cli', 'cloud', 'cloud-cancel', 'cloud-error']) {
  const report = join(directory, `${mode}.json`);
  run(binary, mode === 'cli' ? [file] : [], {
    timeout: 45_000,
    env: {
      ...process.env,
      SMARTREADER_SMOKE_DATA: join(directory, mode, 'data'),
      SMARTREADER_SMOKE_FILE: file,
      SMARTREADER_SMOKE_REPORT: report,
      SMARTREADER_SMOKE_MODE: mode,
    },
  });
  assert.equal(JSON.parse(await readFile(report, 'utf8')).ok, true, `${mode} report failed`);
}
const note = join(directory, '笔记.md');
const original = '\ufeff中文原文\r\n\r\n$$\\sqrt{x}$$\r\n';
await writeFile(note, original);
for (const mode of ['note-edit', 'note-restore']) {
  const report = join(directory, `${mode}.json`);
  run(binary, mode === 'note-edit' ? [note] : [], {
    timeout: 45_000,
    env: {
      ...process.env,
      SMARTREADER_SMOKE_DATA: join(directory, 'markdown'),
      SMARTREADER_SMOKE_FILE: note,
      SMARTREADER_SMOKE_REPORT: report,
      SMARTREADER_SMOKE_MODE: mode,
    },
  });
  assert.equal(JSON.parse(await readFile(report, 'utf8')).ok, true, mode);
  assert.equal(await readFile(note, 'utf8'), original.replace('中文原文', '补充段落。中文原文'));
}
console.log(`PASS: six PDF flows, Markdown autosave and restart. Reports: ${directory}`);
