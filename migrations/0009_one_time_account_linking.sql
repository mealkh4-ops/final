CREATE TABLE IF NOT EXISTS account_link_tokens (
  token_hash TEXT PRIMARY KEY,
  source_chat TEXT NOT NULL,
  target_platform TEXT NOT NULL CHECK(target_platform IN ('telegram','soroush')),
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_account_link_tokens_expiry ON account_link_tokens(expires_at);

CREATE TABLE IF NOT EXISTS account_links (
  chat_id TEXT PRIMARY KEY,
  linked_chat_id TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  CHECK(chat_id <> linked_chat_id)
);
CREATE TRIGGER IF NOT EXISTS account_links_no_relink_insert
BEFORE INSERT ON account_links
BEGIN
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM account_links
    WHERE chat_id = NEW.chat_id
       OR linked_chat_id = NEW.chat_id
       OR chat_id = NEW.linked_chat_id
       OR linked_chat_id = NEW.linked_chat_id
  ) THEN RAISE(ABORT, 'account already linked') END;
END;
