-- NPCMS master schema v001. Safe to paste into phpMyAdmin (SQL tab) while census_master is selected.
CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(40) NOT NULL, description VARCHAR(200) NOT NULL,
  appliedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), PRIMARY KEY (version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `Role` (
  id CHAR(36) NOT NULL, code VARCHAR(40) NOT NULL, name VARCHAR(80) NOT NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), UNIQUE KEY Role_code_key (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `Permission` (
  id CHAR(36) NOT NULL, code VARCHAR(80) NOT NULL, description VARCHAR(255) NULL,
  PRIMARY KEY (id), UNIQUE KEY Permission_code_key (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `RolePermission` (
  roleId CHAR(36) NOT NULL, permissionId CHAR(36) NOT NULL,
  PRIMARY KEY (roleId, permissionId), KEY RolePermission_permissionId_idx (permissionId),
  CONSTRAINT RolePermission_roleId_fkey FOREIGN KEY (roleId) REFERENCES `Role`(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT RolePermission_permissionId_fkey FOREIGN KEY (permissionId) REFERENCES `Permission`(id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `User` (
  id CHAR(36) NOT NULL, staffId VARCHAR(30) NOT NULL, email VARCHAR(254) NOT NULL, fullName VARCHAR(160) NOT NULL,
  phone VARCHAR(30) NULL, passwordHash VARCHAR(100) NOT NULL,
  status ENUM('ACTIVE','DISABLED','LOCKED','PENDING') NOT NULL DEFAULT 'PENDING',
  mustChangePassword TINYINT(1) NOT NULL DEFAULT 1, mfaEnabled TINYINT(1) NOT NULL DEFAULT 0, mfaSecretEnc TEXT NULL,
  failedLogins INT NOT NULL DEFAULT 0, lockedUntil DATETIME(3) NULL, lastLoginAt DATETIME(3) NULL, createdById CHAR(36) NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), UNIQUE KEY User_staffId_key (staffId), UNIQUE KEY User_email_key (email), KEY User_status_idx (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `State` (
  id CHAR(36) NOT NULL, code VARCHAR(2) NOT NULL, name VARCHAR(60) NOT NULL, slug VARCHAR(40) NOT NULL,
  isFct TINYINT(1) NOT NULL DEFAULT 0, createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), UNIQUE KEY State_code_key (code), UNIQUE KEY State_name_key (name), UNIQUE KEY State_slug_key (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `LGA` (
  id CHAR(36) NOT NULL, stateId CHAR(36) NOT NULL, name VARCHAR(80) NOT NULL, code VARCHAR(20) NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), UNIQUE KEY LGA_stateId_name_key (stateId, name), KEY LGA_stateId_idx (stateId),
  CONSTRAINT LGA_stateId_fkey FOREIGN KEY (stateId) REFERENCES `State`(id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `Ward` (
  id CHAR(36) NOT NULL, lgaId CHAR(36) NOT NULL, name VARCHAR(80) NOT NULL, code VARCHAR(20) NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), UNIQUE KEY Ward_lgaId_name_key (lgaId, name), KEY Ward_lgaId_idx (lgaId),
  CONSTRAINT Ward_lgaId_fkey FOREIGN KEY (lgaId) REFERENCES `LGA`(id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `EnumerationArea` (
  id CHAR(36) NOT NULL, wardId CHAR(36) NOT NULL, code VARCHAR(30) NOT NULL, name VARCHAR(120) NULL,
  status ENUM('ACTIVE','INACTIVE') NOT NULL DEFAULT 'ACTIVE', createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), UNIQUE KEY EnumerationArea_code_key (code), KEY EnumerationArea_wardId_idx (wardId),
  CONSTRAINT EnumerationArea_wardId_fkey FOREIGN KEY (wardId) REFERENCES `Ward`(id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `UserAssignment` (
  id CHAR(36) NOT NULL, userId CHAR(36) NOT NULL, roleId CHAR(36) NOT NULL, stateId CHAR(36) NULL, lgaId CHAR(36) NULL,
  wardId CHAR(36) NULL, enumerationAreaId CHAR(36) NULL, status ENUM('ACTIVE','ENDED') NOT NULL DEFAULT 'ACTIVE',
  startsAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), endsAt DATETIME(3) NULL, assignedById CHAR(36) NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), KEY UserAssignment_userId_status_idx (userId, status), KEY UserAssignment_stateId_idx (stateId),
  KEY UserAssignment_lgaId_idx (lgaId), KEY UserAssignment_wardId_idx (wardId),
  KEY UserAssignment_enumerationAreaId_idx (enumerationAreaId), KEY UserAssignment_roleId_idx (roleId),
  KEY UserAssignment_assignedById_idx (assignedById),
  CONSTRAINT UserAssignment_userId_fkey FOREIGN KEY (userId) REFERENCES `User`(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT UserAssignment_assignedById_fkey FOREIGN KEY (assignedById) REFERENCES `User`(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT UserAssignment_roleId_fkey FOREIGN KEY (roleId) REFERENCES `Role`(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT UserAssignment_stateId_fkey FOREIGN KEY (stateId) REFERENCES `State`(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT UserAssignment_lgaId_fkey FOREIGN KEY (lgaId) REFERENCES `LGA`(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT UserAssignment_wardId_fkey FOREIGN KEY (wardId) REFERENCES `Ward`(id) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT UserAssignment_enumerationAreaId_fkey FOREIGN KEY (enumerationAreaId) REFERENCES `EnumerationArea`(id) ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `TenantRegistry` (
  id CHAR(36) NOT NULL, stateId CHAR(36) NOT NULL, dbHost VARCHAR(255) NOT NULL, dbPort INT NOT NULL DEFAULT 3306,
  dbName VARCHAR(64) NOT NULL, dbUser VARCHAR(64) NOT NULL, dbPasswordEnc TEXT NOT NULL,
  sslMode ENUM('STRICT','ACCEPT_INVALID_CERTS','DISABLED') NOT NULL DEFAULT 'STRICT', poolLimit INT NOT NULL DEFAULT 5,
  schemaVersion VARCHAR(40) NULL, status ENUM('PLANNED','PROVISIONED','ACTIVE','MAINTENANCE','DISABLED') NOT NULL DEFAULT 'PLANNED',
  lastHealthAt DATETIME(3) NULL, lastHealthOk TINYINT(1) NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), UNIQUE KEY TenantRegistry_stateId_key (stateId), KEY TenantRegistry_status_idx (status),
  CONSTRAINT TenantRegistry_stateId_fkey FOREIGN KEY (stateId) REFERENCES `State`(id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `SystemSetting` (
  `key` VARCHAR(80) NOT NULL, value JSON NOT NULL, updatedById CHAR(36) NULL,
  updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), PRIMARY KEY (`key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `MasterAuditLog` (
  id CHAR(36) NOT NULL, actorUserId CHAR(36) NULL, action VARCHAR(80) NOT NULL, entityType VARCHAR(60) NOT NULL,
  entityId CHAR(36) NULL, stateId CHAR(36) NULL, ipAddress VARCHAR(64) NULL, metadata JSON NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), KEY MasterAuditLog_actorUserId_idx (actorUserId), KEY MasterAuditLog_entityType_entityId_idx (entityType, entityId),
  KEY MasterAuditLog_stateId_idx (stateId), KEY MasterAuditLog_createdAt_idx (createdAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `AggregateStatistic` (
  id CHAR(36) NOT NULL, stateId CHAR(36) NOT NULL, metric VARCHAR(80) NOT NULL, referencePeriod VARCHAR(20) NOT NULL,
  dataStatus ENUM('DRAFT','SUBMITTED','VERIFIED','PUBLISHED') NOT NULL, value BIGINT NOT NULL,
  schemaVersion VARCHAR(40) NOT NULL, refreshedAt DATETIME(3) NOT NULL,
  PRIMARY KEY (id), UNIQUE KEY AggregateStatistic_stateId_metric_referencePeriod_dataStatus_key (stateId, metric, referencePeriod, dataStatus),
  KEY AggregateStatistic_metric_referencePeriod_idx (metric, referencePeriod),
  CONSTRAINT AggregateStatistic_stateId_fkey FOREIGN KEY (stateId) REFERENCES `State`(id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO schema_migrations (version, description) VALUES ('master-001', 'Initial master schema');
