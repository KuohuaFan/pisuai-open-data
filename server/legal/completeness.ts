/**
 * Mechanical completeness checks for official bodies (P0-3).
 *
 * A page that only carries 法規名稱/PCode/日期, a search-result listing, a
 * withdrawal notice or an error/maintenance page must never be marked
 * retrieved. These checks are structural evidence only; they do not establish
 * legal applicability, currency of the version or substantive correctness.
 */

export type StructureInspection = {
  ok: boolean;
  codes: string[];
  summary: string;
};

const WITHDRAWAL_PATTERN =
  /(已撤下|已下架|停止提供|不再提供|無法提供該|該裁判書已撤|已廢止|已停止適用|資料已刪除|withdrawn)/;
const ERROR_PATTERN =
  /(系統維護中|系統維護|例行維護|服務暫停|暫時無法提供|系統錯誤|發生錯誤|頁面不存在|查無此頁)/;

/** Short error/maintenance documents (HTML or plain text). */
export function looksLikeOfficialErrorDocument(text: string, responseUrl = ""): boolean {
  const compact = text.toLowerCase().replace(/\s+/g, " ").trim();
  if (responseUrl.toLowerCase().includes("error")) return true;
  if (
    compact.length <= 180 &&
    /^(?:查無(?:資料|符合|結果)|無此(?:資料|裁判)|系統錯誤|page not found|404 not found|internal server error|not found|forbidden|bad request)\.?$/.test(
      compact,
    )
  )
    return true;
  if (
    compact.length <= 180 &&
    /^(?:error|錯誤)\s*(?:code|代碼|頁面)\s*[:：]?\s*(?:404|500)?\s*$/i.test(compact)
  )
    return true;
  return false;
}

/** Withdrawal or maintenance notices, regardless of document length. */
export function withdrawalOrErrorCodes(text: string): string[] {
  const codes: string[] = [];
  const head = text.slice(0, 4000);
  if (WITHDRAWAL_PATTERN.test(head)) codes.push("withdrawn_notice");
  if (ERROR_PATTERN.test(head)) codes.push("error_or_maintenance_notice");
  return codes;
}

const ARTICLE_HEADING = /(?:^|[\n\s　])第\s*(\d+(?:[-–之]\d+)?)\s*條(?:之\s*\d+)?[\s　:：]/g;

export function statuteArticleNumbers(text: string): string[] {
  const found: string[] = [];
  for (const match of Array.from(text.matchAll(ARTICLE_HEADING)))
    found.push(match[1].replace(/[–]/g, "-"));
  return Array.from(new Set(found));
}

/** Body length after removing the official identity header and whitespace. */
function bodyAfterHeader(text: string): string {
  const marker = text.indexOf("\n\n");
  const body = text.startsWith("官方法規名稱") || text.startsWith("官方裁判")
    ? text.slice(marker >= 0 ? marker + 2 : 0)
    : text;
  return body.replace(/\s+/g, "");
}

export function inspectStatuteBody(text: string): StructureInspection {
  const codes = withdrawalOrErrorCodes(text);
  const articles = statuteArticleNumbers(text);
  const body = bodyAfterHeader(text);
  if (articles.length === 0) codes.push("statute_articles_missing");
  if (body.length < 40) codes.push("statute_body_too_short");
  const ok = codes.length === 0;
  return {
    ok,
    codes,
    summary: ok
      ? `法規結構：條文 ${articles.length} 條；正文 ${body.length} 字（去除空白）。`
      : `法規結構不足：${codes.join(",")}；條文 ${articles.length} 條；正文 ${body.length} 字。`,
  };
}

const MAIN_TEXT = /(?:^|\n)\s*(?:主\s*文|判決主文|裁定主文)(?:[\s\n:：]|$)/;
const REASONING = /(?:^|\n)\s*(?:理\s*由|事實及理由|事實與理由|理由要旨)(?:[\s\n:：]|$)/;
const PARTY_OR_FACTS =
  /(?:當事人主張|上訴意旨|上訴人主張|公訴意旨|告訴意旨|聲請意旨|聲明意旨|上訴理由|事實|爭點|本案事實|抗告意旨|原裁定)/;

export type JudgmentStructure = StructureInspection & {
  hasMainText: boolean;
  hasReasoning: boolean;
  hasPartyOrFacts: boolean;
  hasJidLine: boolean;
};

export function inspectJudgmentBody(text: string): JudgmentStructure {
  const codes = withdrawalOrErrorCodes(text);
  const hasMainText = MAIN_TEXT.test(text);
  const hasReasoning = REASONING.test(text);
  const hasPartyOrFacts = PARTY_OR_FACTS.test(text);
  const hasJidLine = /(?:^|\n)\s*(?:JID|裁判書識別碼)\s*[:：=]/i.test(text);
  if (!hasMainText) codes.push("judgment_main_text_missing");
  if (!hasReasoning) codes.push("judgment_reasoning_missing");
  if (!hasPartyOrFacts) codes.push("judgment_party_claims_or_facts_missing");
  const body = bodyAfterHeader(text);
  if (body.length < 80) codes.push("judgment_body_too_short");
  const ok = codes.length === 0;
  return {
    ok,
    codes,
    hasMainText,
    hasReasoning,
    hasPartyOrFacts,
    hasJidLine,
    summary: ok
      ? `裁判結構：主文/理由/當事人主張或事實齊備；正文 ${body.length} 字；JID 行：${hasJidLine ? "有" : "無"}。`
      : `裁判結構不足：${codes.join(",")}；正文 ${body.length} 字。`,
  };
}

/** Section heading that contains the code-point offset (statutes/judgments). */
export function sectionAnchorAt(text: string, offset: number): string {
  const articlePattern = /(?:^|\n)\s*第\s*(\d+(?:[-–之]\d+)?)\s*條/g;
  const sectionPattern =
    /(?:^|\n)\s*(主\s*文|理\s*由|事\s*實|上訴意旨|抗告意旨|聲請意旨|當事人主張|爭點)/g;
  let best = -1;
  let anchor = "";
  for (const match of Array.from(text.matchAll(articlePattern))) {
    const position = match.index ?? 0;
    if (position <= offset && position > best) {
      best = position;
      anchor = `第${match[1].replace(/[–]/g, "-")}條`;
    }
  }
  for (const match of Array.from(text.matchAll(sectionPattern))) {
    const position = match.index ?? 0;
    if (position <= offset && position > best) {
      best = position;
      anchor = match[1].replace(/\s+/g, "");
    }
  }
  return anchor;
}
