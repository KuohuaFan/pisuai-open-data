import { createHash } from "node:crypto";
import {
  legalSourceSchema,
  type LegalSource,
} from "@shared/legal";
import { signSourceAttestation } from "./attestation";
import { deriveJudgmentDate, normalizeOfficialDate } from "./dateNormalization";
import {
  inspectJudgmentBody,
  inspectStatuteBody,
  looksLikeOfficialErrorDocument,
  type StructureInspection,
} from "./completeness";

export const LEGAL_FETCH_TIMEOUT_MS = 20_000;
/** The official civil-code page is larger than 512 KiB; keep a bounded 2 MiB cap. */
export const LEGAL_FETCH_BYTE_CAP = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;

export type LegalSourceKind = "statute" | "judgment";

export class LegalRetrievalError extends Error {
  readonly code:
  | "invalid_url"
  | "blocked_host"
  | "blocked_path"
  | "blocked_query"
  | "redirect_blocked"
  | "timeout"
  | "too_large"
  | "pdf_not_allowed"
  | "http_error"
  | "incomplete"
  | "transport";

  constructor(code: LegalRetrievalError["code"], message = "官方來源取文受阻") {
    super(message);
    this.name = "LegalRetrievalError";
    this.code = code;
  }
}

type FetchLike = typeof fetch;
let fetchTransport: FetchLike = globalThis.fetch.bind(globalThis);

/** Test-only transport seam. It never changes the production allow-list. */
export function setLegalFetchTransportForTests(transport?: FetchLike): void {
  fetchTransport = transport ?? globalThis.fetch.bind(globalThis);
}

const OFFICIAL_HOSTS = {
  statute: new Set(["law.moj.gov.tw"]),
  judgment: new Set(["judgment.judicial.gov.tw", "cons.judicial.gov.tw"]),
} as const;

const ALLOWED_PATHS: Record<LegalSourceKind, Array<RegExp>> = {
  statute: [/^\/LawClass\/(?:LawAll|LawSingle)\.aspx$/i],
  judgment: [/^\/FJUD\/data\.aspx$/i, /^\/docdata\.aspx$/i],
};

/**
 * Only the query parameters the official pages need to identify one document
 * are allowed (P0-5). Anything else (tracking, callbacks, redirect targets,
 * address-style payloads) is rejected before any request is made.
 */
const ALLOWED_QUERY: Record<LegalSourceKind, Record<string, Record<string, RegExp>>> = {
  statute: {
    "/lawclass/lawsingle.aspx": { pcode: /^[A-Za-z0-9_-]{4,80}$/ },
    "/lawclass/lawall.aspx": { pcode: /^[A-Za-z0-9_-]{4,80}$/ },
  },
  judgment: {
    "/fjud/data.aspx": {
      id: /^[A-Za-z0-9%.,:_\-\u4e00-\u9fff]{1,400}$/,
      ty: /^(?:JD|KDDZ|KDVZ|JDAX|JDVW|JDBJ|JDF|JDM)$/i,
      ot: /^(?:in|out)$/i,
    },
    "/docdata.aspx": {
      fid: /^\d{1,8}$/,
      id: /^\d{1,12}$/,
    },
  },
};

export function assertAllowedOfficialQuery(url: URL, kind: LegalSourceKind): void {
  const allowed = ALLOWED_QUERY[kind][url.pathname.toLowerCase()];
  if (!allowed) throw new LegalRetrievalError("blocked_path");
  const seen = new Set<string>();
  for (const [name, value] of Array.from(url.searchParams.entries())) {
    if (seen.has(name)) throw new LegalRetrievalError("blocked_query");
    seen.add(name);
    const pattern = Object.prototype.hasOwnProperty.call(allowed, name) ? allowed[name] : undefined;
    if (!pattern || !pattern.test(value)) throw new LegalRetrievalError("blocked_query");
  }
}

export function validateOfficialLegalUrl(
  value: string,
  kind: LegalSourceKind,
): URL {
  const authority = value.match(/^https:\/\/([^/?#]*)/i)?.[1] ?? "";
  // URL normalizes an explicit default port (e.g. :443) to an empty
  // `URL.port`; inspect the original authority so all explicit ports remain
  // rejected. Credentials are rejected below as well.
  if (authority.includes(":")) {
    throw new LegalRetrievalError("blocked_host");
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new LegalRetrievalError("invalid_url");
  }
  const hostname = url.hostname.toLowerCase();
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    !OFFICIAL_HOSTS[kind].has(hostname)
  ) {
    throw new LegalRetrievalError("blocked_host");
  }
  if (!ALLOWED_PATHS[kind].some(pattern => pattern.test(url.pathname))) {
    throw new LegalRetrievalError("blocked_path");
  }
  assertAllowedOfficialQuery(url, kind);
  return url;
}

function sha256(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (_, raw: string) => {
      const number = raw.toLowerCase().startsWith("x")
        ? Number.parseInt(raw.slice(1), 16)
        : Number.parseInt(raw, 10);
      return Number.isSafeInteger(number) ? String.fromCodePoint(number) : "";
    });
}

function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(script|style|noscript|template)[^>]*>[\s\S]*?<\/\1>/gi, " ")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|div|li|tr|h[1-6]|section|article|td|th)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function firstMatch(text: string, patterns: RegExp[]): string {
  for (const pattern of patterns) {
    const match = text.match(pattern);
    const value = match?.[1]?.trim();
    if (value) return value;
  }
  return "";
}

/**
 * Shared normalizer (server/legal/dateNormalization.ts). ROC dates with or
 * without 民國 prefix, Gregorian and compact forms all map to ISO; the MOJ
 * 99991231 sentinel and impossible calendar dates stay unknown.
 */
function normalizeDate(value: string): string {
  const value_ = decodeEntities(value).replace(/\s+/g, " ").trim();
  const result = normalizeOfficialDate(value_);
  return result.ok ? result.iso : "";
}

function extractMeta(html: string, name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(
      `<meta[^>]+(?:name|property)=["']${escaped}["'][^>]+content=["']([^"']+)["']`,
      "i",
    ),
    new RegExp(
      `<meta[^>]+content=["']([^"']+)["'][^>]+(?:name|property)=["']${escaped}["']`,
      "i",
    ),
  ];
  return firstMatch(html, patterns);
}

type ParsedOfficialMetadata = Pick<
  LegalSource,
  | "title"
  | "identifier"
  | "court"
  | "caseNumber"
  | "documentDate"
  | "effectiveDate"
  | "versionNote"
> & { identityConflict: boolean };

function pcodeFromOfficialUrl(value: string, base?: URL): string {
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return "";
  }
  if (
    url.protocol !== "https:" ||
    url.hostname.toLowerCase() !== "law.moj.gov.tw" ||
    !/^\/LawClass\/(?:LawAll|LawSingle)\.aspx$/i.test(url.pathname)
  ) return "";
  const pcode = url.searchParams.get("pcode")?.trim() ?? "";
  return /^[A-Za-z0-9_-]{4,80}$/.test(pcode) ? pcode : "";
}

function officialPcodeSignals(html: string, text: string, pageUrl: URL): { pcode: string; conflict: boolean } {
  const references: string[] = [];
  const addReference = (value: string | undefined) => {
    const pcode = value ? pcodeFromOfficialUrl(decodeEntities(value), pageUrl) : "";
    if (pcode) references.push(pcode);
  };
  // Prefer structured canonical/LawURL references over arbitrary navigation links.
  for (const match of Array.from(html.matchAll(/<link\b[^>]*\brel=["'][^"']*\bcanonical\b[^"']*["'][^>]*\bhref=["']([^"']+)/gi))) addReference(match[1]);
  for (const match of Array.from(html.matchAll(/<link\b[^>]*\bhref=["']([^"']+)["'][^>]*\brel=["'][^"']*\bcanonical\b[^"']*/gi))) addReference(match[1]);
  for (const match of Array.from(html.matchAll(/(?:LawURL|lawUrl|法規網址|canonical)\s*[:=]\s*["']?([^"'<>\s,}]+)/gi))) addReference(match[1]);

  const markerPattern = /(?:PCode|法規代碼|法規編號)\s*[:：=]\s*["']?([A-Za-z0-9_-]{4,80})/gi;
  for (const match of Array.from(text.matchAll(markerPattern))) references.push(match[1]);
  // Some official pages expose only a canonical URL in a script block.
  if (references.length === 0) {
    for (const match of Array.from(html.matchAll(/(?:https:\/\/law\.moj\.gov\.tw|\/LawClass\/)\S*?[?&]pcode=([A-Za-z0-9_-]{4,80})/gi))) {
      references.push(match[1]);
    }
  }
  const unique = Array.from(new Set(references.filter(Boolean)));
  return { pcode: unique[0] ?? "", conflict: unique.length > 1 };
}

function boundedVersionNote(parts: string[]): string {
  return parts
    .map(value => value.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("；")
    .slice(0, 2000);
}

function parseOfficialMetadata(
  html: string,
  text: string,
  url: URL,
  kind: LegalSourceKind,
): ParsedOfficialMetadata {
  const title =
    extractMeta(html, "DC.Title") ||
    extractMeta(html, "og:title") ||
    firstMatch(html, [/<title[^>]*>([\s\S]*?)<\/title>/i]) ||
    "";

  if (kind === "statute") {
    const pcodeSignal = officialPcodeSignals(html, text, url);
    const effectiveDate = normalizeDate(
      firstMatch(text, [
        /(?:施行日期|施行日|生效日期)\s*[:：]?\s*([^\n]{4,40})/i,
        /(?:effective(?:\s+date)?|effectiveDate)\s*[:：]?\s*([^\n]{4,40})/i,
      ]),
    );
    const documentDate = normalizeDate(
      firstMatch(text, [
        /(?:公布日期|制定日期|發布日期)\s*[:：]?\s*([^\n]{4,40})/i,
        /(?:dateIssued|promulgated)\s*[:：]?\s*([^\n]{4,40})/i,
      ]),
    );
    const effectiveNote = firstMatch(text, [
      /(?:LawEffectiveNote|施行註記|施行說明|施行備註)\s*[:：]?\s*([^\n]{2,600})/i,
    ]);
    const abandonNote = firstMatch(text, [
      /(?:LawAbandonNote|廢止註記|廢止說明)\s*[:：]?\s*([^\n]{2,600})/i,
    ]);
    const histories = firstMatch(text, [
      /(?:LawHistories|沿革)\s*[:：]?\s*([^\n]{2,1000})/i,
    ]);
    const modifiedNote = firstMatch(text, [
      /(?:LawModifiedDate|修正日期|異動日期)\s*[:：]?\s*([^\n]{2,300})/i,
    ]);
    return {
      title: title.replace(/\s+/g, " ").trim(),
      identifier: pcodeSignal.pcode,
      court: "",
      caseNumber: "",
      documentDate,
      effectiveDate,
      versionNote: boundedVersionNote([
        effectiveNote ? `LawEffectiveNote: ${effectiveNote}` : "",
        abandonNote ? `LawAbandonNote: ${abandonNote}` : "",
        modifiedNote ? `LawModifiedDate: ${modifiedNote}` : "",
        histories ? `LawHistories: ${histories}` : "",
      ]),
      identityConflict: pcodeSignal.conflict,
    };
  }

  const jid = firstMatch(text, [
    /(?:JID|裁判書識別碼|裁判字號識別碼)\s*[:：]?\s*([A-Za-z0-9\u4e00-\u9fff_.:,\-]{4,100})/i,
    /(?:JID|jid)=([A-Za-z0-9\u4e00-\u9fff_.:,\-]{4,100})/,
  ]);
  const court = firstMatch(text, [
    /(?:法院|裁判法院)\s*[:：]\s*([^\n]{2,100})/i,
    /^\s*([^\n]{2,80}法院)\s*$/m,
  ]);
  const caseNumber = firstMatch(text, [
    /(?:案號|裁判字號|字號)\s*[:：]\s*([^\n]{2,160})/i,
    /((?:\d{2,4}\s*年度)?[^\n]{0,20}(?:字第|字第)[^\n]{1,80}號)/,
  ]);
  // Only explicit 裁判／判決／裁定日期 fields (or the closing 中華民國…日 line)
  // identify the judgment date; a generic "日期：" line is never accepted, and
  // conflicting or impossible values are surfaced instead of "first wins".
  const derivedDate = deriveJudgmentDate(text);
  const documentDate = derivedDate.status === "ok" ? derivedDate.iso : "";
  return {
    title: title.replace(/\s+/g, " ").trim(),
    identifier: jid,
    court: court.replace(/\s+/g, " ").trim(),
    caseNumber: caseNumber.replace(/\s+/g, " ").trim(),
    documentDate,
    effectiveDate: "",
    versionNote: "",
    identityConflict: derivedDate.status === "conflict" || derivedDate.status === "invalid",
  };
}

const looksLikeErrorPage = looksLikeOfficialErrorDocument;

function expectedMatches(
  expectedIdentifier: string | undefined,
  metadata: Pick<LegalSource, "identifier" | "caseNumber">,
): boolean {
  if (!expectedIdentifier) return true;
  const expected = expectedIdentifier.trim();
  return expected.length > 0 &&
    [metadata.identifier, metadata.caseNumber].some(
      value => value.trim() === expected,
    );
}

async function readBodyWithCap(
  response: Response,
  signal: AbortSignal,
): Promise<string> {
  const declared = response.headers.get("content-length");
  if (declared && Number(declared) > LEGAL_FETCH_BYTE_CAP) {
    throw new LegalRetrievalError("too_large");
  }
  if (!response.body) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > LEGAL_FETCH_BYTE_CAP) {
      throw new LegalRetrievalError("too_large");
    }
    return new TextDecoder("utf-8", { fatal: false }).decode(buffer);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      if (signal.aborted) throw new LegalRetrievalError("timeout");
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > LEGAL_FETCH_BYTE_CAP) {
        await reader.cancel();
        throw new LegalRetrievalError("too_large");
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(buffer);
}

function contentTypeAllowed(response: Response): boolean {
  const value = (response.headers.get("content-type") ?? "").toLowerCase();
  if (value.includes("application/pdf") || value.includes("application/octet-stream")) {
    return false;
  }
  return (
    value.includes("text/html") ||
    value.includes("text/plain") ||
    value.includes("application/xhtml+xml")
  );
}

function deriveSourceId(url: string): string {
  return `legal-${sha256(url).slice(0, 24)}`;
}

export type RetrieveOfficialSourceOptions = {
  actorId?: number;
  now?: number;
};

export async function retrieveOfficialSource(args: {
  url: string;
  kind: LegalSourceKind;
  expectedIdentifier?: string;
  id?: string;
  actorId?: number;
  now?: number;
}): Promise<LegalSource> {
  const initial = validateOfficialLegalUrl(args.url, args.kind);
  let current = initial;
  let response: Response | undefined;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), LEGAL_FETCH_TIMEOUT_MS);
  try {
    for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect += 1) {
      try {
        response = await fetchTransport(current.toString(), {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: { accept: "text/html, text/plain;q=0.9" },
        });
      } catch (error) {
        if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
          throw new LegalRetrievalError("timeout");
        }
        throw new LegalRetrievalError("transport");
      }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        if (redirect === MAX_REDIRECTS) throw new LegalRetrievalError("redirect_blocked");
        const location = response.headers.get("location");
        if (!location) throw new LegalRetrievalError("redirect_blocked");
        let redirected: URL;
        try {
          redirected = new URL(location, current);
        } catch {
          throw new LegalRetrievalError("redirect_blocked");
        }
        current = validateOfficialLegalUrl(redirected.toString(), args.kind);
        continue;
      }
      break;
    }
    if (!response) throw new LegalRetrievalError("transport");
    if (!response.ok) throw new LegalRetrievalError("http_error");
    if (!contentTypeAllowed(response)) throw new LegalRetrievalError("pdf_not_allowed");
    const html = await readBodyWithCap(response, controller.signal);
    if (html.slice(0, 16).trimStart().startsWith("%PDF-")) {
      throw new LegalRetrievalError("pdf_not_allowed");
    }
    const text = htmlToText(html);
    if (!text || text.length < 40 || looksLikeErrorPage(text, current.toString())) {
      throw new LegalRetrievalError("incomplete");
    }
    const metadata = parseOfficialMetadata(html, text, current, args.kind);
    const requestedPcode = args.kind === "statute"
      ? current.searchParams.get("pcode")?.trim() ?? ""
      : "";
    const canonicalPcodeMismatch = args.kind === "statute" && Boolean(
      requestedPcode && metadata.identifier &&
      (metadata.identityConflict || metadata.identifier !== requestedPcode),
    );
    const canonicalPcodeUnconfirmed = args.kind === "statute" && Boolean(
      !requestedPcode || !metadata.identifier || metadata.identityConflict,
    );
    const id = args.id ?? deriveSourceId(args.url);
    const fetchedAt = new Date(args.now ?? Date.now()).toISOString();
    const identityPresent =
      args.kind === "statute"
        ? Boolean(metadata.identifier && metadata.title && metadata.effectiveDate)
        : Boolean(
            metadata.identifier &&
              metadata.court &&
              metadata.caseNumber &&
              metadata.documentDate,
          );
    const identifierMatches = expectedMatches(args.expectedIdentifier, metadata);
    const structure: StructureInspection = args.kind === "statute"
      ? inspectStatuteBody(text)
      : inspectJudgmentBody(text);
    const notice = structure.codes.find(
      code => code === "withdrawn_notice" || code === "error_or_maintenance_notice",
    );
    const identityMismatch =
      !identifierMatches ||
      canonicalPcodeMismatch ||
      canonicalPcodeUnconfirmed ||
      (args.kind === "judgment" && metadata.identityConflict);
    const identityConfirmed = identityPresent && !identityMismatch && structure.ok && !notice;
    const retrievalStatus = !identityPresent
      ? "incomplete"
      : identityMismatch
        ? "identity_mismatch"
        : notice
          ? "blocked"
          : !structure.ok
            ? "incomplete"
            : "retrieved";
    const officialIdentityHeader = args.kind === "statute"
      ? [
          `官方法規名稱：${metadata.title}`,
          `官方PCode：${metadata.identifier}`,
          `官方取文URL：${current.toString()}`,
          metadata.documentDate ? `官方公布日期：${metadata.documentDate}` : "",
          metadata.effectiveDate ? `官方施行日期：${metadata.effectiveDate}` : "官方施行日期：未能確認",
        ].filter(Boolean).join("\n")
      : [
          `官方裁判法院：${metadata.court}`,
          `官方案號：${metadata.caseNumber}`,
          `官方JID：${metadata.identifier}`,
          `官方裁判日期：${metadata.documentDate || "未能確認"}`,
          `官方取文URL：${current.toString()}`,
        ].join("\n");
    const body = `${officialIdentityHeader}\n\n${text}`;
    const textHash = sha256(new TextEncoder().encode(body));
    const source: LegalSource = {
      id,
      kind: args.kind,
      title: metadata.title || `${args.kind === "statute" ? "法規" : "裁判"}待核來源`,
      url: current.toString(),
      identifier: metadata.identifier,
      court: metadata.court,
      caseNumber: metadata.caseNumber,
      documentDate: metadata.documentDate,
      effectiveDate: metadata.effectiveDate,
      versionNote: metadata.versionNote,
      structure: structure.summary.slice(0, 2000),
      fullText: body,
      textHash,
      fetchedAt,
      retrievalStatus,
      identityConfirmed,
      attestation: "",
      privacy: "pending",
      note:
        retrievalStatus === "retrieved"
          ? "官方原文已取得且結構元件齊備；命題支持、有效版本與人工可引用仍待獨立查核。"
          : retrievalStatus === "blocked"
            ? "官方頁標示撤下、錯誤或維護，未取得可引用正文；維持待核，不代表不存在。"
            : "官方頁已讀取，但身分、日期或正文結構不足，維持待核；未建立完整裁判索引。",
    };
    if (args.actorId !== undefined && retrievalStatus === "retrieved") {
      source.attestation = signSourceAttestation(source, args.actorId, fetchedAt);
    }
    return legalSourceSchema.parse(source);
  } catch (error) {
    if (error instanceof LegalRetrievalError) throw error;
    if (controller.signal.aborted) throw new LegalRetrievalError("timeout");
    throw new LegalRetrievalError("transport");
  } finally {
    clearTimeout(timeout);
  }
}

export function sourceMetadataForComparison(source: LegalSource): string {
  return JSON.stringify({
    id: source.id,
    kind: source.kind,
    title: source.title,
    url: source.url,
    identifier: source.identifier,
    court: source.court,
    caseNumber: source.caseNumber,
    documentDate: source.documentDate,
    effectiveDate: source.effectiveDate,
    versionNote: source.versionNote,
    retrievalStatus: source.retrievalStatus,
    identityConfirmed: source.identityConfirmed,
    privacy: source.privacy,
    note: source.note,
    textHash: source.textHash,
  });
}

export function isAllowedOfficialSource(source: LegalSource): boolean {
  if (source.kind === "material") return false;
  try {
    validateOfficialLegalUrl(source.url, source.kind);
    return true;
  } catch {
    return false;
  }
}
