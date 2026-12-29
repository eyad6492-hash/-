// Real text messages through Taqnyat (taqnyat.sa). Off until SMS_TOKEN and SMS_SENDER are set as secrets.
import { fail } from './lib.js';
export async function sendCode(env, phone, code) {
  const r = await fetch(env.SMS_URL || 'https://api.taqnyat.sa/v1/messages', {
    method: 'POST', signal: AbortSignal.timeout(10000), headers: { authorization: 'Bearer ' + env.SMS_TOKEN, 'content-type': 'application/json' },
    body: JSON.stringify({ recipients: [phone.slice(1)], sender: env.SMS_SENDER, body: `رمز التحقق في لعبة طابور: ${code}\nلا تعطيه لأحد.` }),
  }).catch(() => null);
  if (!r?.ok) { console.error('sms failed', r?.status); fail(502, 'sms', 'ما قدرنا نرسل الرمز، جرّب بعد شوي'); }
}
