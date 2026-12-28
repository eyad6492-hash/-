# لعبة الطابور – TABUR GAME

لعبة ويب ثلاثية الأبعاد لتكديس بوكسات طابور. Three.js للرسم، وCloudflare Worker مع قاعدة D1 للاعبين والنقاط والمتصدرين.

| المسار | المحتوى |
|---|---|
| `public/js/rules.js` | قواعد اللعب والنقاط والمستويات. يستخدمها المتصفح والخادم معاً |
| `public/js/scene.js` / `audio.js` / `store.js` / `main.js` | الرسم / الصوت / الاتصال والحفظ / الشاشات |
| `public/admin.html` | صفحة الإدارة على `/admin` |
| `worker/index.js`، `migrations/` | الخادم وقاعدة البيانات |
| `tools/make_textures.py`، `source/` | استخراج أوجه البوكس والشعار من الصور الأصلية |

**تشغيل محلي:** `npm i && npm run db:local && npx wrangler dev --local --var ADMIN_KEY:local-test-admin-key` ثم `npm test`.

**نشر:** `npx wrangler d1 create tabur-game-db`، ضع المعرّف في `wrangler.jsonc`، ثم `npm run deploy` و`npx wrangler secret put ADMIN_KEY` (16 حرفاً أو أكثر).

**حماية النتائج:** كل جولة لها معرّف من الخادم وتُحسب مرة واحدة. الجهاز يرسل أوقات الضغط فقط، والخادم يعيد اللعب ويحسب النقاط ويتأكد أن الوقت منطقي. الدقة غير المعتادة توقف للمراجعة في صفحة الإدارة. برنامج يلعب بدقة بشرية قد يمر، فراجع النتائج قبل ربطها بجوائز فعلية.
