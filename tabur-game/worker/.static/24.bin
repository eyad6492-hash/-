// Fills in who runs the game, as set by the management in its settings
try { const r = await fetch('api/config'), { contact: c } = await r.json(); if (c?.name) document.getElementById('who').textContent = [c.name, c.email, c.phone].filter(Boolean).join(' – '); } catch { /* the page keeps its plain text */ }
