export const $ = id => document.getElementById(id);
export const num = n => Math.round(n || 0).toLocaleString('en-US');
export const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter(k => k !== null && k !== undefined)); return e; };
export const date = (t, time) => new Intl.DateTimeFormat('ar-SA-u-ca-gregory-nu-latn', { timeZone: 'Asia/Riyadh', dateStyle: 'medium', ...(time && { timeStyle: 'short' }) }).format(t);
export async function copy(text) { try { await navigator.clipboard.writeText(text); return true; } catch { return false; } }

// A city box you can type in: shows the matches underneath, accepts only a real one
import { CITIES, plain } from './forms.js';
export function cityBox(input, { any, onpick } = {}) {
  const list = el('div', 'options'); list.id = input.id + 'List'; list.setAttribute('role', 'listbox'); list.hidden = true; input.closest('.combo').append(list);
  Object.assign(input, { autocomplete: 'off' }); input.setAttribute('role', 'combobox'); input.setAttribute('aria-controls', list.id); input.setAttribute('aria-expanded', 'false'); input.setAttribute('aria-autocomplete', 'list');
  let at = -1, value = '';
  const all = any ? [any, ...CITIES] : CITIES, close = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); at = -1; };
  const set = v => { value = v === any ? '' : v; input.value = v || (any ?? ''); close(); };
  const mark = i => { const o = [...list.children]; if (!o.length || o[0].className === 'none') return; at = (i + o.length) % o.length; o.forEach((x, k) => x.setAttribute('aria-selected', k === at)); o[at].scrollIntoView({ block: 'nearest' }); input.setAttribute('aria-activedescendant', o[at].id); };
  const show = q => {
    const p = plain(q), hit = all.filter(c => !p || plain(c).includes(p)).sort((a, b) => p ? plain(b).startsWith(p) - plain(a).startsWith(p) : 0);
    list.replaceChildren(...(hit.length ? hit.map((c, i) => { const o = el('div', '', c); o.id = `${list.id}-${i}`; o.setAttribute('role', 'option'); return o; }) : [el('div', 'none', 'ما لقينا هذه المدينة')])); list.hidden = false; list.scrollTop = 0; input.setAttribute('aria-expanded', 'true'); at = -1;
  };
  const pick = c => { set(c); onpick?.(value); };
  input.addEventListener('focus', () => { input.select(); show(''); });
  input.addEventListener('input', () => { value = ''; show(input.value); });
  input.addEventListener('keydown', e => { if (e.key === 'ArrowDown') { e.preventDefault(); if (list.hidden) show(input.value); mark(at + 1); } else if (e.key === 'ArrowUp') { e.preventDefault(); mark(at - 1); } else if (e.key === 'Enter' && !list.hidden) { e.preventDefault(); const o = list.children[Math.max(0, at)]; if (o.className !== 'none') pick(o.textContent); } else if (e.key === 'Escape' && !list.hidden) { e.preventDefault(); e.stopPropagation(); close(); } });
  input.addEventListener('blur', () => { const c = all.find(x => plain(x) === plain(input.value)); if (c && c !== any && !value) pick(c); else if (!value) input.value = any ?? ''; close(); });
  list.addEventListener('pointerdown', e => e.preventDefault());       // keeps the box focused while scrolling the list
  list.addEventListener('click', e => { const o = e.target.closest('[role=option]'); if (o) { pick(o.textContent); input.blur(); } });
  return { get value() { return value; }, set };
}
