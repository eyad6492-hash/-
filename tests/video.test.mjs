// Runs the video tool against a fake Runway API: no network, no key, no credits.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { planShot } from '../video/styles.mjs';

const TASK = '17f20503-6c24-4c16-946b-35dbbce2af2f';
let server, base, creates, balance, fail;
before(async () => {
  server = createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const json = (o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url === '/v1/organization') return json({ creditBalance: balance });
    if (req.url === '/v1/text_to_video') { creates.push(JSON.parse(raw)); return fail === 'create' ? json({ error: 'busy' }, 503) : json({ id: TASK }); }
    if (req.url === `/v1/tasks/${TASK}`) {
      return json(fail === 'task' ? { id: TASK, status: 'FAILED', failure: 'bad', failureCode: 'INTERNAL' } : { id: TASK, status: 'SUCCEEDED', output: [`${base}/out.mp4`] });
    }
    if (req.url === '/out.mp4') return res.end('VIDEO');
    json({ error: 'not found' }, 404);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

async function run(args, opts = {}) {
  creates = []; balance = opts.balance ?? 1000; fail = opts.fail;
  const out = opts.out || await mkdtemp(join(tmpdir(), 'video-'));
  const env = { ...process.env, HTTPS_PROXY: '', RUNWAYML_API_SECRET: 'test', RUNWAYML_BASE_URL: base, VIDEO_OUTPUT_DIR: out };
  const p = spawn(process.execPath, [fileURLToPath(new URL('../video/runway.mjs', import.meta.url)), ...args], { env });
  let text = ''; p.stdout.on('data', (d) => { text += d; }); p.stderr.on('data', (d) => { text += d; });
  const code = await new Promise((r) => p.on('close', r));
  return { code, text, out };
}

test('render without --yes never submits', async () => {
  const r = await run(['render']);
  assert.equal(r.code, 0); assert.equal(creates.length, 0); assert.match(r.text, /Nothing was generated/);
});
test('render --yes submits once, saves the video, and skips it next time', async () => {
  const r = await run(['render', '--yes', '02-focus']);
  assert.equal(r.code, 0, r.text); assert.equal(creates.length, 1);
  assert.equal(await readFile(join(r.out, '02-focus.mp4'), 'utf8'), 'VIDEO');
  assert.match(await readFile(join(r.out, 'tasks.log'), 'utf8'), new RegExp(TASK));
  await run(['render', '--yes', '02-focus'], { out: r.out });
  assert.equal(creates.length, 0);
});
test('low balance stops before submitting', async () => {
  const r = await run(['render', '--yes'], { balance: 5 });
  assert.equal(r.code, 1); assert.equal(creates.length, 0); assert.match(r.text, /balance is 5/);
});
test('a failed submit is not retried and stops the remaining shots', async () => {
  const r = await run(['render', '--yes'], { fail: 'create' });
  assert.equal(r.code, 1); assert.equal(creates.length, 1);
});
test('a failed task stops the remaining shots', async () => {
  const r = await run(['render', '--yes'], { fail: 'task' });
  assert.equal(r.code, 1); assert.equal(creates.length, 1); assert.match(r.text, /INTERNAL/);
});
test('fetch downloads an existing task without submitting', async () => {
  const r = await run(['fetch', TASK, 'again']);
  assert.equal(r.code, 0, r.text); assert.equal(creates.length, 0);
  assert.equal(await readFile(join(r.out, 'again.mp4'), 'utf8'), 'VIDEO');
});
test('invalid shots are rejected', () => {
  const ok = { id: 'a', style: 'realistic', duration: 4, prompt: 'x' };
  assert.equal(planShot(ok).credits, 40);
  for (const bad of [{ duration: 5 }, { style: 'none' }, { id: '../x' }, { prompt: ' ' }, { prompt: 'x'.repeat(1001) }, { aspect: '1:1' }]) {
    assert.throws(() => planShot({ ...ok, ...bad }));
  }
});
