-- قابلیت‌های تکمیلی پنل، ترتیب محتوا، پیام‌های انگیزشی و کد رهگیری؛ داده‌های قبلی حفظ می‌شوند.
ALTER TABLE users ADD COLUMN referral_code TEXT;
ALTER TABLE users ADD COLUMN revenue_terms_accepted_at TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_referral_code ON users(referral_code) WHERE referral_code IS NOT NULL;
ALTER TABLE notes ADD COLUMN display_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notes ADD COLUMN subject_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE notes ADD COLUMN chapter_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE motivations ADD COLUMN display_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN tracking_code TEXT;
ALTER TABLE payments ADD COLUMN bale_notified_at TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_tracking_code ON payments(tracking_code) WHERE tracking_code IS NOT NULL;
