-- مهاجرت اشتراک بین پیام‌رسان‌ها با تأیید صریح و محدودیت هفت‌روزه
CREATE TABLE IF NOT EXISTS subscription_migration_tokens (
  token_hash TEXT PRIMARY KEY,
  source_chat TEXT NOT NULL,
  target_platform TEXT NOT NULL CHECK(target_platform IN ('telegram','soroush')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  used_at TEXT,
  target_chat TEXT
);
CREATE INDEX IF NOT EXISTS idx_subscription_migration_tokens_expiry ON subscription_migration_tokens(expires_at);
CREATE TABLE IF NOT EXISTS subscription_migration_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_chat TEXT NOT NULL,
  target_chat TEXT NOT NULL,
  source_platform TEXT NOT NULL,
  target_platform TEXT NOT NULL,
  migrated_at TEXT NOT NULL,
  subscription_snapshot_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_subscription_migration_history_source ON subscription_migration_history(source_chat,migrated_at);
CREATE INDEX IF NOT EXISTS idx_subscription_migration_history_target ON subscription_migration_history(target_chat,migrated_at);
CREATE TABLE IF NOT EXISTS migration_cooldowns (
  chat_id TEXT PRIMARY KEY,
  last_migrated_at TEXT NOT NULL
);
