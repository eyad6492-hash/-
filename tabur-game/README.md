# لعبة طابور – TABUR GAME

لعبة ويب ثلاثية الأبعاد لتكديس بوكسات طابور، مع تسجيل لاعبين ولوحة صدارة ولوحة إدارة. Three.js للرسم، وCloudflare Worker مع قاعدة D1. العنوان الرسمي: `https://taburbox.com`

| المسار | المحتوى |
|---|---|
| `public/js/rules.js` | قواعد اللعب والنقاط والمستويات. يستخدمها المتصفح والخادم معاً |
| `public/js/main.js`، `scene.js`، `audio.js` | الشاشات / الرسم / الصوت |
| `public/js/account.js`، `board.js`، `store.js` | التسجيل والملف الشخصي / لوحة الصدارة / الاتصال بالخادم |
| `public/js/forms.js`، `permissions.js` | المدن وفحص الجوال / الصلاحيات (مشتركة مع الخادم) |
| `public/admin.html`، `admin.css`، `js/admin.js`، `js/export.js` | لوحة الإدارة على `/admin` وتصدير Excel وCSV |
| `public/privacy.html`، `terms.html` | سياسة الخصوصية وشروط الاستخدام |
| `worker/`، `migrations/` | الخادم وقاعدة البيانات |
| `tests/` | اختبارات الخادم والواجهات |
| `tools/make_textures.py`، `source/` | استخراج أوجه البوكس والشعار من الصور الأصلية |

## تشغيل محلي
ضع في `.dev.vars` (ملف لا يُرفع) قيمتين عشوائيتين: `APP_SECRET` (32 حرفاً أو أكثر) و`SETUP_TOKEN` (16 أو أكثر)، ثم `npm i && npm run db:local && npm run dev`.

الاختبارات: `npm run dev:test` في نافذة، ثم `npm test` في نافذة ثانية. وللواجهات أعد تشغيل `dev:test` ثم `node tests/ui.test.cjs` (يحتاج Playwright).

## النشر
1. أضف `taburbox.com` إلى حساب Cloudflare وغيّر خوادم الأسماء عند مسجّل الدومين إلى الخادمين اللذين يعطيهما Cloudflare.
2. `npx wrangler d1 create tabur-game-db` وضع المعرّف في `wrangler.jsonc`.
3. `npm run deploy`، ثم `npx wrangler secret put APP_SECRET` و`npx wrangler secret put SETUP_TOKEN`. لا تغيّر `APP_SECRET` بعد الإطلاق، لأن الجلسات ورموز الاسترجاع وكلمات المرور مرتبطة به. ينشئ Cloudflare سجلات DNS وشهادة HTTPS للدومين و`www`.
4. افتح `/admin` وأنشئ الحساب الرئيسي برمز `SETUP_TOKEN`، ثم احذفه: `npx wrangler secret delete SETUP_TOKEN`.
5. أكمل بيانات جهة التواصل من الإعدادات، وراجع نص الخصوصية والشروط مع مختص.

## رمز التحقق SMS
غير مفعّل حتى يُربط مزود. الدعم جاهز لـTaqnyat: أضف السرّين `SMS_TOKEN` و`SMS_SENDER` ثم فعّله من الإعدادات. بدون ذلك تُفحص صيغة الرقم فقط، والدخول من جهاز آخر يكون بالجوال مع رمز الاسترجاع.

## حماية النتائج
كل جولة لها معرّف من الخادم وتُحسب مرة واحدة. الجهاز يرسل أوقات الضغط فقط، والخادم يعيد اللعب ويحسب النقاط ويتأكد أن الوقت منطقي. الدقة غير المعتادة تنتظر المراجعة. برنامج يلعب بدقة بشرية قد يمر، فراجع النتائج قبل ربطها بجوائز فعلية. سجل العمليات وسجل النقاط لا يقبلان التعديل أو الحذف من اللوحة.
