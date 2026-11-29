// Invoice photo reading. Runs on the server only: the API key is a Worker secret (ANTHROPIC_API_KEY)
// and never reaches the browser. The model's answer is a *suggestion*: the barber always confirms the
// amount before anything is saved, and the server never uses an amount the barber did not send.
import Anthropic from '@anthropic-ai/sdk';

const MODEL = 'claude-opus-5-5';

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['is_receipt', 'total', 'total_confidence', 'currency', 'receipt_date', 'receipt_time', 'receipt_number', 'merchant', 'items', 'amounts_seen', 'notes'],
  properties: {
    is_receipt: { type: 'boolean', description: 'true if the image is a receipt / invoice / bill' },
    total: { type: ['number', 'null'], description: 'Grand total actually paid (after discount/VAT). null if not clearly visible.' },
    total_confidence: { type: 'string', enum: ['high', 'medium', 'low'], description: 'high only when the grand total is printed clearly and unambiguously' },
    currency: { type: ['string', 'null'] },
    receipt_date: { type: ['string', 'null'], description: 'YYYY-MM-DD (Gregorian) if printed' },
    receipt_time: { type: ['string', 'null'], description: 'HH:MM 24h if printed' },
    receipt_number: { type: ['string', 'null'], description: 'invoice / receipt / order number if printed' },
    merchant: { type: ['string', 'null'] },
    items: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['name', 'quantity', 'amount'],
        properties: { name: { type: 'string' }, quantity: { type: ['number', 'null'] }, amount: { type: ['number', 'null'] } },
      },
    },
    amounts_seen: { type: 'array', items: { type: 'number' }, description: 'every money amount printed on the receipt' },
    notes: { type: ['string', 'null'], description: 'anything unclear (blurry, cut off, handwritten…)' },
  },
};

const PROMPT = `This is a photo taken by a barber in a Saudi barbershop (Mr. Vibe Salon) of a customer's receipt / invoice (Arabic and/or English, Arabic-Indic or Latin digits).
Extract the data exactly as printed. Rules:
- total = the final amount paid (look for الإجمالي / المجموع / الصافي / المطلوب / Total / Grand total / Net). Use null if you cannot read it with certainty — never guess.
- total_confidence = "high" only if the total is printed clearly and there is no doubt which number it is.
- Convert Arabic-Indic digits to Latin numbers. Dates as YYYY-MM-DD (convert Hijri only if clearly Gregorian is not printed; otherwise null).
- items = the services/products lines with their quantity and line amount if printed.
- If the image is not a receipt, set is_receipt=false and leave the other fields null/empty.`;

/** Arabic-Indic / Persian digits → Latin. */
const latin = (s) => String(s ?? '').replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
const num = (v) => { const n = typeof v === 'number' ? v : Number(latin(v).replace(/[^\d.]/g, '')); return Number.isFinite(n) && n > 0 && n < 100000 ? Math.round(n * 100) / 100 : null; };
const str = (v, max = 120) => (v === null || v === undefined || v === '' ? null : latin(v).trim().slice(0, max) || null);

/** Sanitises whatever the provider returned into the fields we store. */
export function normalise(raw) {
  const date = str(raw?.receipt_date, 10), time = str(raw?.receipt_time, 5);
  return {
    is_receipt: raw?.is_receipt !== false,
    total: num(raw?.total),
    total_confidence: ['high', 'medium', 'low'].includes(raw?.total_confidence) ? raw.total_confidence : 'low',
    currency: str(raw?.currency, 10),
    receipt_date: date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null,
    receipt_time: time && /^\d{2}:\d{2}$/.test(time) ? time : null,
    receipt_number: str(raw?.receipt_number, 40),
    merchant: str(raw?.merchant, 80),
    items: (Array.isArray(raw?.items) ? raw.items : []).slice(0, 30).map((i) => ({ name: str(i?.name, 80) || '—', quantity: num(i?.quantity), amount: num(i?.amount) })),
    amounts_seen: (Array.isArray(raw?.amounts_seen) ? raw.amounts_seen : []).map(num).filter((x) => x !== null).slice(0, 40),
    notes: str(raw?.notes, 300),
  };
}

export const ocrProvider = (env) => (env.ANTHROPIC_API_KEY ? 'anthropic' : env.TEST_MODE === '1' ? 'fake' : 'none');

/** Reads one receipt image. Returns {status, provider, model, data?, raw?, error?, duration_ms}. Never throws. */
export async function readReceipt(env, bytes, mime) {
  const provider = ocrProvider(env);
  const t0 = Date.now();
  if (provider === 'none') return { status: 'unavailable', provider, model: null, duration_ms: 0 };
  if (provider === 'fake') {
    // Test-only provider: reads "TOTAL=85.5;NO=A12;DATE=2026-12-01;TIME=14:05" markers embedded in test images,
    // or OCR_FAKE_TOTAL for browser tests (whose images are re-encoded by the page).
    let text = ''; for (const c of bytes.subarray(0, Math.min(bytes.length, 4096))) text += String.fromCharCode(c);
    const g = (k) => (text.match(new RegExp(`${k}=([^;\\s\\x00]+)`)) || [])[1] || null;
    const total = g('TOTAL') || env.OCR_FAKE_TOTAL || null;
    if (!total) return { status: 'unreadable', provider, model: 'fake', data: normalise({ is_receipt: true, total: null, total_confidence: 'low' }), raw: { text: 'no total' }, duration_ms: 1 };
    const raw = { is_receipt: true, total: Number(total), total_confidence: g('CONF') || 'high', currency: 'SAR', receipt_date: g('DATE'), receipt_time: g('TIME'), receipt_number: g('NO'), merchant: 'Mr. Vibe', items: [{ name: 'قص شعر', quantity: 1, amount: Number(total) }], amounts_seen: [Number(total)], notes: null };
    return { status: 'ok', provider, model: 'fake', data: normalise(raw), raw, duration_ms: 1 };
  }
  try {
    const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 45_000 });
    let b64 = ''; for (let i = 0; i < bytes.length; i += 0x8000) b64 += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const response = await client.beta.messages.create({
      model: MODEL,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{
        role: 'user',
        content: [
          { type: 'image', source: { type: 'base64', media_type: mime, data: btoa(b64) } },
          { type: 'text', text: PROMPT },
        ],
      }],
    });
    if (response.stop_reason === 'refusal') return { status: 'failed', provider, model: response.model, error: 'refused', duration_ms: Date.now() - t0 };
    const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    let raw;
    try { raw = JSON.parse(text); } catch { return { status: 'failed', provider, model: response.model, error: 'invalid JSON', raw: { text: text.slice(0, 2000) }, duration_ms: Date.now() - t0 }; }
    const data = normalise(raw);
    return { status: data.is_receipt && data.total !== null ? 'ok' : 'unreadable', provider, model: response.model, data, raw, duration_ms: Date.now() - t0 };
  } catch (e) {
    const status = e instanceof Anthropic.APIError ? e.status : null;
    return { status: 'failed', provider, model: MODEL, error: status ? `API ${status}` : String(e?.message || e).slice(0, 200), duration_ms: Date.now() - t0 };
  }
}

/**
 * Live self-test: reads a bundled sample receipt (TOTAL 85.00) with the real provider and stores the result
 * in salon_settings.ocr_health. Runs at most once a day from the cron, or on demand from Settings.
 */
export async function ocrSelfTest(env, sampleBytes, { force = false } = {}) {
  if (ocrProvider(env) !== 'anthropic') return null;
  const prev = await env.DB.prepare("SELECT value FROM salon_settings WHERE key = 'ocr_health'").first();
  if (!force && prev) { try { if (Date.now() - Date.parse(JSON.parse(prev.value).at) < 23 * 3600e3) return null; } catch { /* run */ } }
  const r = await readReceipt(env, sampleBytes, 'image/png');
  const res = { ok: r.status === 'ok' && r.data?.total === 85, at: new Date().toISOString(), model: r.model, status: r.status, total: r.data?.total ?? null, receipt_number: r.data?.receipt_number ?? null, error: r.error || null, duration_ms: r.duration_ms };
  await env.DB.prepare("INSERT INTO salon_settings (key, value, updated_at) VALUES ('ocr_health', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(JSON.stringify(res), res.at).run();
  return res;
}
