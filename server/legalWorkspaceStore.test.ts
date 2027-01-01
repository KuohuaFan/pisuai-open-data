import { describe, expect, it } from "vitest";
import {
  dateSchema,
  emptyLegalPackage,
  legalChartData,
  legalPackageSchema,
  unicodeQuote,
} from "../shared/legal";
import { withoutOfficialFulltext } from "./legalWorkspaceStore";

describe("legal package contract", () => {
  it("rejects impossible dates and duplicate stable identifiers", () => {
    expect(dateSchema.safeParse("2026-02-30").success).toBe(false);
    expect(dateSchema.safeParse("2024-02-29").success).toBe(true);
    const pkg = emptyLegalPackage("2026-12-30");
    const source = { id: "s1", kind: "material", title: "合成資料", url: "" };
    expect(
      legalPackageSchema.safeParse({ ...pkg, sources: [source, source] })
        .success
    ).toBe(false);
  });
  it("refuses insecure URLs, credentials and malformed imported packages", () => {
    const pkg = emptyLegalPackage("2026-12-30");
    for (const url of [
      "javascript:alert(1)",
      "http://law.moj.gov.tw/",
      "https://user:password@law.moj.gov.tw/",
    ]) {
      expect(
        legalPackageSchema.safeParse({
          ...pkg,
          sources: [{ id: "s1", kind: "statute", title: "法", url }],
        }).success
      ).toBe(false);
    }
    expect(legalPackageSchema.safeParse({ ...pkg, admin: true }).success).toBe(
      false
    );
  });
  it("stores metadata and necessary quotes without official fulltext", () => {
    const pkg = legalPackageSchema.parse({
      ...emptyLegalPackage("2026-12-30"),
      sources: [
        {
          id: "s1",
          kind: "statute",
          title: "合成法條",
          url: "https://law.moj.gov.tw/LawClass/LawAll.aspx?pcode=A0000001",
          fullText: "完整原文不可進會員 DB",
          textHash: "a".repeat(64),
        },
      ],
    });
    const stored = withoutOfficialFulltext(pkg);
    expect(stored.sources[0].fullText).toBe("");
    expect(stored.sources[0].textHash).toBe("a".repeat(64));
    expect(pkg.sources[0].fullText).not.toBe("");
  });
  it("uses Unicode codepoints and rejects ambiguous or empty quotes", () => {
    expect(unicodeQuote("甲😀裁判理由乙", "裁判理由")).toEqual({
      start: 2,
      end: 6,
      unit: "unicode-code-point",
    });
    expect(unicodeQuote("甲理由乙理由", "理由")).toBeNull();
    expect(unicodeQuote("理由", "")).toBeNull();
  });
  it("charts only actual entries and preserves empty states", () => {
    const pkg = emptyLegalPackage("2026-12-30");
    expect(legalChartData(pkg).timeline).toHaveLength(0);
    expect(legalChartData(pkg).evidence.every(x => x.count === 0)).toBe(true);
    pkg.evidence = [
      {
        id: "e1",
        title: "後事",
        date: "2026-12-29",
        document: "合成",
        locator: "頁2",
        fact: "甲",
        content: "",
        direction: "supports",
      },
      {
        id: "e2",
        title: "前事",
        date: "2026-01-01",
        document: "合成",
        locator: "頁1",
        fact: "乙",
        content: "",
        direction: "opposes",
      },
    ];
    const charts = legalChartData(pkg);
    expect(charts.timeline.map(x => x.id)).toEqual(["e2", "e1"]);
    expect(charts.evidence.map(x => x.count)).toEqual([1, 1, 0]);
  });
});
