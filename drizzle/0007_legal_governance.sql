-- Additive, idempotent governance migration for the legal workbench (P0-4/P0-6).
-- Rehearse only in an authorised isolated database; production application needs
-- a separate owner approval. Existing tables, data, schedules and member
-- services are not modified except widening the version event enum below.
CREATE TABLE IF NOT EXISTS `legal_workspace_revisions` (
  `workspaceId` varchar(80) NOT NULL,
  `revision` int NOT NULL,
  `packageJson` mediumtext NOT NULL,
  `packageHash` varchar(64) NOT NULL,
  `createdBy` int NOT NULL,
  `createdAt` bigint NOT NULL,
  PRIMARY KEY (`workspaceId`,`revision`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `legal_workspace_reviewers` (
  `workspaceId` varchar(80) NOT NULL,
  `reviewerId` int NOT NULL,
  `grantedBy` int NOT NULL,
  `createdAt` bigint NOT NULL,
  `revokedAt` bigint NULL,
  PRIMARY KEY (`workspaceId`,`reviewerId`)
);
--> statement-breakpoint
ALTER TABLE `legal_workspace_versions` MODIFY `event` enum('saved','approved','restored','deleted','reviewer_granted','reviewer_revoked') NOT NULL;
-- DOWN (manual, destructive; requires explicit approval and export of all workspaces):
-- DROP TABLE legal_workspace_revisions;
-- DROP TABLE legal_workspace_reviewers;
-- (event enum widening is backward compatible; keep it when rolling back code)
