/**
 * Mechanical claim-level checks (P0-2).
 *
 * These are lexical/structural heuristics only. Passing them is NOT a finding of
 * substantive legal correctness; a human reviewer must still decide whether the
 * proposition is legally right, whether the version applies and whether the
 * reasoning in the quote actually supports the proposition.
 */

const STOP = new Set([
  "的",
  "了",
  "是",
  "在",
  "與",
  "及",
  "或",
  "之",
  "其",
  "為",
  "並",
  "以",
  "本",
  "該",
  "依",
  "由",
  "對",
  "應",
  "得",
  "不",
  "無",
  "有",
  "就",
  "如",
  "而",
  "則",
  "所",
  "等",
]);

function normalizedChars(text: string): string[] {
  return Array.from(text.normalize("NFKC").toLowerCase()).filter(char =>
    /[a-z0-9]/.test(char) || (char >= "\u3400" && char <= "\u9fff") || (char >= "\uf900" && char <= "\ufaff"),
  );
}

export function bigrams(text: string): Set<string> {
  const chars = normalizedChars(text);
  const grams = new Set<string>();
  for (let index = 0; index + 1 < chars.length; index += 1) {
    const gram = `${chars[index]}${chars[index + 1]}`;
    if (STOP.has(chars[index]) && STOP.has(chars[index + 1])) continue;
    grams.add(gram);
  }
  return grams;
}

/** Share of the proposition's bigrams that also occur in the quote. */
export function quoteCoversProposition(proposition: string, quote: string): number {
  const prop = bigrams(proposition);
  if (prop.size === 0) return 0;
  const quoted = bigrams(quote);
  let hit = 0;
  for (const gram of Array.from(prop)) if (quoted.has(gram)) hit += 1;
  return hit / prop.size;
}

export const CLAIM_QUOTE_MIN_COVERAGE = 0.2;
export const CLAIM_QUOTE_MIN_LENGTH = 8;

export function claimQuoteUnrelated(proposition: string, quote: string): boolean {
  if (Array.from(proposition).length < CLAIM_QUOTE_MIN_LENGTH) return false;
  return quoteCoversProposition(proposition, quote) < CLAIM_QUOTE_MIN_COVERAGE;
}

export type ArticleReference = { article: string; law: string };

const ARTICLE_REF = /第\s*(\d+(?:\s*[-–之]\s*\d+)?)\s*條/g;
const NAMED_ARTICLE =
  /(?:[《〈（(]([^《》〈〉（）()\n]{2,40}?)[》〉）)]|\b([\u4e00-\u9fff]{2,30}?(?:法|條例|規則|辦法|細則|準則)))\s*(?:之\s*)?第\s*(\d+(?:\s*[-–之]\s*\d+)?)\s*條/g;

export function articleReferences(text: string): ArticleReference[] {
  const references: ArticleReference[] = [];
  for (const match of Array.from(text.matchAll(NAMED_ARTICLE)))
    references.push({
      article: (match[3] ?? "").replace(/\s+/g, "").replace(/[–]/g, "-"),
      law: (match[1] ?? match[2] ?? "").trim(),
    });
  for (const match of Array.from(text.matchAll(ARTICLE_REF)))
    references.push({
      article: (match[1] ?? "").replace(/\s+/g, "").replace(/[–]/g, "-"),
      law: "",
    });
  const seen = new Set<string>();
  return references.filter(item => {
    const key = `${item.law}\u0000${item.article}`;
    if (!item.article || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const ARTICLE_HEADING = /(?:^|\n)\s*第\s*(\d+(?:[-–之]\d+)?)\s*條(?:之\s*\d+)?/g;

export function statuteHasArticle(text: string, article: string): boolean {
  const wanted = article.replace(/\s+/g, "").replace(/[–]/g, "-");
  for (const match of Array.from(text.matchAll(ARTICLE_HEADING))) {
    const found = (match[1] ?? "").replace(/\s+/g, "").replace(/[–]/g, "-");
    if (found === wanted) return true;
  }
  return false;
}

export function hasSourceMarkers(text: string): boolean {
  return /\[(?:source|evidence):[A-Za-z0-9_-]{1,80}\]/i.test(text);
}

function canonicalText(value: unknown): string {
  return JSON.stringify(value)
    .replace(/\\n|\\t/g, "")
    .replace(/[\s\u3000，。、；：,.;:!?！？「」『』（）()《》<>]/g, "")
    .toLowerCase();
}

/** Counter analysis must be an independent body, not a copy of the main one. */
export function counterCopiesMain(
  analysis: unknown,
  counter: unknown,
): boolean {
  if (!analysis || !counter) return false;
  const main = canonicalText(analysis);
  const side = canonicalText(counter);
  if (main.length < 40 || side.length < 40) return false;
  return main === side;
}
