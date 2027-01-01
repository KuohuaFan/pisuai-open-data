import { LEGAL_CONSENT_VERSION } from "../shared/legal";
import { beforeEach, describe, expect, it, vi } from "vitest";
const { search } = vi.hoisted(() => ({ search: vi.fn() }));
vi.mock("./legal/statutes", async importOriginal => ({
  ...(await importOriginal<typeof import("./legal/statutes")>()),
  searchOfficialStatutes: search,
}));
import { emptyLegalPackage } from "../shared/legal";
import { legalRouter } from "./routers/legal";
import { OfficialStatuteSearchError } from "./legal/statutes";
const caller = (user: any = { id: 9, role: "user" }) =>
  legalRouter.createCaller({ user, req: {}, res: {} } as any);
describe("official statutes protected router", () => {
  beforeEach(() => {
    search.mockReset();
  });
  it("rejects anonymous calls before official request", async () => {
    await expect(
      caller(null).searchStatutes({ q: "民法", kind: "law" })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    expect(search).not.toHaveBeenCalled();
  });
  it("returns candidate metadata without changing status or sending case data", async () => {
    const candidate = {
      id: "moj-B0000001",
      title: "民法",
      url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?PCode=B0000001",
      pcode: "B0000001",
      modifiedDate: "20260817",
      effectiveDateRaw: "99991231",
      effectiveNote: "另定施行日",
      status: "candidate",
      snapshotUpdateDate: "2026/12/24",
      zipHash: "a".repeat(64),
    };
    search.mockResolvedValue([candidate]);
    expect(
      await caller().searchStatutes({ q: " 民法 ", kind: "law", limit: 20 })
    ).toEqual([candidate]);
    expect(search).toHaveBeenCalledWith({ q: "民法", kind: "law", limit: 20 });
  });
  it("rejects invalid and extra input without fetching", async () => {
    await expect(
      caller().searchStatutes({ q: "", kind: "law" })
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller().searchStatutes({ q: "民法", kind: "law", package: {} } as any)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(search).not.toHaveBeenCalled();
  });
  it("requires explicit consent for backend audit and export", async () => {
    const p = emptyLegalPackage("2026-12-30");
    await expect(
      caller().export({ package: p, consent: false } as any)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller().audit({ package: p, consent: false } as any)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
  it("exports all actual findings while keeping the document a draft", async () => {
    const result = await caller().export({
      package: emptyLegalPackage("2026-12-30"),
      consent: true,
      consentVersion: LEGAL_CONSENT_VERSION,
    });
    expect(result.markdown).toContain("sources_missing");
    expect(result.markdown).toContain("counter_missing");
    expect(result.markdown).toContain("查核狀態：blocked");
  });
  it("reports failure instead of an empty result or leaking upstream content", async () => {
    search.mockImplementation(() => {
      throw new OfficialStatuteSearchError("timeout", "SECRET_UPSTREAM");
    });
    const error = await caller()
      .searchStatutes({ q: "民法", kind: "law" })
      .catch(e => e);
    expect(error.code).toBe("TIMEOUT");
    expect(error.message).not.toContain("SECRET_UPSTREAM");
  });
});
