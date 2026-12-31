// Fills in who runs the game, as set by the management in its settings
try { const r = await fetch('api/config'), { contact: c } = await r.json(); const who = document.getElementById('who'); if (c?.name && who) who.textContent = [c.name, c.email, c.phone].filter(Boolean).join(' – '); } catch { /* the page keeps its plain text */ }
