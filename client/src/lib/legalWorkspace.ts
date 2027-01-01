import { previewAuthHeaders } from "@/lib/authHeaders";
import { LEGAL_CASE_CANDIDATES } from "@shared/legalCases";
import { trpc } from "@/lib/trpc";
import {
  emptyLegalPackage,
  legalPackageSchema,
  unicodeQuote,
  type LegalAnalysis,
  type LegalArtifact,
  type LegalEvidence,
  type LegalPackage,
  type LegalSource,
} from "@shared/legal";

export const LEGAL_LOCAL_STORAGE_KEY = "pisuods.legal-workspace.local.v1";
export const LEGAL_MAX_CHARS = 700_000;

const sourceBase = {
  url: "https://judgment.judicial.gov.tw/FJUD/default.aspx",
  court: "最高法院（候選 metadata）",
  documentDate: "",
  effectiveDate: "",
  versionNote: "尚未完成官方全文、身分與版本適用性核實。",
  structure: "",
  fullText: "",
  textHash: "",
  fetchedAt: "",
  retrievalStatus: "candidate" as const,
  identityConfirmed: false,
  attestation: "",
  privacy: "pending" as const,
  note: "候選 metadata；不是已取得或已核對的官方全文。",
};

export const DEMO_PACKAGE: LegalPackage = {
  ...emptyLegalPackage("2026-12-30"),
  title: "教化可能性與死刑量刑審查｜示範研究包",
  question:
    "在臺灣法域、截至 2026-12-30 的研究基準下，如何整理「教化可能性」與死刑量刑審查的待核法律命題？",
  facts:
    "【合成教學資料，非真實案件】被告於示意情境中涉及重大暴力事件；卷證中有一份日期待補的心理評估摘要，以及一份僅供示範的量刑理由節錄。這些文字用來展示事實、證據、來源和命題的分離，不是法院認定，也不是法律意見。",
  sources: LEGAL_CASE_CANDIDATES.map(item => ({
    ...sourceBase,
    id: item.id,
    kind: "judgment",
    title: `${item.title}（候選）`,
    identifier: "",
    court: item.court,
    caseNumber: item.caseNumber,
    documentDate: item.date,
    url: item.url,
    note: "安全候選 metadata；尚無本次官方取文收據、引用定位及人工可引用核准。",
  })),
  evidence: [
    {
      id: "ev-synthetic-evaluation",
      title: "合成心理評估摘要",
      document: "synthetic-evaluation.txt",
      date: "2026-10-04",
      locator: "第 2 段（示範定位）",
      fact: "示意：評估文字描述若干人格與復歸支持因素。",
      content: "【合成內容】本段只示範卷證文字，不是醫療紀錄或法院原文。",
      direction: "supports",
    },
    {
      id: "ev-synthetic-sentencing",
      title: "合成量刑理由節錄",
      document: "synthetic-sentencing.md",
      date: "2026-10-11",
      locator: "第 1 節（示範定位）",
      fact: "示意：量刑文字提到責任、犯罪情節與個別化審查。",
      content:
        "【合成內容】此段不得當作裁判 quote；只用來展示支持與反向證據分開記錄。",
      direction: "unknown",
    },
  ],
  claims: [
    {
      id: "cl-rehabilitation-individualized",
      proposition:
        "死刑量刑審查應以個案資料說明教化可能性，而非只以抽象標籤替代個別化判斷。",
      support: "unresolved",
      role: "material",
      review: "pending",
      reviewNote: "",
      rationale:
        "示範命題尚無已核實官方原文與唯一定位；不能把候選裁判清單當成支持。",
      citations: [],
    },
    {
      id: "cl-review-standard",
      proposition:
        "修法後或憲法解釋的時間版本，可能影響既有裁判理由的可適用範圍。",
      support: "unresolved",
      role: "material",
      review: "pending",
      reviewNote: "",
      rationale: "需要核對施行日、裁判日期、理由段落與個案關聯性。",
      citations: [],
    },
  ],
};

export type PortalEntry = { title: string; url: string; description: string };
export type LegalTrpc = any;

export function getLegalTrpc(): LegalTrpc {
  // The legal router is intentionally optional during this frontend-first branch.
  // The cast keeps the UI contract stable while the server router is integrated.
  return trpc as unknown as LegalTrpc;
}

const queryProcedures = new Set([
  "legal.officialPortals",
  "legalWorkspaces.availability",
  "legalWorkspaces.list",
  "legalWorkspaces.get",
]);

export async function callLegalProcedure<T = unknown>(
  path: string,
  input: unknown,
  method: "GET" | "POST" = queryProcedures.has(path) ? "GET" : "POST"
): Promise<T> {
  const encoded = encodeURIComponent(JSON.stringify({ 0: { json: input } }));
  const response = await fetch(
    `/api/trpc/${path}${method === "GET" ? `?batch=1&input=${encoded}` : "?batch=1"}`,
    {
      method,
      credentials: "include",
      headers: { "content-type": "application/json", ...previewAuthHeaders() },
      body:
        method === "POST" ? JSON.stringify({ 0: { json: input } }) : undefined,
    }
  );
  let payload: any = null;
  try {
    payload = await response.json();
  } catch {
    /* keep a safe generic error below */
  }
  const errorMessage =
    payload?.[0]?.error?.json?.message || payload?.[0]?.error?.message;
  if (!response.ok || errorMessage)
    throw new Error(errorMessage || "法律服務暫時不可用；內容未宣稱已送出。");
  const result = payload?.[0]?.result;
  if (!result || !("data" in result))
    throw new Error("法律服務回傳格式無效；目前輸入未清除。");
  return (result.data?.json ?? result.data) as T;
}

export function cloneLegalPackage(pkg: LegalPackage): LegalPackage {
  return JSON.parse(JSON.stringify(pkg)) as LegalPackage;
}

export function newId(prefix: string): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 12)
      : Math.random().toString(36).slice(2, 14);
  return `${prefix}-${random}`.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 80);
}

export function blankSource(
  kind: LegalSource["kind"] = "judgment"
): LegalSource {
  return {
    id: newId("src"),
    kind,
    title: "",
    url: "",
    identifier: "",
    court: "",
    caseNumber: "",
    documentDate: "",
    effectiveDate: "",
    versionNote: "",
    structure: "",
    fullText: "",
    textHash: "",
    fetchedAt: "",
    retrievalStatus: "candidate",
    identityConfirmed: false,
    attestation: "",
    privacy: "pending",
    note: "",
  };
}

export function blankEvidence(): LegalEvidence {
  return {
    id: newId("ev"),
    title: "",
    document: "",
    date: "",
    locator: "",
    fact: "",
    content: "",
    direction: "unknown",
  };
}

export function blankAnalysis(): LegalAnalysis {
  return {
    summary: "",
    issues: [""],
    syllogisms: [
      {
        issue: "",
        majorPremise: "",
        minorPremise: "",
        application: "",
        conclusion: "",
        sourceIds: [],
        evidenceIds: [],
        uncertainty: "",
      },
    ],
    arguments: [],
    gaps: [],
    sourceIds: [],
  };
}

export function packageJson(pkg: LegalPackage): string {
  return JSON.stringify(pkg, null, 2);
}

export function packageCharCount(pkg: LegalPackage): number {
  return packageJson(pkg).length;
}

export function packageSizeLabel(pkg: LegalPackage): string {
  const chars = packageCharCount(pkg);
  return `${Math.ceil(chars / 1024)} KB / 700 KB`;
}

export function validateLegalPackage(value: unknown) {
  return legalPackageSchema.safeParse(value);
}

export function saveLocalPackage(pkg: LegalPackage): {
  ok: boolean;
  message: string;
} {
  if (typeof window === "undefined")
    return { ok: false, message: "目前環境無法使用本機儲存。" };
  const parsed = legalPackageSchema.safeParse(pkg);
  if (!parsed.success)
    return {
      ok: false,
      message: parsed.error.issues[0]?.message ?? "研究包驗證失敗。",
    };
  try {
    localStorage.setItem(LEGAL_LOCAL_STORAGE_KEY, packageJson(parsed.data));
    return {
      ok: true,
      message: "已明確儲存到本機；內容未加密，請使用刪除按鈕清除。",
    };
  } catch {
    return { ok: false, message: "本機儲存失敗；未將內容視為已儲存。" };
  }
}

export function loadLocalPackage(): {
  ok: boolean;
  package?: LegalPackage;
  message: string;
} {
  if (typeof window === "undefined")
    return { ok: false, message: "目前環境無法讀取本機儲存。" };
  try {
    const raw = localStorage.getItem(LEGAL_LOCAL_STORAGE_KEY);
    if (!raw) return { ok: false, message: "找不到已明確儲存的本機研究包。" };
    const parsed = validateLegalPackage(JSON.parse(raw));
    if (!parsed.success)
      return { ok: false, message: "本機研究包驗證失敗，未載入。" };
    return { ok: true, package: parsed.data, message: "已載入本機研究包。" };
  } catch {
    return { ok: false, message: "本機研究包格式無法讀取，未載入。" };
  }
}

export function removeLocalPackage(): { ok: boolean; message: string } {
  if (typeof window === "undefined")
    return { ok: false, message: "目前環境無法刪除本機儲存。" };
  try {
    localStorage.removeItem(LEGAL_LOCAL_STORAGE_KEY);
    return { ok: true, message: "已刪除本機研究包。" };
  } catch {
    return { ok: false, message: "刪除本機研究包失敗。" };
  }
}

export function safeFilename(value: string, extension = "md"): string {
  const stem =
    value
      .normalize("NFKC")
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 90) || "pisuods-legal-workspace";
  const ext = extension.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8) || "txt";
  return `${stem}.${ext}`;
}

export function downloadText(
  text: string,
  filename: string,
  mime = "text/plain;charset=utf-8"
) {
  if (typeof window === "undefined") return false;
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
  return true;
}

export function csvCell(value: string | number | null | undefined): string {
  const text = String(value ?? "").replace(/\r?\n/g, " ");
  const formulaSafe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
  return `"${formulaSafe.replace(/"/g, '""')}"`;
}

export function evidenceCsv(pkg: LegalPackage): string {
  const rows = [
    ["ID", "標題", "日期", "檔案", "定位", "待證事實", "方向", "內容"],
    ...pkg.evidence.map(item => [
      item.id,
      item.title,
      item.date,
      item.document,
      item.locator,
      item.fact,
      item.direction,
      item.content,
    ]),
  ];
  return `\uFEFF${rows.map(row => row.map(csvCell).join(",")).join("\n")}\n`;
}

export function sourceStatusLabel(
  status: LegalSource["retrievalStatus"]
): string {
  return {
    candidate: "候選",
    retrieved: "已取文",
    blocked: "受阻",
    not_found: "未找到",
    identity_mismatch: "身分不符",
    incomplete: "正文不完整",
  }[status];
}

export function supportLabel(
  value: LegalPackage["claims"][number]["support"]
): string {
  return {
    supported: "支持",
    partial: "部分支持",
    unsupported: "不支持",
    conflicting: "衝突",
    unresolved: "待核",
  }[value];
}

export function directionLabel(value: LegalEvidence["direction"]): string {
  return { supports: "支持", opposes: "反向", unknown: "不明" }[value];
}

export function makeCitationFromQuote(
  source: LegalSource | undefined,
  quote: string
) {
  if (!source || !quote.trim()) return null;
  const position = unicodeQuote(source.fullText, quote);
  return position
    ? { sourceId: source.id, quote, ...position, speaker: "unknown" as const }
    : null;
}

export function parsePlainTextEvidence(
  text: string,
  filename: string
): LegalEvidence {
  const firstLine =
    text
      .split(/\r?\n/)
      .find(line => line.trim())
      ?.trim() || filename;
  return {
    ...blankEvidence(),
    title: firstLine.slice(0, 300),
    document: filename.slice(0, 500),
    content: text.slice(0, 20_000),
    fact: "請人工補寫此檔案欲證明的事實；純文字匯入未進行 OCR 或版面驗證。",
    direction: "unknown",
  };
}

export function sourceExistence(pkg: LegalPackage) {
  return pkg.sources.map(source => ({
    id: source.id,
    title: source.title,
    status: source.retrievalStatus,
    identityConfirmed: source.identityConfirmed,
    hasFullText: Boolean(source.fullText.trim()),
  }));
}

export function claimSupport(pkg: LegalPackage) {
  return pkg.claims.map(claim => ({
    id: claim.id,
    proposition: claim.proposition,
    support: claim.support,
    citationCount: claim.citations.length,
  }));
}

export const OFFICIAL_PORTAL_LINKS: PortalEntry[] = [
  {
    title: "司法院裁判書查詢",
    url: "https://judgment.judicial.gov.tw/FJUD/default.aspx",
    description: "官方入口；搜尋結果不會自動成為本研究包來源。",
  },
  {
    title: "全國法規資料庫",
    url: "https://law.moj.gov.tw/",
    description: "法規官方入口；請人工確認 PCode、條號、施行日與版本。",
  },
  {
    title: "憲法法庭裁判",
    url: "https://cons.judicial.gov.tw/",
    description: "官方入口；候選 JID 與引用仍須取文和身分核對。",
  },
];
