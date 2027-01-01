import { randomUUID } from "node:crypto";
import {
  createPool,
  type Pool,
  type PoolConnection,
  type RowDataPacket,
} from "mysql2/promise";
import { TRPCError } from "@trpc/server";
import {
  legalPackageSchema,
  type LegalPackage,
  type SavedLegalWorkspace,
} from "../shared/legal";
import { assertCaseOwnerId, assertSeparationOfDuties } from "./legal/access";

interface WorkspaceRow extends RowDataPacket {
  id: string;
  ownerId: number;
  revision: number;
  title: string;
  packageJson: string;
  packageHash: string;
  status: SavedLegalWorkspace["status"];
  approvalJson: string | null;
  updatedAt: number;
}

interface RevisionRow extends RowDataPacket {
  workspaceId: string;
  revision: number;
  packageJson: string;
  packageHash: string;
  createdBy: number;
  createdAt: number;
}

interface ReviewerRow extends RowDataPacket {
  reviewerId: number;
  grantedBy: number;
  createdAt: number;
  revokedAt: number | null;
}

type Db = Pool | PoolConnection;

export type LegalWorkspaceEvent =
  | "saved"
  | "approved"
  | "restored"
  | "deleted"
  | "reviewer_granted"
  | "reviewer_revoked";

/**
 * Retention policy (P0-6):
 *  - legal_workspace_revisions: restorable, redacted snapshots; removed when the
 *    owner deletes the workspace (deletion itself needs expectedRevision).
 *  - legal_workspace_versions: content-free audit trail (hash, actor, event,
 *    note). Retained after deletion and never written to public services.
 */
export function withoutOfficialFulltext(pkg: LegalPackage): LegalPackage {
  return {
    ...pkg,
    sources: pkg.sources.map(source => ({ ...source, fullText: "" })),
  };
}

function decode(row: WorkspaceRow): SavedLegalWorkspace {
  return {
    id: row.id,
    revision: Number(row.revision),
    title: row.title,
    updatedAt: Number(row.updatedAt),
    status: row.status,
    packageHash: row.packageHash,
    package: legalPackageSchema.parse(JSON.parse(row.packageJson)),
    approval: row.approvalJson ? JSON.parse(row.approvalJson) : null,
  };
}

export function safeWorkspaceError(error: unknown): never {
  if (error instanceof TRPCError) throw error;
  const code = (error as { code?: string })?.code;
  if (code === "ER_NO_SUCH_TABLE")
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "雲端法律保存尚未部署，需核准後套用 0006／0007 migration；可先本機編輯並匯出研究包。",
    });
  throw new TRPCError({
    code: "INTERNAL_SERVER_ERROR",
    message: "法律研究包儲存服務暫時不可用；資料未宣稱保存成功，請先匯出本機備份。",
  });
}

function notFound(): never {
  throw new TRPCError({ code: "NOT_FOUND", message: "研究包不存在或不屬於目前使用者。" });
}
function stale(): never {
  throw new TRPCError({ code: "CONFLICT", message: "研究包版本已改變，請重新載入；未覆寫較新內容。" });
}

async function writeEvent(
  db: Db,
  args: {
    workspaceId: string;
    revision: number;
    actorId: number;
    event: LegalWorkspaceEvent;
    packageHash: string;
    note?: string | null;
    at: number;
  },
): Promise<void> {
  // Event rows are unique per (workspaceId, revision, event); reviewer events
  // share a revision with the content event, so they use a negated revision key
  // that keeps the audit trail ordered without touching the workspace CAS.
  const revision = args.event === "reviewer_granted" || args.event === "reviewer_revoked"
    ? -args.revision
    : args.revision;
  await db.execute(
    "INSERT INTO legal_workspace_versions (workspaceId,revision,actorId,event,packageHash,note,createdAt) VALUES (?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE note=VALUES(note), createdAt=VALUES(createdAt)",
    [args.workspaceId, revision, args.actorId, args.event, args.packageHash, args.note ?? null, args.at],
  );
}

export function createLegalWorkspaceStore(pool: Pool) {
  const getRow = async (
    db: Db,
    ownerId: number,
    id: string,
    lock = false,
  ): Promise<WorkspaceRow> => {
    const [rows] = await db.execute<WorkspaceRow[]>({
      sql: `SELECT * FROM legal_workspaces WHERE id=? AND ownerId=?${lock ? " FOR UPDATE" : ""}`,
      values: [id, ownerId],
      timeout: 10000,
    });
    if (!rows[0]) notFound();
    return rows[0];
  };

  const activeReviewer = async (
    db: Db,
    workspaceId: string,
    reviewerId: number,
  ): Promise<boolean> => {
    const [rows] = await db.execute<ReviewerRow[]>(
      "SELECT reviewerId FROM legal_workspace_reviewers WHERE workspaceId=? AND reviewerId=? AND revokedAt IS NULL",
      [workspaceId, reviewerId],
    );
    return rows.length > 0;
  };

  const snapshot = async (
    db: Db,
    workspaceId: string,
    revision: number,
    pkg: LegalPackage,
    hash: string,
    actorId: number,
    at: number,
  ) => {
    await db.execute(
      "INSERT INTO legal_workspace_revisions (workspaceId,revision,packageJson,packageHash,createdBy,createdAt) VALUES (?,?,?,?,?,?)",
      [workspaceId, revision, JSON.stringify(withoutOfficialFulltext(pkg)), hash, actorId, at],
    );
  };

  return {
    async availability() {
      try {
        await pool.execute({ sql: "SELECT id FROM legal_workspaces LIMIT 0", timeout: 10000 });
        await pool.execute({ sql: "SELECT workspaceId FROM legal_workspace_revisions LIMIT 0", timeout: 10000 });
        await pool.execute({ sql: "SELECT workspaceId FROM legal_workspace_reviewers LIMIT 0", timeout: 10000 });
        return { available: true };
      } catch {
        return { available: false };
      }
    },

    async list(ownerId: number) {
      assertCaseOwnerId(ownerId);
      try {
        const [rows] = await pool.execute<WorkspaceRow[]>({
          sql: "SELECT id,title,revision,status,updatedAt FROM legal_workspaces WHERE ownerId=? ORDER BY updatedAt DESC LIMIT 50",
          values: [ownerId],
          timeout: 10000,
        });
        return rows.map(r => ({
          id: r.id,
          title: r.title,
          revision: Number(r.revision),
          status: r.status,
          updatedAt: Number(r.updatedAt),
        }));
      } catch (e) {
        return safeWorkspaceError(e);
      }
    },

    async get(ownerId: number, id: string) {
      assertCaseOwnerId(ownerId);
      try {
        return decode(await getRow(pool, ownerId, id));
      } catch (e) {
        return safeWorkspaceError(e);
      }
    },

    /** Case-authorised reviewer only: active grant AND not the owner. */
    async getForApproval(reviewerId: number, id: string) {
      if (!Number.isSafeInteger(reviewerId) || reviewerId <= 0)
        throw new TRPCError({ code: "FORBIDDEN", message: "覆核者無效。" });
      try {
        const [rows] = await pool.execute<WorkspaceRow[]>({
          sql: "SELECT * FROM legal_workspaces WHERE id=?",
          values: [id],
          timeout: 10000,
        });
        const row = rows[0];
        if (!row) notFound();
        assertSeparationOfDuties(Number(row.ownerId), reviewerId);
        if (!(await activeReviewer(pool, id, reviewerId)))
          throw new TRPCError({
            code: "FORBIDDEN",
            message: "需由研究包擁有人於本案件授權 reviewer 覆核；系統管理者角色本身不足以讀取或核准案件內容。",
          });
        return { workspace: decode(row), ownerId: Number(row.ownerId) };
      } catch (e) {
        return safeWorkspaceError(e);
      }
    },

    async reviewers(ownerId: number, id: string) {
      assertCaseOwnerId(ownerId);
      try {
        await getRow(pool, ownerId, id);
        const [rows] = await pool.execute<ReviewerRow[]>(
          "SELECT reviewerId,grantedBy,createdAt,revokedAt FROM legal_workspace_reviewers WHERE workspaceId=? ORDER BY createdAt",
          [id],
        );
        return rows.map(r => ({
          reviewerId: Number(r.reviewerId),
          grantedBy: Number(r.grantedBy),
          createdAt: Number(r.createdAt),
          revokedAt: r.revokedAt === null ? null : Number(r.revokedAt),
        }));
      } catch (e) {
        return safeWorkspaceError(e);
      }
    },

    async grantReviewer(ownerId: number, input: { id: string; reviewerId: number; expectedRevision: number }) {
      assertCaseOwnerId(ownerId);
      assertSeparationOfDuties(ownerId, input.reviewerId);
      let connection: PoolConnection | undefined;
      try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const row = await getRow(connection, ownerId, input.id, true);
        if (Number(row.revision) !== input.expectedRevision) stale();
        const now = Date.now();
        await connection.execute(
          "INSERT INTO legal_workspace_reviewers (workspaceId,reviewerId,grantedBy,createdAt,revokedAt) VALUES (?,?,?,?,NULL) ON DUPLICATE KEY UPDATE grantedBy=VALUES(grantedBy), createdAt=VALUES(createdAt), revokedAt=NULL",
          [input.id, input.reviewerId, ownerId, now],
        );
        await writeEvent(connection, {
          workspaceId: input.id,
          revision: Number(row.revision),
          actorId: ownerId,
          event: "reviewer_granted",
          packageHash: row.packageHash,
          note: `reviewer=${input.reviewerId}`,
          at: now,
        });
        await connection.commit();
        return { granted: true as const, reviewerId: input.reviewerId };
      } catch (e) {
        try {
          await connection?.rollback();
        } catch {
          /* safe */
        }
        return safeWorkspaceError(e);
      } finally {
        connection?.release();
      }
    },

    async revokeReviewer(ownerId: number, input: { id: string; reviewerId: number }) {
      assertCaseOwnerId(ownerId);
      let connection: PoolConnection | undefined;
      try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const row = await getRow(connection, ownerId, input.id, true);
        const now = Date.now();
        const [result] = await connection.execute<RowDataPacket[]>(
          "UPDATE legal_workspace_reviewers SET revokedAt=? WHERE workspaceId=? AND reviewerId=? AND revokedAt IS NULL",
          [now, input.id, input.reviewerId],
        );
        if (!result || (result as { affectedRows?: number }).affectedRows === 0)
          throw new TRPCError({ code: "NOT_FOUND", message: "找不到可撤銷的 reviewer 授權。" });
        await writeEvent(connection, {
          workspaceId: input.id,
          revision: Number(row.revision),
          actorId: ownerId,
          event: "reviewer_revoked",
          packageHash: row.packageHash,
          note: `reviewer=${input.reviewerId}`,
          at: now,
        });
        await connection.commit();
        return { revoked: true as const };
      } catch (e) {
        try {
          await connection?.rollback();
        } catch {
          /* safe */
        }
        return safeWorkspaceError(e);
      } finally {
        connection?.release();
      }
    },

    async save(
      ownerId: number,
      input: { id?: string; expectedRevision?: number; package: LegalPackage; packageHash: string },
    ) {
      assertCaseOwnerId(ownerId);
      const pkg = legalPackageSchema.parse(input.package);
      const id = input.id ?? randomUUID();
      let connection: PoolConnection | undefined;
      try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        let revision = 1;
        const now = Date.now();
        if (input.id) {
          const row = await getRow(connection, ownerId, id, true);
          if (Number(row.revision) !== input.expectedRevision) stale();
          revision = Number(row.revision) + 1;
          await connection.execute(
            "UPDATE legal_workspaces SET revision=?,title=?,packageJson=?,packageHash=?,status='draft',approvalJson=NULL,updatedAt=? WHERE id=? AND ownerId=? AND revision=?",
            [revision, pkg.title, JSON.stringify(withoutOfficialFulltext(pkg)), input.packageHash, now, id, ownerId, row.revision],
          );
        } else {
          const [countRows] = await connection.execute<RowDataPacket[]>(
            "SELECT COUNT(*) AS total FROM legal_workspaces WHERE ownerId=?",
            [ownerId],
          );
          if (Number(countRows[0].total) >= 50)
            throw new TRPCError({ code: "BAD_REQUEST", message: "雲端研究包上限為 50 份，請先匯出及刪除不需要的項目。" });
          await connection.execute(
            "INSERT INTO legal_workspaces (id,ownerId,revision,title,packageJson,packageHash,status,approvalJson,createdAt,updatedAt) VALUES (?,?,?,?,?,?,'draft',NULL,?,?)",
            [id, ownerId, revision, pkg.title, JSON.stringify(withoutOfficialFulltext(pkg)), input.packageHash, now, now],
          );
        }
        await snapshot(connection, id, revision, pkg, input.packageHash, ownerId, now);
        await writeEvent(connection, {
          workspaceId: id,
          revision,
          actorId: ownerId,
          event: "saved",
          packageHash: input.packageHash,
          at: now,
        });
        await connection.commit();
        return {
          id,
          revision,
          title: pkg.title,
          updatedAt: now,
          status: "draft" as const,
          packageHash: input.packageHash,
          package: pkg,
          approval: null,
        };
      } catch (e) {
        try {
          await connection?.rollback();
        } catch {
          /* Do not leak SQL or case content. */
        }
        return safeWorkspaceError(e);
      } finally {
        connection?.release();
      }
    },

    async revisions(ownerId: number, id: string) {
      assertCaseOwnerId(ownerId);
      try {
        await getRow(pool, ownerId, id);
        const [rows] = await pool.execute<RevisionRow[]>(
          "SELECT revision,packageHash,createdBy,createdAt FROM legal_workspace_revisions WHERE workspaceId=? ORDER BY revision DESC LIMIT 50",
          [id],
        );
        return rows.map(r => ({
          revision: Number(r.revision),
          packageHash: r.packageHash,
          createdBy: Number(r.createdBy),
          createdAt: Number(r.createdAt),
        }));
      } catch (e) {
        return safeWorkspaceError(e);
      }
    },

    /** Restore a past snapshot as a NEW draft revision; history is never rewritten. */
    async restore(ownerId: number, input: { id: string; fromRevision: number; expectedRevision: number }) {
      assertCaseOwnerId(ownerId);
      let connection: PoolConnection | undefined;
      try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const row = await getRow(connection, ownerId, input.id, true);
        if (Number(row.revision) !== input.expectedRevision) stale();
        const [snapshots] = await connection.execute<RevisionRow[]>(
          "SELECT * FROM legal_workspace_revisions WHERE workspaceId=? AND revision=?",
          [input.id, input.fromRevision],
        );
        const from = snapshots[0];
        if (!from) notFound();
        const revision = Number(row.revision) + 1;
        const now = Date.now();
        const pkg = legalPackageSchema.parse(JSON.parse(from.packageJson));
        await connection.execute(
          "UPDATE legal_workspaces SET revision=?,title=?,packageJson=?,packageHash=?,status='draft',approvalJson=NULL,updatedAt=? WHERE id=? AND ownerId=? AND revision=?",
          [revision, pkg.title, from.packageJson, from.packageHash, now, input.id, ownerId, row.revision],
        );
        await snapshot(connection, input.id, revision, pkg, from.packageHash, ownerId, now);
        await writeEvent(connection, {
          workspaceId: input.id,
          revision,
          actorId: ownerId,
          event: "restored",
          packageHash: from.packageHash,
          note: `from=v${input.fromRevision}`,
          at: now,
        });
        await connection.commit();
        return {
          id: input.id,
          revision,
          title: pkg.title,
          updatedAt: now,
          status: "draft" as const,
          packageHash: from.packageHash,
          package: pkg,
          approval: null,
        };
      } catch (e) {
        try {
          await connection?.rollback();
        } catch {
          /* safe */
        }
        return safeWorkspaceError(e);
      } finally {
        connection?.release();
      }
    },

    async approve(input: {
      id: string;
      expectedRevision: number;
      packageHash: string;
      reviewerId: number;
      note: string;
    }) {
      if (!input.note.trim())
        throw new TRPCError({ code: "BAD_REQUEST", message: "人工覆核必須記錄法律及個資確認意見。" });
      let connection: PoolConnection | undefined;
      try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const [rows] = await connection.execute<WorkspaceRow[]>(
          "SELECT * FROM legal_workspaces WHERE id=? FOR UPDATE",
          [input.id],
        );
        const row = rows[0];
        if (!row) notFound();
        assertSeparationOfDuties(Number(row.ownerId), input.reviewerId);
        if (!(await activeReviewer(connection, input.id, input.reviewerId)))
          throw new TRPCError({ code: "FORBIDDEN", message: "此覆核者沒有本案件的授權。" });
        if (Number(row.revision) !== input.expectedRevision || row.packageHash !== input.packageHash) stale();
        if (row.status === "approved")
          throw new TRPCError({ code: "CONFLICT", message: "此版本已核准，不重複登錄審核。" });
        const now = Date.now();
        const approval = {
          reviewerId: input.reviewerId,
          reviewedAt: now,
          note: input.note,
          packageHash: input.packageHash,
        };
        await connection.execute(
          "UPDATE legal_workspaces SET status='approved',approvalJson=?,updatedAt=? WHERE id=? AND revision=? AND packageHash=?",
          [JSON.stringify(approval), now, input.id, input.expectedRevision, input.packageHash],
        );
        await writeEvent(connection, {
          workspaceId: input.id,
          revision: input.expectedRevision,
          actorId: input.reviewerId,
          event: "approved",
          packageHash: input.packageHash,
          note: input.note,
          at: now,
        });
        await connection.commit();
        return { ...decode(row), status: "approved" as const, approval, updatedAt: now };
      } catch (e) {
        try {
          await connection?.rollback();
        } catch {
          /* Safe failure. */
        }
        return safeWorkspaceError(e);
      } finally {
        connection?.release();
      }
    },

    /**
     * Delete removes content (workspace, snapshots, grants) but retains the
     * content-free audit events with a terminal 'deleted' event (P0-6).
     */
    async remove(ownerId: number, id: string, expectedRevision: number) {
      assertCaseOwnerId(ownerId);
      let connection: PoolConnection | undefined;
      try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const row = await getRow(connection, ownerId, id, true);
        if (Number(row.revision) !== expectedRevision) stale();
        const now = Date.now();
        await writeEvent(connection, {
          workspaceId: id,
          revision: Number(row.revision),
          actorId: ownerId,
          event: "deleted",
          packageHash: row.packageHash,
          note: null,
          at: now,
        });
        await connection.execute("DELETE FROM legal_workspace_revisions WHERE workspaceId=?", [id]);
        await connection.execute("DELETE FROM legal_workspace_reviewers WHERE workspaceId=?", [id]);
        await connection.execute(
          "DELETE FROM legal_workspaces WHERE id=? AND ownerId=? AND revision=?",
          [id, ownerId, expectedRevision],
        );
        await connection.commit();
        return { removed: true as const, auditEventsRetained: true as const };
      } catch (e) {
        try {
          await connection?.rollback();
        } catch {
          /* Safe failure. */
        }
        return safeWorkspaceError(e);
      } finally {
        connection?.release();
      }
    },
  };
}
export type LegalWorkspaceStore = ReturnType<typeof createLegalWorkspaceStore>;
let store: LegalWorkspaceStore | null = null;
export function getLegalWorkspaceStore() {
  if (store) return store;
  if (!process.env.DATABASE_URL)
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "雲端法律研究包資料庫未設定。" });
  const pool = createPool({
    uri: process.env.DATABASE_URL,
    connectionLimit: 4,
    maxIdle: 2,
    idleTimeout: 240000,
    connectTimeout: 10000,
  });
  store = createLegalWorkspaceStore(pool);
  return store;
}
