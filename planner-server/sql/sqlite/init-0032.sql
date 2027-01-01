-- Push notification log claims are per recipient and channel so each user
-- gets their own claim and a failed send can be released. Legacy rows have no
-- recipient and are discarded (at most one repeat reminder after upgrade).
CREATE TABLE push_notifications_log_new (
    taskId VARCHAR(50) NOT NULL,
    dueDate VARCHAR(20) NOT NULL,
    kind VARCHAR(32) NOT NULL,
    userId VARCHAR(50) NOT NULL DEFAULT '',
    channel VARCHAR(20) NOT NULL DEFAULT 'push',
    dateSent VARCHAR(100) NOT NULL,
    PRIMARY KEY (taskId, dueDate, kind, userId, channel)
);
DROP TABLE push_notifications_log;
ALTER TABLE push_notifications_log_new RENAME TO push_notifications_log;
