-- Additive, idempotent legal research workspace migration.
-- No existing tables, production data or automation configuration are changed.
-- Apply only after release approval; verify in an isolated database first.
CREATE TABLE IF NOT EXISTS `legal_workspaces` (
  `id` varchar(80) NOT NULL,
  `ownerId` int NOT NULL,
  `revision` int NOT NULL,
  `title` varchar(300) NOT NULL,
  `packageJson` mediumtext NOT NULL,
  `packageHash` varchar(64) NOT NULL,
  `status` enum('draft','review_ready','approved') NOT NULL DEFAULT 'draft',
  `approvalJson` text NULL,
  `createdAt` bigint NOT NULL,
  `updatedAt` bigint NOT NULL,
  PRIMARY KEY (`id`),
  INDEX `legal_workspace_owner_idx` (`ownerId`,`updatedAt`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `legal_workspace_versions` (
  `id` int NOT NULL AUTO_INCREMENT,
  `workspaceId` varchar(80) NOT NULL,
  `revision` int NOT NULL,
  `actorId` int NOT NULL,
  `event` enum('saved','approved') NOT NULL,
  `packageHash` varchar(64) NOT NULL,
  `note` text NULL,
  `createdAt` bigint NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `legal_version_event_uq` (`workspaceId`,`revision`,`event`)
);
-- DOWN (manual, destructive; requires explicit approval and export of all workspaces):
-- DROP TABLE legal_workspace_versions;
-- DROP TABLE legal_workspaces;
-- Prefer rolling back application code while retaining both tables and private workspaces.
