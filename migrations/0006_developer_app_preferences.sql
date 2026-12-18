ALTER TABLE developer_apps ADD COLUMN IF NOT EXISTS coin_name_singular TEXT NOT NULL DEFAULT 'coin';
ALTER TABLE developer_apps ADD COLUMN IF NOT EXISTS coin_name_plural TEXT NOT NULL DEFAULT 'coins';
ALTER TABLE developer_apps ADD COLUMN IF NOT EXISTS platform TEXT NOT NULL DEFAULT 'android';
ALTER TABLE developer_apps ADD COLUMN IF NOT EXISTS bonus_coins_per_inr NUMERIC(12,4) NOT NULL DEFAULT 0 CHECK (bonus_coins_per_inr >= 0);
ALTER TABLE developer_apps ADD COLUMN IF NOT EXISTS redirect_url TEXT;
ALTER TABLE developer_apps ADD COLUMN IF NOT EXISTS redirect_mode TEXT NOT NULL DEFAULT 'default' CHECK (redirect_mode IN ('default','app','custom'));
ALTER TABLE developer_apps ADD COLUMN IF NOT EXISTS postback_secret TEXT;