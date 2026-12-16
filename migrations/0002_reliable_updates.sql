-- افزوده‌های سازگار با دیتابیس موجود؛ هیچ جدول یا داده قبلی حذف یا بازنویسی نمی‌شود.
CREATE TABLE IF NOT EXISTS incoming_updates (
  update_id INTEGER PRIMARY KEY,
  chat_id TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  lease_until INTEGER NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  processed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_incoming_updates_queue
  ON incoming_updates(status, lease_until, created_at);
CREATE INDEX IF NOT EXISTS idx_incoming_updates_chat
  ON incoming_updates(chat_id, status, update_id);
CREATE TABLE IF NOT EXISTS chat_locks (
  chat_id TEXT PRIMARY KEY,
  lease_until INTEGER NOT NULL DEFAULT 0
);
