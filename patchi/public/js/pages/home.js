import { can } from '../app.js';
export async function render(el, ctx) { const m = await import(can('dashboard.view') ? './dashboard.js' : './my-day.js'); return m.render(el, ctx); }
