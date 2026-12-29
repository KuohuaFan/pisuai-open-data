import { deflateRawSync } from "node:zlib";
import { beforeEach, afterEach, describe, expect, it } from "vitest";
import {
  clearOfficialStatuteMetadataCacheForTests,
  MOJ_STATUTE_BULK_URLS,
  OfficialStatuteSearchError,
  parseOfficialStatuteZipForTests,
  searchOfficialStatutes,
  setOfficialStatuteTransportForTests,
} from "./statutes";
import {
  LEGAL_FETCH_BYTE_CAP,
  retrieveOfficialSource,
  setLegalFetchTransportForTests,
} from "./retrieval";

function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < data.byteLength; index += 1) {
    crc ^= data[index];
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function u16(value: number): Uint8Array {
  return Uint8Array.from([value & 0xff, (value >>> 8) & 0xff]);
}

function u32(value: number): Uint8Array {
  return Uint8Array.from([
    value & 0xff,
    (value >>> 8) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 24) & 0xff,
  ]);
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.byteLength;
  }
  return result;
}

function responseBody(value: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(value.byteLength);
  new Uint8Array(copy).set(value);
  return copy;
}

function makeZip(entries: Array<{ name: string; content: string; deflate?: boolean }>): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let localOffset = 0;
  for (const entry of entries) {
    const name = new TextEncoder().encode(entry.name);
    const raw = new TextEncoder().encode(entry.content);
    const compressed = entry.deflate === false ? raw : new Uint8Array(deflateRawSync(raw));
    const method = entry.deflate === false ? 0 : 8;
    const crc = crc32(raw);
    const local = concat(
      u32(0x04034b50),
      u16(20),
      u16(0x0800),
      u16(method),
      u16(0),
      u16(0),
      u32(crc),
      u32(compressed.byteLength),
      u32(raw.byteLength),
      u16(name.byteLength),
      u16(0),
      name,
      compressed,
    );
    localParts.push(local);
    const central = concat(
      u32(0x02014b50),
      u16(20),
      u16(20),
      u16(0x0800),
      u16(method),
      u16(0),
      u16(0),
      u32(crc),
      u32(compressed.byteLength),
      u32(raw.byteLength),
      u16(name.byteLength),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(0),
      u32(localOffset),
      name,
    );
    centralParts.push(central);
    localOffset += local.byteLength;
  }
  const locals = concat(...localParts);
  const central = concat(...centralParts);
  const end = concat(
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(entries.length),
    u16(entries.length),
    u32(central.byteLength),
    u32(locals.byteLength),
    u16(0),
  );
  return concat(locals, central, end);
}

function lawBulkZip(overrides: Record<string, unknown> = {}): Uint8Array {
  const law = {
    LawName: "民法",
    LawURL: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001",
    LawCategory: "法律",
    LawModifiedDate: "20260817",
    LawEffectiveDate: "99991231",
    LawEffectiveNote: "部分條文另定施行日，未定者維持待核",
    LawAbandonNote: "",
    LawHistories: "20260817 修正",
    LawArticles: [{ ArticleType: "條", ArticleNo: "第 166-1 條", ArticleContent: "測試分支條號" }],
    ...overrides,
  };
  return makeZip([
    {
      name: "schema.csv",
      content: "field\nLawName\nLawURL\nLawCategory\nLawModifiedDate\nLawEffectiveDate\nLawEffectiveNote\nLawAbandonNote\nLawHistories\nLawArticles\nArticleType\nArticleNo\nArticleContent\n",
    },
    { name: "manifest.csv", content: "file,ChLaw.json\n" },
    { name: "ChLaw.json", content: JSON.stringify({ UpdateDate: "2026/12/24 上午 12:00:00", Laws: [law] }) },
  ]);
}

function htmlResponse(html: string): Response {
  return new Response(html, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function statuteHtml(options: {
  pcode?: string;
  effective?: string;
  document?: string;
  title?: string;
  extra?: string;
} = {}): string {
  const pcode = options.pcode ?? "B0000001";
  return `<html><head><title>${options.title ?? "民法"}</title><link rel="canonical" href="https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=${pcode}"></head><body>${options.title ?? "民法"} PCode: ${pcode} 公布日期：${options.document ?? "20260817"} 施行日期：${options.effective ?? "20260817"} ${options.extra ?? "第 166-1 條 本文包含查無資料字樣，但這是合法正文內容。這一段足以說明它不是錯誤頁面。"}</body></html>`;
}

beforeEach(() => {
  process.env.JWT_SECRET = "fixture-legal-secret";
  clearOfficialStatuteMetadataCacheForTests();
  setOfficialStatuteTransportForTests();
  setLegalFetchTransportForTests();
});

afterEach(() => {
  clearOfficialStatuteMetadataCacheForTests();
  setOfficialStatuteTransportForTests();
  setLegalFetchTransportForTests();
});

describe("official MOJ statute bulk metadata adapter", () => {
  it("parses law metadata without returning article bodies and preserves raw effective sentinel", async () => {
    const zip = lawBulkZip();
    setOfficialStatuteTransportForTests(async (url) => {
      expect(url).toBe(MOJ_STATUTE_BULK_URLS.law);
      return new Response(responseBody(zip), { status: 200, headers: { "content-type": "application/octet-stream" } });
    });
    const result = await searchOfficialStatutes({ q: "民法", kind: "law", limit: 5 });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: "moj-law-B0000001",
      title: "民法",
      pcode: "B0000001",
      modifiedDate: "20260817",
      effectiveDateRaw: "99991231",
      status: "candidate",
      snapshotUpdateDate: "2026/12/24 上午 12:00:00",
    });
    expect(result[0]?.zipHash).toMatch(/^[a-f0-9]{64}$/);
    expect(result[0]).not.toHaveProperty("LawArticles");
    expect(result[0]).not.toHaveProperty("ArticleContent");
  });

  it("uses one in-flight official download and then process-local metadata cache", async () => {
    const zip = lawBulkZip({ LawName: "測試法" });
    let calls = 0;
    setOfficialStatuteTransportForTests(async () => {
      calls += 1;
      await new Promise(resolve => setTimeout(resolve, 5));
      return new Response(responseBody(zip), { status: 200, headers: { "content-type": "application/octet-stream" } });
    });
    const [first, second, third] = await Promise.all([
      searchOfficialStatutes({ q: "測試", kind: "law" }),
      searchOfficialStatutes({ q: "B0000001", kind: "law" }),
      searchOfficialStatutes({ q: "LawAll", kind: "law" }),
    ]);
    expect(calls).toBe(1);
    expect(first[0]?.title).toBe("測試法");
    expect(second[0]?.pcode).toBe("B0000001");
    expect(third[0]?.url).toContain("pcode=B0000001");
    await searchOfficialStatutes({ q: "測試", kind: "law" });
    expect(calls).toBe(1);
  });

  it("rejects missing required archive members, traversal paths, and CRC tampering", () => {
    const noManifest = makeZip([
      { name: "schema.csv", content: "field\nLawName\n" },
      { name: "ChLaw.json", content: JSON.stringify({ UpdateDate: "x", Laws: [] }) },
    ]);
    expect(() => parseOfficialStatuteZipForTests(noManifest, "law")).toThrow(OfficialStatuteSearchError);

    const traversal = makeZip([
      { name: "schema.csv", content: "field\nLawName\n" },
      { name: "manifest.csv", content: "file,ChLaw.json\n" },
      { name: "../ChLaw.json", content: "{}" },
    ]);
    expect(() => parseOfficialStatuteZipForTests(traversal, "law")).toThrow(OfficialStatuteSearchError);

    const valid = lawBulkZip();
    const corrupted = valid.slice();
    corrupted[corrupted.length - 23] ^= 0x01;
    expect(() => parseOfficialStatuteZipForTests(corrupted, "law")).toThrow(OfficialStatuteSearchError);
  });

  it("uses fixed official endpoints for law and order and rejects long/control queries", async () => {
    const orderZip = makeZip([
      { name: "schema.csv", content: "field\nLawName\nLawURL\nLawCategory\nLawModifiedDate\nLawEffectiveDate\nLawEffectiveNote\nLawAbandonNote\nLawHistories\nLawArticles\nArticleType\nArticleNo\nArticleContent\n" },
      { name: "manifest.csv", content: "file,ChOrder.json\n" },
      {
        name: "ChOrder.json",
        content: JSON.stringify({
          UpdateDate: "2026/12/24",
          Laws: [{ LawName: "測試命令", LawURL: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=A0000001", LawModifiedDate: "20260101", LawEffectiveDate: "20260102", LawEffectiveNote: "" }],
        }),
      },
    ]);
    let requested = "";
    setOfficialStatuteTransportForTests(async url => {
      requested = String(url);
      return new Response(responseBody(orderZip), { status: 200 });
    });
    const order = await searchOfficialStatutes({ q: "命令", kind: "order" });
    expect(order[0]?.title).toBe("測試命令");
    expect(requested).toBe(MOJ_STATUTE_BULK_URLS.order);
    await expect(searchOfficialStatutes({ q: "x".repeat(121), kind: "law" })).rejects.toMatchObject({ code: "invalid_query" });
    await expect(searchOfficialStatutes({ q: "\u0000", kind: "law" })).rejects.toMatchObject({ code: "invalid_query" });
  });
});

describe("official statute retrieval boundaries", () => {
  it("cross-checks canonical URL PCode and does not trust caller expectedIdentifier", async () => {
    setLegalFetchTransportForTests(async () => htmlResponse(statuteHtml({ pcode: "B0000001" })));
    const source = await retrieveOfficialSource({
      url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001",
      kind: "statute",
      expectedIdentifier: "A0000001",
    });
    expect(source.identifier).toBe("B0000001");
    expect(source.retrievalStatus).toBe("identity_mismatch");
    expect(source.identityConfirmed).toBe(false);
    expect(source.fullText).toContain("官方PCode：B0000001");
    expect(source.fullText).not.toContain("官方PCode：A0000001");
  });

  it("normalizes ROC and compact dates but keeps 99991231 unknown", async () => {
    setLegalFetchTransportForTests(async () => htmlResponse(statuteHtml({ document: "民國 115 年 08 月 17 日", effective: "20260817" })));
    const normalized = await retrieveOfficialSource({
      url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001",
      kind: "statute",
    });
    expect(normalized.documentDate).toBe("2026-08-17");
    expect(normalized.effectiveDate).toBe("2026-08-17");

    setLegalFetchTransportForTests(async () => htmlResponse(statuteHtml({ effective: "99991231" })));
    const unknown = await retrieveOfficialSource({
      url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001",
      kind: "statute",
    });
    expect(unknown.effectiveDate).toBe("");
    expect(unknown.retrievalStatus).toBe("incomplete");
    expect(unknown.fullText).not.toContain("9999-12-31");
  });

  it("allows a bounded HTML response over 512 KiB and preserves branch article text", async () => {
    const filler = "<!-- bounded-html-fixture -->".repeat(25_000);
    expect(new TextEncoder().encode(filler).byteLength).toBeGreaterThan(512 * 1024);
    expect(new TextEncoder().encode(filler).byteLength).toBeLessThan(LEGAL_FETCH_BYTE_CAP);
    setLegalFetchTransportForTests(async () => htmlResponse(`${filler}${statuteHtml()}`));
    const source = await retrieveOfficialSource({
      url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=B0000001",
      kind: "statute",
    });
    expect(source.retrievalStatus).toBe("retrieved");
    expect(source.fullText).toContain("第 166-1 條");
    expect(source.fullText).toContain("查無資料");
    expect(source.textHash).toMatch(/^[a-f0-9]{64}$/);
  });
});
