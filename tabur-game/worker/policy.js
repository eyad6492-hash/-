import FILES from './static.gen.js';
import { parse, WHO } from '../public/js/policy.js';
import { setting } from './lib.js';
// The privacy policy: the text of public/privacy.html until the management saves its own
const FILE = '/privacy.html', PART = /(<!--text-->)([^]*)(<!--\/text-->)/, page = () => new Response(FILES[FILE][0]).text();
const esc = t => t.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
const html = text => parse(text).map(b => b.kind === 'ul' ? `<ul>${b.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : b.kind === 'who' ? '<p id="who">لم تُضف بيانات التواصل بعد.</p>' : `<${b.kind}>${esc(b.text)}</${b.kind}>`).join('\n');
export const original = async () => [...(await page()).match(PART)[2].matchAll(/<(h2|li|p)( id="who")?>(.*?)<\/\1>/g)].map(([, tag, who, t], i, all) => (i && (tag === 'h2' || (tag === 'p' && all[i - 1][1] !== 'h2')) ? '\n' : '') + (who ? WHO : tag === 'h2' ? '# ' + t : tag === 'li' ? '- ' + t : t)).join('\n');
export async function policyPage(req, env) {
  const own = await setting(env, 'privacy'); let t = await page();
  if (own.text) {
    const day = new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { timeZone: 'Asia/Riyadh', dateStyle: 'long' }).format(own.at);
    t = t.replace(PART, (_, a, b, c) => a + html(own.text) + c).replace(/<p id="version">.*?<\/p>/, () => `<p id="version">آخر تحديث: ${day}</p>`);
  }
  return new Response(req.method === 'HEAD' ? null : t, { headers: { 'content-type': FILES[FILE][1], 'cache-control': 'no-cache' } });
}
