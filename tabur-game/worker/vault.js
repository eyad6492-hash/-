// Password hashing with Argon2id, in its own object: the work needs more processor time than an ordinary request gets.
import { DurableObject } from 'cloudflare:workers';
import setup from 'argon2id/lib/setup.js';
import wasm from 'argon2id/dist/simd.wasm';
const enc = new TextEncoder(), hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join(''), bytes = h => Uint8Array.from(h.match(/../g), x => parseInt(x, 16));
const M = 19456, T = 2;                       // 19 MiB, two passes: the OWASP minimum for Argon2id
let ready; const load = async i => ({ instance: await WebAssembly.instantiate(wasm, i) });
async function argon(env, pass, salt, m, t) {
  if (!env.APP_SECRET || env.APP_SECRET.length < 32) throw new Error('APP_SECRET is missing or shorter than 32 characters');
  const run = await (ready ??= setup(load, load));
  return hex(run({ password: enc.encode(pass.normalize('NFC')), salt: bytes(salt), secret: enc.encode(env.APP_SECRET), parallelism: 1, passes: t, memorySize: m, tagLength: 32 }));
}
// The form used before Argon2id, kept only so that existing administrators can sign in once more
async function pbkdf2(env, pass, salt, n) {
  const h = await crypto.subtle.importKey('raw', enc.encode(env.APP_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), keyed = hex(await crypto.subtle.sign('HMAC', h, enc.encode('password:' + pass)));
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: n }, await crypto.subtle.importKey('raw', enc.encode(keyed), 'PBKDF2', false, ['deriveBits']), 256));
}
const same = (a, b) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };

export class Vault extends DurableObject {
  async hash(pass) { const salt = hex(crypto.getRandomValues(new Uint8Array(16))); return `argon2id$${M}$${T}$${salt}$${await argon(this.env, pass, salt, M, T)}`; }
  async check(pass, stored) {
    const p = String(stored || '').split('$');
    if (p[0] === 'argon2id') return same(await argon(this.env, pass, p[3], +p[1], +p[2]), p[4]);
    if (p[0] === 'pbkdf2') return same(await pbkdf2(this.env, pass, p[2], +p[1]), p[3]);
    await argon(this.env, pass, '0'.repeat(32), M, T); return false;      // no account or no password: the same work, always refused
  }
}
