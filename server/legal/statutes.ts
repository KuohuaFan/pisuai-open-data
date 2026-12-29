import { createHash } from "node:crypto";
import { inflateRawSync } from "node:zlib";

export const MOJ_STATUTE_BULK_URLS = {
  law: "https://law.moj.gov.tw/api/ch/law/json",
  order: "https://law.moj.gov.tw/api/ch/order/json",
} as const;

export const MOJ_BULK_TIMEOUT_MS = 20_000;
export const MOJ_BULK_COMPRESSED_CAP = 12 * 1024 * 1024;
export const MOJ_BULK_UNCOMPRESSED_CAP = 60 * 1024 * 1024;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const METADATA_CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_QUERY_LENGTH = 120;
const REQUIRED_SCHEMA_FIELDS = [
  "LawName",
  "LawURL",
  "LawCategory",
  "LawModifiedDate",
  "LawEffectiveDate",
  "LawEffectiveNote",
  "LawAbandonNote",
  "LawHistories",
  "LawArticles",
  "ArticleType",
  "ArticleNo",
  "ArticleContent",
] as const;

export type OfficialStatuteKind = "law" | "order";

export type OfficialStatuteCandidate = {
  id: string;
  title: string;
  url: string;
  pcode: string;
  modifiedDate: string;
  effectiveDateRaw: string;
  effectiveNote: string;
  status: "candidate";
  snapshotUpdateDate: string;
  zipHash: string;
};

type FetchLike = typeof fetch;
type ZipEntry = {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  crc32: number;
  localHeaderOffset: number;
};

type MetadataCache = {
  expiresAt: number;
  candidates: OfficialStatuteCandidate[];
};

export class OfficialStatuteSearchError extends Error {
  readonly code:
    | "invalid_query"
    | "timeout"
    | "too_large"
    | "invalid_archive"
    | "transport"
    | "http_error";

  constructor(
    code: OfficialStatuteSearchError["code"],
    message = "官方法規候選目前無法取得",
  ) {
    super(message);
    this.name = "OfficialStatuteSearchError";
    this.code = code;
  }
}

let bulkTransport: FetchLike = globalThis.fetch.bind(globalThis);
const metadataCache = new Map<OfficialStatuteKind, MetadataCache>();
const metadataFlights = new Map<OfficialStatuteKind, Promise<MetadataCache>>();

/** Test-only transport seam. Production URLs remain fixed by MOJ_STATUTE_BULK_URLS. */
export function setOfficialStatuteTransportForTests(transport?: FetchLike): void {
  bulkTransport = transport ?? globalThis.fetch.bind(globalThis);
}

/** Clears only the process-local metadata cache and in-flight test state. */
export function clearOfficialStatuteMetadataCacheForTests(): void {
  metadataCache.clear();
  metadataFlights.clear();
}

function sha256(value: Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

function readUInt16(data: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 2 > data.byteLength) throw new OfficialStatuteSearchError("invalid_archive");
  return data[offset] | (data[offset + 1] << 8);
}

function readUInt32(data: Uint8Array, offset: number): number {
  if (offset < 0 || offset + 4 > data.byteLength) throw new OfficialStatuteSearchError("invalid_archive");
  return (
    data[offset] |
    (data[offset + 1] << 8) |
    (data[offset + 2] << 16) |
    (data[offset + 3] << 24)
  ) >>> 0;
}

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < data.byteLength; index += 1) {
    const byte = data[index];
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function decodeZipName(bytes: Uint8Array, utf8: boolean): string {
  return new TextDecoder(utf8 ? "utf-8" : "latin1", { fatal: false }).decode(bytes);
}

function hasSafeZipPath(name: string): boolean {
  if (!name || name.startsWith("/") || name.includes("\\") || /^[A-Za-z]:/.test(name)) return false;
  const parts = name.split("/");
  return parts.every(part => part !== "" && part !== "." && part !== "..");
}

function findEndOfCentralDirectory(data: Uint8Array): number {
  const minimum = 22;
  const start = Math.max(0, data.byteLength - 65_557);
  for (let offset = data.byteLength - minimum; offset >= start; offset -= 1) {
    if (readUInt32(data, offset) === 0x06054b50) {
      const commentLength = readUInt16(data, offset + 20);
      if (offset + minimum + commentLength <= data.byteLength) return offset;
    }
  }
  throw new OfficialStatuteSearchError("invalid_archive");
}

function parseCentralDirectory(data: Uint8Array): ZipEntry[] {
  const eocd = findEndOfCentralDirectory(data);
  const entryCount = readUInt16(data, eocd + 10);
  const centralSize = readUInt32(data, eocd + 12);
  const centralOffset = readUInt32(data, eocd + 16);
  if (entryCount === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    throw new OfficialStatuteSearchError("invalid_archive");
  }
  if (centralOffset + centralSize > data.byteLength || entryCount > 4096) {
    throw new OfficialStatuteSearchError("invalid_archive");
  }
  const entries: ZipEntry[] = [];
  let offset = centralOffset;
  let totalUncompressed = 0;
  for (let index = 0; index < entryCount; index += 1) {
    if (readUInt32(data, offset) !== 0x02014b50) throw new OfficialStatuteSearchError("invalid_archive");
    const flags = readUInt16(data, offset + 8);
    const compressionMethod = readUInt16(data, offset + 10);
    const crc = readUInt32(data, offset + 16);
    const compressedSize = readUInt32(data, offset + 20);
    const uncompressedSize = readUInt32(data, offset + 24);
    const nameLength = readUInt16(data, offset + 28);
    const extraLength = readUInt16(data, offset + 30);
    const commentLength = readUInt16(data, offset + 32);
    const externalAttributes = readUInt32(data, offset + 38);
    const localHeaderOffset = readUInt32(data, offset + 42);
    const recordLength = 46 + nameLength + extraLength + commentLength;
    if (offset + recordLength > data.byteLength) throw new OfficialStatuteSearchError("invalid_archive");
    const name = decodeZipName(data.slice(offset + 46, offset + 46 + nameLength), Boolean(flags & 0x0800));
    // Reject encrypted entries and Unix symlinks; nothing is ever extracted to disk.
    const unixType = (externalAttributes >>> 16) & 0xf000;
    if ((flags & 1) !== 0 || !hasSafeZipPath(name) || unixType === 0xa000) {
      throw new OfficialStatuteSearchError("invalid_archive");
    }
    if (compressionMethod !== 0 && compressionMethod !== 8) {
      throw new OfficialStatuteSearchError("invalid_archive");
    }
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > MOJ_BULK_UNCOMPRESSED_CAP) {
      throw new OfficialStatuteSearchError("too_large");
    }
    entries.push({ name, compressionMethod, compressedSize, uncompressedSize, crc32: crc, localHeaderOffset });
    offset += recordLength;
  }
  if (offset !== centralOffset + centralSize) throw new OfficialStatuteSearchError("invalid_archive");
  return entries;
}

function extractZipEntry(data: Uint8Array, entry: ZipEntry): Uint8Array {
  const local = entry.localHeaderOffset;
  if (readUInt32(data, local) !== 0x04034b50) throw new OfficialStatuteSearchError("invalid_archive");
  const nameLength = readUInt16(data, local + 26);
  const extraLength = readUInt16(data, local + 28);
  const contentStart = local + 30 + nameLength + extraLength;
  const contentEnd = contentStart + entry.compressedSize;
  if (contentStart < 0 || contentEnd > data.byteLength || contentEnd < contentStart) {
    throw new OfficialStatuteSearchError("invalid_archive");
  }
  const compressed = data.slice(contentStart, contentEnd);
  let result: Uint8Array;
  try {
    result = entry.compressionMethod === 0
      ? compressed
      : new Uint8Array(inflateRawSync(compressed, { maxOutputLength: MOJ_BULK_UNCOMPRESSED_CAP }));
  } catch {
    throw new OfficialStatuteSearchError("invalid_archive");
  }
  if (result.byteLength !== entry.uncompressedSize || result.byteLength > MOJ_BULK_UNCOMPRESSED_CAP) {
    throw new OfficialStatuteSearchError("invalid_archive");
  }
  if (crc32(result) !== entry.crc32) throw new OfficialStatuteSearchError("invalid_archive");
  return result;
}

function parseCsvRecords(value: string): string[][] {
  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  let sawAny = false;
  const text = value.replace(/^\uFEFF/, "");
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
      sawAny = true;
      continue;
    }
    if (char === '"' && field.length === 0) {
      quoted = true;
      sawAny = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
      sawAny = true;
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field);
      field = "";
      if (row.some(item => item.length > 0)) records.push(row);
      row = [];
      sawAny = false;
    } else {
      field += char;
      sawAny = true;
    }
  }
  if (quoted) throw new OfficialStatuteSearchError("invalid_archive");
  if (sawAny || field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some(item => item.length > 0)) records.push(row);
  }
  return records;
}

function validateCsvFile(value: Uint8Array, filename: string): string {
  const text = new TextDecoder("utf-8", { fatal: false }).decode(value);
  const records = parseCsvRecords(text);
  if (records.length === 0 || records[0].every(cell => !cell.trim())) {
    throw new OfficialStatuteSearchError("invalid_archive", `${filename} 無有效 CSV 內容`);
  }
  return text;
}

function validateSchemaAndManifest(schemaText: string, manifestText: string, mainName: string): void {
  const schemaFields = new Set(
    parseCsvRecords(schemaText).flatMap(row => row.map(cell => cell.trim()).filter(Boolean)),
  );
  const missingFields = REQUIRED_SCHEMA_FIELDS.filter(field => !schemaFields.has(field));
  if (missingFields.length > 0) {
    throw new OfficialStatuteSearchError("invalid_archive", `schema.csv 缺少欄位：${missingFields.join(",")}`);
  }
  const manifestCells = parseCsvRecords(manifestText).flatMap(row => row.map(cell => cell.trim()));
  if (!manifestCells.some(cell => cell === mainName)) {
    throw new OfficialStatuteSearchError("invalid_archive", "manifest.csv 未宣告主 JSON");
  }
}

function parseJsonFile(value: Uint8Array): { updateDate: string; laws: unknown[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(value));
  } catch {
    throw new OfficialStatuteSearchError("invalid_archive", "官方主 JSON 無法解析");
  }
  if (!parsed || typeof parsed !== "object") throw new OfficialStatuteSearchError("invalid_archive");
  const record = parsed as Record<string, unknown>;
  const laws = record.Laws;
  if (!Array.isArray(laws)) throw new OfficialStatuteSearchError("invalid_archive", "官方主 JSON 缺少 Laws");
  const updateDate = typeof record.UpdateDate === "string" ? record.UpdateDate : "";
  if (!updateDate) throw new OfficialStatuteSearchError("invalid_archive", "官方主 JSON 缺少 UpdateDate");
  return { updateDate, laws };
}

function normalizeScalar(value: unknown): string {
  return typeof value === "string" ? value.trim() : value == null ? "" : String(value).trim();
}

function extractPcode(value: string): string {
  try {
    const parsed = new URL(value);
    if (
      parsed.protocol !== "https:" ||
      parsed.hostname.toLowerCase() !== "law.moj.gov.tw" ||
      !/^\/LawClass\/(?:LawAll|LawSingle)\.aspx$/i.test(parsed.pathname)
    ) return "";
    const pcode = parsed.searchParams.get("pcode")?.trim() ?? "";
    return /^[A-Za-z0-9_-]{4,80}$/.test(pcode) ? pcode : "";
  } catch {
    return "";
  }
}

function makeCandidate(kind: OfficialStatuteKind, law: unknown, snapshotUpdateDate: string, zipHash: string): OfficialStatuteCandidate {
  if (!law || typeof law !== "object") throw new OfficialStatuteSearchError("invalid_archive", "官方法規項目格式錯誤");
  const row = law as Record<string, unknown>;
  const title = normalizeScalar(row.LawName);
  const url = normalizeScalar(row.LawURL);
  const pcode = extractPcode(url);
  if (!title || !url || !pcode) throw new OfficialStatuteSearchError("invalid_archive", "官方法規項目缺少可核對 LawName/LawURL/PCode");
  const modifiedDate = normalizeScalar(row.LawModifiedDate);
  const effectiveDateRaw = normalizeScalar(row.LawEffectiveDate);
  const effectiveNote = normalizeScalar(row.LawEffectiveNote);
  return {
    id: `moj-${kind}-${pcode}`,
    title,
    url,
    pcode,
    modifiedDate,
    effectiveDateRaw,
    effectiveNote,
    status: "candidate",
    snapshotUpdateDate,
    zipHash,
  };
}

function findEntry(entries: ZipEntry[], expected: string): ZipEntry | undefined {
  return entries.find(entry => entry.name === expected);
}

function findMainJson(entries: ZipEntry[], kind: OfficialStatuteKind): ZipEntry | undefined {
  const expected = kind === "law" ? "ChLaw.json" : "ChOrder.json";
  return findEntry(entries, expected);
}

async function readResponseBytes(response: Response, signal: AbortSignal): Promise<Uint8Array> {
  const declared = response.headers.get("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > MOJ_BULK_COMPRESSED_CAP)) {
    throw new OfficialStatuteSearchError("too_large");
  }
  if (!response.body) {
    const value = new Uint8Array(await response.arrayBuffer());
    if (value.byteLength > MOJ_BULK_COMPRESSED_CAP) throw new OfficialStatuteSearchError("too_large");
    return value;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      if (signal.aborted) throw new OfficialStatuteSearchError("timeout");
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > MOJ_BULK_COMPRESSED_CAP) {
        await reader.cancel();
        throw new OfficialStatuteSearchError("too_large");
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  const value = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    value.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return value;
}

async function loadMetadata(kind: OfficialStatuteKind): Promise<MetadataCache> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), MOJ_BULK_TIMEOUT_MS);
  try {
    let response: Response;
    try {
      response = await bulkTransport(MOJ_STATUTE_BULK_URLS[kind], {
        method: "GET",
        redirect: "error",
        signal: controller.signal,
        headers: { accept: "application/zip, application/octet-stream" },
      });
    } catch (error) {
      if (controller.signal.aborted || (error instanceof Error && error.name === "AbortError")) {
        throw new OfficialStatuteSearchError("timeout");
      }
      throw new OfficialStatuteSearchError("transport");
    }
    if (!response.ok) throw new OfficialStatuteSearchError("http_error");
    const bytes = await readResponseBytes(response, controller.signal);
    if (bytes.byteLength < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
      throw new OfficialStatuteSearchError("invalid_archive", "官方回應不是 ZIP");
    }
    const zipHash = sha256(bytes);
    const entries = parseCentralDirectory(bytes);
    const schema = findEntry(entries, "schema.csv");
    const manifest = findEntry(entries, "manifest.csv");
    const main = findMainJson(entries, kind);
    if (!schema || !manifest || !main) {
      throw new OfficialStatuteSearchError("invalid_archive", "官方 ZIP 缺少 schema.csv、manifest.csv 或主 JSON");
    }
    const schemaText = validateCsvFile(extractZipEntry(bytes, schema), "schema.csv");
    const manifestText = validateCsvFile(extractZipEntry(bytes, manifest), "manifest.csv");
    validateSchemaAndManifest(schemaText, manifestText, main.name);
    const parsed = parseJsonFile(extractZipEntry(bytes, main));
    const candidates = parsed.laws.map(law => makeCandidate(kind, law, parsed.updateDate, zipHash));
    const unique = new Map<string, OfficialStatuteCandidate>();
    for (const candidate of candidates) {
      if (unique.has(candidate.pcode)) throw new OfficialStatuteSearchError("invalid_archive", "官方 ZIP 有重複 PCode");
      unique.set(candidate.pcode, candidate);
    }
    return { expiresAt: Date.now() + METADATA_CACHE_TTL_MS, candidates: Array.from(unique.values()) };
  } finally {
    clearTimeout(timeout);
  }
}

async function getMetadata(kind: OfficialStatuteKind): Promise<MetadataCache> {
  const cached = metadataCache.get(kind);
  if (cached && cached.expiresAt > Date.now()) return cached;
  const existing = metadataFlights.get(kind);
  if (existing) return existing;
  const flight = loadMetadata(kind)
    .then(value => {
      metadataCache.set(kind, value);
      return value;
    })
    .finally(() => {
      metadataFlights.delete(kind);
    });
  metadataFlights.set(kind, flight);
  return flight;
}

function validateSearchInput(args: { q: string; kind: OfficialStatuteKind; limit?: number }): { q: string; limit: number } {
  if (args.kind !== "law" && args.kind !== "order") {
    throw new OfficialStatuteSearchError("invalid_query", "法規類型不受支援");
  }
  if (typeof args.q !== "string") throw new OfficialStatuteSearchError("invalid_query", "查詢必須是短字串");
  const q = args.q.trim();
  if (q.length > MAX_QUERY_LENGTH || /[\u0000-\u001f\u007f]/.test(q)) {
    throw new OfficialStatuteSearchError("invalid_query", "查詢必須是短字串");
  }
  const limit = args.limit ?? DEFAULT_LIMIT;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new OfficialStatuteSearchError("invalid_query", "候選數量超出上限");
  }
  return { q: q.toLocaleLowerCase("zh-Hant"), limit };
}

/**
 * Downloads the official Chinese law/order bulk snapshot at most once per kind
 * during a short process-local TTL, then filters only the metadata projection locally.
 */
export async function searchOfficialStatutes(args: {
  q: string;
  kind: OfficialStatuteKind;
  limit?: number;
}): Promise<OfficialStatuteCandidate[]> {
  const { q, limit } = validateSearchInput(args);
  const snapshot = await getMetadata(args.kind);
  if (!q) return snapshot.candidates.slice(0, limit).map(candidate => ({ ...candidate }));
  return snapshot.candidates
    .filter(candidate => `${candidate.title}\n${candidate.pcode}\n${candidate.url}`.toLocaleLowerCase("zh-Hant").includes(q))
    .slice(0, limit)
    .map(candidate => ({ ...candidate }));
}

export function parseOfficialStatuteZipForTests(
  bytes: Uint8Array,
  kind: OfficialStatuteKind,
): OfficialStatuteCandidate[] {
  if (bytes.byteLength > MOJ_BULK_COMPRESSED_CAP) throw new OfficialStatuteSearchError("too_large");
  if (bytes.byteLength < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new OfficialStatuteSearchError("invalid_archive");
  const zipHash = sha256(bytes);
  const entries = parseCentralDirectory(bytes);
  const schema = findEntry(entries, "schema.csv");
  const manifest = findEntry(entries, "manifest.csv");
  const main = findMainJson(entries, kind);
  if (!schema || !manifest || !main) throw new OfficialStatuteSearchError("invalid_archive");
  const schemaText = validateCsvFile(extractZipEntry(bytes, schema), "schema.csv");
  const manifestText = validateCsvFile(extractZipEntry(bytes, manifest), "manifest.csv");
  validateSchemaAndManifest(schemaText, manifestText, main.name);
  const parsed = parseJsonFile(extractZipEntry(bytes, main));
  return parsed.laws.map(law => makeCandidate(kind, law, parsed.updateDate, zipHash));
}
