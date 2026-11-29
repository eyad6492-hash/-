// Goal-based reviews: metric templates per advertising goal, safe auto-calculations and a data-only analysis.
// Nothing here invents numbers: a value is shown only if it was entered or can be computed from entered values.

export const GOALS = {
  views: 'مشاهدات',
  clicks: 'نقرات',
  traffic: 'زيارات الموقع',
  whatsapp: 'رسائل واتساب',
  messages: 'محادثات',
  sales: 'مبيعات',
  conversions: 'تحويلات',
  app_installs: 'تحميل تطبيق',
  awareness: 'زيادة الوعي',
  leads: 'عملاء محتملون',
  engagement: 'تفاعل',
  other: 'هدف مخصص',
};
export const GOAL_KEYS = Object.keys(GOALS);
/** Report types = one per goal + a full detailed report. */
export const REPORT_TYPES = { ...Object.fromEntries(GOAL_KEYS.map((k) => [k, k === 'other' ? 'تقرير مخصص' : `تقرير ${GOALS[k]}`])), full: 'تقرير مفصل كامل' };
export const goalLabel = (g, custom) => (g === 'other' && custom ? custom : GOALS[g] || '—');
export const UNITS = { num: 'عدد', sar: 'ر.س', pct: '%', x: 'x' };

const div = (a, b) => (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b) || b === 0 ? null : a / b);
// f(v) → computed value or null; `needs` lists the inputs it depends on (for the hint)
const C = (needs, f) => ({ needs, f });
const mul = (x, k) => (x == null ? null : x * k);

export const TEMPLATES = {
  views: [
    ['video_views', 'عدد المشاهدات', 'num'], ['spend', 'الإنفاق', 'sar'],
    ['cpv', 'تكلفة المشاهدة', 'sar', C(['spend', 'video_views'], (v) => div(v.spend, v.video_views))],
    ['completion_rate', 'نسبة إكمال الفيديو', 'pct'], ['clicks', 'عدد النقرات', 'num'], ['impressions', 'مرات الظهور', 'num'],
    ['ctr', 'نسبة النقر CTR', 'pct', C(['clicks', 'impressions'], (v) => mul(div(v.clicks, v.impressions), 100))],
    ['reach', 'الوصول', 'num'], ['cpm', 'CPM (تكلفة الألف ظهور)', 'sar', C(['spend', 'impressions'], (v) => mul(div(v.spend, v.impressions), 1000))],
    ['view_rate', 'معدل المشاهدة', 'pct', C(['video_views', 'impressions'], (v) => mul(div(v.video_views, v.impressions), 100))],
    ['budget', 'الميزانية', 'sar'], ['videos', 'عدد الفيديوهات الإعلانية', 'num'],
  ],
  clicks: [
    ['clicks', 'عدد النقرات', 'num'], ['spend', 'الإنفاق', 'sar'], ['cpc', 'تكلفة النقرة CPC', 'sar', C(['spend', 'clicks'], (v) => div(v.spend, v.clicks))],
    ['impressions', 'مرات الظهور / المشاهدات', 'num'], ['ctr', 'نسبة النقر CTR', 'pct', C(['clicks', 'impressions'], (v) => mul(div(v.clicks, v.impressions), 100))],
    ['visits', 'عدد الزيارات', 'num'],
  ],
  traffic: [
    ['visits', 'زيارات الموقع', 'num'], ['clicks', 'عدد النقرات', 'num'], ['spend', 'الإنفاق', 'sar'],
    ['cost_per_visit', 'تكلفة الزيارة', 'sar', C(['spend', 'visits'], (v) => div(v.spend, v.visits))],
    ['cpc', 'تكلفة النقرة CPC', 'sar', C(['spend', 'clicks'], (v) => div(v.spend, v.clicks))],
    ['impressions', 'مرات الظهور', 'num'], ['ctr', 'نسبة النقر CTR', 'pct', C(['clicks', 'impressions'], (v) => mul(div(v.clicks, v.impressions), 100))],
  ],
  whatsapp: [
    ['wa_clicks', 'النقرات على رابط واتساب', 'num'], ['conversations', 'محادثات واتساب', 'num'], ['spend', 'الإنفاق', 'sar'],
    ['cost_per_conversation', 'تكلفة المحادثة', 'sar', C(['spend', 'conversations'], (v) => div(v.spend, v.conversations))],
    ['leads', 'العملاء المحتملون', 'num'], ['messages', 'عدد الرسائل', 'num'],
    ['cost_per_message', 'تكلفة الرسالة', 'sar', C(['spend', 'messages'], (v) => div(v.spend, v.messages))],
    ['interested', 'عدد العملاء المهتمين', 'num'], ['chat_sales', 'محادثات تحولت إلى مبيعات', 'num'],
    ['chat_cvr', 'نسبة التحويل من المحادثات إلى مبيعات', 'pct', C(['chat_sales', 'conversations|messages'], (v) => mul(div(v.chat_sales, v.conversations ?? v.messages), 100))],
    ['budget', 'الميزانية', 'sar'],
  ],
  messages: [
    ['conversations', 'عدد المحادثات', 'num'], ['spend', 'الإنفاق', 'sar'],
    ['cost_per_conversation', 'تكلفة المحادثة', 'sar', C(['spend', 'conversations'], (v) => div(v.spend, v.conversations))],
    ['leads', 'العملاء المحتملون', 'num'], ['clicks', 'عدد النقرات', 'num'],
  ],
  sales: [
    ['orders', 'عدد الطلبات / المبيعات', 'num'], ['sales', 'قيمة المبيعات', 'sar'], ['spend', 'الإنفاق', 'sar'],
    ['cpa', 'تكلفة الطلب CPA', 'sar', C(['spend', 'orders'], (v) => div(v.spend, v.orders))],
    ['roas', 'ROAS', 'x', C(['sales', 'spend'], (v) => div(v.sales, v.spend))],
    ['cvr', 'معدل التحويل', 'pct', C(['orders', 'clicks'], (v) => mul(div(v.orders, v.clicks), 100))],
    ['clicks', 'عدد النقرات', 'num'], ['impressions', 'مرات الظهور', 'num'],
    ['ctr', 'CTR', 'pct', C(['clicks', 'impressions'], (v) => mul(div(v.clicks, v.impressions), 100))],
    ['cpc', 'CPC', 'sar', C(['spend', 'clicks'], (v) => div(v.spend, v.clicks))],
    ['aov', 'متوسط قيمة الطلب', 'sar', C(['sales', 'orders'], (v) => div(v.sales, v.orders))],
    ['budget', 'الميزانية', 'sar'],
  ],
  conversions: [
    ['conversions', 'عدد التحويلات', 'num'], ['spend', 'الإنفاق', 'sar'],
    ['cost_per_conversion', 'تكلفة التحويل', 'sar', C(['spend', 'conversions'], (v) => div(v.spend, v.conversions))],
    ['clicks', 'عدد النقرات', 'num'], ['conv_rate', 'معدل التحويل', 'pct', C(['conversions', 'clicks'], (v) => mul(div(v.conversions, v.clicks), 100))],
  ],
  app_installs: [
    ['installs', 'عدد التحميلات', 'num'], ['spend', 'الإنفاق', 'sar'],
    ['cpi', 'تكلفة التحميل', 'sar', C(['spend', 'installs'], (v) => div(v.spend, v.installs))], ['clicks', 'عدد النقرات', 'num'],
  ],
  awareness: [
    ['reach', 'الوصول', 'num'], ['impressions', 'مرات الظهور', 'num'],
    ['frequency', 'معدل التكرار', 'num', C(['impressions', 'reach'], (v) => div(v.impressions, v.reach))],
    ['cpm', 'CPM (تكلفة الألف ظهور)', 'sar', C(['spend', 'impressions'], (v) => mul(div(v.spend, v.impressions), 1000))],
    ['spend', 'الإنفاق', 'sar'], ['video_views', 'عدد المشاهدات', 'num'],
  ],
  leads: [
    ['leads', 'عدد العملاء المحتملين', 'num'],
    ['cpl', 'تكلفة العميل المحتمل CPL', 'sar', C(['spend', 'leads'], (v) => div(v.spend, v.leads))],
    ['contacted', 'تم التواصل معهم', 'num'], ['qualified', 'العملاء المؤهلون', 'num'], ['won', 'تحولوا إلى عملاء فعليين', 'num'],
    ['spend', 'المبلغ المصروف', 'sar'], ['budget', 'الميزانية', 'sar'],
  ],
  engagement: [
    ['engagements', 'عدد التفاعلات', 'num'],
    ['cpe', 'تكلفة التفاعل', 'sar', C(['spend', 'engagements'], (v) => div(v.spend, v.engagements))],
    ['impressions', 'مرات الظهور', 'num'],
    ['engagement_rate', 'معدل التفاعل', 'pct', C(['engagements', 'impressions'], (v) => mul(div(v.engagements, v.impressions), 100))],
    ['likes', 'الإعجابات', 'num'], ['comments', 'التعليقات', 'num'], ['shares', 'المشاركات', 'num'], ['saves', 'الحفظ', 'num'],
    ['spend', 'المبلغ المصروف', 'sar'], ['budget', 'الميزانية', 'sar'],
  ],
  other: [['spend', 'الإنفاق', 'sar'], ['budget', 'الميزانية', 'sar']],
};
// Full detailed report: every metric, once, in a readable order.
const FULL_ORDER = ['spend', 'impressions', 'reach', 'frequency', 'video_views', 'completion_rate', 'cpm', 'cpv', 'clicks', 'ctr', 'cpc', 'visits', 'cost_per_visit', 'wa_clicks', 'conversations', 'cost_per_conversation', 'messages', 'cost_per_message', 'leads', 'cpl', 'conversions', 'cost_per_conversion', 'conv_rate', 'orders', 'sales', 'cpa', 'roas', 'aov', 'cvr', 'installs', 'cpi', 'engagements', 'cpe', 'engagement_rate', 'budget'];
{
  const all = new Map(Object.values(TEMPLATES).flat().map((m) => [m[0], m]));
  TEMPLATES.full = FULL_ORDER.filter((k) => all.has(k)).map((k) => all.get(k));
}
/** Suggested main KPI per goal (metric key). */
export const DEFAULT_KPI = { views: 'video_views', clicks: 'clicks', traffic: 'visits', whatsapp: 'conversations', messages: 'conversations', sales: 'orders', conversions: 'conversions', app_installs: 'installs', awareness: 'reach', leads: 'leads', engagement: 'engagements' };
/** Metric choices for the KPI picker of a goal: [{key,label}] */
export const kpiChoices = (g) => (TEMPLATES[g] || []).filter((m) => !m[3] || true).map(([key, label]) => ({ key, label }));
export function kpiLabel(goal, kpi) {
  if (!kpi) return null;
  const m = Object.values(TEMPLATES).flat().find((x) => x[0] === kpi);
  return m ? m[1] : kpi;
}

/** Fresh metric list for a goal: [{key,label,unit,value:null,calc?}] */
export function templateFor(goal) {
  return (TEMPLATES[goal] || TEMPLATES.other).map(([key, label, unit, calc]) => ({ key, label, unit, value: null, ...(calc ? { calc: true } : {}) }));
}
const CALC = Object.fromEntries(Object.values(TEMPLATES).flat().filter((m) => m[3]).map((m) => [m[0], m[3]]));
export const calcNeeds = (key) => CALC[key]?.needs || null;

/**
 * Resolves values: entered numbers win; calculated metrics fill in only when their inputs exist.
 * Returns the same list with `value` and `auto` (true when calculated).
 */
export function resolveMetrics(list) {
  const v = {};
  for (const m of list) if (m.value !== null && m.value !== '' && Number.isFinite(Number(m.value)) && !m.auto) v[m.key] = Number(m.value);
  return list.map((m) => {
    const entered = m.value !== null && m.value !== '' && !m.auto && Number.isFinite(Number(m.value));
    if (entered) return { ...m, value: Number(m.value), auto: false };
    const c = CALC[m.key];
    if (c && m.calc !== false) { const r = c.f(v); if (r !== null && Number.isFinite(r)) return { ...m, value: Math.round(r * 100) / 100, auto: true }; }
    return { ...m, value: null, auto: false };
  });
}
/** Only metrics that have a value (what the report shows). */
export const usedMetrics = (list) => resolveMetrics(list).filter((m) => m.value !== null);

const nf = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
export function fmtMetric(m) {
  if (m.value === null || m.value === undefined) return '—';
  if (m.unit === 'pct') return `${nf.format(m.value)}%`;
  if (m.unit === 'x') return `${nf.format(m.value)}x`;
  if (m.unit === 'sar') return `${nf.format(m.value)} ر.س`;
  return nf.format(m.value);
}

/**
 * Data-only analysis. Each line is derived from an entered/computed value (or from a previous review of the
 * same client). If there is no basis for a section, it stays empty — nothing is invented.
 */
export function analyze(goal, list, previous = null) {
  const m = Object.fromEntries(resolveMetrics(list).filter((x) => x.value !== null).map((x) => [x.key, x]));
  const val = (k) => m[k]?.value ?? null;
  const f = (k) => fmtMetric(m[k]);
  const prevVals = previous ? Object.fromEntries(resolveMetrics(previous).filter((x) => x.value !== null).map((x) => [x.key, x.value])) : {};
  const out = { highlights: [], strengths: [], improvements: [], recommendations: [] };
  const change = (k, label, higherIsBetter = true) => {
    const a = val(k), b = prevVals[k];
    if (a == null || b == null || b === 0) return;
    const p = ((a - b) / Math.abs(b)) * 100;
    if (Math.abs(p) < 1) return;
    const line = `${label} ${p > 0 ? 'ارتفع' : 'انخفض'} ${Math.abs(p).toFixed(0)}% مقارنة بالمراجعة السابقة (${nf.format(b)} ← ${nf.format(a)}).`;
    ((p > 0) === higherIsBetter ? out.strengths : out.improvements).push(line);
  };
  if (val('spend') != null && val('budget') != null && val('budget') > 0) {
    const u = (val('spend') / val('budget')) * 100;
    out.highlights.push(`تم صرف ${f('spend')} من ميزانية ${f('budget')} (${u.toFixed(0)}%).`);
  } else if (val('spend') != null) out.highlights.push(`إجمالي المصروف خلال الفترة ${f('spend')}.`);

  if (goal === 'views') {
    if (val('video_views') != null) out.highlights.push(`حققت الحملة ${f('video_views')} مشاهدة${val('reach') != null ? ` ووصلت إلى ${f('reach')} شخص` : ''}.`);
    else if (val('impressions') != null) out.highlights.push(`حققت الحملة ${f('impressions')} ظهور.`);
    if (val('cpm') != null) out.highlights.push(`تكلفة الألف ظهور ${f('cpm')}.`);
    if (val('cpv') != null) out.highlights.push(`تكلفة المشاهدة ${f('cpv')}.`);
    if (val('view_rate') != null) out.highlights.push(`معدل المشاهدة ${f('view_rate')}.`);
    change('video_views', 'عدد المشاهدات'); change('reach', 'الوصول'); change('cpm', 'CPM', false); change('cpv', 'تكلفة المشاهدة', false);
    if (val('videos') != null && val('videos') <= 2) out.recommendations.push(`عدد الفيديوهات الإعلانية ${f('videos')} فقط — إضافة فيديوهات جديدة يتيح مقارنة الأداء بينها.`);
  }
  if (goal === 'whatsapp') {
    if (val('messages') != null) out.highlights.push(`وصلت ${f('messages')} رسالة واتساب${val('cost_per_message') != null ? ` بتكلفة ${f('cost_per_message')} للرسالة` : ''}.`);
    if (val('chat_sales') != null) out.highlights.push(`تحولت ${f('chat_sales')} محادثة إلى مبيعات${val('chat_cvr') != null ? ` (${f('chat_cvr')})` : ''}.`);
    if (val('interested') != null && val('messages') != null && val('messages') > 0) out.highlights.push(`العملاء المهتمون ${f('interested')} من ${f('messages')} رسالة (${((val('interested') / val('messages')) * 100).toFixed(0)}%).`);
    change('messages', 'عدد الرسائل'); change('cost_per_message', 'تكلفة الرسالة', false); change('chat_sales', 'المبيعات من المحادثات');
    if (val('messages') != null && val('chat_sales') == null) out.recommendations.push('تسجيل عدد المحادثات التي تحولت إلى مبيعات يساعد على قياس العائد الفعلي من الرسائل.');
  }
  if (goal === 'sales') {
    if (val('orders') != null) out.highlights.push(`تم تحقيق ${f('orders')} طلب${val('sales') != null ? ` بقيمة ${f('sales')}` : ''}.`);
    if (val('roas') != null) {
      out.highlights.push(`العائد على الإنفاق ROAS ${f('roas')}.`);
      if (val('roas') >= 3) out.strengths.push(`كل ريال مصروف أعاد ${nf.format(val('roas'))} ريال مبيعات.`);
      else if (val('roas') < 1) out.improvements.push(`المبيعات (${f('sales')}) أقل من المصروف (${f('spend')}).`);
    }
    if (val('cpa') != null) out.highlights.push(`تكلفة الطلب ${f('cpa')}.`);
    if (val('aov') != null && val('cpa') != null && val('cpa') > val('aov')) out.improvements.push(`تكلفة الطلب (${f('cpa')}) أعلى من متوسط قيمة الطلب (${f('aov')}).`);
    if (val('ctr') != null) out.highlights.push(`نسبة النقر CTR ${f('ctr')}${val('cpc') != null ? ` بتكلفة نقرة ${f('cpc')}` : ''}.`);
    if (val('cvr') != null) out.highlights.push(`معدل التحويل من النقرات إلى طلبات ${f('cvr')}.`);
    change('orders', 'عدد الطلبات'); change('sales', 'قيمة المبيعات'); change('roas', 'ROAS'); change('cpa', 'تكلفة الطلب', false); change('ctr', 'CTR');
    if (val('clicks') != null && val('orders') != null && val('cvr') != null && val('ctr') != null && val('cvr') < 1) out.recommendations.push('النقرات تصل لكن نسبة الطلبات منها منخفضة — مراجعة صفحة المنتج وتجربة الشراء.');
  }
  if (goal === 'leads') {
    if (val('leads') != null) out.highlights.push(`تم جمع ${f('leads')} عميل محتمل${val('cpl') != null ? ` بتكلفة ${f('cpl')} للعميل` : ''}.`);
    const funnel = [['contacted', 'تم التواصل مع'], ['qualified', 'المؤهلون'], ['won', 'تحول إلى عملاء فعليين']];
    for (const [k, l] of funnel) if (val(k) != null && val('leads')) out.highlights.push(`${l} ${f(k)} (${((val(k) / val('leads')) * 100).toFixed(0)}% من العملاء المحتملين).`);
    if (val('won') != null && val('spend') != null && val('won') > 0) out.highlights.push(`تكلفة العميل الفعلي ${nf.format(val('spend') / val('won'))} ر.س.`);
    if (val('contacted') != null && val('leads') != null && val('contacted') < val('leads')) out.recommendations.push(`لم يتم التواصل مع ${nf.format(val('leads') - val('contacted'))} عميل محتمل بعد — المتابعة السريعة ترفع فرص التحويل.`);
    change('leads', 'عدد العملاء المحتملين'); change('cpl', 'تكلفة العميل المحتمل', false); change('won', 'العملاء الفعليون');
  }
  if (goal === 'engagement') {
    if (val('engagements') != null) out.highlights.push(`حققت الحملة ${f('engagements')} تفاعل${val('cpe') != null ? ` بتكلفة ${f('cpe')} للتفاعل` : ''}.`);
    if (val('engagement_rate') != null) out.highlights.push(`معدل التفاعل ${f('engagement_rate')}.`);
    const parts = [['likes', 'إعجاب'], ['comments', 'تعليق'], ['shares', 'مشاركة'], ['saves', 'حفظ']].filter(([k]) => val(k) != null);
    if (parts.length) out.highlights.push(`التوزيع: ${parts.map(([k, l]) => `${f(k)} ${l}`).join('، ')}.`);
    const top = parts.sort((a, b) => val(b[0]) - val(a[0]))[0];
    if (top && parts.length > 1) out.strengths.push(`أكثر أشكال التفاعل: ${top[1]} (${f(top[0])}).`);
    change('engagements', 'عدد التفاعلات'); change('cpe', 'تكلفة التفاعل', false); change('engagement_rate', 'معدل التفاعل');
  }
  if (!['views', 'whatsapp', 'sales', 'leads', 'engagement'].includes(goal)) {
    // generic, still data-only: main results with their cost, plus previous-review changes
    const costOf = { clicks: 'cpc', visits: 'cost_per_visit', conversations: 'cost_per_conversation', conversions: 'cost_per_conversion', installs: 'cpi', reach: 'cpm', video_views: 'cpv', orders: 'cpa', leads: 'cpl', engagements: 'cpe' };
    for (const k of ['video_views', 'reach', 'impressions', 'clicks', 'visits', 'wa_clicks', 'conversations', 'leads', 'conversions', 'installs', 'orders']) {
      if (val(k) == null || (goal !== 'full' && !(TEMPLATES[goal] || []).some((x) => x[0] === k))) continue;
      out.highlights.push(`${m[k].label}: ${f(k)}${costOf[k] && val(costOf[k]) != null ? ` بتكلفة ${f(costOf[k])} لكل وحدة` : ''}.`);
      change(k, m[k].label); if (costOf[k]) change(costOf[k], m[costOf[k]]?.label || costOf[k], false);
    }
    if (val('sales') != null) out.highlights.push(`قيمة المبيعات ${f('sales')}${val('roas') != null ? ` (ROAS ${f('roas')})` : ''}.`);
    if (val('ctr') != null) out.highlights.push(`نسبة النقر CTR ${f('ctr')}.`);
    if (val('frequency') != null) out.highlights.push(`معدل تكرار ظهور الإعلان ${f('frequency')} مرة لكل شخص.`);
    if (val('completion_rate') != null) out.highlights.push(`نسبة إكمال الفيديو ${f('completion_rate')}.`);
  }
  for (const x of resolveMetrics(list).filter((y) => y.custom && y.value !== null)) out.highlights.push(`${x.label}: ${fmtMetric(x)}.`);
  return out;
}
export const analysisText = (a) => Object.fromEntries(Object.entries(a).map(([k, v]) => [k, (v || []).join('\n')]));
