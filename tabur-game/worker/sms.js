// Real text messages through Taqnyat (taqnyat.sa). Off until SMS_TOKEN and SMS_SENDER are set as secrets.
import { fail } from './lib.js';
export const sendCode = (env, phone, code) => sendText(env, phone, `رمز التحقق في لعبة طابور: ${code}\nلا تعطيه لأحد.`);
export async function sendText(env, phone, text) {
  const r = await fetch(env.SMS_URL || 'https://api.taqnyat.sa/v1/messages', {
    method: 'POST', signal: AbortSignal.timeout(10000), headers: { authorization: 'Bearer ' + env.SMS_TOKEN, 'content-type': 'application/json' },
    body: JSON.stringify({ recipients: [phone.slice(1)], sender: env.SMS_SENDER, body: text }),
  }).catch(() => null);
  if (!r?.ok) { console.error('sms failed', r?.status); fail(502, 'sms', 'ما قدرنا نرسل الرسالة، جرّب بعد شوي'); }
}
