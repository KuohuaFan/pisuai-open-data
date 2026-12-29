import { z } from "zod";

export const LEGAL_PROMPT_VERSION = "legal-v1.0";
export const LEGAL_MODEL = "gpt-6.1-sol";
export const LEGAL_DISCLAIMER =
  "本研究為法律研究與待審草稿，不構成個案法律意見；法規有效版本、裁判支持範圍與適用仍須由執業律師獨立覆核。";
export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(value => {
    const d = new Date(value + "T00:00:00Z");
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
  }, "請輸入有效日期");
const id = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const short = z.string().max(2000);
const text = z.string().max(20000);
const safeUrl = z
  .string()
  .max(2048)
  .refine(value => {
    if (!value) return true;
    try {
      const u = new URL(value);
      return u.protocol === "https:" && !u.username && !u.password;
    } catch {
      return false;
    }
  }, "來源網址須為不含帳密的 HTTPS");

export const legalSourceSchema = z
  .object({
    id,
    kind: z.enum(["statute", "judgment", "material"]),
    title: z.string().min(1).max(500),
    url: safeUrl,
    identifier: z.string().max(300).default(""),
    court: z.string().max(150).default(""),
    caseNumber: z.string().max(200).default(""),
    documentDate: z.union([dateSchema, z.literal("")]).default(""),
    effectiveDate: z.union([dateSchema, z.literal("")]).default(""),
    versionNote: short.default(""),
    fullText: z.string().max(200000).default(""),
    textHash: z.string().max(64).default(""),
    fetchedAt: z.string().max(40).default(""),
    retrievalStatus: z
      .enum([
        "candidate",
        "retrieved",
        "blocked",
        "not_found",
        "identity_mismatch",
        "incomplete",
      ])
      .default("candidate"),
    identityConfirmed: z.boolean().default(false),
    attestation: z.string().max(12000).default(""),
    privacy: z.enum(["pending", "cleared", "restricted"]).default("pending"),
    note: short.default(""),
  })
  .strict();
export type LegalSource = z.infer<typeof legalSourceSchema>;

export const evidenceSchema = z
  .object({
    id,
    title: z.string().min(1).max(300),
    document: z.string().max(500).default(""),
    date: z.union([dateSchema, z.literal("")]).default(""),
    locator: z.string().max(300).default(""),
    fact: short.default(""),
    content: text.default(""),
    direction: z.enum(["supports", "opposes", "unknown"]).default("unknown"),
  })
  .strict();
export type LegalEvidence = z.infer<typeof evidenceSchema>;

export const citationSchema = z
  .object({
    sourceId: id,
    quote: z.string().min(1).max(1500),
    start: z.number().int().min(0),
    end: z.number().int().min(1),
    unit: z.literal("unicode-code-point"),
    speaker: z.enum([
      "court",
      "statute",
      "party",
      "lower-court",
      "commentary",
      "unknown",
    ]),
  })
  .strict();
export const claimSchema = z
  .object({
    id,
    proposition: z.string().min(1).max(2000),
    support: z
      .enum([
        "supported",
        "partial",
        "unsupported",
        "conflicting",
        "unresolved",
      ])
      .default("unresolved"),
    rationale: short.default(""),
    citations: z.array(citationSchema).max(12).default([]),
  })
  .strict();
export type LegalClaim = z.infer<typeof claimSchema>;

export const syllogismSchema = z
  .object({
    issue: short,
    majorPremise: short,
    minorPremise: short,
    application: short,
    conclusion: short,
    sourceIds: z.array(id).max(12),
    evidenceIds: z.array(id).max(30),
    uncertainty: short,
  })
  .strict();
export const analysisSchema = z
  .object({
    summary: short,
    issues: z.array(short).max(15),
    syllogisms: z.array(syllogismSchema).max(15),
    arguments: z.array(short).max(20),
    gaps: z.array(short).max(20),
    sourceIds: z.array(id).max(20),
  })
  .strict();
export type LegalAnalysis = z.infer<typeof analysisSchema>;
export const artifactSchema = z
  .object({
    kind: z.enum(["research-report", "pleading", "case-analysis"]),
    title: z.string().min(1).max(500),
    body: z.string().min(1).max(60000),
    createdAt: z.string().max(40),
    promptVersion: z.string().max(60),
    model: z.string().max(100),
  })
  .strict();
export type LegalArtifact = z.infer<typeof artifactSchema>;

export const legalPackageSchema = z
  .object({
    schemaVersion: z.literal("1.0"),
    title: z.string().min(1).max(300),
    jurisdiction: z.literal("TW"),
    basisDate: dateSchema,
    question: z.string().max(12000),
    facts: text,
    sources: z.array(legalSourceSchema).max(20),
    evidence: z.array(evidenceSchema).max(60),
    claims: z.array(claimSchema).max(40),
    analysis: analysisSchema.nullable(),
    counterAnalysis: analysisSchema.nullable(),
    artifacts: z.array(artifactSchema).max(8),
  })
  .strict()
  .superRefine((value, ctx) => {
    for (const key of ["sources", "evidence", "claims"] as const) {
      const ids = value[key].map(x => x.id);
      if (new Set(ids).size !== ids.length)
        ctx.addIssue({
          code: "custom",
          message: `${key} 識別碼不得重複`,
          path: [key],
        });
    }
    if (JSON.stringify(value).length > 700000)
      ctx.addIssue({
        code: "custom",
        message: "研究包超過 700 KB 字元上限，請縮小來源與內容",
      });
  });
export type LegalPackage = z.infer<typeof legalPackageSchema>;
export type LegalFinding = {
  code: string;
  severity: "blocker" | "warning";
  message: string;
  entityId?: string;
};
export type LegalAudit = {
  packageHash: string;
  status: "blocked" | "review_ready";
  findings: LegalFinding[];
  sourceCount: number;
  attestedSourceCount: number;
  claimCount: number;
  supportedClaimCount: number;
  disclaimer: string;
};
export type SavedLegalWorkspace = {
  id: string;
  revision: number;
  title: string;
  updatedAt: number;
  status: "draft" | "review_ready" | "approved";
  packageHash: string;
  package: LegalPackage;
  approval: null | {
    reviewerId: number;
    reviewedAt: number;
    note: string;
    packageHash: string;
  };
};

export function emptyLegalPackage(basisDate: string): LegalPackage {
  return {
    schemaVersion: "1.0",
    title: "未命名法律研究",
    jurisdiction: "TW",
    basisDate,
    question: "",
    facts: "",
    sources: [],
    evidence: [],
    claims: [],
    analysis: null,
    counterAnalysis: null,
    artifacts: [],
  };
}

export function unicodeQuote(text: string, quote: string) {
  const points = Array.from(text),
    needle = Array.from(quote);
  if (!needle.length) return null;
  const hits: number[] = [];
  for (let i = 0; i <= points.length - needle.length; i++) {
    if (points.slice(i, i + needle.length).join("") === quote) hits.push(i);
  }
  return hits.length === 1
    ? {
        start: hits[0],
        end: hits[0] + needle.length,
        unit: "unicode-code-point" as const,
      }
    : null;
}

export function legalChartData(pkg: LegalPackage) {
  const timeline = pkg.evidence
    .filter(x => x.date)
    .map(x => ({ id: x.id, date: x.date, title: x.title, locator: x.locator }))
    .sort((a, b) => a.date.localeCompare(b.date));
  const evidence = (["supports", "opposes", "unknown"] as const).map(key => ({
    key,
    count: pkg.evidence.filter(x => x.direction === key).length,
  }));
  const sources = (
    [
      "retrieved",
      "candidate",
      "blocked",
      "incomplete",
      "not_found",
      "identity_mismatch",
    ] as const
  ).map(key => ({
    key,
    count: pkg.sources.filter(x => x.retrievalStatus === key).length,
  }));
  const claims = (
    [
      "supported",
      "partial",
      "unsupported",
      "conflicting",
      "unresolved",
    ] as const
  ).map(key => ({
    key,
    count: pkg.claims.filter(x => x.support === key).length,
  }));
  return { timeline, evidence, sources, claims };
}

export const LEGAL_MODULES = [
  ["overview", "研究問題"],
  ["sources", "法規・裁判"],
  ["evidence", "卷證整理"],
  ["analysis", "法律三段論"],
  ["counter", "反方研究"],
  ["audit", "幻覺查核"],
  ["artifacts", "書狀與報告"],
  ["charts", "圖表與時間軸"],
] as const;
