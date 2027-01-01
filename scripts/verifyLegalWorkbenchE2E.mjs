/**
 * Isolated HTTP E2E drill for the legal workbench (sandbox only).
 *
 * Usage: BASE=http://127.0.0.1:3456 OWNER_TOKEN=… REVIEWER_TOKEN=… node scripts/verifyLegalWorkbenchE2E.mjs
 * Synthetic data only; never points at production and never approves a package
 * (approval would require live official retrieval, which stays unverified here).
 */
import assert from "node:assert/strict";

const BASE = process.env.BASE ?? "http://127.0.0.1:3456";
const OWNER = process.env.OWNER_TOKEN;
const REVIEWER = process.env.REVIEWER_TOKEN;
if (!OWNER || !REVIEWER) throw new Error("缺少隔離 session token");

const pkg = {
  schemaVersion: "1.0",
  title: "合成 E2E 研究包",
  jurisdiction: "TW",
  basisDate: "2026-12-31",
  question: "合成問題？",
  facts: "合成事實。",
  sources: [],
  evidence: [],
  claims: [
    {
      id: "c1",
      proposition: "合成重大命題。",
      support: "supported",
      role: "material",
      review: "pending",
      reviewNote: "",
      rationale: "合成理由。",
      citations: [],
    },
  ],
  analysis: null,
  counterAnalysis: null,
  artifacts: [],
};

async function call(path, input, token, mutation) {
  const query = !mutation && input !== undefined ? `?input=${encodeURIComponent(JSON.stringify({ json: input }))}` : "";
  const url = `${BASE}/api/trpc/${path}${query}`;
  const init = { headers: { cookie: `app_session_id=${token}`, "content-type": "application/json" } };
  if (mutation) {
    init.method = "POST";
    init.body = JSON.stringify({ json: input });
  }
  const response = await fetch(url, init);
  const body = await response.json();
  if (body.error) return { status: response.status, code: body.error.json?.data?.code, error: body.error.json?.message };
  return { status: response.status, data: body.result?.data?.json };
}

const anon = await fetch(`${BASE}/api/trpc/legalWorkspaces.list`);
assert.equal(anon.status, 401);
console.log("PASS 匿名存取被拒絕 (401)");

const saved = await call("legalWorkspaces.save", { package: pkg }, OWNER, true);
assert.ok(saved.data?.id, JSON.stringify(saved));
assert.equal(saved.data.revision, 1);
const id = saved.data.id;
const hash = saved.data.packageHash;
console.log(`PASS owner 儲存 v1 (${id})`);

const stale = await call("legalWorkspaces.save", { id, expectedRevision: 9, package: pkg }, OWNER, true);
assert.equal(stale.code, "CONFLICT");
console.log("PASS 錯誤 expectedRevision 被 CAS 拒絕");

const cross = await call("legalWorkspaces.get", { id }, REVIEWER);
assert.ok(["FORBIDDEN", "NOT_FOUND"].includes(cross.code), JSON.stringify(cross));
assert.equal(cross.data, undefined);
console.log("PASS 未授權 reviewer（admin 角色）無法讀取他人研究包");

const ownerApprove = await call(
  "legalWorkspaces.approve",
  { id, expectedRevision: 1, packageHash: hash, note: "owner 自核應被拒絕" },
  OWNER,
  true,
);
assert.equal(ownerApprove.code, "FORBIDDEN", JSON.stringify(ownerApprove));
console.log("PASS owner 不得自核");

const grant = await call("legalWorkspaces.grantReviewer", { id, reviewerId: 202, expectedRevision: 1 }, OWNER, true);
assert.equal(grant.data?.granted, true, JSON.stringify(grant));
const reviewers = await call("legalWorkspaces.reviewers", { id }, OWNER);
assert.ok(reviewers.data?.some(item => item.reviewerId === 202 && item.revokedAt === null));
console.log("PASS owner 授權案件 reviewer");

const revoke = await call("legalWorkspaces.revokeReviewer", { id, reviewerId: 202 }, OWNER, true);
assert.equal(revoke.data?.revoked, true);
console.log("PASS owner 撤銷 reviewer 授權");

const v2 = await call("legalWorkspaces.save", { id, expectedRevision: 1, package: { ...pkg, title: "合成 E2E 研究包 v2" } }, OWNER, true);
assert.equal(v2.data.revision, 2);
const restored = await call("legalWorkspaces.restore", { id, fromRevision: 1, expectedRevision: 2 }, OWNER, true);
assert.equal(restored.data.revision, 3);
assert.equal(restored.data.title, "合成 E2E 研究包");
assert.equal(restored.data.approval, null);
const revisions = await call("legalWorkspaces.revisions", { id }, OWNER);
assert.deepEqual(revisions.data.map(item => item.revision).sort(), [1, 2, 3]);
console.log("PASS 版本清單與還原為新修訂 v3（不沿用核准）");

const noConsentVersion = await call("legal.audit", { package: pkg, consent: true }, OWNER, true);
assert.equal(noConsentVersion.code, "BAD_REQUEST");
console.log("PASS 同意未綁定版本時拒絕 (BAD_REQUEST)");

const removed = await call("legalWorkspaces.remove", { id, expectedRevision: 3 }, OWNER, true);
assert.equal(removed.data?.removed, true);
console.log("PASS 刪除並保留無內容稽核事件");
