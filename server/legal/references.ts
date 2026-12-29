import type { LegalPackage } from "@shared/legal";

const normalizeCase = (v: string) =>
  v.replace(/\s|年度|年|字|第|號/g, "").replace(/臺/g, "台");

/** Mechanical reference restrictions, not a semantic truth/authority classifier. */
export function validateLegalReferences(
  value: string,
  pkg: LegalPackage
): string[] {
  const findings: string[] = [];
  const sourceIds = new Set(pkg.sources.map(x => x.id));
  const evidenceIds = new Set(pkg.evidence.map(x => x.id));
  for (const m of Array.from(
    value.matchAll(/\[(source|evidence):([^\]]*)\]/gi)
  )) {
    if (!(m[1].toLowerCase() === "source" ? sourceIds : evidenceIds).has(m[2]))
      findings.push("unknown_marker");
  }
  const cases = new Set(
    pkg.sources.map(x => normalizeCase(x.caseNumber)).filter(Boolean)
  );
  const casePattern =
    /\d{2,4}\s*(?:年度|年)?\s*(?:[\u4e00-\u9fff]{1,12})\s*字?\s*第?\s*\d+\s*號/g;
  const abbreviated =
    /\d{2,4}\s*(?:台上|臺上|憲判|上訴|再字|抗字)\s*(?:字|第)?\s*\d+(?:\s*號)?/g;
  for (const p of [casePattern, abbreviated])
    for (const m of Array.from(value.matchAll(p))) {
      if (!cases.has(normalizeCase(m[0]))) findings.push("unknown_case_number");
    }
  const jids = new Set(
    pkg.sources
      .filter(s => s.kind === "judgment")
      .map(s => s.identifier)
      .filter(Boolean)
  );
  for (const pattern of [
    /(?:\bJID\b|裁判書識別碼)\s*[:：=]\s*["'「]?([^\s\[\]"'」。；;&]+)/gi,
    /\b[A-Z]{3,6},\d{2,4},[^,\s]+,\d+,\d{8}(?:,\d+)?/g,
  ]) {
    for (const m of Array.from(value.matchAll(pattern))) {
      const jid = (m[1] ?? m[0]).replace(/[,.;，]+$/, "");
      if (!jids.has(jid)) findings.push("unknown_jid");
    }
  }
  const urls = new Set(pkg.sources.map(x => x.url));
  for (const m of Array.from(
    value.matchAll(/https?:\/\/[^\s<>「」『』“”"\])]+/gi)
  )) {
    const url = m[0].replace(/[，。；、,.;]+$/, "");
    if (!urls.has(url)) findings.push("unknown_url");
  }
  for (const p of [/「([^「」]+)」/g, /『([^『』]+)』/g, /“([^“”]+)”/g])
    for (const m of Array.from(value.matchAll(p))) {
      const quote = m[1];
      if (
        Array.from(quote).length >= 4 &&
        !pkg.sources.some(s => s.fullText.includes(quote)) &&
        !pkg.evidence.some(e => e.content.includes(quote))
      )
        findings.push("unprovided_quote");
    }
  return Array.from(new Set(findings));
}
