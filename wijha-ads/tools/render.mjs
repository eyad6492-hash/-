// node tools/render.mjs [v1 v2 ..]            -> MP4s in out/
// node tools/render.mjs --stills DIR v1:0.5,2 -> check frames
import {bundle} from '@remotion/bundler';
import {openBrowser, renderMedia, renderStill, selectComposition} from '@remotion/renderer';
import fs from 'node:fs'; import path from 'node:path';
const T = JSON.parse(fs.readFileSync('src/timing.json')), a = process.argv.slice(2);
const exe = process.env.CHROME || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const base = {browserExecutable: exe, chromeMode: exe ? 'chrome-for-testing' : undefined, chromiumOptions: {gl: 'swangle'}, timeoutInMilliseconds: 120000};
const serveUrl = await bundle({entryPoint: path.resolve('src/index.ts')});
if (a[0] === '--stills') {
  const b = await openBrowser('chrome', base);
  const jobs = a.slice(2).flatMap((s) => { const [id, ts] = s.split(':'); return ts.split(',').map((t) => [id, +t]); });
  const comps = {}; for (const id of new Set(jobs.map((j) => j[0]))) comps[id] = await selectComposition({serveUrl, id, puppeteerInstance: b, ...base});
  const work = async () => { for (let j; (j = jobs.shift());) await renderStill({serveUrl, composition: comps[j[0]], frame: Math.round(j[1] * 30), output: path.join(a[1], `${j[0]}_${j[1].toFixed(2).padStart(5, '0')}.jpeg`), imageFormat: 'jpeg', puppeteerInstance: b, scale: 0.5, ...base}); };
  await Promise.all([work(), work(), work()]); await b.close({silent: true});
} else for (const id of a.length ? a : Object.keys(T)) {
  const composition = await selectComposition({serveUrl, id, ...base}); const t0 = Date.now(); let last = 0;
  await renderMedia({serveUrl, composition, codec: 'h264', crf: 17, pixelFormat: 'yuv420p', colorSpace: 'bt709', audioCodec: 'aac', audioBitrate: '256k', imageFormat: 'jpeg', jpegQuality: 93, concurrency: 4, outputLocation: `out/${T[id].file}.mp4`, ...base, onProgress: ({progress}) => { if (progress - last > .1) { last = progress; console.log(id, Math.round(progress * 100) + '%', Math.round((Date.now() - t0) / 1000) + 's'); } }});
  console.log('done', id);
}
process.exit(0);
