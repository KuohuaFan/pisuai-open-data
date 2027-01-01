import { createHash } from "node:crypto";
import {
  analysisSchema,
  legalPackageSchema,
  legalSourceSchema,
  type LegalAnalysis,
  type LegalPackage,
  type LegalSource,
} from "@shared/legal";
import { signSourceAttestation } from "./legal/attestation";

/**
 * Synthetic fixtures for P0 regression tests. Every string here is invented for
 * tests; no real client material, party identity or case file is used.
 */

export const OWNER_ID = 7;
export const OTHER_OWNER_ID = 8;
export const REVIEWER_ID = 33;
export const STATUTE_URL =
  "https://law.moj.gov.tw/LawClass/LawSingle.aspx?pcode=B0000001";
export const JUDGMENT_URL =
  "https://judgment.judicial.gov.tw/FJUD/data.aspx?ty=JD&id=TPHC%2c113%2c%e4%b8%8a%e8%a8%b4%2c1%2c20240920%2c1&ot=in";

export function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function codePointPosition(text: string, quote: string) {
  const points = Array.from(text);
  const needle = Array.from(quote);
  let found = -1;
  for (let index = 0; index <= points.length - needle.length; index += 1) {
    if (points.slice(index, index + needle.length).join("") === quote) {
      found = index;
      break;
    }
  }
  if (found < 0) throw new Error("fixture quote missing");
  return {
    start: found,
    end: found + needle.length,
    unit: "unicode-code-point" as const,
  };
}

export const STATUTE_BODY =
  "測試法規\nPCode: B0000001\n法規名稱：測試法規\n公布日期：2020年1月1日\n施行日期：2020年2月1日\n第1條 為規範測試事項，特制定本法。本法保障😀重要規則。\n第2條 本法之主管機關為合成測試機關。";

export const JUDGMENT_BODY = [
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
  "一、上訴人於中華民國113年1月1日提出上訴，其主張略以……",
  "二、本院認定理由😀。",
  "中華民國113年9月20日",
].join("\n");

export function makeStatuteSource(
  overrides: Partial<LegalSource> = {},
  actorId = OWNER_ID,
): LegalSource {
  const fullText = overrides.fullText ?? STATUTE_BODY;
  const base = legalSourceSchema.parse({
    id: "s1",
    kind: "statute",
    title: "測試法規",
    url: STATUTE_URL,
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
    attestation: signSourceAttestation(base, actorId, base.fetchedAt),
  };
}

export function makeJudgmentSource(
  overrides: Partial<LegalSource> = {},
  actorId = OWNER_ID,
): LegalSource {
  const fullText = overrides.fullText ?? JUDGMENT_BODY;
  const base = legalSourceSchema.parse({
    id: "j1",
    kind: "judgment",
    title: "臺灣高等法院判決",
    url: JUDGMENT_URL,
    identifier: "TPHC,113,上訴,1,20240920,1",
    court: "臺灣高等法院",
    caseNumber: "113年度上字第123號",
    documentDate: "2024-09-20",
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
    attestation: signSourceAttestation(base, actorId, base.fetchedAt),
  };
}

export function mainAnalysis(sourceId: string): LegalAnalysis {
  return analysisSchema.parse({
    summary: "待人工覆核的合成正方分析。",
    issues: ["適用問題"],
    syllogisms: [
      {
        issue: "適用",
        majorPremise: "法規規則",
        minorPremise: "合成事實",
        application: "待核對",
        conclusion: "待審",
        sourceIds: [sourceId],
        evidenceIds: ["e1"],
        uncertainty: "需人工覆核",
      },
    ],
    arguments: ["初步支持"],
    gaps: ["仍需人工覆核"],
    sourceIds: [sourceId],
  });
}

export function counterAnalysis(sourceId: string): LegalAnalysis {
  return analysisSchema.parse({
    summary: "獨立反方合成分析。",
    issues: ["反向適用問題"],
    syllogisms: [
      {
        issue: "反向適用",
        majorPremise: "法規規則",
        minorPremise: "合成事實",
        application: "待核對",
        conclusion: "待審",
        sourceIds: [sourceId],
        evidenceIds: ["e1"],
        uncertainty: "仍需人工覆核",
      },
    ],
    arguments: ["反向理由"],
    gaps: ["仍需人工覆核"],
    sourceIds: [sourceId],
  });
}

export function makePackage(source: LegalSource = makeStatuteSource()): LegalPackage {
  const quote = source.kind === "statute" ? "😀重要規則" : "本院認定理由😀";
  const location = codePointPosition(source.fullText, quote);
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
        proposition:
          source.kind === "statute"
            ? "測試法規包含重要規則。"
            : "法院已認定理由，供合成研究覆核。",
        support: "supported",
        role: "material",
        review: "human_verified",
        reviewNote: "合成覆核：人工逐字核對條文與定位。",
        rationale: "官方正文逐字短引「😀重要規則」支持該命題。",
        citations: [
          {
            sourceId: source.id,
            quote,
            start: location.start,
            end: location.end,
            unit: "unicode-code-point",
            speaker: source.kind === "statute" ? "statute" : "court",
          },
        ],
      },
    ],
    analysis: mainAnalysis(source.id),
    counterAnalysis: counterAnalysis(source.id),
    artifacts: [],
  });
}
