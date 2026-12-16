-- نقش‌ها، اشتراک‌های پایه‌ای، سهمیه آزمون و اطلاعات کامل تسویه
ALTER TABLE payments ADD COLUMN purchase_type TEXT NOT NULL DEFAULT 'standard';
ALTER TABLE payments ADD COLUMN purchase_grade TEXT;
ALTER TABLE withdrawals ADD COLUMN cardholder_name TEXT NOT NULL DEFAULT '';
ALTER TABLE withdrawals ADD COLUMN full_card_number TEXT NOT NULL DEFAULT '';
ALTER TABLE withdrawals ADD COLUMN receipt_file_id TEXT;
ALTER TABLE withdrawals ADD COLUMN receipt_type TEXT DEFAULT 'photo';
ALTER TABLE withdrawals ADD COLUMN admin_note TEXT;
CREATE TABLE IF NOT EXISTS grade_subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id TEXT NOT NULL REFERENCES users(chat_id),
  grade TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(chat_id, grade)
);
CREATE INDEX IF NOT EXISTS idx_grade_subscriptions_user ON grade_subscriptions(chat_id, is_active, expires_at);
CREATE TABLE IF NOT EXISTS daily_exam_usage (
  chat_id TEXT NOT NULL,
  usage_date TEXT NOT NULL,
  exam_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(chat_id, usage_date)
);
ALTER TABLE withdrawals ADD COLUMN receipt_blob BLOB;
ALTER TABLE withdrawals ADD COLUMN receipt_mime TEXT;
ALTER TABLE withdrawals ADD COLUMN receipt_sent_at TEXT;
ALTER TABLE users ADD COLUMN role_selected INTEGER NOT NULL DEFAULT 0;
