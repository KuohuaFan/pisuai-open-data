import { createHash } from "node:crypto";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import {
  analysisSchema,
  legalPackageSchema,
  legalSourceSchema,
  type LegalPackage,
  type LegalSource,
} from "@shared/legal";
import type { TrpcContext } from "./_core/context";
import { legalRouter } from "./routers/legal";
import {
  LegalRetrievalError,
  LEGAL_FETCH_BYTE_CAP,
  retrieveOfficialSource,
  setLegalFetchTransportForTests,
} from "./legal/retrieval";
import {
  auditLegalPackage,
  exportLegalMarkdown,
  hashLegalPackage,
} from "./legal/audit";
import {
  generateLegalAnalysis,
  generateLegalArtifact,
  LegalGenerationError,
  resetLegalGenerationGuardsForTests,
  setLegalModelTransportForTests,
  withLegalGenerationSlot,
} from "./legal/generation";
import { refreshSourcesForApproval } from "./legal/service";
import { signSourceAttestation } from "./legal/attestation";

const OWNER_ID = 7;
const OTHER_OWNER_ID = 8;
const statuteUrl =
  "https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=B0000001";
const judgmentUrl = "https://judgment.judicial.gov.tw/FJUD/data.aspx?id=1";

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function position(text: string, quote: string) {
  const start = Array.from(text).join("").indexOf(Array.from(quote).join(""));
  const points = Array.from(text);
  let found = -1;
  for (
    let index = 0;
    index <= points.length - Array.from(quote).length;
    index += 1
  ) {
    if (
      points.slice(index, index + Array.from(quote).length).join("") === quote
    ) {
      found = index;
      break;
    }
  }
  return {
    start: found >= 0 ? found : start,
    end: found >= 0 ? found + Array.from(quote).length : -1,
    unit: "unicode-code-point" as const,
  };
}

function makeStatuteSource(overrides: Partial<LegalSource> = {}): LegalSource {
  const fullText =
    overrides.fullText ??
    "測試法規\nPCode: B0000001\n法規名稱：測試法規\n公布日期：2020年1月1日\n施行日期：2020年2月1日\n第1條 本法保障😀重要規則。";
  const base = legalSourceSchema.parse({
    id: "s1",
    kind: "statute",
    title: "測試法規",
    url: statuteUrl,
    identifier: "B0000001",
    court: "",
    caseNumber: "",
    documentDate: "2020-01-01",
    effectiveDate: "2020-02-01",
    versionNote: "",
    fullText,
    textHash: sha256(fullText),
    fetchedAt: new Date().toISOString(),
    retrievalStatus: "retrieved",
    identityConfirmed: true,
    attestation: "",
    privacy: "cleared",
    note: "合成測試來源",
    ...overrides,
  });
  return {
    ...base,
    attestation: signSourceAttestation(base, OWNER_ID, base.fetchedAt),
  };
}

function makeJudgmentSource(overrides: Partial<LegalSource> = {}): LegalSource {
  const fullText =
    overrides.fullText ??
    "臺灣高等法院\nJID: TPHC,113,上訴,1,20240101,1\n法院：臺灣高等法院\n案號：113年度上字第123號\n裁判日期：2024年1月1日\n本院認定理由😀。";
  const base = legalSourceSchema.parse({
    id: "j1",
    kind: "judgment",
    title: "臺灣高等法院裁判",
    url: judgmentUrl,
    identifier: "TPHC,113,上訴,1,20240101,1",
    court: "臺灣高等法院",
    caseNumber: "113年度上字第123號",
    documentDate: "2024-01-01",
    effectiveDate: "",
    versionNote: "",
    fullText,
    textHash: sha256(fullText),
    fetchedAt: new Date().toISOString(),
    retrievalStatus: "retrieved",
    identityConfirmed: true,
    attestation: "",
    privacy: "cleared",
    note: "合成測試裁判",
    ...overrides,
  });
  return {
    ...base,
    attestation: signSourceAttestation(base, OWNER_ID, base.fetchedAt),
  };
}

function makePackage(source = makeStatuteSource()): LegalPackage {
  const quote = "😀重要規則";
  const location = position(source.fullText, quote);
  return legalPackageSchema.parse({
    schemaVersion: "1.0",
    title: "合成法律研究",
    jurisdiction: "TW",
    basisDate: "2024-12-31",
    question: "測試法規是否適用？",
    facts: "合成事實。",
    sources: [source],
    evidence: [
      {
        id: "e1",
        title: "合成證據",
        document: "fixture",
        date: "2024-01-01",
        locator: "p. 1",
        fact: "測試事實",
        content: "測試內容",
        direction: "supports",
      },
    ],
    claims: [
      {
        id: "c1",
        proposition: "法規包含重要規則。",
        support: "supported",
        role: "material",
        review: "human_verified",
        reviewNote: "合成覆核：逐字核對條文與 Unicode 定位。",
        rationale: "官方正文逐字短引支持該命題。",
        citations: [
          {
            sourceId: source.id,
            quote,
            start: location.start,
            end: location.end,
            unit: "unicode-code-point",
            speaker: "statute",
          },
        ],
      },
    ],
    analysis: analysisSchema.parse({
      summary: "待人工覆核的合成分析。",
      issues: ["適用問題"],
      syllogisms: [
        {
          issue: "適用",
          majorPremise: "法規規則",
          minorPremise: "合成事實",
          application: "待核對",
          conclusion: "待審",
          sourceIds: [source.id],
          evidenceIds: ["e1"],
          uncertainty: "需人工覆核",
        },
      ],
      arguments: ["初步支持"],
      gaps: ["仍需人工覆核"],
      sourceIds: [source.id],
    }),
    counterAnalysis: analysisSchema.parse({
      summary: "獨立反方合成分析。",
      issues: ["反向適用問題"],
      syllogisms: [
        {
          issue: "反向適用",
          majorPremise: "法規規則",
          minorPremise: "合成事實",
          application: "待核對",
          conclusion: "待審",
          sourceIds: [source.id],
          evidenceIds: ["e1"],
          uncertainty: "仍需人工覆核",
        },
      ],
      arguments: ["反向理由"],
      gaps: ["仍需人工覆核"],
      sourceIds: [source.id],
    }),
    artifacts: [],
  });
}

function authContext(
  id = OWNER_ID,
  role: "user" | "admin" = "user"
): TrpcContext {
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
    },
    req: { protocol: "https", headers: {} } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
  };
}

function response(html: string, init: ResponseInit = {}) {
  return new Response(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    ...init,
  });
}

function modelResponse(value: unknown) {
  return new Response(
    JSON.stringify({
      choices: [
        { message: { role: "assistant", content: JSON.stringify(value) } },
      ],
    }),
    {
      status: 200,
      headers: { "content-type": "application/json" },
    }
  );
}

beforeEach(() => {
  process.env.JWT_SECRET = "fixture-legal-secret";
  process.env.MANUS_API_URL = "https://model.fixture";
  process.env.MANUS_API_KEY = "fixture-key";
  setLegalFetchTransportForTests();
  setLegalModelTransportForTests();
  resetLegalGenerationGuardsForTests();
});

afterEach(() => {
  vi.useRealTimers();
  setLegalFetchTransportForTests();
  setLegalModelTransportForTests();
  resetLegalGenerationGuardsForTests();
});

describe("legal retrieval and parser", () => {
  it("accepts only exact official HTTPS paths and rejects SSRF inputs", async () => {
    for (const url of [
      "http://law.moj.gov.tw/LawClass/LawAll.aspx",
      "https://law.moj.gov.tw:443/LawClass/LawAll.aspx",
      "https://user:pass@law.moj.gov.tw/LawClass/LawAll.aspx",
      "https://evil.example/LawClass/LawAll.aspx",
      "https://law.moj.gov.tw/other/LawAll.aspx",
    ]) {
      await expect(
        retrieveOfficialSource({ url, kind: "statute", actorId: OWNER_ID })
      ).rejects.toBeInstanceOf(LegalRetrievalError);
    }
  });

  it("revalidates redirects and rejects an external or disallowed destination", async () => {
    setLegalFetchTransportForTests(async () =>
      response("", {
        status: 302,
        headers: { location: "https://evil.example/" },
      })
    );
    await expect(
      retrieveOfficialSource({
        url: statuteUrl,
        kind: "statute",
        actorId: OWNER_ID,
      })
    ).rejects.toMatchObject({ code: "blocked_host" });
  });

  it("parses official statute metadata separately from original text", async () => {
    const html =
      "<html><head><title>測試法規</title></head><body><p>法規名稱：測試法規</p><p>PCode: B0000001</p><p>公布日期：2020年1月1日</p><p>施行日期：2020年2月1日</p><p>第1條 本法保障😀重要規則，為合成測試條文，特制定本法規範相關事項。</p><p>第2條 本法之主管機關為合成測試機關。</p></body></html>";
    setLegalFetchTransportForTests(async () => response(html));
    const source = await retrieveOfficialSource({
      url: statuteUrl,
      kind: "statute",
      expectedIdentifier: "B0000001",
      actorId: OWNER_ID,
    });
    expect(source).toMatchObject({
      title: "測試法規",
      identifier: "B0000001",
      effectiveDate: "2020-02-01",
      retrievalStatus: "retrieved",
      identityConfirmed: true,
    });
    expect(source.fullText).toContain("😀重要規則");
    expect(source.textHash).toBe(sha256(source.fullText));
    expect(source.attestation).not.toBe("");
  });

  it("rejects PDF, error pages, and responses over the byte cap", async () => {
    setLegalFetchTransportForTests(
      async () =>
        new Response("%PDF-1.7", {
          status: 200,
          headers: { "content-type": "application/pdf" },
        })
    );
    await expect(
      retrieveOfficialSource({ url: statuteUrl, kind: "statute" })
    ).rejects.toMatchObject({ code: "pdf_not_allowed" });
    setLegalFetchTransportForTests(async () =>
      response("<html><body>查無資料</body></html>")
    );
    await expect(
      retrieveOfficialSource({ url: statuteUrl, kind: "statute" })
    ).rejects.toMatchObject({ code: "incomplete" });
    setLegalFetchTransportForTests(async () =>
      response("x", {
        headers: {
          "content-type": "text/plain",
          "content-length": String(LEGAL_FETCH_BYTE_CAP + 1),
        },
      })
    );
    await expect(
      retrieveOfficialSource({ url: statuteUrl, kind: "statute" })
    ).rejects.toMatchObject({ code: "too_large" });
  });

  it("cancels a transport after the 20 second timeout", async () => {
    vi.useFakeTimers();
    setLegalFetchTransportForTests(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(Object.assign(new Error("aborted"), { name: "AbortError" }))
          );
        })
    );
    const pending = retrieveOfficialSource({
      url: statuteUrl,
      kind: "statute",
    });
    const assertion = expect(pending).rejects.toMatchObject({
      code: "timeout",
    });
    await vi.advanceTimersByTimeAsync(20_001);
    await assertion;
  });
});

describe("legal package hash, attestation and audit gates", () => {
  it("does not change package hash when private fullText or ephemeral retrieval fields change", () => {
    const pkg = makePackage();
    const changed = structuredClone(pkg);
    changed.sources[0].fullText += " 私有刷新正文";
    changed.sources[0].fetchedAt = new Date(Date.now() + 1000).toISOString();
    changed.sources[0].attestation = "different-signature";
    expect(hashLegalPackage(changed)).toBe(hashLegalPackage(pkg));
    changed.sources[0].textHash = "0".repeat(64);
    expect(hashLegalPackage(changed)).not.toBe(hashLegalPackage(pkg));
  });

  it("blocks tampering, expiry, actor impersonation, duplicate quotes, empty support, party speaker and missing fullText", () => {
    const valid = makePackage();
    expect(auditLegalPackage(valid, OWNER_ID).status).toBe("review_ready");

    const tampered = structuredClone(valid);
    tampered.sources[0].fullText += " tampered";
    expect(
      auditLegalPackage(tampered, OWNER_ID).findings.map(item => item.code)
    ).toContain("source_body_hash_mismatch");

    const expiredBase = makeStatuteSource({
      fetchedAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
    });
    const expired = {
      ...expiredBase,
      attestation: signSourceAttestation(
        expiredBase,
        OWNER_ID,
        expiredBase.fetchedAt
      ),
    };
    expect(
      auditLegalPackage(makePackage(expired), OWNER_ID).findings.map(
        item => item.code
      )
    ).toContain("attestation_expired");
    expect(
      auditLegalPackage(valid, OTHER_OWNER_ID).findings.map(item => item.code)
    ).toContain("attestation_actor_mismatch");

    const duplicate = makePackage(
      makeStatuteSource({
        fullText:
          "測試法規 PCode: B0000001 法規名稱：測試法規 公布日期：2020年1月1日 施行日期：2020年2月1日 😀重要規則 😀重要規則",
      })
    );
    duplicate.claims[0].citations[0].start = 62;
    duplicate.claims[0].citations[0].end = 68;
    expect(
      auditLegalPackage(duplicate, OWNER_ID).findings.map(item => item.code)
    ).toContain("duplicate_quote");

    const emptySupport = structuredClone(valid);
    emptySupport.claims[0].citations = [];
    expect(
      auditLegalPackage(emptySupport, OWNER_ID).findings.map(item => item.code)
    ).toContain("support_citation_missing");

    const party = structuredClone(valid);
    party.claims[0].citations[0].speaker = "party";
    expect(
      auditLegalPackage(party, OWNER_ID).findings.map(item => item.code)
    ).toContain("speaker_not_current_court");

    const redacted = structuredClone(valid);
    redacted.sources[0].fullText = "";
    expect(auditLegalPackage(redacted, OWNER_ID).status).toBe("blocked");
    expect(
      auditLegalPackage(redacted, OWNER_ID).findings.map(item => item.code)
    ).toContain("fulltext_missing");
  });

  it("blocks missing or future effective dates and a self-filled fake JID absent from original text", () => {
    const missingDate = makePackage(makeStatuteSource({ effectiveDate: "" }));
    expect(
      auditLegalPackage(missingDate, OWNER_ID).findings.map(item => item.code)
    ).toContain("effective_date_missing");
    const future = makePackage(
      makeStatuteSource({ effectiveDate: "2030-01-01" })
    );
    expect(
      auditLegalPackage(future, OWNER_ID).findings.map(item => item.code)
    ).toContain("not_in_force_at_basis");
    // The fixture must prove absence: the original carries the genuine JID, the
    // package self-fills a different one that never appears in the text.
    const fakeBody = [
      "臺灣高等法院",
      "JID: TPHC,113,上訴,1,20240920,1",
      "法院：臺灣高等法院",
      "案號：113年度上字第123號",
      "裁判日期：2024年9月20日",
      "當事人主張",
      "上訴人主張原判決違背法令。",
      "主文",
      "上訴駁回。",
      "理由",
      "本院認定😀重要規則。",
    ].join("\n");
    expect(fakeBody).not.toContain("TPHC,113,上訴,1,20240920,9");
    const fake = makeJudgmentSource({
      identifier: "TPHC,113,上訴,1,20240920,9",
      fullText: fakeBody,
      documentDate: "2024-09-20",
    });
    const fakePkg = makePackage(fake);
    fakePkg.claims[0].citations[0].speaker = "court";
    expect(
      auditLegalPackage(fakePkg, OWNER_ID).findings.map(item => item.code)
    ).toContain("identity_not_in_original");
  });

  it("keeps Markdown an explicitly pending draft without exporting official full text", () => {
    const markdown = exportLegalMarkdown(makePackage());
    expect(markdown).toContain("待審法律研究草稿");
    expect(markdown).toContain("不含原始全文");
    expect(markdown).not.toContain("PCode: B0000001");
  });
});

describe("refresh and protected legal router", () => {
  it("refreshes sources only in RAM, verifies original hash/metadata, and leaves saved package unchanged", async () => {
    const html =
      "<html><head><title>測試法規</title></head><body><p>法規名稱：測試法規</p><p>PCode: B0000001</p><p>公布日期：2020年1月1日</p><p>施行日期：2020年2月1日</p><p>第1條 本法保障😀重要規則，為合成測試條文，特制定本法規範相關事項。</p><p>第2條 本法之主管機關為合成測試機關。</p></body></html>";
    setLegalFetchTransportForTests(async () => response(html));
    const original = await retrieveOfficialSource({
      url: statuteUrl,
      kind: "statute",
      expectedIdentifier: "B0000001",
      actorId: OWNER_ID,
    });
    const saved = makePackage({
      ...original,
      privacy: "cleared",
      note: "合成測試來源",
    });
    saved.sources[0].fullText = "";
    const savedHash = hashLegalPackage(saved);
    const refreshed = await refreshSourcesForApproval(saved, OWNER_ID);
    expect(refreshed.sources[0].fullText).not.toBe("");
    expect(saved.sources[0].fullText).toBe("");
    expect(hashLegalPackage(refreshed)).toBe(savedHash);
    expect(auditLegalPackage(refreshed, OWNER_ID).status).toBe("review_ready");
  });

  it("does not call upstream when anonymous or consent is false, and rejects schema extras", async () => {
    let modelCalls = 0;
    setLegalModelTransportForTests(async () => {
      modelCalls += 1;
      return modelResponse({});
    });
    const anonymous = legalRouter.createCaller({
      ...authContext(),
      user: null,
    });
    await expect(
      anonymous.retrieve({ url: statuteUrl, kind: "statute" })
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    const caller = legalRouter.createCaller(authContext());
    await expect(
      caller.analyze({
        package: makePackage(),
        side: "main",
        consent: false,
      } as never)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller.retrieve({
        url: statuteUrl,
        kind: "statute",
        unexpected: true,
      } as never)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(modelCalls).toBe(0);
  });

  it("exposes only portal entries publicly and protects export/audit", async () => {
    const publicCaller = legalRouter.createCaller({
      ...authContext(),
      user: null,
    });
    const portals = await publicCaller.officialPortals({ q: "裁判" });
    expect(portals.length).toBeGreaterThan(0);
    await expect(publicCaller.audit(makePackage())).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    await expect(publicCaller.export(makePackage())).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });
});

describe("independent generation and model safety", () => {
  it("does not spend on empty-data drafts and validates model references", async () => {
    let calls = 0;
    setLegalModelTransportForTests(async () => {
      calls += 1;
      return modelResponse({});
    });
    const empty = legalPackageSchema.parse({
      schemaVersion: "1.0",
      title: "空",
      jurisdiction: "TW",
      basisDate: "2024-01-01",
      question: "",
      facts: "",
      sources: [],
      evidence: [],
      claims: [],
      analysis: null,
      counterAnalysis: null,
      artifacts: [],
    });
    const result = await generateLegalAnalysis(empty, "main");
    expect(result.gaps.length).toBeGreaterThan(0);
    expect(calls).toBe(0);
    await expect(
      withLegalGenerationSlot(OWNER_ID, () =>
        withLegalGenerationSlot(OWNER_ID, async () => "nested")
      )
    ).rejects.toBeInstanceOf(LegalGenerationError);
  });

  it("generates main and counter from raw source inputs independently", async () => {
    const calls: Request[] = [];
    let chatCount = 0;
    setLegalModelTransportForTests(async (url, init) => {
      const request = new Request(url, init);
      calls.push(request);
      if (url.endsWith("/models"))
        return new Response(JSON.stringify({ data: [{ id: "gpt-6.1-sol" }] }), {
          status: 200,
        });
      chatCount += 1;
      const output = {
        summary: chatCount === 1 ? "main [source:s1]" : "counter [source:s1]",
        issues: [],
        syllogisms: [],
        arguments: [],
        gaps: ["待人工覆核"],
        sourceIds: ["s1"],
      };
      return modelResponse(output);
    });
    const pkg = makePackage();
    const main = await generateLegalAnalysis(pkg, "main");
    pkg.analysis = main;
    pkg.artifacts.push({
      kind: "research-report",
      title: "main artifact",
      body: "MAIN_SECRET_RESULT",
      createdAt: new Date().toISOString(),
      promptVersion: "legal-v1.0",
      model: "gpt-6.1-sol",
    });
    const counter = await generateLegalAnalysis(pkg, "counter");
    expect(main.summary).toContain("main");
    expect(counter.summary).toContain("counter");
    const counterBody = await calls[2].clone().text();
    expect(counterBody).not.toContain("MAIN_SECRET_RESULT");
    expect(counterBody).not.toContain("main artifact");
  });

  it("rejects hallucinated source references and case numbers after schema validation", async () => {
    setLegalModelTransportForTests(async url => {
      if (url.endsWith("/models"))
        return new Response(JSON.stringify({ data: [{ id: "gpt-6.1-sol" }] }), {
          status: 200,
        });
      return modelResponse({
        summary: "bad [source:unknown]",
        issues: [],
        syllogisms: [],
        arguments: [],
        gaps: [],
        sourceIds: ["unknown"],
      });
    });
    await expect(
      generateLegalAnalysis(makePackage(), "main")
    ).rejects.toMatchObject({ code: "safety_rejected" });
  });
});
