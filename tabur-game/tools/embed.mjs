// Puts every file of public/ inside the Worker, with one bundled script per page. Run by wrangler before each start and deploy.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, extname, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..'), pub = join(root, 'public'), out = join(root, 'worker/.static');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.LICENSE': 'text/plain; charset=utf-8' };
const hash = b => createHash('sha256').update(b).digest('hex').slice(0, 12), files = new Map();
for (const f of readdirSync(pub, { recursive: true, withFileTypes: true })) if (f.isFile()) { const p = join(f.parentPath, f.name); files.set(p.slice(pub.length).replaceAll('\\', '/'), readFileSync(p)); }
// Scripts and styles of the pages get a name that changes with their content, so browsers may keep them
const names = {};
for (const [page, entry] of [['main', '/js/main.js'], ['admin', '/js/admin.js'], ['legal', '/js/legal.js']]) { const r = await build({ entryPoints: [pub + entry], bundle: true, minify: true, format: 'esm', target: 'es2022', charset: 'utf8', write: false, legalComments: 'inline' }), b = Buffer.from(r.outputFiles[0].contents), n = `/js/${page}.${hash(b)}.js`; files.set(n, b); names[entry] = n; }
for (const c of ['/style.css', '/admin.css']) { const b = files.get(c), n = c.replace('.css', `.${hash(b)}.css`); files.set(n, b); names[c] = n; }
for (const [p, b] of files) if (p.endsWith('.html')) { let t = b.toString(); for (const k in names) for (const x of [k, k.slice(1)]) t = t.replaceAll(`"${x}"`, `"${x === k ? names[k] : names[k].slice(1)}"`); files.set(p, Buffer.from(t)); }
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
let imports = '', table = ''; [...files].sort().forEach(([p, b], i) => { writeFileSync(join(out, i + '.bin'), b); imports += `import f${i} from './.static/${i}.bin';\n`; const keep = Object.values(names).includes(p) ? 'public, max-age=31536000, immutable' : /^\/(fonts|vendor|img)\//.test(p) ? 'public, max-age=604800' : 'no-cache'; table += `  ${JSON.stringify(p)}: [f${i}, ${JSON.stringify(TYPES[extname(p)] || 'application/octet-stream')}, '"${hash(b)}"', '${keep}'],\n`; });
writeFileSync(join(root, 'worker/static.gen.js'), `// Made by tools/embed.mjs\n${imports}export default {\n${table}};\n`);
