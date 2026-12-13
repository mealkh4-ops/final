# همیار روی Cloudflare Workers + D1

این پوشه نسخه مهاجرتی پروژه Python همیار است. هسته ربات، ثبت‌نام، منوها، اشتراک، ثبت فیش و تأیید/رد آن، دسته‌بندی محتوا، پیام انگیزشی، روزشمار، دعوت، ثبت رویدادها و داشبورد مدیر به Worker و D1 منتقل شده‌اند.

> **محدودیت صادقانه نسخه:** کتابخانه‌های اصلی Python (`pypdf`, `pdf2image`, `Pillow`, `translators`) مستقیماً در Cloudflare Workers اجرا نمی‌شوند. عملیات ادغام PDF، تقطیع PDF، عکس به PDF، PDF به تصویر و ترجمه در این پروژه از طریق آداپتورهای `PROCESSOR_URL` و `TRANSLATE_URL` فراخوانی می‌شوند. تا زمانی که این دو سرویس سازگار را تنظیم نکنید، آن عملیات در دسترس نیستند. هیچ پردازشگری به‌صورت ساختگی داخل Worker شبیه‌سازی نشده است.

## 1) ساخت D1

در ریشه همین پروژه:

```bash
npm install -g wrangler
wrangler login
wrangler d1 create hamyar-db
```

خروجی دستور، `database_id` می‌دهد. آن را در `wrangler.toml` جایگزین `PUT_D1_DATABASE_ID_HERE` کنید.

ساخت جدول‌ها و داده‌های اولیه انگیزشی:

```bash
wrangler d1 migrations apply hamyar-db --remote
```

## 2) ثبت Secretها

مقادیر حساس را در GitHub یا `wrangler.toml` قرار ندهید:

```bash
wrangler secret put BOT_TOKEN
wrangler secret put ADMIN_ID
wrangler secret put ADMIN_DASHBOARD_KEY
wrangler secret put CARD_NUMBER
wrangler secret put CARD_HOLDER
```

اختیاری:

```bash
wrangler secret put ADMIN_PAY_ID
wrangler secret put WEBHOOK_SECRET
wrangler secret put PROCESSOR_TOKEN
```

`ADMIN_ID` شناسه عددی مدیر اصلی در پیام‌رسان است. `ADMIN_DASHBOARD_KEY` یک رمز طولانی و تصادفی برای پنل وب است.

## 3) تنظیمات غیرحساس

در `wrangler.toml` مقدارهای زیر را تغییر دهید: `BOT_USERNAME`, `SUBSCRIPTION_PRICE`, `SUBSCRIPTION_DAYS`, `REFERRAL_BONUS`, `MAX_UPLOAD_MB`, `MAX_PDF_PAGES`, `SUPPORT_USERNAME`.

برای ترجمه، `TRANSLATE_URL` باید آدرس یک سرویس HTTP سازگار با LibreTranslate باشد. برای پردازش فایل، `PROCESSOR_URL` باید endpoint سرویس پردازش فایل باشد.

قرارداد درخواست پردازشگر:

```json
{
  "action": "merge | img2pdf | split | pdf2img",
  "chat_id": "شناسه چت",
  "payload": { "files": [{"file_id":"...","type":"document"}] },
  "bot_token": "توکن ربات"
}
```

پردازشگر باید فایل‌ها را از API سروش دریافت کند و نتیجه را با این ساختار برگرداند:

```json
{"ok":true,"file_id":"شناسه فایل آپلودشده در سروش","caption":"فایل آماده شد"}
```

در محیط واقعی، بهتر است به‌جای ارسال `bot_token` در body، از secret مشترک `PROCESSOR_TOKEN` و اعتبارسنجی سمت پردازشگر استفاده شود؛ کد فعلی برای سازگاری اولیه، `PROCESSOR_TOKEN` را در هدر Authorization می‌فرستد.

## 4) استقرار

```bash
wrangler deploy
```

پس از استقرار:
- سلامت سرویس: `https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev/health`
- پنل مدیر: `https://YOUR-WORKER.YOUR-SUBDOMAIN.workers.dev/admin`

پنل مدیر، کلید `ADMIN_DASHBOARD_KEY` را می‌خواهد. APIهای داشبورد با هدر `X-Admin-Key` محافظت شده‌اند.

## 5) اتصال ربات به سروش

این پروژه در Cron هر دقیقه `getUpdates` را با offset ذخیره‌شده در D1 فراخوانی می‌کند؛ بنابراین برای مدل polling به webhook جداگانه نیاز ندارد. بعد از deploy، ابتدا `/health` را بررسی کنید، سپس با حساب مدیر `/admin` را در ربات بفرستید.

اگر API سروش برای حساب/توکن شما `getUpdates` را محدود کرده یا polling با timeout صفر را نپذیرد، باید endpoint webhook رسمی سروش را فعال کنید و درخواست‌ها را به مسیر `/webhook` بفرستید. مسیر webhook در Worker موجود است و در صورت تنظیم `WEBHOOK_SECRET` هدر `X-Webhook-Secret` را بررسی می‌کند.

## 6) داشبورد مدیر

فایل `public/index.html` صفحه مدیریتی است. آمار و فهرست‌ها از D1 خوانده می‌شوند:
- فعالیت‌ها و خطاهای API
- کاربران و آخرین فعالیت
- پرداخت‌ها
- فایل‌های آموزشی و نمونه‌سؤالات
- تعداد اشتراک‌های فعال و غیرفعال

## 7) نکات مهاجرت

- این نسخه از D1 تازه استفاده می‌کند و داده‌های PostgreSQL/Neon قبلی را خودکار منتقل نمی‌کند. برای حفظ کاربران، پرداخت‌ها و محتوا باید خروجی داده‌های قبلی به CSV/JSON گرفته و به D1 وارد شود.
- فایل‌های انگیزشی `angiz.txt` داخل migration اولیه وارد شده‌اند.
- فایل‌های PDF آموزشی در API سروش باقی می‌مانند و شناسه فایل آن‌ها در D1 ذخیره می‌شود.
- ویدئوهای انگیزشی محلی در ZIP اصلی وجود نداشتند؛ ارسال ویدئوهای محلی در نسخه Worker پیاده‌سازی نشده است.
- تاریخ آزمون‌ها را پس از اعلام رسمی از طریق جدول `bot_settings` با کلیدهای `TIZHOOSHAN_DATE`, `KONKUR_EXPERIMENTAL_DATE`, `KONKUR_MATH_DATE`, `KONKUR_HUMANITIES_DATE` و قالب `YYYY-MM-DD` ثبت کنید.
- همه فعالیت‌های مهم در `activity_log` ثبت می‌شوند. این جدول برای داشبورد است و بهتر است بر اساس نیاز، سیاست نگهداری/پاک‌سازی دوره‌ای تعریف شود.

## 8) فایل‌ها

- `src/index.js`: Worker و منطق ربات
- `migrations/0001_init.sql`: جداول D1 و پیام‌های انگیزشی اولیه
- `public/index.html`: داشبورد مدیریت
- `wrangler.toml`: تنظیمات استقرار و اتصال D1
