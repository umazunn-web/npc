CREATE TABLE `Counter` (
  name VARCHAR(60) NOT NULL, value BIGINT NOT NULL DEFAULT 0, PRIMARY KEY (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT IGNORE INTO schema_migrations (version, description) VALUES ('state-002', 'Counters for household codes');
