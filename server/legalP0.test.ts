import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { legalPackageSchema, type LegalPackage } from "@shared/legal";
import { auditLegalPackage } from "./legal/audit";
import {
  retrieveOfficialSource,
  setLegalFetchTransportForTests,
} from "./legal/retrieval";
import {
  generateLegalAnalysis,
  resetLegalGenerationGuardsForTests,
  setLegalModelTransportForTests,
  withLegalGenerationSlot,
} from "./legal/generation";
import { legalRouter } from "./routers/legal";
import { legalWorkspacesRouter } from "./routers/legalWorkspaces";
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
 * P0 reproduction suite (baseline head f665596580bb9088ca60c5ad5a5959ea7db03001).
 *
 * Each case reproduces one audited P0 counterexample with synthetic data only.
 * On the baseline every assertion below PASSES, i.e. it documents the defect.
 * The repair commit flips each expectation to the governed behaviour.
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

describe("P0-1 裁判日期共同正規化（重現）", () => {
  it("ROC date without 民國 prefix is not normalized (valid judgment marked incomplete)", async () => {
    const body = JUDGMENT_BODY.replace(
      "裁判日期：2024年9月20日",
      "裁判日期：113年9月20日",
    );
    setLegalFetchTransportForTests(async () => response(html(body)));
    const source = await retrieveOfficialSource({
      url: "https://judgment.judicial.gov.tw/FJUD/data.aspx?id=1",
      kind: "judgment",
      actorId: OWNER_ID,
    });
    expect(source.documentDate).toBe("");
    expect(source.retrievalStatus).toBe("incomplete");
  });

  it("a generic 日期 line is accepted as the judgment date without an explicit 裁判日期 field", async () => {
    const body = JUDGMENT_BODY.replace("裁判日期：2024年9月20日", "日期：2020年1月1日");
    setLegalFetchTransportForTests(async () => response(html(body)));
    const source = await retrieveOfficialSource({
      url: "https://judgment.judicial.gov.tw/FJUD/data.aspx?id=1",
      kind: "judgment",
      actorId: OWNER_ID,
    });
    expect(source.documentDate).toBe("2020-01-01");
    expect(source.retrievalStatus).toBe("retrieved");
  });

  it("conflicting explicit 裁判日期 fields silently keep the first value", async () => {
    const body = JUDGMENT_BODY.replace(
      "裁判日期：2024年9月20日",
      "裁判日期：民國113年9月20日\n裁判日期：民國113年9月21日",
    );
    setLegalFetchTransportForTests(async () => response(html(body)));
    const source = await retrieveOfficialSource({
      url: "https://judgment.judicial.gov.tw/FJUD/data.aspx?id=1",
      kind: "judgment",
      actorId: OWNER_ID,
    });
    expect(source.documentDate).toBe("2024-09-20");
    expect(source.retrievalStatus).toBe("retrieved");
  });

  it("a judgment dated after the research basis date is not blocked", () => {
    const future = makeJudgmentSource({ documentDate: "2030-01-01" });
    const pkg = makePackage(future);
    // Blocked only by the brittle date-format heuristic, never by judgment_after_basis.
    expect(codes(pkg)).not.toContain("judgment_after_basis");
    expect(codes(pkg)).toContain("identity_not_in_original");
  });

  it("a matching explicit date in the header is a false positive because a reasoning date differs in format", () => {
    const pkg = makePackage(makeJudgmentSource());
    expect(codes(pkg)).toContain("identity_not_in_original");
  });

  it("a fabricated JID that is present in the body is accepted (fixture never proved absence)", () => {
    const fake = makeJudgmentSource({
      identifier: "FAKE-JID",
      fullText: [
        "臺灣高等法院",
        "JID: FAKE-JID",
        "法院：臺灣高等法院",
        "案號：113年度上字第123號",
        "裁判日期：2024年01月01日",
        "主文",
        "上訴駁回。",
        "理由",
        "本院認定理由😀。",
      ].join("\n"),
      documentDate: "2024-01-01",
    });
    const pkg = makePackage(fake);
    expect(codes(pkg)).not.toContain("identity_not_in_original");
    expect(auditLegalPackage(pkg, OWNER_ID).status).toBe("review_ready");
  });
});

describe("P0-2 命題及法律依據（重現）", () => {
  it("an unsupported claim still reaches review_ready", () => {
    const pkg = makePackage();
    pkg.claims = [
      {
        ...pkg.claims[0],
        id: "c2",
        proposition: "無任何來源支持的命題。",
        support: "unsupported",
        rationale: "沒有任何來源支持。",
        citations: [],
      },
    ];
    expect(auditLegalPackage(pkg, OWNER_ID).status).toBe("review_ready");
  });

  it("a real quote unrelated to the proposition still passes", () => {
    const pkg = makePackage();
    pkg.claims[0].proposition = "死刑量刑應以教化可能性審查，不得只以抽象標籤替代個別化判斷。";
    pkg.claims[0].rationale = "以本法規則為依據。";
    expect(auditLegalPackage(pkg, OWNER_ID).status).toBe("review_ready");
  });

  it("a fabricated article number is not checked against the cited statute", () => {
    const pkg = makePackage();
    pkg.claims[0].proposition = "依測試法規第50條之規定，重要規則適用。";
    expect(auditLegalPackage(pkg, OWNER_ID).status).toBe("review_ready");
  });

  it("an artifact without any source marker is accepted", () => {
    const pkg = makePackage();
    pkg.artifacts.push({
      kind: "research-report",
      title: "研究報告",
      body: "結論：聲請人勝訴。",
      createdAt: new Date().toISOString(),
      promptVersion: "legal-v1.0",
      model: "gpt-6.1-sol",
    });
    expect(auditLegalPackage(pkg, OWNER_ID).status).toBe("review_ready");
  });

  it("a counter-analysis copied verbatim from the main analysis is accepted", () => {
    const pkg = makePackage();
    pkg.counterAnalysis = structuredClone(pkg.analysis);
    expect(auditLegalPackage(pkg, OWNER_ID).status).toBe("review_ready");
  });
});

describe("P0-3 官方取文完整度（重現）", () => {
  it("a statute page with only name/PCode/dates and no article body is retrieved", async () => {
    const body =
      "測試法規\nPCode: B0000001\n法規名稱：測試法規\n公布日期：2020年1月1日\n施行日期：2020年2月1日\n（本頁僅提供法規基本資料，正文另見其他頁面。）";
    setLegalFetchTransportForTests(async () => response(html(body, "測試法規")));
    const source = await retrieveOfficialSource({
      url: STATUTE_URL,
      kind: "statute",
      expectedIdentifier: "B0000001",
      actorId: OWNER_ID,
    });
    expect(source.retrievalStatus).toBe("retrieved");
  });

  it("a judgment page without 主文/理由 is retrieved", async () => {
    const body = [
      "臺灣高等法院",
      "JID: TPHC,113,上訴,1,20240920,1",
      "法院：臺灣高等法院",
      "案號：113年度上字第123號",
      "裁判日期：2024年9月20日",
      "本頁為裁判書查詢結果列示頁，全文需另行查閱。",
    ].join("\n");
    setLegalFetchTransportForTests(async () => response(html(body)));
    const source = await retrieveOfficialSource({
      url: "https://judgment.judicial.gov.tw/FJUD/data.aspx?id=1",
      kind: "judgment",
      actorId: OWNER_ID,
    });
    expect(source.retrievalStatus).toBe("retrieved");
  });

  it("a withdrawn-judgment page longer than the short error heuristic is retrieved", async () => {
    const body = [
      "最高法院",
      "JID: TPSM,113,台上,1,20240920,1",
      "法院：最高法院",
      "案號：113年度台上字第1號",
      "裁判日期：2024年9月20日",
      "此裁判書已撤下，相關資料不再提供，請重新查詢其他裁判書。",
    ].join("\n");
    setLegalFetchTransportForTests(async () => response(html(body)));
    const source = await retrieveOfficialSource({
      url: "https://judgment.judicial.gov.tw/FJUD/data.aspx?id=1",
      kind: "judgment",
      actorId: OWNER_ID,
    });
    expect(source.retrievalStatus).toBe("retrieved");
  });
});

describe("P0-4 前端請求綁定與排程帳號（重現）", () => {
  it("a cron/system session can save private workspaces", async () => {
    const cron = callerContext(-1, "user", {
      openId: "cron_fixture",
      isCron: true,
      taskUid: "task-fixture",
    });
    const caller = legalWorkspacesRouter.createCaller(cron);
    // Baseline: request reaches the store (no dedicated guard) and fails only
    // because the DB is absent here; the guard itself does not exist.
    await expect(caller.save({ package: makePackage() })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
  });

  it("no restore/revisions/reviewer procedures exist on the workspace router", () => {
    const procedures = Object.keys(legalWorkspacesRouter._def.procedures);
    expect(procedures).not.toContain("restore");
    expect(procedures).not.toContain("revisions");
    expect(procedures).not.toContain("grantReviewer");
  });

  it("the workbench closure applies a stale analysis snapshot over newer edits", () => {
    // Mirror of LegalWorkbench.tsx protectedRequest(): onSuccess closes over the
    // pkg captured before the request and calls updatePkg({ ...pkg, analysis }).
    const requestPkg = makePackage();
    const editedWhileInFlight: LegalPackage = { ...requestPkg, title: "使用者於請求期間的新編輯" };
    const applied = { ...requestPkg, analysis: requestPkg.analysis };
    expect(applied.title).toBe("合成法律研究");
    expect(editedWhileInFlight.title).not.toBe(applied.title);
  });
});

describe("P0-5 模型費用與隱私（重現）", () => {
  it("the model prompt carries the entire official full text instead of cited excerpts", async () => {
    const tail = "TAIL_MARKER_NOT_CITED_0123456789";
    const source = makeStatuteSource({ fullText: `${STATUTE_BODY}\n${tail}` });
    const pkg = makePackage(source);
    const bodies: string[] = [];
    setLegalModelTransportForTests(async (url, init) => {
      if (String(url).endsWith("/models"))
        return new Response(JSON.stringify({ data: [{ id: "gpt-6.1-sol" }] }), {
          status: 200,
        });
      bodies.push(await new Request(url, init).text());
      return modelResponse({
        summary: "待核 [source:s1]",
        issues: [],
        syllogisms: [],
        arguments: [],
        gaps: [],
        sourceIds: ["s1"],
      });
    });
    await generateLegalAnalysis(pkg, "main");
    expect(bodies.join("\n")).toContain(tail);
  });

  it("official URLs with unnecessary query parameters are fetched", async () => {
    let calls = 0;
    setLegalFetchTransportForTests(async () => {
      calls += 1;
      return response(html(STATUTE_BODY, "測試法規"));
    });
    await retrieveOfficialSource({
      url: `${STATUTE_URL}&redirect=https://evil.example/collect`,
      kind: "statute",
    });
    expect(calls).toBe(1);
  });

  it("there is no global concurrency/cost cap across owners", async () => {
    const release: Array<() => void> = [];
    const started = [11, 22, 33].map(ownerId =>
      withLegalGenerationSlot(
        ownerId,
        () =>
          new Promise<string>(resolve => {
            release.push(() => resolve(`owner-${ownerId}`));
          }),
      ),
    );
    expect(release.length).toBe(3);
    release.forEach(fn => fn());
    await expect(Promise.all(started)).resolves.toEqual(["owner-11", "owner-22", "owner-33"]);
  });

  it("no kill switch stops model calls", async () => {
    process.env.LEGAL_GENERATION_KILL_SWITCH = "1";
    let calls = 0;
    setLegalModelTransportForTests(async url => {
      if (String(url).endsWith("/models"))
        return new Response(JSON.stringify({ data: [{ id: "gpt-6.1-sol" }] }), { status: 200 });
      calls += 1;
      return modelResponse({
        summary: "待核 [source:s1]",
        issues: [],
        syllogisms: [],
        arguments: [],
        gaps: [],
        sourceIds: ["s1"],
      });
    });
    await generateLegalAnalysis(makePackage(), "main");
    expect(calls).toBe(1);
  });

  it("consent is a bare boolean with no notice version binding", async () => {
    const caller = legalRouter.createCaller(callerContext());
    const audit = await caller.audit({ package: makePackage(), consent: true } as never);
    expect(audit.status).toBe("review_ready");
  });
});

describe("P0-6 版本事件（重現）", () => {
  it("audit exposes no substantive/legal-verification disclaimer", () => {
    const audit = auditLegalPackage(makePackage(), OWNER_ID);
    expect(audit).not.toHaveProperty("substantiveNote");
    expect(JSON.stringify(audit)).not.toContain("機械規則");
  });

  it("saved packages cannot record claim review state (strict schema rejects the field)", () => {
    expect(() =>
      legalPackageSchema.parse({
        ...makePackage(),
        claims: [{ ...makePackage().claims[0], review: "human_verified" }],
      }),
    ).toThrow();
  });
});
