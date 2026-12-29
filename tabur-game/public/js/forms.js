// Shared by the pages and the server: phone numbers, cities, names.
export const CITIES = ('الرياض،جدة،مكة المكرمة،المدينة المنورة،الدمام،الخبر،الظهران،الأحساء،الهفوف،المبرز،القطيف،الجبيل،الطائف،تبوك،بريدة،عنيزة،حائل،أبها،خميس مشيط،جازان،نجران،الباحة،سكاكا،عرعر،ينبع،'
  + 'الخرج،الدرعية،المجمعة،الزلفي،شقراء،الدوادمي،وادي الدواسر،الأفلاج،عفيف،القويعية،حوطة بني تميم،الحريق،المزاحمية،رماح،ثادق،حريملاء،ضرما،مرات،الغاط،السليل،الدلم،'
  + 'رابغ،خليص،الليث،القنفذة،الجموم،الكامل،بحرة،رنية،تربة،الخرمة،المويه،ميسان،أضم،العرضيات،ثول،العلا،بدر،خيبر،المهد،الحناكية،العيص،وادي الفرع،'
  + 'رأس تنورة،صفوى،سيهات،تاروت،بقيق،الخفجي،النعيرية،حفر الباطن،قرية العليا،العديد،الرس،المذنب،البكيرية،البدائع،رياض الخبراء،عيون الجواء،الأسياح،النبهانية،الشماسية،عقلة الصقور،ضرية،'
  + 'بيشة،محايل عسير،النماص،ظهران الجنوب،سراة عبيدة،أحد رفيدة،رجال ألمع،تثليث،بلقرن،المجاردة،تنومة،طريب،البرك،بارق،الحرجة،صبيا،أبو عريش،صامطة،بيش،الدرب،العارضة،ضمد،أحد المسارحة،فرسان،الريث،العيدابي،فيفا،الداير،الطوال،'
  + 'شرورة،حبونا،بدر الجنوب،يدمة،ثار،خباش،بلجرشي،المندق،المخواة،قلوة،العقيق،القرى،غامد الزناد،الحجرة،الوجه،ضباء،أملج،حقل،تيماء،البدع،نيوم،دومة الجندل،القريات،طبرجل،رفحاء،طريف،العويقيلة،بقعاء،الغزالة،الشنان،الحائط،السليمي،موقق،الشملي،سميراء').split('،');
const digits = s => String(s ?? '').replace(/[٠-٩]/g, d => d.charCodeAt(0) - 1632).replace(/[۰-۹]/g, d => d.charCodeAt(0) - 1776);
export function phone(v) {
  const m = digits(v).replace(/[\s().\-\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').match(/^(?:(?:\+|00)?966)?0?(5\d{8})$/);
  return m ? '+966' + m[1] : null;
}
export const localPhone = p => p ? '0' + p.slice(4) : '';
export const plain = s => digits(s).toLowerCase().replace(/[\u064b-\u0652ـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim();
export const city = v => CITIES.includes(v) ? v : null;
export function text(v, min, max) {
  const s = String(v ?? '').normalize('NFKC').replace(/[\p{C}\p{Zl}\p{Zp}<>]/gu, '').replace(/\s+/g, ' ').trim(), n = [...s].length;
  return n >= min && n <= max ? s : null;
}
export const fullName = v => { const s = text(v, 5, 60); return s && /^[\p{L}\p{M}'’. -]+$/u.test(s) && s.includes(' ') ? s : null; };
// Says what is wrong with a new password, or nothing
export function passwordProblem(p, ph) {
  const s = String(p ?? ''), n = [...s].length, d = digits(s).replace(/\D/g, '');
  if (n < 8) return 'كلمة المرور لازم تكون 8 أحرف أو أكثر'; if (n > 128) return 'كلمة المرور طويلة جداً';
  if (new Set(s).size < 3 || /^(0?123456789?0?|87654321|password\d*|qwerty\w*|abc12345|a1234567)$/i.test(digits(s)) || (ph && d.length >= 8 && ph.endsWith(d.slice(-9)))) return 'كلمة المرور سهلة التخمين، اختر غيرها'; return null;
}
