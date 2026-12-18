ALTER TABLE developer_apps ADD COLUMN IF NOT EXISTS user_identity_secret text;
UPDATE developer_apps SET user_identity_secret=replace(gen_random_uuid()::text,'-','')||replace(gen_random_uuid()::text,'-','') WHERE user_identity_secret IS NULL;
CREATE INDEX IF NOT EXISTS idx_developer_webhook_outbox_due ON developer_webhook_outbox(status,next_attempt_at);
