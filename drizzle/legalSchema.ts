import {
  bigint,
  index,
  int,
  mediumtext,
  mysqlEnum,
  mysqlTable,
  text,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

export const legalWorkspaces = mysqlTable(
  "legal_workspaces",
  {
    id: varchar("id", { length: 80 }).primaryKey(),
    ownerId: int("ownerId").notNull(),
    revision: int("revision").notNull(),
    title: varchar("title", { length: 300 }).notNull(),
    packageJson: mediumtext("packageJson").notNull(),
    packageHash: varchar("packageHash", { length: 64 }).notNull(),
    status: mysqlEnum("status", ["draft", "review_ready", "approved"])
      .default("draft")
      .notNull(),
    approvalJson: text("approvalJson"),
    createdAt: bigint("createdAt", { mode: "number" }).notNull(),
    updatedAt: bigint("updatedAt", { mode: "number" }).notNull(),
  },
  t => [index("legal_workspace_owner_idx").on(t.ownerId, t.updatedAt)]
);

export const legalWorkspaceVersions = mysqlTable(
  "legal_workspace_versions",
  {
    id: int("id").autoincrement().primaryKey(),
    workspaceId: varchar("workspaceId", { length: 80 }).notNull(),
    revision: int("revision").notNull(),
    actorId: int("actorId").notNull(),
    event: mysqlEnum("event", ["saved", "approved"]).notNull(),
    packageHash: varchar("packageHash", { length: 64 }).notNull(),
    note: text("note"),
    createdAt: bigint("createdAt", { mode: "number" }).notNull(),
  },
  t => [
    uniqueIndex("legal_version_event_uq").on(
      t.workspaceId,
      t.revision,
      t.event
    ),
  ]
);
