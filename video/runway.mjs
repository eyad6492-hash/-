// Runway video tool for the promo video.
//   npm run video -- status                    connection and credit balance (free)
//   npm run video -- plan [shot-id ...]        cost estimate (free, works offline)
//   npm run video -- render --yes [shot-id ...]  generates and SPENDS CREDITS
//   npm run video -- fetch <task-id> <name>    downloads a task that was already paid for
import { spawnSync } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync } from 'node:fs';
import { appendFile, mkdir, readFile, rename, stat } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import RunwayML, { AuthenticationError, PermissionDeniedError, TaskFailedError, TaskTimedOutError } from '@runwayml/sdk';
import { planShot } from './styles.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const OUT = process.env.VIDEO_OUTPUT_DIR || join(HERE, 'output');
const ENV_FILE = join(HERE, '..', '.env');

// Node's fetch ignores HTTPS_PROXY unless this is set at startup (needed in Claude cloud sessions).
if (process.env.HTTPS_PROXY && !process.env.NODE_USE_ENV_PROXY) {
  const r = spawnSync(process.execPath, process.argv.slice(1), { stdio: 'inherit', env: { ...process.env, NODE_USE_ENV_PROXY: '1' } });
  process.exit(r.status ?? 1);
}

function makeClient() {
  if (!process.env.RUNWAYML_API_SECRET && existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
  // In a Claude cloud session the network proxy adds the real key, so the SDK only needs a placeholder.
  const apiKey = process.env.RUNWAYML_API_SECRET || (process.env.CLAUDE_CODE_REMOTE ? 'added-by-proxy' : '');
  if (!apiKey) throw new Error('RUNWAYML_API_SECRET is missing. Put it in the .env file (which Git ignores).');
  return new RunwayML({ apiKey, baseURL: process.env.RUNWAYML_BASE_URL || undefined });
}

async function loadPlans(ids) {
  const { shots } = JSON.parse(await readFile(join(HERE, 'shots.json'), 'utf8'));
  const unknown = ids.filter((id) => !shots.some((s) => s.id === id));
  if (unknown.length) throw new Error(`no such shot: ${unknown.join(', ')}`);
  return shots.filter((s) => !ids.length || ids.includes(s.id)).map((shot) => ({ shot, ...planShot(shot) }));
}

function printPlan(plans) {
  for (const p of plans) console.log(`${p.shot.id}  ${p.style.label}  ${p.shot.duration}s  ${p.body.model}  ${p.credits} credits`);
  const total = plans.reduce((n, p) => n + p.credits, 0);
  console.log(`Total: ${total} credits = $${(total / 100).toFixed(2)} (before tax)`);
  return total;
}

async function imageUri(client, path) {
  const file = resolve(HERE, path);
  const type = { '.jpg': 'jpeg', '.jpeg': 'jpeg', '.png': 'png', '.webp': 'webp' }[extname(file).toLowerCase()];
  if (!type) throw new Error(`${path}: use a JPG, PNG or WebP image`);
  if ((await stat(file)).size > 3_500_000) return (await client.uploads.createEphemeral(createReadStream(file))).uri;
  return `data:image/${type};base64,${(await readFile(file)).toString('base64')}`;
}

// Output links expire after 24-48 hours, so the file is saved right away.
async function download(url, name) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status} from ${new URL(url).host}`);
  const file = join(OUT, `${name}.mp4`);
  await pipeline(Readable.fromWeb(res.body), createWriteStream(`${file}.part`));
  await rename(`${file}.part`, file);
  console.log(`Saved ${file}`);
}

async function render(client, { shot, body }) {
  if (existsSync(join(OUT, `${shot.id}.mp4`))) return console.log(`${shot.id}: already exists, skipped`);
  const api = shot.image ? client.imageToVideo : client.textToVideo;
  const request = shot.image ? { ...body, promptImage: await imageUri(client, shot.image) } : body;
  // No automatic retry: a repeated submit could be charged twice.
  const pending = api.create(request, { maxRetries: 0 });
  const { id } = await pending;
  await appendFile(join(OUT, 'tasks.log'), `${new Date().toISOString()} ${shot.id} ${id}\n`);
  console.log(`${shot.id}: submitted, task ${id}`);
  try {
    const task = await pending.waitForTaskOutput({ timeout: 20 * 60 * 1000 });
    await download(task.output[0], shot.id);
  } catch (e) {
    if (e instanceof TaskFailedError) throw new Error(`${shot.id}: failed (${e.taskDetails.failureCode || 'no code'}): ${e.taskDetails.failure}`);
    const why = e instanceof TaskTimedOutError ? 'still running' : e.message;
    throw new Error(`${shot.id}: ${why}. Do not render it again; run: npm run video -- fetch ${id} ${shot.id}`);
  }
}

async function main([command, ...args]) {
  const ids = args.filter((a) => !a.startsWith('--'));
  if (command === 'plan') return void printPlan(await loadPlans(ids));
  if (command === 'status') {
    const org = await makeClient().organization.retrieve();
    return console.log(`Connected. Balance: ${org.creditBalance} credits ($${(org.creditBalance / 100).toFixed(2)})`);
  }
  if (command === 'fetch') {
    const [id, name] = ids;
    if (!id || !/^[a-z0-9][a-z0-9_-]*$/i.test(name || '')) throw new Error('usage: fetch <task-id> <name>');
    const task = await makeClient().tasks.retrieve(id);
    if (task.status !== 'SUCCEEDED') return console.log(`Task status: ${task.status}${task.failure ? `: ${task.failure}` : ''}`);
    await mkdir(OUT, { recursive: true });
    return download(task.output[0], name);
  }
  if (command === 'render') {
    const plans = (await loadPlans(ids)).filter((p) => !existsSync(join(OUT, `${p.shot.id}.mp4`)));
    if (!plans.length) return console.log('Every shot is already rendered.');
    const total = printPlan(plans);
    if (!args.includes('--yes')) return console.log('Nothing was generated. Add --yes to spend these credits.');
    const client = makeClient();
    const { creditBalance } = await client.organization.retrieve();
    if (creditBalance < total) throw new Error(`balance is ${creditBalance} credits, ${total} are needed`);
    await mkdir(OUT, { recursive: true });
    for (const p of plans) await render(client, p); // one at a time, so a failure stops further spending
    return;
  }
  console.log('Commands: status | plan [ids] | render --yes [ids] | fetch <task-id> <name>');
}

main(process.argv.slice(2)).catch((e) => {
  const auth = e instanceof AuthenticationError || e instanceof PermissionDeniedError;
  console.error(auth ? `Runway refused the API key (HTTP ${e.status}).` : `Error: ${e.message}${e.cause ? ` (${e.cause.message})` : ''}`);
  process.exitCode = 1;
});
