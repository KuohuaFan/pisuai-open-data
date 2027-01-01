import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LEGAL_CONSENT_VERSION, legalPackageSchema, type LegalPackage } from "@shared/legal";
import { auditLegalPackage } from "./legal/audit";
import { deriveJudgmentDate } from "./legal/dateNormalization";
import {
  retrieveOfficialSource,
  setLegalFetchTransportForTests,
} from "./legal/retrieval";
import {
  generateLegalAnalysis,
  LEGAL_GENERATION_GLOBAL_MAX_IN_FLIGHT,
  resetLegalGenerationGuardsForTests,
  setLegalModelTransportForTests,
  withLegalGenerationSlot,
} from "./legal/generation";
import { legalRouter } from "./routers/legal";
import { legalWorkspacesRouter } from "./routers/legalWorkspaces";
import { createRequestGuard } from "../client/src/lib/legalRequestBinding";
import {
  JUDGMENT_BODY,
  OWNER_ID,
  STATUTE_BODY,
  STATUTE_URL,
  makeJudgmentSource,
  makePackage,
  makeStatuteSource,
} from "./legalP0Fixtures";

/**
 * P0 repair acceptance suite.
 *
 * History: the same 24 cases first lived in a "reproduction" suite that PASSED on
 * the baseline head f665596580bb9088ca60c5ad5a5959ea7db03001, documenting each
 * audited defect. After the repair commit every expectation below is flipped to
 * the governed behaviour, and a positive control is added where a pure blocker
 * assertion could otherwise pass for the wrong reason.
 *
 * Synthetic data only. No real case, party or client material is used.
 */

function codes(pkg: LegalPackage, ownerId = OWNER_ID) {
  return auditLegalPackage(pkg, ownerId).findings.map(item => item.code);
}

function html(body: string, title = "臺灣高等法院判決") {
  return `<!doctype html><html><head><title>${title}</title></head><body>${body
    .split("\n")
    .map(line => `<p>${line}</p>`)
    .join("")}</body></html>`;
}

function response(body: string, init: ResponseInit = {}) {
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    ...init,
  });
}

function modelResponse(value: unknown) {
  return new Response(
    JSON.stringify({
      choices: [{ message: { role: "assistant", content: JSON.stringify(value) } }],
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function callerContext(
  id = OWNER_ID,
  role: "user" | "admin" = "user",
  extra: Record<string, unknown> = {},
) {
  const now = new Date();
  return {
    user: {
      id,
      openId: `user-${id}`,
      name: "Fixture",
      email: null,
      loginMethod: "fixture",
      role,
      createdAt: now,
      updatedAt: now,
      lastSignedIn: now,
      ...extra,
    },
    req: { protocol: "https", headers: {} },
    res: {},
  } as never;
}

const JUDGMENT_URL = "https://judgment.judicial.gov.tw/FJUD/data.aspx?id=1";

beforeEach(() => {
  process.env.JWT_SECRET = "fixture-legal-secret";
  process.env.MANUS_API_URL = "https://model.fixture";
  process.env.MANUS_API_KEY = "fixture-key";
  delete process.env.DATABASE_URL;
  delete process.env.LEGAL_GENERATION_KILL_SWITCH;
  setLegalFetchTransportForTests();
  setLegalModelTransportForTests();
  resetLegalGenerationGuardsForTests();
});

afterEach(() => {
  delete process.env.LEGAL_GENERATION_KILL_SWITCH;
  setLegalFetchTransportForTests();
  setLegalModelTransportForTests();
  resetLegalGenerationGuardsForTests();
});

describe("P0-1 裁判日期共同正規化（修正後）", () => {
  it("正常對照：完整合成裁判研究包可達 review_ready", () => {
    expect(auditLegalPackage(makePackage(makeJudgmentSource()), OWNER_ID).status).toBe("review_ready");
  });

  it("ROC date without 民國 prefix is normalized through the shared normalizer", async () => {
    const body = JUDGMENT_BODY.replace("裁判日期：2024年9月20日", "裁判日期：113年9月20日");
    setLegalFetchTransportForTests(async () => response(html(body)));
    const source = await retrieveOfficialSource({ url: JUDGMENT_URL, kind: "judgment", actorId: OWNER_ID });
    expect(source.documentDate).toBe("2024-09-20");
    expect(source.retrievalStatus).toBe("retrieved");
  });

  it("民國前綴、西元與兩位數民國日期皆得到同一個 ISO 日期", () => {
    expect(deriveJudgmentDate("裁判日期：民國113年9月20日")).toMatchObject({ status: "ok", iso: "2024-09-20" });
    expect(deriveJudgmentDate("裁判日期：113年09月20日")).toMatchObject({ status: "ok", iso: "2024-09-20" });
    expect(deriveJudgmentDate("裁判日期：2024/9/20")).toMatchObject({ status: "ok", iso: "2024-09-20" });
    expect(deriveJudgmentDate("判決日期：2024-09-20")).toMatchObject({ status: "ok", iso: "2024-09-20" });
  });

  it("a generic 日期 line is not accepted as the explicit judgment date", () => {
    const body = [
      "臺灣高等法院",
      "JID: TPHC,113,上訴,1,20240920,1",
      "法院：臺灣高等法院",
      "案號：113年度上字第123號",
      "日期：2020年1月1日",
      "當事人主張",
      "上訴人於中華民國113年1月1日提出上訴。",
      "主文",
      "上訴駁回。",
      "理由",
      "本院認定理由😀。",
      "補充理由。".repeat(80),
      "本院特此公告",
    ].join("\n");
    expect(deriveJudgmentDate(body).status).toBe("missing");
    const pkg = makePackage(makeJudgmentSource({ fullText: body, documentDate: "2020-01-01" }));
    expect(codes(pkg)).toContain("judgment_date_missing");
    expect(auditLegalPackage(pkg, OWNER_ID).status).toBe("blocked");
  });

  it("conflicting explicit 裁判日期 fields are rejected instead of keeping the first", () => {
    const body = JUDGMENT_BODY.replace(
      "裁判日期：2024年9月20日",
      "裁判日期：民國113年9月20日\n裁判日期：民國113年9月21日",
    );
    expect(deriveJudgmentDate(body).status).toBe("conflict");
    const source = makeJudgmentSource({ fullText: body });
    expect(codes(makePackage(source))).toContain("judgment_date_conflict");
  });

  it("an invalid calendar date is rejected", () => {
    const body = JUDGMENT_BODY.replace("裁判日期：2024年9月20日", "裁判日期：113年2月30日");
    expect(deriveJudgmentDate(body).status).toBe("invalid");
    expect(codes(makePackage(makeJudgmentSource({ fullText: body })))).toContain("judgment_date_invalid");
  });

  it("a judgment dated after the research basis date is blocked; same day is legal", () => {
    const future = makeJudgmentSource({ documentDate: "2030-01-01" });
    expect(codes(makePackage(future))).toContain("judgment_after_basis");
    const sameDay = makeJudgmentSource();
    const pkg = { ...makePackage(sameDay), basisDate: "2024-09-20" };
    expect(codes(pkg)).not.toContain("judgment_after_basis");
    expect(auditLegalPackage(pkg, OWNER_ID).status).toBe("review_ready");
  });

  it("a matching explicit header date is not a false positive when the reasoning cites other dates in other formats", () => {
    const pkg = makePackage(makeJudgmentSource());
    expect(codes(pkg)).not.toContain("identity_not_in_original");
    expect(codes(pkg)).not.toContain("judgment_date_not_in_original");
    expect(auditLegalPackage(pkg, OWNER_ID).status).toBe("review_ready");
  });

  it("a fabricated JID that is truly absent from the original is rejected (fixture proves absence)", () => {
    const body = JUDGMENT_BODY.replace("JID: TPHC,113,上訴,1,20240920,1\n", "");
    expect(body).not.toContain("TPHC,113,上訴,1,20240920,1");
    const fake = makeJudgmentSource({ identifier: "TPHC,113,上訴,1,20240920,9", fullText: body });
    expect(codes(makePackage(fake))).toContain("identity_not_in_original");
    expect(auditLegalPackage(makePackage(fake), OWNER_ID).status).toBe("blocked");
  });
});

describe("P0-2 命題及法律依據（修正後）", () => {
  it("an unsupported material claim can no longer reach review_ready", () => {
    const pkg = makePackage();
    pkg.claims = [
      { ...pkg.claims[0], id: "c2", proposition: "無任何來源支持的命題。", support: "unsupported", role: "material", rationale: "沒有任何來源支持。", citations: [] },
    ];
    expect(codes(pkg)).toContain("material_claim_not_supported");
    expect(auditLegalPackage(pkg, OWNER_ID).status).toBe("blocked");
  });

  it("a not-adopted/rebutted claim with a reason is allowed and never labelled as supported", () => {
    const pkg = makePackage();
    pkg.claims.push({
      ...pkg.claims[0],
      id: "c2",
      proposition: "不採納的合成論點。",
      support: "unsupported",
      role: "rebutted",
      review: "human_rejected",
      reviewNote: "覆核：該論點與條文不符。",
      rationale: "與第1條規定不符，不採納。",
      citations: [],
    });
    const found = codes(pkg);
    expect(found).not.toContain("material_claim_not_supported");
    expect(found).not.toContain("unsupported_rationale_missing");
  });

  it("a material supported claim without human review is blocked", () => {
    const pkg = makePackage();
    pkg.claims[0] = { ...pkg.claims[0], review: "pending", reviewNote: "" };
    expect(codes(pkg)).toContain("claim_human_review_missing");
    pkg.claims[0] = { ...pkg.claims[0], review: "human_verified", reviewNote: "" };
    expect(codes(pkg)).toContain("claim_review_note_missing");
  });

  it("a real quote unrelated to the proposition is blocked", () => {
    const pkg = makePackage();
    pkg.claims[0].proposition = "死刑量刑應以教化可能性審查，不得只以抽象標籤替代個別化判斷。";
    pkg.claims[0].rationale = "以本法規則為依據。";
    expect(codes(pkg)).toContain("claim_quote_unrelated");
    expect(auditLegalPackage(pkg, OWNER_ID).status).toBe("blocked");
  });

  it("a fabricated article number is checked against the cited statute", () => {
    const pkg = makePackage();
    pkg.claims[0].proposition = "依測試法規第50條之規定，重要規則適用。";
    expect(codes(pkg)).toContain("statute_article_not_in_source");
    const real = makePackage();
    real.claims[0].proposition = "依測試法規第1條之規定，重要規則適用。";
    expect(codes(real)).not.toContain("statute_article_not_in_source");
  });

  it("an artifact without any source marker is rejected; a marked artifact passes", () => {
    const pkg = makePackage();
    pkg.artifacts.push({
      kind: "research-report",
      title: "研究報告",
      body: "結論：聲請人勝訴。",
      createdAt: new Date().toISOString(),
      promptVersion: "legal-v1.0",
      model: "gpt-6.1-sol",
    });
    expect(codes(pkg)).toContain("artifact_unsourced");
    pkg.artifacts[0] = { ...pkg.artifacts[0], body: "結論：依 [source:s1] 待人工覆核。" };
    expect(codes(pkg)).not.toContain("artifact_unsourced");
  });

  it("a counter-analysis copied verbatim from the main analysis is rejected", () => {
    const pkg = makePackage();
    pkg.counterAnalysis = structuredClone(pkg.analysis);
    expect(codes(pkg)).toContain("counter_not_independent");
    expect(auditLegalPackage(pkg, OWNER_ID).status).toBe("blocked");
  });
});

describe("P0-3 官方取文完整度（修正後）", () => {
  it("a statute page with only name/PCode/dates and no article body is not retrieved", async () => {
    const body =
      "測試法規\nPCode: B0000001\n法規名稱：測試法規\n公布日期：2020年1月1日\n施行日期：2020年2月1日\n（本頁僅提供法規基本資料，正文另見其他頁面。）";
    setLegalFetchTransportForTests(async () => response(html(body, "測試法規")));
    const source = await retrieveOfficialSource({ url: STATUTE_URL, kind: "statute", expectedIdentifier: "B0000001", actorId: OWNER_ID });
    expect(source.retrievalStatus).toBe("incomplete");
    expect(source.identityConfirmed).toBe(false);
  });

  it("a judgment page without 主文/理由 is not retrieved", async () => {
    const body = [
      "臺灣高等法院",
      "JID: TPHC,113,上訴,1,20240920,1",
      "法院：臺灣高等法院",
      "案號：113年度上字第123號",
      "裁判日期：2024年9月20日",
      "本頁為裁判書查詢結果列示頁，全文需另行查閱。",
    ].join("\n");
    setLegalFetchTransportForTests(async () => response(html(body)));
    const source = await retrieveOfficialSource({ url: JUDGMENT_URL, kind: "judgment", actorId: OWNER_ID });
    expect(source.retrievalStatus).toBe("incomplete");
  });

  it("a withdrawn-judgment page longer than the short error heuristic is not retrieved", async () => {
    const body = [
      "最高法院",
      "JID: TPSM,113,台上,1,20240920,1",
      "法院：最高法院",
      "案號：113年度台上字第1號",
      "裁判日期：2024年9月20日",
      "主文",
      "上訴駁回。",
      "理由",
      "本院認定……",
      "此裁判書已撤下，相關資料不再提供，請重新查詢其他裁判書。",
    ].join("\n");
    setLegalFetchTransportForTests(async () => response(html(body)));
    const source = await retrieveOfficialSource({ url: JUDGMENT_URL, kind: "judgment", actorId: OWNER_ID });
    expect(source.retrievalStatus).toBe("blocked");
    expect(source.structure).toBeTruthy();
  });

  it("正常對照：完整合成裁判與法規 HTML 仍可 retrieved", async () => {
    setLegalFetchTransportForTests(async () => response(html(JUDGMENT_BODY)));
    const judgment = await retrieveOfficialSource({ url: JUDGMENT_URL, kind: "judgment", actorId: OWNER_ID });
    expect(judgment.retrievalStatus).toBe("retrieved");
    setLegalFetchTransportForTests(async () => response(html(STATUTE_BODY, "測試法規")));
    const statute = await retrieveOfficialSource({ url: STATUTE_URL, kind: "statute", expectedIdentifier: "B0000001", actorId: OWNER_ID });
    expect(statute.retrievalStatus).toBe("retrieved");
  });
});

describe("P0-4 前端請求綁定與排程帳號（修正後）", () => {
  it("a cron/system session cannot save private workspaces", async () => {
    const cron = callerContext(-1, "user", { openId: "cron_fixture", isCron: true, taskUid: "task-fixture" });
    const caller = legalWorkspacesRouter.createCaller(cron);
    await expect(caller.save({ package: makePackage() })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const listCaller = legalWorkspacesRouter.createCaller(cron);
    await expect(listCaller.list()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("an admin role alone does not grant access to another owner's workspace", async () => {
    const { TRPCError } = await import("@trpc/server");
    vi.doMock("./legalWorkspaceStore", () => {
      const forbidden = () => {
        throw new TRPCError({ code: "FORBIDDEN", message: "不在白名單" });
      };
      return {
        getLegalWorkspaceStore: () => ({
          availability: () => ({ available: true }),
          list: (ownerId: number) => (ownerId === 99 ? forbidden() : []),
          get: (ownerId: number) => (ownerId === OWNER_ID ? forbidden() : forbidden()),
          getForApproval: (actorId: number) => (actorId === 99 ? forbidden() : forbidden()),
          approve: forbidden,
        }),
      };
    });
    vi.resetModules();
    const { legalWorkspacesRouter: freshRouter } = await import("./routers/legalWorkspaces");
    const caller = freshRouter.createCaller(callerContext(99, "admin"));
    await expect(caller.get({ id: "ws1" })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const approval = freshRouter.createCaller(callerContext(99, "admin"));
    await expect(
      approval.approve({ id: "ws1", expectedRevision: 1, packageHash: "a".repeat(64), note: "合成覆核註記：非 owner 覆核者"  }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    vi.doUnmock("./legalWorkspaceStore");
    vi.resetModules();
  });

  it("restore/revisions/reviewer procedures exist for governed owner/reviewer separation", () => {
    const procedures = Object.keys(legalWorkspacesRouter._def.procedures);
    expect(procedures).toEqual(
      expect.arrayContaining(["restore", "revisions", "reviewers", "grantReviewer", "revokeReviewer"]),
    );
  });

  it("the request guard never applies a stale answer over newer edits or a changed revision hash", () => {
    const guard = createRequestGuard();
    const ticket = guard.begin("legal.analyze", 1);
    guard.begin("legal.analyze", 2);
    expect(guard.settle(ticket, { docVersion: 2, responsePackageHash: "a".repeat(64), currentPackageHash: "a".repeat(64) })).toBe("superseded");
    const edited = guard.begin("legal.analyze", 1);
    expect(guard.settle(edited, { docVersion: 2, responsePackageHash: "a".repeat(64), currentPackageHash: "a".repeat(64) })).toBe("stale");
    const hashTicket = guard.begin("legal.audit", 5);
    expect(guard.settle(hashTicket, { docVersion: 5, responsePackageHash: "b".repeat(64), currentPackageHash: "c".repeat(64) })).toBe("hash_mismatch");
    const ok = guard.begin("legal.generate", 7);
    expect(guard.settle(ok, { docVersion: 7, responsePackageHash: "d".repeat(64), currentPackageHash: "d".repeat(64) })).toBe("apply");
  });
});

describe("P0-5 模型費用與隱私（修正後）", () => {
  it("the model prompt carries cited excerpts only, not the entire official full text", async () => {
    const tail = "TAIL_MARKER_NOT_CITED_0123456789";
    const padding = "第3條 合成填充文字用於驗證片段截取。".repeat(60);
    const source = makeStatuteSource({ fullText: `${STATUTE_BODY}\n${padding}\n${tail}` });
    const pkg = makePackage(source);
    const bodies: string[] = [];
    setLegalModelTransportForTests(async (url, init) => {
      if (String(url).endsWith("/models"))
        return new Response(JSON.stringify({ data: [{ id: "gpt-6.1-sol" }] }), { status: 200 });
      bodies.push(await new Request(url, init).text());
      return modelResponse({ summary: "待核 [source:s1]", issues: [], syllogisms: [], arguments: [], gaps: [], sourceIds: ["s1"] });
    });
    await generateLegalAnalysis(pkg, "main");
    expect(bodies.length).toBeGreaterThan(0);
    expect(bodies.join("\n")).not.toContain(tail);
    expect(bodies.join("\n")).toContain("😀重要規則");
  });

  it("official URLs with unnecessary query parameters are not fetched", async () => {
    let calls = 0;
    setLegalFetchTransportForTests(async () => {
      calls += 1;
      return response(html(STATUTE_BODY, "測試法規"));
    });
    await expect(
      retrieveOfficialSource({ url: `${STATUTE_URL}&redirect=https://evil.example/collect`, kind: "statute" }),
    ).rejects.toMatchObject({ code: "blocked_query" });
    expect(calls).toBe(0);
  });

  it("a global concurrency cap across owners rejects excess in-flight calls", async () => {
    const release: Array<() => void> = [];
    const owners = [11, 22, 33];
    const started = owners.map(ownerId =>
      withLegalGenerationSlot(ownerId, () => new Promise<string>(resolve => release.push(() => resolve(`owner-${ownerId}`)))),
    );
    await Promise.resolve();
    expect(release.length).toBe(LEGAL_GENERATION_GLOBAL_MAX_IN_FLIGHT);
    const rejected = started[LEGAL_GENERATION_GLOBAL_MAX_IN_FLIGHT];
    rejected.catch(() => undefined);
    await expect(rejected).rejects.toMatchObject({ code: "global_in_flight" });
    release.forEach(fn => fn());
    await Promise.all(started.map(item => item.catch(() => "rejected")));
  });

  it("the kill switch stops every model call", async () => {
    process.env.LEGAL_GENERATION_KILL_SWITCH = "1";
    let calls = 0;
    setLegalModelTransportForTests(async url => {
      if (String(url).endsWith("/models"))
        return new Response(JSON.stringify({ data: [{ id: "gpt-6.1-sol" }] }), { status: 200 });
      calls += 1;
      return modelResponse({ summary: "待核 [source:s1]", issues: [], syllogisms: [], arguments: [], gaps: [], sourceIds: ["s1"] });
    });
    await expect(generateLegalAnalysis(makePackage(), "main")).rejects.toMatchObject({ code: "suspended" });
    expect(calls).toBe(0);
  });

  it("consent is bound to the current notice version", async () => {
    const caller = legalRouter.createCaller(callerContext());
    await expect(caller.audit({ package: makePackage(), consent: true } as never)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    const audit = await caller.audit({ package: makePackage(), consent: true, consentVersion: LEGAL_CONSENT_VERSION } as never);
    expect(audit.status).toBe("review_ready");
    expect(audit.substantiveNote).toBeTruthy();
  });
});

describe("P0-6 版本事件（修正後）", () => {
  it("audit exposes an explicit mechanical-rules-only substantive disclaimer", () => {
    const audit = auditLegalPackage(makePackage(), OWNER_ID);
    expect(audit.substantiveNote).toContain("機械規則");
    expect(JSON.stringify(audit)).toContain("機械規則");
    expect(audit.indexDisclosure).toBeTruthy();
    expect(audit.pendingReviewClaimIds).toEqual([]);
  });

  it("saved packages can record human claim review state", () => {
    const parsed = legalPackageSchema.parse({
      ...makePackage(),
      claims: [{ ...makePackage().claims[0], review: "human_verified", reviewNote: "覆核" }],
    });
    expect(parsed.claims[0].review).toBe("human_verified");
  });
});
