PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS users (
 chat_id TEXT PRIMARY KEY, first_name TEXT DEFAULT '', username TEXT DEFAULT '', phone TEXT DEFAULT '',
 grade TEXT DEFAULT '', field TEXT DEFAULT '', referrer_id TEXT, is_blocked INTEGER DEFAULT 0,
 is_approved INTEGER DEFAULT 1, user_type TEXT DEFAULT 'student', created_at TEXT NOT NULL,
 last_seen TEXT, last_action TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS subscriptions (
 chat_id TEXT PRIMARY KEY REFERENCES users(chat_id), expires_at TEXT, is_active INTEGER DEFAULT 0,
 reminded_3d INTEGER DEFAULT 0, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS user_state (
 chat_id TEXT PRIMARY KEY REFERENCES users(chat_id), action TEXT, payload TEXT DEFAULT '{}', updated_at TEXT
);
CREATE TABLE IF NOT EXISTS payments (
 id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, amount INTEGER NOT NULL,
 receipt_file_id TEXT, status TEXT DEFAULT 'pending', created_at TEXT NOT NULL,
 reviewed_at TEXT, receipt_type TEXT DEFAULT 'photo'
);
CREATE TABLE IF NOT EXISTS notes (
 id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, kind TEXT NOT NULL,
 grade TEXT NOT NULL, field TEXT DEFAULT '', file_id TEXT NOT NULL, file_type TEXT DEFAULT 'document',
 uploaded_by TEXT, created_at TEXT NOT NULL, subject TEXT DEFAULT '', chapter TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS motivations (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS motivation_cursor (id INTEGER PRIMARY KEY CHECK(id=1), position INTEGER DEFAULT 0);
INSERT OR IGNORE INTO motivation_cursor(id,position) VALUES(1,0);
CREATE TABLE IF NOT EXISTS bot_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS daily_sends (chat_id TEXT, send_date TEXT, kind TEXT, PRIMARY KEY(chat_id,send_date,kind));
CREATE TABLE IF NOT EXISTS daily_motivation_content (send_date TEXT PRIMARY KEY, text TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS referrals (id INTEGER PRIMARY KEY AUTOINCREMENT, inviter_id TEXT, invitee_id TEXT UNIQUE, purchased INTEGER DEFAULT 0, created_at TEXT);
CREATE TABLE IF NOT EXISTS withdrawals (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT, amount INTEGER, card_number TEXT, status TEXT DEFAULT 'pending', created_at TEXT, reviewed_at TEXT);
CREATE TABLE IF NOT EXISTS activity_log (
 id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT, event TEXT NOT NULL, detail TEXT DEFAULT '',
 created_at TEXT NOT NULL, severity TEXT DEFAULT 'info'
);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_activity_chat ON activity_log(chat_id,created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notes_lookup ON notes(kind,grade,field,subject,chapter);
CREATE INDEX IF NOT EXISTS idx_payments_status ON payments(status,created_at DESC);

-- Initial motivation messages imported from the original project.
INSERT INTO motivations(text,created_at) VALUES('هر قدم کوچک و پیوسته، تو را به هدف‌های بزرگ نزدیک‌تر می‌کند.',datetime('now'));
INSERT INTO motivations(text,created_at) VALUES('قرار نیست هر روز عالی باشی؛ کافی است هر روز کمی بهتر از دیروزت حرکت کنی.',datetime('now'));
INSERT INTO motivations(text,created_at) VALUES('تمرکزت را روی کاری بگذار که امروز از دستت برمی‌آید.',datetime('now'));
INSERT INTO motivations(text,created_at) VALUES('موفقیت نتیجه انتخاب‌های درست و تکرار قدم‌های کوچک است.',datetime('now'));
INSERT INTO motivations(text,created_at) VALUES('اشتباه کردن پایان مسیر نیست؛ فرصتی برای یادگیری و اصلاح است.',datetime('now'));
INSERT INTO motivations(text,created_at) VALUES('به توانایی رشد کردنت اعتماد کن و برای پیشرفتت زمان بگذار.',datetime('now'));
INSERT INTO motivations(text,created_at) VALUES('هدف بزرگ را به کارهای کوچک تقسیم کن و از اولین قدم شروع کن.',datetime('now'));
INSERT INTO motivations(text,created_at) VALUES('پشتکار یعنی حتی وقتی سرعتت کم است، مسیرت را رها نکنی.',datetime('now'));
INSERT INTO motivations(text,created_at) VALUES('امروز می‌تواند شروع یک عادت خوب و سازنده باشد.',datetime('now'));
INSERT INTO motivations(text,created_at) VALUES('با برنامه‌ریزی، تلاش و استراحت کافی می‌توانی مسیرت را بهتر مدیریت کنی.',datetime('now'));
