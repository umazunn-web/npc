ALTER TABLE `User` ADD COLUMN tokenVersion INT NOT NULL DEFAULT 0, ADD COLUMN passwordChangedAt DATETIME(3) NULL;
CREATE TABLE `Counter` (
  name VARCHAR(60) NOT NULL, value BIGINT NOT NULL DEFAULT 0, PRIMARY KEY (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT IGNORE INTO schema_migrations (version, description) VALUES ('master-003', 'Session versioning and counters');
