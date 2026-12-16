CREATE TABLE IF NOT EXISTS quiz_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  grade TEXT NOT NULL,
  subject TEXT NOT NULL,
  chapter TEXT NOT NULL,
  section TEXT NOT NULL,
  difficulty TEXT NOT NULL CHECK (difficulty IN ('آسان','متوسط','سخت')),
  question TEXT NOT NULL,
  option1 TEXT NOT NULL,
  option2 TEXT NOT NULL,
  option3 TEXT NOT NULL,
  option4 TEXT NOT NULL,
  correct_option INTEGER NOT NULL CHECK (correct_option BETWEEN 1 AND 4),
  explanation TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_quiz_questions_scope ON quiz_questions(grade, subject, chapter, section, difficulty);
CREATE INDEX IF NOT EXISTS idx_quiz_questions_created ON quiz_questions(created_at DESC);
