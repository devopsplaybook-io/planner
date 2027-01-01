-- Push notification log claims are per recipient and channel so each user
-- gets their own claim and a failed send can be released. Legacy rows have no
-- recipient and are discarded (at most one repeat reminder after upgrade).
-- Defaults keep an old replica insertable during a rolling upgrade.
ALTER TABLE push_notifications_log ADD COLUMN IF NOT EXISTS "userId" VARCHAR(50) NOT NULL DEFAULT '';
ALTER TABLE push_notifications_log ADD COLUMN IF NOT EXISTS "channel" VARCHAR(20) NOT NULL DEFAULT 'push';
ALTER TABLE push_notifications_log DROP CONSTRAINT IF EXISTS push_notifications_log_pkey;
ALTER TABLE push_notifications_log ADD PRIMARY KEY ("taskId", "dueDate", "kind", "userId", "channel");
DELETE FROM push_notifications_log WHERE "userId" = '';
