ALTER TABLE developers ADD COLUMN owner_user_id TEXT UNIQUE;
ALTER TABLE developers ADD COLUMN api_key_last4 TEXT;
ALTER TABLE developer_apps ADD COLUMN app_user_key TEXT;
CREATE INDEX idx_developer_apps_user_key ON developer_apps(app_user_key);