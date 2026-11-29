# بيت الطيب — الموسوعة الرقمية العائلية

موقع شجرة عائلة آل الطيب: https://beit-altayeb.com

هذا الكود مُستعاد من النسخة المنشورة على Cloudflare (Worker باسم `beit-altayeb`، آخر نشر 2026-11-24) عبر الـ source map، فهو مطابق للمصدر الأصلي.

## البنية
```
src/worker.js        الخادم: API، الحسابات والصلاحيات، الشجرة، المحتوى، البريد
src/entry.js         غلاف النشر: يقدّم ملفات public/ من داخل الـ Worker
public/index.html    الواجهة كاملة (صفحة واحدة)
public/logo*.png     الشعار
migrations/          هيكل قاعدة البيانات D1 (بدون بيانات)
```

## الموارد على Cloudflare
- D1: `beit-altayeb` ← `env.DB`
- KV: `beit-altayeb-media` ← `env.MEDIA` (الصور والوسائط)
- المتغيرات: `SITE_URL`، `MAIL_FROM`
- اختياري (غير مضبوط حاليًا): السر `RESEND_API_KEY` ومتغير `MAIL_API_URL` لإرسال البريد

## التشغيل والنشر
```bash
cd beit-altayeb
npm install
npx wrangler dev      # تشغيل محلي
npx wrangler deploy   # نشر على beit-altayeb.com
```
> ملف `migrations/0001_schema.sql` مرجعي؛ قاعدة الإنتاج فيها هذا الهيكل أصلًا، فلا تطبّقه عليها.
