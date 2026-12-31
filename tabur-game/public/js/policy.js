// The privacy policy as plain text that the management can write: a line that starts with # is a heading,
// one that starts with - is a point, any other line is a paragraph. Used by the page and by the dashboard.
export const WHO = '{جهة التواصل}';   // stands for the contact details kept in the settings
export function parse(text) {
  const out = [];
  for (const raw of String(text).split('\n')) {
    const line = raw.trim(), last = out.at(-1);
    if (!line) { if (last) last.end = true; }
    else if (/^#+/.test(line)) { const t = line.replace(/^#+\s*/, ''); if (t) out.push({ kind: 'h2', text: t }); }
    else if (/^[-•*]\s*\S/.test(line)) { const t = line.replace(/^[-•*]\s*/, ''); last?.kind === 'ul' && !last.end ? last.items.push(t) : out.push({ kind: 'ul', items: [t] }); }
    else out.push({ kind: line === WHO ? 'who' : 'p', text: line });
  }
  return out;
}
