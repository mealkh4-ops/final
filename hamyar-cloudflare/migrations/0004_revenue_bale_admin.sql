-- افزوده‌های درآمدزایی، پرداخت کیف پول بله و مدیریت پنل؛ بدون حذف یا بازنویسی داده‌های قبلی.
ALTER TABLE users ADD COLUMN referral_credit INTEGER NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN gateway TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE payments ADD COLUMN payment_ref TEXT;
ALTER TABLE payments ADD COLUMN bale_chat_id TEXT;
ALTER TABLE payments ADD COLUMN transaction_id TEXT;
ALTER TABLE referrals ADD COLUMN credited INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_payment_ref ON payments(payment_ref) WHERE payment_ref IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_transaction_id ON payments(transaction_id) WHERE transaction_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON withdrawals(status,created_at DESC);
ALTER TABLE withdrawals ADD COLUMN request_ref TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_withdrawals_request_ref ON withdrawals(request_ref) WHERE request_ref IS NOT NULL;
