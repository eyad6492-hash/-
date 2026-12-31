// A stand-in for the Runway API so tests never spend credits.
import http from 'node:http';
export const VIDEO = Buffer.alloc(3_000_000); for (let i = 0; i < VIDEO.length; i++) VIDEO[i] = (i * 31 + (i >> 8)) & 255;
export async function startRunwayMock(port, video = VIDEO) {
  const m = { creates: [], next: 'SUCCEEDED', createStatus: 200, breakDownload: false, tasks: new Map() };
  const srv = http.createServer(async (req, res) => {
    const send = (s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url === '/out.mp4') { if (m.breakDownload) return send(500, {}); res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': video.length }); return res.end(video); }
    let raw = ''; for await (const c of req) raw += c;
    if (req.method === 'POST' && req.url === '/v1/recipes/product_ad') {
      m.creates.push({ body: JSON.parse(raw), auth: req.headers.authorization, version: req.headers['x-runway-version'] });
      if (m.createStatus !== 200) return send(m.createStatus, { error: 'You do not have enough credits to run this task.' });
      const id = crypto.randomUUID(); m.tasks.set(id, 0); return send(200, { id, estimatedCost: { credits: 236 } });
    }
    const id = req.url.split('/').pop();
    if (!m.tasks.has(id)) return send(404, { error: 'not found' });
    const base = { id, createdAt: new Date().toISOString() }, polls = m.tasks.get(id); m.tasks.set(id, polls + 1);
    if (!polls) return send(200, { ...base, status: 'RUNNING', progress: 0.5, estimatedCost: { credits: 236 } });
    if (m.next === 'FAILED') return send(200, { ...base, status: 'FAILED', failure: 'blocked', failureCode: 'SAFETY', cost: { credits: 0 } });
    return send(200, { ...base, status: 'SUCCEEDED', cost: { credits: 230 }, output: [`http://localhost:${port}/out.mp4`] });
  });
  await new Promise((r) => srv.listen(port, r));
  m.close = () => srv.close();
  return m;
}
