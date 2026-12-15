import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { pdfFixture } from '../fixture.ts';
const root = fileURLToPath(new URL('../../', import.meta.url));
if (process.platform !== 'darwin') throw Error('Native AI integration requires macOS.');
if (!process.argv.includes('--no-build'))
  for (const [command, args, cwd] of [
    ['npm', ['run', 'build'], root],
    ['cargo', ['build', '--locked', '--features', 'desktop-smoke'], join(root, 'src-tauri')],
  ]) {
    const result = spawnSync(command, args, { cwd, stdio: 'inherit' });
    assert.equal(result.status, 0);
  }
const requests = [];
const server = createServer(async (req, res) => {
  const parts = [];
  for await (const part of req) parts.push(part);
  if (req.url?.endsWith('/models')) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ data: [{ id: 'fixture-model' }] }));
    return;
  }
  const body = JSON.parse(Buffer.concat(parts).toString()),
    json = JSON.stringify(body);
  requests.push({ url: req.url, body });
  const agent = json.includes('只读阅读 Agent');
  const text =
    agent && !json.includes('<tool_result')
      ? '{"tool":"search_document","arguments":{"query":"Quiet reading"}}'
      : agent
        ? '**原生流式回答 · Agent** [p.1]'
        : '原生流式回答';
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const event = req.url?.endsWith('/responses')
    ? { type: 'response.output_text.delta', delta: text }
    : req.url?.endsWith('/messages')
      ? { type: 'content_block_delta', delta: { text } }
      : req.url?.includes('streamGenerateContent')
        ? { candidates: [{ content: { parts: [{ text }] } }] }
        : { choices: [{ delta: { content: text } }] };
  const data = Buffer.from(`data: ${JSON.stringify(event)}\r\n\r\n`);
  res.write(data.subarray(0, 9));
  setTimeout(() => {
    if (res.destroyed) return;
    res.write(data.subarray(9));
    if (req.url?.startsWith('/v1/slow/')) return;
    res.end('data: [DONE]\n\n');
  }, 25);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
try {
  const base = join(root, 'test-results', 'native');
  await mkdir(base, { recursive: true });
  const directory = await mkdtemp(join(base, 'ai-')),
    file = join(directory, 'fixture.pdf'),
    report = join(directory, 'report.json');
  await writeFile(file, pdfFixture());
  for (const reuse of [false, true]) {
    const child = spawn(join(root, 'src-tauri', 'target', 'debug', 'smartreader-next'), [file], {
      cwd: root,
      stdio: 'inherit',
      env: {
        ...process.env,
        SMARTREADER_SMOKE_DATA: join(directory, 'data'),
        SMARTREADER_SMOKE_FILE: file,
        SMARTREADER_SMOKE_REPORT: report,
        SMARTREADER_SMOKE_MODE: 'cli',
        SMARTREADER_SMOKE_AI_URL: `http://127.0.0.1:${server.address().port}/v1`,
        ...(reuse ? { SMARTREADER_SMOKE_AI_REUSE: '1' } : {}),
      },
    });
    const timer = setTimeout(() => child.kill('SIGTERM'), 50000);
    const code = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('exit', resolve);
    });
    clearTimeout(timer);
    assert.equal(code, 0);
    assert.equal(JSON.parse(await readFile(report, 'utf8')).ok, true);
  }
  assert.equal(requests.length, 16);
  assert.equal(requests.filter((r) => JSON.stringify(r.body).includes('Quiet reading. Page 1.')).length, 4);
  assert.equal(requests.filter((r) => JSON.stringify(r.body).includes('<tool_result')).length, 2);
  console.log(
    `PASS: native UI, SQLite restart recovery, four HTTP/SSE adapters, document context, bounded Agent tools and cancellation. Reports: ${directory}`,
  );
} finally {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}
