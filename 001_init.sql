-- NPCMS state schema v001. IDENTICAL for every census_<state> database.
CREATE TABLE IF NOT EXISTS schema_migrations (
  version VARCHAR(40) NOT NULL, description VARCHAR(200) NOT NULL,
  appliedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), PRIMARY KEY (version)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `Household` (
  id CHAR(36) NOT NULL, householdCode VARCHAR(30) NOT NULL, stateCode VARCHAR(2) NOT NULL, lgaId CHAR(36) NOT NULL,
  wardId CHAR(36) NOT NULL, enumerationAreaId CHAR(36) NOT NULL, community VARCHAR(120) NULL, street VARCHAR(160) NULL,
  buildingNumber VARCHAR(30) NULL, householdType VARCHAR(40) NULL, headName VARCHAR(160) NOT NULL, expectedMembers INT NULL,
  registrationDate DATE NOT NULL,
  status ENUM('DRAFT','SUBMITTED','UNDER_REVIEW','CORRECTION_REQUIRED','VERIFIED','REJECTED') NOT NULL DEFAULT 'DRAFT',
  version INT NOT NULL DEFAULT 1, createdById CHAR(36) NOT NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), UNIQUE KEY Household_householdCode_key (householdCode), KEY Household_status_idx (status),
  KEY Household_lgaId_idx (lgaId), KEY Household_wardId_idx (wardId), KEY Household_enumerationAreaId_idx (enumerationAreaId),
  KEY Household_createdById_idx (createdById)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `HousingCharacteristic` (
  id CHAR(36) NOT NULL, householdId CHAR(36) NOT NULL, dwellingType VARCHAR(40) NULL, occupancy VARCHAR(40) NULL, rooms INT NULL,
  drinkingWater VARCHAR(60) NULL, toiletFacility VARCHAR(60) NULL, electricity TINYINT(1) NULL, cookingFuel VARCHAR(60) NULL,
  tenure VARCHAR(40) NULL, updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), UNIQUE KEY HousingCharacteristic_householdId_key (householdId),
  CONSTRAINT HousingCharacteristic_householdId_fkey FOREIGN KEY (householdId) REFERENCES `Household`(id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `Person` (
  id CHAR(36) NOT NULL, householdId CHAR(36) NOT NULL, fullName VARCHAR(160) NOT NULL, sex ENUM('MALE','FEMALE') NOT NULL,
  dateOfBirth DATE NULL, estimatedAgeYears INT NULL, relationshipToHead VARCHAR(40) NOT NULL, maritalStatus VARCHAR(40) NULL,
  residenceStatus VARCHAR(40) NULL, migrationCategory VARCHAR(60) NULL, literacy VARCHAR(40) NULL, schoolAttendance VARCHAR(40) NULL,
  educationLevel VARCHAR(60) NULL, employmentStatus VARCHAR(60) NULL, occupation VARCHAR(120) NULL, industry VARCHAR(120) NULL,
  status ENUM('DRAFT','SUBMITTED','UNDER_REVIEW','CORRECTION_REQUIRED','VERIFIED','REJECTED') NOT NULL DEFAULT 'DRAFT',
  version INT NOT NULL DEFAULT 1, createdById CHAR(36) NOT NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), updatedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), KEY Person_householdId_idx (householdId), KEY Person_status_idx (status), KEY Person_createdById_idx (createdById),
  CONSTRAINT Person_householdId_fkey FOREIGN KEY (householdId) REFERENCES `Household`(id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `EnumeratorAssignmentRecord` (
  id CHAR(36) NOT NULL, enumeratorUserId CHAR(36) NOT NULL, enumerationAreaId CHAR(36) NOT NULL,
  status ENUM('ACTIVE','ENDED') NOT NULL DEFAULT 'ACTIVE', startsAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  endsAt DATETIME(3) NULL, assignedById CHAR(36) NOT NULL,
  PRIMARY KEY (id), KEY EnumeratorAssignmentRecord_enumeratorUserId_status_idx (enumeratorUserId, status),
  KEY EnumeratorAssignmentRecord_enumerationAreaId_idx (enumerationAreaId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `RegistrationSubmission` (
  id CHAR(36) NOT NULL, householdId CHAR(36) NOT NULL, submittedById CHAR(36) NOT NULL, recordVersion INT NOT NULL,
  status ENUM('DRAFT','SUBMITTED','UNDER_REVIEW','CORRECTION_REQUIRED','VERIFIED','REJECTED') NOT NULL DEFAULT 'SUBMITTED',
  submittedAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), KEY RegistrationSubmission_householdId_idx (householdId), KEY RegistrationSubmission_status_idx (status),
  KEY RegistrationSubmission_submittedById_idx (submittedById),
  CONSTRAINT RegistrationSubmission_householdId_fkey FOREIGN KEY (householdId) REFERENCES `Household`(id) ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `VerificationRecord` (
  id CHAR(36) NOT NULL, targetType ENUM('HOUSEHOLD','PERSON') NOT NULL, targetId CHAR(36) NOT NULL, reviewerId CHAR(36) NOT NULL,
  decision ENUM('ACCEPT','RETURN','REJECT') NOT NULL, reason VARCHAR(500) NULL, recordVersion INT NOT NULL,
  createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), KEY VerificationRecord_targetType_targetId_idx (targetType, targetId), KEY VerificationRecord_reviewerId_idx (reviewerId)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `StateAuditLog` (
  id CHAR(36) NOT NULL, actorUserId CHAR(36) NOT NULL, action VARCHAR(80) NOT NULL, entityType VARCHAR(60) NOT NULL,
  entityId CHAR(36) NULL, metadata JSON NULL, createdAt DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id), KEY StateAuditLog_actorUserId_idx (actorUserId), KEY StateAuditLog_entityType_entityId_idx (entityType, entityId),
  KEY StateAuditLog_createdAt_idx (createdAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO schema_migrations (version, description) VALUES ('state-001', 'Initial state schema');
