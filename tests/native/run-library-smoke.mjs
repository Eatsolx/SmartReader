import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { pdfFixture } from '../fixture.ts';
const root = fileURLToPath(new URL('../../', import.meta.url));
if (process.platform !== 'darwin') throw Error('Native library integration requires macOS.');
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
const directory = await mkdtemp(join(base, 'library-'));
const file = join(directory, '原件.pdf'),
  data = join(directory, 'data'),
  vaultA = join(directory, '文档库 A'),
  vaultB = join(directory, '文档库 B'),
  exportParent = join(directory, '导出');
for (const path of [vaultA, vaultB, exportParent]) await mkdir(path);
const original = pdfFixture(3);
await writeFile(file, original);
const otherFile = join(directory, '另一份.pdf'),
  other = Buffer.from(pdfFixture(4).toString().replaceAll('Quiet reading.', 'Other reading.'));
await writeFile(otherFile, other);
let packagePath = '',
  before;
async function tree(path) {
  const result = {};
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    if (entry.isDirectory())
      for (const [key, value] of Object.entries(await tree(full))) result[entry.name + '/' + key] = value;
    else
      result[entry.name] = createHash('sha256')
        .update(await readFile(full))
        .digest('hex');
  }
  return result;
}
for (const reuse of [false, true]) {
  const report = join(directory, reuse ? 'restart.json' : 'first.json');
  const config = {
    reuse,
    vaultA,
    vaultB,
    exportParent,
    otherFile,
    corruptPackage: join(directory, '损坏的导入包'),
  };
  if (reuse) {
    await cp(packagePath, config.corruptPackage, { recursive: true });
    const manifest = JSON.parse(await readFile(join(config.corruptPackage, 'library.json'), 'utf8'));
    await writeFile(
      join(config.corruptPackage, manifest.items[0].value.path),
      Buffer.from('%PDF-1.7\ncorrupted'),
    );
    before = await tree(vaultB);
  }
  const child = spawn(join(root, 'src-tauri', 'target', 'debug', 'smartreader-next'), [file], {
    cwd: root,
    stdio: 'inherit',
    env: {
      ...process.env,
      SMARTREADER_SMOKE_DATA: data,
      SMARTREADER_SMOKE_FILE: file,
      SMARTREADER_SMOKE_REPORT: report,
      SMARTREADER_SMOKE_MODE: 'cli',
      SMARTREADER_SMOKE_LIBRARY_CONFIG: JSON.stringify(config),
    },
  });
  const timer = setTimeout(() => child.kill('SIGTERM'), 100000);
  const code = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  });
  clearTimeout(timer);
  assert.equal(code, 0);
  const result = JSON.parse(await readFile(report, 'utf8'));
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  if (!reuse) {
    packagePath = result.packagePath;
    const manifest = JSON.parse(await readFile(join(packagePath, 'library.json'), 'utf8')),
      item = manifest.items[0];
    assert.equal(item.sha256, createHash('sha256').update(original).digest('hex'));
    assert.deepEqual(await readFile(join(packagePath, item.value.path)), original);
    assert.equal(item.value.notes, '第一行笔记\n第二行：保留中文与 Unicode ✓');
  } else
    assert.deepEqual(
      await tree(vaultB),
      before,
      'Rejected import and read-only open must not change library files',
    );
}
assert.deepEqual(await readFile(file), original, 'User source was never moved or changed');
assert.deepEqual(await readFile(otherFile), other, 'Temporary document was never imported or changed');
for (const vault of [vaultA, vaultB])
  assert.deepEqual(
    (await readdir(vault, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
    ['.smartreader'],
    'Logical folders must not create physical folders',
  );
console.log(
  `PASS: native library UI, duplicate import, metadata/collections/trash, binary export/import, process restart, real PDF reopen and zero-write corrupt package rejection. Reports: ${directory}`,
);
