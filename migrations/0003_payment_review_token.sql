-- شناسه یکتای عملیات بررسی برای جلوگیری از فعال‌سازی دوباره اشتراک در callbackهای هم‌زمان.
ALTER TABLE payments ADD COLUMN review_token TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_review_token
  ON payments(review_token) WHERE review_token IS NOT NULL;
