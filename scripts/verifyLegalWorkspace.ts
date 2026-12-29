import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createPool, type RowDataPacket } from "mysql2/promise";
import { createHash } from "node:crypto";
import { createLegalWorkspaceStore } from "../server/legalWorkspaceStore";
import { emptyLegalPackage, legalPackageSchema } from "../shared/legal";

if (process.env.MANUS_WEBDEV_TEST_ACTIVE !== "1")
  throw new Error(
    "此驗證僅可在 manus-webdev-test 隔離資料庫執行，禁止連線正式庫。"
  );
if (!process.env.DATABASE_URL) throw new Error("隔離資料庫未設定");
const pool = createPool({ uri: process.env.DATABASE_URL, connectionLimit: 2 });
const store = createLegalWorkspaceStore(pool);
try {
  const migration = await readFile(
    new URL("../drizzle/0006_legal_workspaces.sql", import.meta.url),
    "utf8"
  );
  for (let repeat = 0; repeat < 2; repeat++) {
    for (const statement of migration.split("--> statement-breakpoint"))
      await pool.query(statement);
  }
  console.log("PASS 0006 migration 可重跑兩次");
  const pkg = legalPackageSchema.parse({
    ...emptyLegalPackage("2026-12-30"),
    title: "合成研究包",
    sources: [
      {
        id: "s1",
        kind: "material",
        title: "合成官方來源",
        url: "",
        fullText: "不應保存在 DB 的完整來源原文",
        textHash: "a".repeat(64),
      },
    ],
  });
  const hash = createHash("sha256").update(JSON.stringify(pkg)).digest("hex");
  const saved = await store.save(11, { package: pkg, packageHash: hash });
  assert.equal(saved.revision, 1);
  assert.equal((await store.list(11)).length, 1);
  assert.equal((await store.list(22)).length, 0);
  await assert.rejects(
    store.get(22, saved.id),
    e => (e as { code?: string }).code === "NOT_FOUND"
  );
  await assert.rejects(
    store.save(22, {
      id: saved.id,
      expectedRevision: 1,
      package: pkg,
      packageHash: hash,
    }),
    e => (e as { code?: string }).code === "NOT_FOUND"
  );
  console.log("PASS owner 隔離與越權拒絕");
  const loaded = await store.get(11, saved.id);
  assert.equal(loaded.package.sources[0].fullText, "");
  assert.equal(loaded.package.sources[0].textHash, "a".repeat(64));
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT packageJson FROM legal_workspaces WHERE id=?",
    [saved.id]
  );
  assert.equal(
    rows[0].packageJson.includes("不應保存在 DB 的完整來源原文"),
    false
  );
  console.log("PASS 官方全文不入會員 DB，保留 hash");
  await assert.rejects(
    store.approve({
      id: saved.id,
      expectedRevision: 1,
      packageHash: hash,
      reviewerId: 22,
      reviewerRole: "user",
      note: "不合法",
    }),
    e => (e as { code?: string }).code === "FORBIDDEN"
  );
  const approved = await store.approve({
    id: saved.id,
    expectedRevision: 1,
    packageHash: hash,
    reviewerId: 33,
    reviewerRole: "admin",
    note: "僅 DAO 狀態測試，API 尚需來源刷新與支持閘。",
  });
  assert.equal(approved.approval?.packageHash, hash);
  await assert.rejects(
    store.approve({
      id: saved.id,
      expectedRevision: 1,
      packageHash: hash,
      reviewerId: 33,
      reviewerRole: "admin",
      note: "重複核准",
    }),
    e => (e as { code?: string }).code === "CONFLICT"
  );
  console.log("PASS 審核角色、版 hash 鎖定、避免重複審核");
  const updated = await store.save(11, {
    id: saved.id,
    expectedRevision: 1,
    package: { ...pkg, title: "更新版" },
    packageHash: "b".repeat(64),
  });
  assert.equal(updated.revision, 2);
  assert.equal(updated.status, "draft");
  assert.equal(updated.approval, null);
  await assert.rejects(
    store.save(11, {
      id: saved.id,
      expectedRevision: 1,
      package: pkg,
      packageHash: hash,
    }),
    e => (e as { code?: string }).code === "CONFLICT"
  );
  await assert.rejects(
    store.approve({
      id: saved.id,
      expectedRevision: 1,
      packageHash: hash,
      reviewerId: 33,
      reviewerRole: "admin",
      note: "舊版核准",
    }),
    e => (e as { code?: string }).code === "CONFLICT"
  );
  console.log("PASS CAS 更新、失效舊核准及拒絕競態");
  const [events] = await pool.query<RowDataPacket[]>(
    "SELECT event,revision FROM legal_workspace_versions WHERE workspaceId=? ORDER BY id",
    [saved.id]
  );
  assert.equal(events.length, 3);
  await assert.rejects(
    store.remove(22, saved.id, 2),
    e => (e as { code?: string }).code === "NOT_FOUND"
  );
  await assert.rejects(
    store.remove(11, saved.id, 1),
    e => (e as { code?: string }).code === "CONFLICT"
  );
  await store.remove(11, saved.id, 2);
  assert.equal((await store.list(11)).length, 0);
  console.log("PASS 帳本與 owner/CAS 刪除");
} finally {
  await pool.end();
}
