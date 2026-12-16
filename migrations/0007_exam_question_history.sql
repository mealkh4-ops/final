CREATE TABLE IF NOT EXISTS exam_question_history (
  chat_id TEXT NOT NULL,
  question_id INTEGER NOT NULL,
  used_at TEXT NOT NULL,
  PRIMARY KEY (chat_id, question_id)
);
CREATE INDEX IF NOT EXISTS idx_exam_question_history_chat_used
  ON exam_question_history(chat_id, used_at DESC);
