import { describe, expect, it } from "vitest";
import { emptyLegalPackage, legalSourceSchema } from "@shared/legal";
import { renderLegalMarkdown } from "@shared/legalExport";
import { validateLegalReferences } from "./legal/references";
import { auditLegalPackage } from "./legal/audit";

const pkg = () => {
  const p = emptyLegalPackage("2026-12-30");
  p.sources = [
    legalSourceSchema.parse({
      id: "s1",
      kind: "judgment",
      title: "合成裁判",
      url: "https://judgment.judicial.gov.tw/FJUD/data.aspx?id=fixture",
      caseNumber: "113年度上字第123號",
      fullText: "本院認定此項證據不足。",
    }),
  ];
  return p;
};
describe("legal delivery reference regressions", () => {
  it("rejects invented complete and abbreviated case numbers", () => {
    expect(
      validateLegalReferences("最高法院999年度台上字第888號", pkg())
    ).toContain("unknown_case_number");
    expect(validateLegalReferences("最高法院999台上888", pkg())).toContain(
      "unknown_case_number"
    );
    expect(
      validateLegalReferences("臺灣高等法院113年度上字第123號", pkg())
    ).toEqual([]);
  });
  it("rejects unprovided literal quotes, URLs and malformed IDs", () => {
    expect(
      validateLegalReferences("裁判：「此人必然不能教化」", pkg())
    ).toContain("unprovided_quote");
    expect(
      validateLegalReferences(
        "https://evil.example/new [source:../../fake]",
        pkg()
      )
    ).toEqual(expect.arrayContaining(["unknown_url", "unknown_marker"]));
    expect(
      validateLegalReferences("「本院認定此項證據不足」[source:s1]", pkg())
    ).toEqual([]);
  });
  it("rejects fabricated free-text JIDs while accepting exact provided identifiers", () => {
    const p = pkg();
    p.sources[0].identifier = "TPSM,113,台上,1,20260101,1";
    expect(
      validateLegalReferences("JID: FABRICATED-JID [source:s1]", p)
    ).toContain("unknown_jid");
    expect(
      validateLegalReferences("jid=OTHER-ID 裁判書識別碼：WRONG", p)
    ).toContain("unknown_jid");
    expect(
      validateLegalReferences("JID: TPSM,113,台上,1,20260101,1", p)
    ).not.toContain("unknown_jid");
  });
  it("exports actual audit blockers without original fulltext or attestation", () => {
    const p = pkg();
    const a = auditLegalPackage(p, 7);
    const md = renderLegalMarkdown(p, a.packageHash, a);
    expect(md).toContain("實際後端查核 findings");
    for (const f of a.findings) expect(md).toContain(f.code);
    expect(md).not.toContain(p.sources[0].fullText);
    expect(renderLegalMarkdown(p)).toContain("尚未執行本次後端完整查核");
  });
  it("exports counter reasoning, evidence, artifacts, versions and unresolved list without source fullText", () => {
    const p = pkg();
    p.evidence = [
      {
        id: "e1",
        title: "合成",
        document: "demo",
        date: "",
        locator: "p1",
        fact: "事實",
        content: "卷證內容",
        direction: "opposes",
      },
    ];
    p.counterAnalysis = {
      summary: "獨立反方 CANARY",
      issues: ["爭點"],
      syllogisms: [],
      arguments: ["反向理由"],
      gaps: ["待補件"],
      sourceIds: ["s1"],
    };
    p.artifacts = [
      {
        kind: "research-report",
        title: "文件",
        body: "ARTIFACT_CANARY",
        createdAt: "2026-12-30",
        model: "fixture",
        promptVersion: "fixture",
      },
    ];
    const md = renderLegalMarkdown(p, "hash-fixture");
    expect(md).toContain("獨立反方 CANARY");
    expect(md).toContain("卷證內容");
    expect(md).toContain("ARTIFACT_CANARY");
    expect(md).toContain("hash-fixture");
    expect(md).not.toContain(p.sources[0].fullText);
  });
  it("does not treat an empty research package as review ready", () => {
    expect(auditLegalPackage(emptyLegalPackage("2026-12-30"), 7).status).toBe(
      "blocked"
    );
    expect(
      auditLegalPackage(emptyLegalPackage("2026-12-30"), 7).findings.map(
        x => x.code
      )
    ).toEqual(
      expect.arrayContaining([
        "counter_missing",
        "sources_missing",
        "empty_evidence",
      ])
    );
  });
});
