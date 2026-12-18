ALTER TABLE offers ADD COLUMN partner_secret TEXT;
UPDATE offers SET partner_secret='demo-partner-secret-change-before-production' WHERE partner_secret IS NULL;