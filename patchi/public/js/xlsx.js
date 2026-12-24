// Reads .xlsx / .csv files and writes .xlsx files in the browser, with no library: an .xlsx is a zip of XML files.
const te = new TextEncoder(), td = new TextDecoder();

// ---------- reading ----------
async function unzip(buf) {
  const b = new Uint8Array(buf), v = new DataView(buf); let e = b.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('الملف ليس بصيغة Excel الحديثة (xlsx)'); const out = {}; let p = v.getUint32(e + 16, true);
  for (let i = v.getUint16(e + 10, true); i > 0; i--) {
    const m = v.getUint16(p + 10, true), size = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), name = td.decode(b.subarray(p + 46, p + 46 + nl)), off = v.getUint32(p + 42, true);
    out[name] = { m, start: off + 30 + v.getUint16(off + 26, true) + v.getUint16(off + 28, true), size }; p += 46 + nl + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
  }
  return { names: Object.keys(out), text: async (n) => { const f = out[n]; if (!f) return null; const d = b.subarray(f.start, f.start + f.size); if (f.m === 0) return td.decode(d); return new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text(); } };
}
const xml = (t) => new DOMParser().parseFromString(t, 'application/xml'); const tags = (n, t) => [...n.getElementsByTagNameNS('*', t)];
const colNo = (ref) => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
const serialDate = (n) => new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 864e5).toISOString().slice(0, 10);
/** → [{name, rows: string[][]}] */
export async function readXlsx(buf) {
  const z = await unzip(buf); const wbt = await z.text('xl/workbook.xml'); if (!wbt) throw new Error('لم أستطع قراءة ملف Excel'); const wb = xml(wbt), rel = xml(await z.text('xl/_rels/workbook.xml.rels'));
  const sst = await z.text('xl/sharedStrings.xml'); const strings = sst ? tags(xml(sst), 'si').map((s) => tags(s, 't').filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join('')) : [];
  const st = await z.text('xl/styles.xml'); let isDate = () => false;
  if (st) { const d = xml(st), custom = new Set(tags(d, 'numFmt').filter((f) => /[ymd]/i.test((f.getAttribute('formatCode') || '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, ''))).map((f) => Number(f.getAttribute('numFmtId')))); const xfs = tags(tags(d, 'cellXfs')[0] || d, 'xf').map((x) => Number(x.getAttribute('numFmtId'))); isDate = (s) => { const f = xfs[s]; return (f >= 14 && f <= 17) || f === 22 || custom.has(f); }; }
  const rels = Object.fromEntries(tags(rel, 'Relationship').map((r) => [r.getAttribute('Id'), r.getAttribute('Target')])); const out = [];
  for (const s of tags(wb, 'sheet')) {
    const id = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id'); const t = rels[id]; if (!t) continue; const x = await z.text(t.startsWith('/') ? t.slice(1) : 'xl/' + t); if (!x) continue; const rows = [];
    for (const r of tags(xml(x), 'row')) {
      const row = [];
      for (const c of tags(r, 'c')) {
        const ty = c.getAttribute('t'); let v = ty === 'inlineStr' ? tags(c, 't').map((q) => q.textContent).join('') : tags(c, 'v')[0]?.textContent ?? ''; if (ty === 's') v = strings[Number(v)] ?? ''; else if (ty === 'e') v = ''; else if (v !== '' && (!ty || ty === 'n')) v = isDate(Number(c.getAttribute('s') || 0)) ? serialDate(Number(v)) : String(Number(v));
        row[c.getAttribute('r') ? colNo(c.getAttribute('r')) : row.length] = v.trim();
      }
      rows.push(Array.from(row, (q) => q ?? ''));
    }
    out.push({ name: s.getAttribute('name'), rows: rows.filter((r) => r.some((q) => q !== '')) });
  }
  return out;
}
export function readCsv(text) {
  text = text.replace(/^\uFEFF/, ''); const head = text.split('\n')[0]; const sep = [',', ';', '\t'].sort((a, b) => head.split(b).length - head.split(a).length)[0]; const rows = [[]]; let cur = '', q = false;
  for (let i = 0; i < text.length; i++) { const c = text[i]; if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; } else if (c === '"') q = true; else if (c === sep) { rows.at(-1).push(cur.trim()); cur = ''; } else if (c === '\n') { rows.at(-1).push(cur.trim()); cur = ''; rows.push([]); } else if (c !== '\r') cur += c; }
  rows.at(-1).push(cur.trim()); return [{ name: 'CSV', rows: rows.filter((r) => r.some((x) => x !== '')) }];
}
export async function readSheets(file) {
  const buf = await file.arrayBuffer(); const b = new Uint8Array(buf); if (b[0] === 0x50 && b[1] === 0x4b) return readXlsx(buf); if (b[0] === 0xd0 && b[1] === 0xcf) throw new Error('هذا ملف Excel قديم (xls). افتحه في Excel واحفظه بصيغة xlsx ثم أعد المحاولة');
  if (b[0] === 0x25 && b[1] === 0x50) throw new Error('ملفات PDF لا تُستورد مباشرة. أرسلها إلى Claude ليستخرج بياناتها في ملف Excel جاهز');
  let text = td.decode(buf); if (text.includes('\uFFFD')) text = new TextDecoder('windows-1256').decode(buf); return readCsv(text);
}

// ---------- writing ----------
const CRC = Uint32Array.from({ length: 256 }, (_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (d) => { let c = 0xffffffff; for (const x of d) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(files) {
  const parts = [], dir = []; let off = 0;
  for (const [name, text] of files) {
    const n = te.encode(name), d = te.encode(text), h = new DataView(new ArrayBuffer(30)), c = new DataView(new ArrayBuffer(46)), k = crc(d);
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint16(12, 0x5a21, true); h.setUint32(14, k, true); h.setUint32(18, d.length, true); h.setUint32(22, d.length, true); h.setUint16(26, n.length, true);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x800, true); c.setUint16(14, 0x5a21, true); c.setUint32(16, k, true); c.setUint32(20, d.length, true); c.setUint32(24, d.length, true); c.setUint16(28, n.length, true); c.setUint32(42, off, true);
    parts.push(h.buffer, n, d); dir.push(c.buffer, n); off += 30 + n.length + d.length;
  }
  const size = dir.reduce((a, x) => a + x.byteLength, 0), e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true); return new Blob([...parts, ...dir, e.buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
const X = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const colName = (i) => { let s = ''; for (i++; i; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s; return s; };
/** sheets: [{name, head: [], rows: [[]]}]. Numbers stay numbers; text is never read as a formula. */
export function writeXlsx(sheets) {
  const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', top = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'; const used = new Set();
  const names = sheets.map((s, i) => { let n = s.name.replace(/[\\/?*[\]:]/g, ' ').slice(0, 28) || `ورقة ${i + 1}`; while (used.has(n)) n += '_'; used.add(n); return n; });
  const cell = (v, r, c, st) => { const ref = `${colName(c)}${r}`; if (v === null || v === undefined || v === '') return ''; return typeof v === 'number' && Number.isFinite(v) ? `<c r="${ref}" s="${Number.isInteger(v) ? 0 : 2}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr" s="${st}"><is><t xml:space="preserve">${X(v)}</t></is></c>`; };
  const sheetXml = (s) => { const all = [s.head, ...s.rows]; const w = s.head.map((_, i) => Math.min(48, Math.max(11, ...all.slice(0, 200).map((r) => String(r[i] ?? '').length + 3)))); return `${top}<worksheet xmlns="${NS}"><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${w.map((x, i) => `<col min="${i + 1}" max="${i + 1}" width="${x}" customWidth="1"/>`).join('')}</cols><sheetData>${all.map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(v, i + 1, c, i ? 0 : 1)).join('')}</row>`).join('')}</sheetData></worksheet>`; };
  return zip([
    ['[Content_Types].xml', `${top}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${top}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${top}<workbook xmlns="${NS}" xmlns:r="${R}"><sheets>${names.map((n, i) => `<sheet name="${X(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${top}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${R}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rIdS" Type="${R}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${top}<styleSheet xmlns="${NS}"><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF17171A"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="3"><xf xfId="0"/><xf fontId="1" fillId="2" applyFont="1" applyFill="1" xfId="0"/><xf numFmtId="4" applyNumberFormat="1" xfId="0"/></cellXfs></styleSheet>`],
    ...sheets.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s)]),
  ]);
}
