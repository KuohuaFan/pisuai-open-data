import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyLegalPackage, type SavedLegalWorkspace } from "../shared/legal";
import type { TrpcContext } from "./_core/context";

const mock = vi.hoisted(() => ({
  save: vi.fn(), list: vi.fn(), get: vi.fn(), remove: vi.fn(), availability: vi.fn(),
  getForApproval: vi.fn(), approve: vi.fn(), audit: vi.fn(), hash: vi.fn(), refresh: vi.fn(),
}));
vi.mock("./legalWorkspaceStore", async () => {
  const { TRPCError } = await import("@trpc/server");
  return { getLegalWorkspaceStore: () => ({
    save: mock.save, list: mock.list, get: mock.get, remove: mock.remove,
    availability: mock.availability, approve: mock.approve,
    // Case-scoped reviewer model (P0-4): only a granted, non-owner reviewer may approve.
    getForApproval: (actorId: number, id: string) =>
      actorId === 11 || actorId === 99
        ? Promise.reject(new TRPCError({ code: "FORBIDDEN", message: "不在本案件覆核授權" }))
        : mock.getForApproval(actorId, id),
  }) };
});
vi.mock("./legal/service", () => ({
  hashLegalPackage: mock.hash, auditLegalPackage: mock.audit, refreshSourcesForApproval: mock.refresh,
}));
import { legalWorkspacesRouter } from "./routers/legalWorkspaces";
const pkg = emptyLegalPackage("2026-12-30");
const hash = "a".repeat(64);
const snapshot: SavedLegalWorkspace = { id: "workspace-1", title: pkg.title, revision: 1, status: "draft", updatedAt: 1, package: pkg, packageHash: hash, approval: null };
function caller(role: "user" | "admin" | null) {
  return legalWorkspacesRouter.createCaller({ user: role ? { id: role === "admin" ? 33 : 11, role } : null, req: {}, res: {} } as TrpcContext);
}
beforeEach(() => {
  vi.resetAllMocks();
  mock.hash.mockReturnValue(hash);
  mock.refresh.mockResolvedValue(pkg);
  mock.audit.mockReturnValue({ status: "review_ready", findings: [] });
  mock.getForApproval.mockResolvedValue({ workspace: snapshot, ownerId: 11 });
  mock.save.mockResolvedValue(snapshot); mock.approve.mockResolvedValue({ ...snapshot, status: "approved" });
});
describe("legal workspace server authorization", () => {
  it("anonymous callers cannot save or read case data", async () => {
    await expect(caller(null).save({ package: pkg })).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    await expect(caller(null).list()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(mock.save).not.toHaveBeenCalled(); expect(mock.list).not.toHaveBeenCalled();
  });
  it("a non-granted user (and the owner) cannot approve; no source call occurs", async () => {
    await expect(caller("user").approve({ id: snapshot.id, expectedRevision: 1, packageHash: hash, note: "人工核准意見至少十字以上" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(mock.refresh).not.toHaveBeenCalled(); expect(mock.approve).not.toHaveBeenCalled();
  });
  it("save derives owner and hash server-side and refuses supplied privilege fields", async () => {
    await caller("user").save({ package: pkg });
    expect(mock.save).toHaveBeenCalledWith(11, { package: pkg, packageHash: hash });
    await expect(caller("user").save({ package: pkg, ownerId: 33, status: "approved" } as never)).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("updates without expected revision are rejected", async () => {
    await expect(caller("user").save({ id: snapshot.id, package: pkg })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(mock.save).not.toHaveBeenCalled();
  });
  it("stale review cannot trigger source refresh or approval", async () => {
    await expect(caller("admin").approve({ id: snapshot.id, expectedRevision: 2, packageHash: hash, note: "人工核准意見至少十字以上" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mock.refresh).not.toHaveBeenCalled();
  });
  it("source refresh failure blocks approval", async () => {
    mock.refresh.mockRejectedValue(new Error("official source unavailable"));
    await expect(caller("admin").approve({ id: snapshot.id, expectedRevision: 1, packageHash: hash, note: "人工核准意見至少十字以上" })).rejects.toThrow();
    expect(mock.approve).not.toHaveBeenCalled();
  });
  it("missing support is blocked even when source exists", async () => {
    mock.audit.mockReturnValue({ status: "blocked", findings: [{ code: "NO_SUPPORT" }] });
    await expect(caller("admin").approve({ id: snapshot.id, expectedRevision: 1, packageHash: hash, note: "人工核准意見至少十字以上" })).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(mock.approve).not.toHaveBeenCalled();
  });
  it("source changes invalidate review hash", async () => {
    mock.hash.mockReturnValue("b".repeat(64));
    await expect(caller("admin").approve({ id: snapshot.id, expectedRevision: 1, packageHash: hash, note: "人工核准意見至少十字以上" })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(mock.approve).not.toHaveBeenCalled();
  });
  it("checks attestation with source owner, then records actual admin", async () => {
    await caller("admin").approve({ id: snapshot.id, expectedRevision: 1, packageHash: hash, note: "人工確認法律依據與個資使用資格" });
    expect(mock.refresh).toHaveBeenCalledWith(pkg, 11);
    expect(mock.audit).toHaveBeenCalledWith(pkg, 11);
    expect(mock.approve).toHaveBeenCalledWith(expect.objectContaining({ reviewerId: 33, packageHash: hash, expectedRevision: 1 }));
    expect(mock.approve).toHaveBeenCalledWith(expect.not.objectContaining({ reviewerRole: expect.anything() }));
  });
});
