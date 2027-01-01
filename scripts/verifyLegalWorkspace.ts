/**
 * Isolated-DB drill for the governed legal workspace store (P0-4 / P0-6).
 *
 * Only runs against the disposable manus-webdev-test / sandbox MariaDB declared by
 * DATABASE_URL with MANUS_WEBDEV_TEST_ACTIVE=1. It never touches production data.
 * All packages are synthetic; no official full text or real case material is used.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createPool, type RowDataPacket } from "mysql2/promise";
import { createHash } from "node:crypto";
import { createLegalWorkspaceStore } from "../server/legalWorkspaceStore";
import { assertHumanCaseActor } from "../server/legal/access";
import { emptyLegalPackage, legalPackageSchema } from "../shared/legal";

if (process.env.MANUS_WEBDEV_TEST_ACTIVE !== "1")
  throw new Error(
    "此驗證僅可在 manus-webdev-test 隔離資料庫執行，禁止連線正式庫。"
  );
if (!process.env.DATABASE_URL) throw new Error("隔離資料庫未設定");
const pool = createPool({ uri: process.env.DATABASE_URL, connectionLimit: 2 });
const store = createLegalWorkspaceStore(pool);

const code = (expected: string) => (e: unknown) => (e as { code?: string }).code === expected;

try {
  for (const file of ["0006_legal_workspaces.sql", "0007_legal_governance.sql"]) {
    const migration = await readFile(new URL(`../drizzle/${file}`, import.meta.url), "utf8");
    for (let repeat = 0; repeat < 2; repeat++)
      for (const statement of migration.split("--> statement-breakpoint"))
        if (statement.trim()) await pool.query(statement);
    console.log(`PASS ${file} migration 可重跑兩次（冪等）`);
  }

  // P0-4: cron/system sessions never reach the store.
  assert.throws(() => assertHumanCaseActor({ id: -1, isCron: true, openId: "cron_x" }), code("FORBIDDEN"));
  assert.throws(() => assertHumanCaseActor({ id: 5, openId: "cron_abc" }), code("FORBIDDEN"));
  await assert.rejects(store.list(-1), code("FORBIDDEN"));
  await assert.rejects(
    store.save(-1, { package: emptyLegalPackage("2026-12-30"), packageHash: "0".repeat(64) }),
    code("FORBIDDEN"),
  );
  console.log("PASS cron／系統帳號於 middleware 與 DAO 雙層拒絕");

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
  await assert.rejects(store.get(22, saved.id), code("NOT_FOUND"));
  await assert.rejects(store.revisions(22, saved.id), code("NOT_FOUND"));
  await assert.rejects(
    store.save(22, { id: saved.id, expectedRevision: 1, package: pkg, packageHash: hash }),
    code("NOT_FOUND"),
  );
  console.log("PASS owner 隔離與越權拒絕（get／save／revisions）");

  const loaded = await store.get(11, saved.id);
  assert.equal(loaded.package.sources[0].fullText, "");
  const [rows] = await pool.query<RowDataPacket[]>("SELECT packageJson FROM legal_workspaces WHERE id=?", [saved.id]);
  assert.equal(rows[0].packageJson.includes("不應保存在 DB 的完整來源原文"), false);
  const [snapRows] = await pool.query<RowDataPacket[]>("SELECT packageJson FROM legal_workspace_revisions WHERE workspaceId=?", [saved.id]);
  assert.ok(snapRows.every(row => !row.packageJson.includes("不應保存在 DB 的完整來源原文")));
  console.log("PASS 官方全文不入會員 DB 與快照，保留 hash");

  // P0-4: owner / reviewer / system-admin separation.
  await assert.rejects(
    store.getForApproval(11, saved.id),
    code("FORBIDDEN"),
    "owner 不得覆核自己的研究包",
  );
  await assert.rejects(store.getForApproval(33, saved.id), code("FORBIDDEN"), "未授權 reviewer 即使為 admin 角色也拒絕");
  await assert.rejects(store.approve({ id: saved.id, expectedRevision: 1, packageHash: hash, reviewerId: 11, note: "owner 自核" }), code("FORBIDDEN"));
  await assert.rejects(store.approve({ id: saved.id, expectedRevision: 1, packageHash: hash, reviewerId: 33, note: "未授權" }), code("FORBIDDEN"));
  await assert.rejects(store.grantReviewer(11, { id: saved.id, reviewerId: 11, expectedRevision: 1 }), code("FORBIDDEN"));
  await assert.rejects(store.grantReviewer(22, { id: saved.id, reviewerId: 33, expectedRevision: 1 }), code("NOT_FOUND"));
  assert.deepEqual(await store.grantReviewer(11, { id: saved.id, reviewerId: 33, expectedRevision: 1 }), { granted: true, reviewerId: 33 });
  const granted = await store.getForApproval(33, saved.id);
  assert.equal(granted.ownerId, 11);
  const approved = await store.approve({
    id: saved.id,
    expectedRevision: 1,
    packageHash: hash,
    reviewerId: 33,
    note: "僅 DAO 狀態測試，API 尚需來源刷新與支持閘。",
  });
  assert.equal(approved.approval?.packageHash, hash);
  await assert.rejects(
    store.approve({ id: saved.id, expectedRevision: 1, packageHash: hash, reviewerId: 33, note: "重複核准" }),
    code("CONFLICT"),
  );
  console.log("PASS 職責分離、案件授權 reviewer、版 hash 鎖定、避免重複核准");

  // P0-6: revisions + restore as a NEW draft; approval never carried over.
  const updated = await store.save(11, {
    id: saved.id,
    expectedRevision: 1,
    package: { ...pkg, title: "更新版" },
    packageHash: "b".repeat(64),
  });
  assert.equal(updated.revision, 2);
  assert.equal(updated.status, "draft");
  assert.equal(updated.approval, null);
  await assert.rejects(store.save(11, { id: saved.id, expectedRevision: 1, package: pkg, packageHash: hash }), code("CONFLICT"));
  const revisions = await store.revisions(11, saved.id);
  assert.deepEqual(revisions.map(item => item.revision).sort(), [1, 2]);
  await assert.rejects(store.restore(22, { id: saved.id, fromRevision: 1, expectedRevision: 2 }), code("NOT_FOUND"));
  await assert.rejects(store.restore(11, { id: saved.id, fromRevision: 1, expectedRevision: 1 }), code("CONFLICT"));
  await assert.rejects(store.restore(11, { id: saved.id, fromRevision: 9, expectedRevision: 2 }), code("NOT_FOUND"));
  const restored = await store.restore(11, { id: saved.id, fromRevision: 1, expectedRevision: 2 });
  assert.equal(restored.revision, 3);
  assert.equal(restored.status, "draft");
  assert.equal(restored.approval, null);
  assert.equal(restored.package.title, pkg.title);
  assert.equal(restored.packageHash, hash);
  console.log("PASS 還原為新修訂、舊核准不沿用、CAS 競態拒絕");

  // Revoked grant can no longer approve.
  assert.deepEqual(await store.revokeReviewer(11, { id: saved.id, reviewerId: 33 }), { revoked: true });
  await assert.rejects(store.getForApproval(33, saved.id), code("FORBIDDEN"));
  console.log("PASS 撤銷覆核授權後立即失效");

  // Delete: content removed, content-free events retained with a terminal 'deleted'.
  await assert.rejects(store.remove(22, saved.id, 3), code("NOT_FOUND"));
  await assert.rejects(store.remove(11, saved.id, 1), code("CONFLICT"));
  const removed = await store.remove(11, saved.id, 3);
  assert.equal(removed.auditEventsRetained, true);
  assert.equal((await store.list(11)).length, 0);
  const [events] = await pool.query<RowDataPacket[]>(
    "SELECT event FROM legal_workspace_versions WHERE workspaceId=? ORDER BY id",
    [saved.id],
  );
  const names = events.map(row => row.event);
  for (const expected of ["saved", "approved", "reviewer_granted", "restored", "reviewer_revoked", "deleted"])
    assert.ok(names.includes(expected), `事件缺少 ${expected}`);
  assert.equal(names.at(-1), "deleted");
  const [leftRevisions] = await pool.query<RowDataPacket[]>("SELECT 1 FROM legal_workspace_revisions WHERE workspaceId=?", [saved.id]);
  const [leftGrants] = await pool.query<RowDataPacket[]>("SELECT 1 FROM legal_workspace_reviewers WHERE workspaceId=?", [saved.id]);
  assert.equal(leftRevisions.length, 0);
  assert.equal(leftGrants.length, 0);
  console.log("PASS 刪除內容、授權與快照並保留必要無內容事件");
} finally {
  await pool.end();
}
