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
        "雲端法律保存尚未部署，需核准後套用 0006 migration；可先本機編輯並匯出研究包。",
    });
  throw new TRPCError({
    code: "INTERNAL_SERVER_ERROR",
    message:
      "法律研究包儲存服務暫時不可用；資料未宣稱保存成功，請先匯出本機備份。",
  });
}
function notFound(): never {
  throw new TRPCError({
    code: "NOT_FOUND",
    message: "研究包不存在或不屬於目前使用者。",
  });
}
function stale(): never {
  throw new TRPCError({
    code: "CONFLICT",
    message: "研究包版本已改變，請重新載入；未覆寫較新內容。",
  });
}

export function createLegalWorkspaceStore(pool: Pool) {
  const getRow = async (
    db: Pool | PoolConnection,
    ownerId: number,
    id: string,
    lock = false
  ) => {
    const [rows] = await db.execute<WorkspaceRow[]>({
      sql: `SELECT * FROM legal_workspaces WHERE id=? AND ownerId=?${lock ? " FOR UPDATE" : ""}`,
      values: [id, ownerId],
      timeout: 10000,
    });
    if (!rows[0]) notFound();
    return rows[0];
  };
  return {
    async availability() {
      try {
        await pool.execute({
          sql: "SELECT id FROM legal_workspaces LIMIT 0",
          timeout: 10000,
        });
        return { available: true };
      } catch {
        return { available: false };
      }
    },
    async list(ownerId: number) {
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
      try {
        return decode(await getRow(pool, ownerId, id));
      } catch (e) {
        return safeWorkspaceError(e);
      }
    },
    async getForApproval(reviewerRole: string, id: string) {
      if (reviewerRole !== "admin")
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "僅管理者可人工覆核。",
        });
      try {
        const [rows] = await pool.execute<WorkspaceRow[]>({
          sql: "SELECT * FROM legal_workspaces WHERE id=?",
          values: [id],
          timeout: 10000,
        });
        if (!rows[0]) notFound();
        return { workspace: decode(rows[0]), ownerId: rows[0].ownerId };
      } catch (e) {
        return safeWorkspaceError(e);
      }
    },
    async save(
      ownerId: number,
      input: {
        id?: string;
        expectedRevision?: number;
        package: LegalPackage;
        packageHash: string;
      }
    ) {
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
          if (row.revision !== input.expectedRevision) stale();
          revision = Number(row.revision) + 1;
          await connection.execute(
            "UPDATE legal_workspaces SET revision=?,title=?,packageJson=?,packageHash=?,status='draft',approvalJson=NULL,updatedAt=? WHERE id=? AND ownerId=? AND revision=?",
            [
              revision,
              pkg.title,
              JSON.stringify(withoutOfficialFulltext(pkg)),
              input.packageHash,
              now,
              id,
              ownerId,
              row.revision,
            ]
          );
        } else {
          const [countRows] = await connection.execute<RowDataPacket[]>(
            "SELECT COUNT(*) AS total FROM legal_workspaces WHERE ownerId=?",
            [ownerId]
          );
          if (Number(countRows[0].total) >= 50)
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "雲端研究包上限為 50 份，請先匯出及刪除不需要的項目。",
            });
          await connection.execute(
            "INSERT INTO legal_workspaces (id,ownerId,revision,title,packageJson,packageHash,status,approvalJson,createdAt,updatedAt) VALUES (?,?,?,?,?,?,'draft',NULL,?,?)",
            [
              id,
              ownerId,
              revision,
              pkg.title,
              JSON.stringify(withoutOfficialFulltext(pkg)),
              input.packageHash,
              now,
              now,
            ]
          );
        }
        await connection.execute(
          "INSERT INTO legal_workspace_versions (workspaceId,revision,actorId,event,packageHash,note,createdAt) VALUES (?,?,?,'saved',?,NULL,?)",
          [id, revision, ownerId, input.packageHash, now]
        );
        await connection.commit();
        // Return the live RAM input to this caller; official fulltext was not stored.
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
    async approve(input: {
      id: string;
      expectedRevision: number;
      packageHash: string;
      reviewerId: number;
      reviewerRole: string;
      note: string;
    }) {
      if (input.reviewerRole !== "admin")
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "僅管理者可人工覆核。",
        });
      if (!input.note.trim())
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "人工覆核必須記錄法律及個資確認意見。",
        });
      let connection: PoolConnection | undefined;
      try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const [rows] = await connection.execute<WorkspaceRow[]>(
          "SELECT * FROM legal_workspaces WHERE id=? FOR UPDATE",
          [input.id]
        );
        const row = rows[0];
        if (!row) notFound();
        if (
          Number(row.revision) !== input.expectedRevision ||
          row.packageHash !== input.packageHash
        )
          stale();
        if (row.status === "approved")
          throw new TRPCError({
            code: "CONFLICT",
            message: "此版本已核准，不重複登錄審核。",
          });
        const now = Date.now();
        const approval = {
          reviewerId: input.reviewerId,
          reviewedAt: now,
          note: input.note,
          packageHash: input.packageHash,
        };
        await connection.execute(
          "UPDATE legal_workspaces SET status='approved',approvalJson=?,updatedAt=? WHERE id=? AND revision=? AND packageHash=?",
          [
            JSON.stringify(approval),
            now,
            input.id,
            input.expectedRevision,
            input.packageHash,
          ]
        );
        await connection.execute(
          "INSERT INTO legal_workspace_versions (workspaceId,revision,actorId,event,packageHash,note,createdAt) VALUES (?,?,?,'approved',?,?,?)",
          [
            input.id,
            input.expectedRevision,
            input.reviewerId,
            input.packageHash,
            input.note,
            now,
          ]
        );
        await connection.commit();
        return {
          ...decode(row),
          status: "approved" as const,
          approval,
          updatedAt: now,
        };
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
    async remove(ownerId: number, id: string, expectedRevision: number) {
      let connection: PoolConnection | undefined;
      try {
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const row = await getRow(connection, ownerId, id, true);
        if (Number(row.revision) !== expectedRevision) stale();
        await connection.execute(
          "DELETE FROM legal_workspace_versions WHERE workspaceId=?",
          [id]
        );
        await connection.execute(
          "DELETE FROM legal_workspaces WHERE id=? AND ownerId=? AND revision=?",
          [id, ownerId, expectedRevision]
        );
        await connection.commit();
        return { removed: true as const };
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
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "雲端法律研究包資料庫未設定。",
    });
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
