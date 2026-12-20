-- Gombe State's 11 Local Government Areas. Please verify against the official NPC/INEC list before real use.
-- Wards and enumeration areas are NOT seeded: import them from approved data (Geography > Import).
INSERT IGNORE INTO `LGA` (id, stateId, name)
SELECT UUID(), s.id, n.name FROM `State` s JOIN (
  SELECT 'Akko' AS name UNION ALL SELECT 'Balanga' UNION ALL SELECT 'Billiri' UNION ALL SELECT 'Dukku' UNION ALL SELECT 'Funakaye'
  UNION ALL SELECT 'Gombe' UNION ALL SELECT 'Kaltungo' UNION ALL SELECT 'Kwami' UNION ALL SELECT 'Nafada' UNION ALL SELECT 'Shongom' UNION ALL SELECT 'Yamaltu/Deba'
) n WHERE s.slug = 'gombe';
INSERT IGNORE INTO schema_migrations (version, description) VALUES ('master-004', 'Gombe LGAs');
