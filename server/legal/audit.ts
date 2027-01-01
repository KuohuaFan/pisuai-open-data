import { renderLegalMarkdown } from "@shared/legalExport";
import { validateLegalReferences } from "./references";
import { createHash } from "node:crypto";
import {
  LEGAL_DISCLAIMER,
  LEGAL_INDEX_DISCLOSURE,
  LEGAL_SUBSTANTIVE_NOTE,
  canonicalLegalPackageJson,
  normalizedLegalPackage,
  type LegalAudit,
  type LegalClaim,
  type LegalPackage,
  type LegalSource,
} from "@shared/legal";
import {
  isAllowedOfficialSource,
  sourceMetadataForComparison,
} from "./retrieval";
import {
  sourceAttestationMetadata,
  verifySourceAttestation,
} from "./attestation";
import {
  compareIsoDates,
  deriveJudgmentDate,
  normalizeOfficialDate,
} from "./dateNormalization";
import {
  inspectJudgmentBody,
  inspectStatuteBody,
  looksLikeOfficialErrorDocument,
  sectionAnchorAt,
} from "./completeness";
import {
  articleReferences,
  claimQuoteUnrelated,
  counterCopiesMain,
  hasSourceMarkers,
  statuteHasArticle,
} from "./claims";

export { normalizedLegalPackage };

export function sha256Text(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Research-package identity deliberately excludes source.fullText, fetchedAt and
 * attestation. textHash and all other metadata remain in the identity, so a
 * changed official document cannot silently reuse approval. The canonical form
 * lives in shared/legal.ts so the browser can compute the same binding.
 */
export function hashLegalPackage(pkg: LegalPackage): string {
  return sha256Text(canonicalLegalPackageJson(pkg));
}

type Finding = {
  code: string;
  severity: "blocker" | "warning";
  message: string;
  entityId?: string;
};

function finding(
  code: string,
  severity: "blocker" | "warning",
  message: string,
  entityId?: string
): Finding {
  return {
    code,
    severity,
    message,
    ...(entityId ? { entityId } : {}),
  };
}

function citationIsExactAndUnique(
  text: string,
  quote: string,
  start: number,
  end: number
): { exact: boolean; unique: boolean } {
  if (!quote || start < 0 || end <= start)
    return { exact: false, unique: false };
  const points = Array.from(text);
  const quotePoints = Array.from(quote);
  const exact = points.slice(start, end).join("") === quote;
  let count = 0;
  for (let index = 0; index <= points.length - quotePoints.length; index += 1) {
    if (points.slice(index, index + quotePoints.length).join("") === quote)
      count += 1;
  }
  return { exact, unique: count === 1 };
}

const DATE_TOKEN =
  /(?:(?:中華民國|民國)\s*)?\d{2,4}\s*[年./-]\s*\d{1,2}\s*[月./-]\s*\d{1,2}\s*日?|\b\d{4}-\d{2}-\d{2}\b|\b\d{8}\b/g;

/** Whether a normalized ISO date appears anywhere in the body (any calendar form). */
function bodyContainsIsoDate(body: string, iso: string): boolean {
  if (!iso) return false;
  return (body.match(DATE_TOKEN) ?? []).some(token => {
    const value = normalizeOfficialDate(token);
    return value.ok && value.iso === iso;
  });
}

/**
 * Identity fields (JID, court, case number or title/PCode) must appear in the
 * original. Dates are verified separately by the shared normalizer, so reasoning
 * dates or single-digit months no longer create false positives.
 */
function sourceFieldsAppearInBody(source: LegalSource): boolean {
  if (!source.fullText) return false;
  const body = source.fullText;
  const values =
    source.kind === "judgment"
      ? [source.identifier, source.court, source.caseNumber]
      : [source.identifier, source.title];
  return values.every(value => value.trim().length > 0 && body.includes(value));
}

function isPlausibleJudgmentIdentifier(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_.,:\-\u4e00-\u9fff]{3,100}$/.test(value);
}

function isPlausibleCaseNumber(value: string): boolean {
  return (
    /\d{2,4}\s*年度.{0,16}(?:字|訴|上|抗|聲|簡|再|執).{0,24}第?.{0,24}號/.test(
      value,
    ) || /字第.{1,40}號/.test(value)
  );
}

function markerIds(value: string, kind: "source" | "evidence"): string[] {
  const escaped = kind === "source" ? "source" : "evidence";
  return Array.from(
    value.matchAll(new RegExp(`\\[${escaped}:([A-Za-z0-9_-]{1,80})\\]`, "gi")),
  ).map(match => match[1]);
}

function sourceHasUsableIdentity(source: LegalSource): boolean {
  if (!source.identityConfirmed || source.retrievalStatus !== "retrieved")
    return false;
  if (!source.textHash || !/^[a-f0-9]{64}$/i.test(source.textHash))
    return false;
  if (source.kind === "statute")
    return Boolean(source.identifier && source.title && source.effectiveDate);
  return Boolean(
    source.identifier &&
      isPlausibleJudgmentIdentifier(source.identifier) &&
      source.court &&
      source.caseNumber &&
      isPlausibleCaseNumber(source.caseNumber) &&
      source.documentDate,
  );
}

function judgmentDateFindings(
  source: LegalSource,
  basisDate: string,
  findings: Finding[],
): void {
  if (source.fullText) {
    const derived = deriveJudgmentDate(source.fullText);
    if (derived.status === "missing")
      findings.push(
        finding(
          "judgment_date_missing",
          "blocker",
          "官方原文沒有明示裁判日期欄位（裁判／判決／裁定日期或中華民國簽發日期）。",
          source.id,
        ),
      );
    else if (derived.status === "invalid")
      findings.push(
        finding(
          "judgment_date_invalid",
          "blocker",
          `裁判日期無法正規化為合法日曆日（${derived.raw}）。`,
          source.id,
        ),
      );
    else if (derived.status === "conflict")
      findings.push(
        finding(
          "judgment_date_conflict",
          "blocker",
          `明示裁判日期彼此衝突（${derived.values.join(" / ")}），不得擇一採納。`,
          source.id,
        ),
      );
    else if (source.documentDate && source.documentDate !== derived.iso)
      findings.push(
        finding(
          "judgment_date_not_in_original",
          "blocker",
          `自填裁判日期 ${source.documentDate} 與官方正規化日期 ${derived.iso} 不符。`,
          source.id,
        ),
      );
  }
  if (source.documentDate && basisDate && compareIsoDates(source.documentDate, basisDate) > 0)
    findings.push(
      finding(
        "judgment_after_basis",
        "blocker",
        `裁判日期 ${source.documentDate} 晚於分析基準日 ${basisDate}（同日合法，未來裁判阻擋）。`,
        source.id,
      ),
    );
}

function structureFindings(source: LegalSource, findings: Finding[]): void {
  if (!source.fullText) return;
  if (looksLikeOfficialErrorDocument(source.fullText, source.url))
    findings.push(finding("source_error_page", "blocker", "官方回應疑似錯誤頁，不是正文。", source.id));

  if (source.kind === "statute") {
    const structure = inspectStatuteBody(source.fullText);
    if (!structure.ok)
      findings.push(finding("source_structure_incomplete", "blocker", structure.summary, source.id));
    if (structure.codes.includes("withdrawn_notice") || /廢止|停止適用/.test(`${source.title} ${source.versionNote}`))
      findings.push(finding("source_withdrawn", "blocker", "法規已廢止或撤下，不能作為現行依據。", source.id));
    if (source.documentDate && !bodyContainsIsoDate(source.fullText, source.documentDate))
      findings.push(
        finding("statute_document_date_not_in_original", "blocker", "公布日期未在官方原文中出現。", source.id),
      );
    if (source.effectiveDate && !bodyContainsIsoDate(source.fullText, source.effectiveDate))
      findings.push(
        finding(
          "statute_effective_date_not_in_original",
          "blocker",
          "施行日期未在官方原文中出現；不可從修正日推測。",
          source.id,
        ),
      );
    return;
  }

  if (source.kind === "judgment") {
    const structure = inspectJudgmentBody(source.fullText);
    if (!structure.ok)
      findings.push(finding("source_structure_incomplete", "blocker", structure.summary, source.id));
    if (structure.codes.includes("withdrawn_notice"))
      findings.push(finding("source_withdrawn", "blocker", "官方頁標示該裁判已撤下，不能引用。", source.id));
    judgmentDateFindings(source, "", findings);
  }
}

function statuteArticleFindings(
  text: string,
  statuteSources: LegalSource[],
  entityId: string | undefined,
  findings: Finding[],
  severity: "blocker" | "warning",
): void {
  for (const reference of articleReferences(text)) {
    const candidates = reference.law
      ? statuteSources.filter(
          source => source.title.includes(reference.law) || source.identifier === reference.law,
        )
      : statuteSources;
    if (candidates.length === 0) {
      findings.push(
        finding(
          "statute_article_unverified",
          "warning",
          `第${reference.article}條${reference.law ? `（${reference.law}）` : ""}沒有列入研究包的法規來源可供核對，維持未核。`,
          entityId,
        ),
      );
      continue;
    }
    if (!candidates.some(source => source.fullText && statuteHasArticle(source.fullText, reference.article)))
      findings.push(
        finding(
          "statute_article_not_in_source",
          severity,
          `所引第${reference.article}條不存在於所引用法規正文，疑似捏造條次。`,
          entityId,
        ),
      );
  }
}

function addClaimFindings(
  pkg: LegalPackage,
  claim: LegalClaim,
  sourceById: Map<string, LegalSource>,
  findings: Finding[],
  seenCitationKeys: Set<string>,
  anchors: LegalAudit["claimAnchors"],
): void {
  if (["supported", "partial", "conflicting"].includes(claim.support) && !claim.rationale.trim())
    findings.push(finding("support_rationale_missing", "blocker", "支持狀態必須附具體 rationale。", claim.id));
  if (claim.support === "unsupported" && !claim.rationale.trim())
    findings.push(finding("unsupported_rationale_missing", "blocker", "不採納命題必須寫明不採納的理由與依據。", claim.id));
  if (claim.role === "rebutted" && claim.support === "supported")
    findings.push(finding("rebutted_claim_marked_supported", "blocker", "不採納／反駁命題不得標為 supported。", claim.id));
  if (claim.role === "material" && claim.support !== "supported")
    findings.push(
      finding(
        "material_claim_not_supported",
        "blocker",
        "重大命題必須有支持；不支持的論點請改列為不採納／反駁或背景命題並說明理由。",
        claim.id,
      ),
    );
  if (claim.review === "human_rejected" && claim.support === "supported")
    findings.push(finding("claim_review_conflict", "blocker", "人工已標示不採納的命題不得仍標為 supported。", claim.id));
  if (claim.support === "supported" && claim.role === "material" && claim.review !== "human_verified")
    findings.push(
      finding("claim_human_review_missing", "blocker", "重大支持命題必須由人工逐一標示「人工已核」並記錄意見。", claim.id),
    );
  if (claim.support === "supported" && claim.role === "material" && claim.review === "human_verified" && !claim.reviewNote.trim())
    findings.push(finding("claim_review_note_missing", "blocker", "人工已核命題必須附覆核意見。", claim.id));
  if (claim.support === "supported" && claim.role !== "material" && claim.review === "pending")
    findings.push(finding("claim_review_pending", "warning", "非重大支持命題仍待人工核對。", claim.id));
  if (["supported", "partial"].includes(claim.support) && claim.citations.length === 0)
    findings.push(finding("support_citation_missing", "blocker", "支持命題必須有可核對引文。", claim.id));
  if (claim.support === "supported" && pkg.evidence.length === 0)
    findings.push(finding("empty_evidence", "blocker", "支持命題不可在空證據包上通過。", claim.id));
  statuteArticleFindings(
    `${claim.proposition}\n${claim.rationale}`,
    pkg.sources.filter(source => source.kind === "statute"),
    claim.id,
    findings,
    claim.support === "supported" ? "blocker" : "warning",
  );

  for (const citation of claim.citations) {
    const citationKey = `${citation.sourceId}\u0000${citation.quote}`;
    if (seenCitationKeys.has(citationKey))
      findings.push(finding("duplicate_quote", "blocker", "同一來源短引不得在研究包中重複冒充不同證據。", claim.id));
    seenCitationKeys.add(citationKey);
    const source = sourceById.get(citation.sourceId);
    if (!source) {
      findings.push(finding("unknown_source_id", "blocker", "引文使用未列入研究包白名單的 source ID。", claim.id));
      continue;
    }
    if (citation.speaker === "party" || citation.speaker === "lower-court")
      findings.push(finding("speaker_not_current_court", "blocker", "當事人或下級審說法不得冒稱本院裁判理由。", claim.id));
    if (citation.speaker === "unknown" || citation.speaker === "commentary")
      findings.push(finding("ambiguous_speaker", "blocker", "引文說話者不明或屬評論，不能作為確定法院支持。", claim.id));
    if (source.kind === "statute" && citation.speaker !== "statute")
      findings.push(finding("speaker_source_mismatch", "blocker", "法規引文的說話者必須標為 statute。", claim.id));
    if (source.kind === "judgment" && citation.speaker === "statute")
      findings.push(finding("speaker_source_mismatch", "blocker", "裁判引文不可標為 statute。", claim.id));
    if (source.fullText) {
      const anchor = sectionAnchorAt(source.fullText, citation.start);
      anchors.push({ claimId: claim.id, sourceId: source.id, anchor });
      if (!anchor)
        findings.push(
          finding(
            "citation_anchor_unresolved",
            "warning",
            "引文不在可識別的條文或段落標題之下，請人工確認段落連結。",
            claim.id,
          ),
        );
    }
    if (claim.support === "supported" && claimQuoteUnrelated(claim.proposition, citation.quote))
      findings.push(
        finding(
          "claim_quote_unrelated",
          "blocker",
          "逐字引文與命題用詞幾無交集，疑似真引文與命題不相干；請人工確認語義關聯。",
          claim.id,
        ),
      );
    if (!source.fullText) {
      findings.push(
        finding("fulltext_missing", "blocker", "引文查核需要私有原始正文；保存包清空正文後仍維持待核。", claim.id),
      );
      continue;
    }
    const position = citationIsExactAndUnique(source.fullText, citation.quote, citation.start, citation.end);
    if (!position.exact)
      findings.push(finding("quote_position_mismatch", "blocker", "引文與 Unicode code-point 起含終不含定位不一致。", claim.id));
    if (!position.unique)
      findings.push(finding("duplicate_quote", "blocker", "短引在正文中非唯一，無法作精確可追溯定位。", claim.id));
  }
}

export function auditLegalPackage(pkg: LegalPackage, ownerId: number): LegalAudit {
  const findings: Finding[] = [];
  const sourceIds = new Set<string>();
  const sourceById = new Map<string, LegalSource>();
  const evidenceIds = new Set(pkg.evidence.map(item => item.id));
  const seenCitationKeys = new Set<string>();
  const claimAnchors: LegalAudit["claimAnchors"] = [];
  let attestedSourceCount = 0;

  if (!Number.isSafeInteger(ownerId) || ownerId <= 0)
    findings.push(finding("owner_invalid", "blocker", "研究包擁有人識別無效（含排程／系統帳號）。"));
  if (pkg.sources.length === 0)
    findings.push(finding("sources_missing", "blocker", "沒有法源，不能核准法律交付。"));
  if (pkg.counterAnalysis === null)
    findings.push(finding("counter_missing", "blocker", "尚未完成獨立反方分析，不能核准交付。"));
  if (pkg.analysis === null)
    findings.push(finding("analysis_missing", "blocker", "尚未完成正方分析，不得進入人工審核。"));
  if (pkg.analysis && pkg.counterAnalysis && counterCopiesMain(pkg.analysis, pkg.counterAnalysis))
    findings.push(
      finding("counter_not_independent", "blocker", "反方分析與正方分析內容完全相同；需獨立重做反方，不得複製。"),
    );
  if (pkg.evidence.length === 0)
    findings.push(finding("empty_evidence", "blocker", "研究包沒有證據，維持 blocked。"));
  if (pkg.claims.length === 0)
    findings.push(finding("claims_missing", "blocker", "研究包沒有待查命題，維持 blocked。"));

  for (const source of pkg.sources) {
    if (sourceIds.has(source.id))
      findings.push(finding("duplicate_source_id", "blocker", "來源識別碼重複。", source.id));
    sourceIds.add(source.id);
    sourceById.set(source.id, source);

    if (!isAllowedOfficialSource(source))
      findings.push(finding("source_not_allowlisted", "blocker", "來源 URL 不在受限官方來源白名單。", source.id));
    const attestation = verifySourceAttestation(source, ownerId);
    if (!attestation.valid)
      findings.push(
        finding(
          `attestation_${attestation.reason}`,
          "blocker",
          "來源 attestation 無效、過期、被修改或 actor 不符。",
          source.id,
        ),
      );
    else attestedSourceCount += 1;
    if (!source.fullText)
      findings.push(finding("source_fulltext_missing", "blocker", "來源沒有私有原始正文，不能宣稱已可引用。", source.id));
    else if (sha256Text(source.fullText) !== source.textHash)
      findings.push(finding("source_body_hash_mismatch", "blocker", "來源正文 hash 與原文不一致。", source.id));
    if (!sourceHasUsableIdentity(source))
      findings.push(
        finding("source_identity_incomplete", "blocker", "來源身分、完整度或官方狀態元件不足。", source.id),
      );
    if (source.retrievalStatus !== "retrieved")
      findings.push(finding("source_not_retrieved", "blocker", "來源不是已取得且身分確認的官方原文。", source.id));
    if (source.privacy !== "cleared")
      findings.push(finding("privacy_not_cleared", "blocker", "來源個資與使用資格尚未完成清除核對。", source.id));
    if (/撤下|withdrawn|withdrawal|removed/i.test(`${source.title} ${source.versionNote} ${source.note}`))
      findings.push(
        finding("source_withdrawn", "blocker", "來源標示撤下或 withdrawn，不得進入人工審核綠燈。", source.id),
      );

    structureFindings(source, findings);

    if (source.kind === "statute") {
      if (source.fullText && !sourceFieldsAppearInBody(source))
        findings.push(
          finding(
            "statute_identity_not_in_original",
            "blocker",
            "法規 PCode 或標題未在官方原文交叉核對，不能採納自填身分。",
            source.id,
          ),
        );
      if (!source.effectiveDate)
        findings.push(finding("effective_date_missing", "blocker", "法規沒有確切施行日；不可從修正日推測。", source.id));
      else if (compareIsoDates(source.effectiveDate, pkg.basisDate) > 0)
        findings.push(finding("not_in_force_at_basis", "blocker", "法規施行日晚於分析基準日。", source.id));
    } else {
      if (!source.documentDate || !source.caseNumber || !source.identifier)
        findings.push(finding("judgment_identity_missing", "blocker", "裁判法院、案號、日期或 JID 不完整。", source.id));
      if (source.identifier && !isPlausibleJudgmentIdentifier(source.identifier))
        findings.push(finding("fake_jid_shape", "blocker", "裁判 JID 格式不可信，維持待核。", source.id));
      if (source.caseNumber && !isPlausibleCaseNumber(source.caseNumber))
        findings.push(finding("fake_case_number_shape", "blocker", "裁判案號格式不可信，維持待核。", source.id));
      if (source.fullText && !sourceFieldsAppearInBody(source))
        findings.push(
          finding(
            "identity_not_in_original",
            "blocker",
            "裁判身分欄位未在官方原文中交叉核對，不能採納自填案號或 JID。",
            source.id,
          ),
        );
      if (source.documentDate) judgmentDateFindings(source, pkg.basisDate, findings);
    }
    if (source.attestation && sourceAttestationMetadata(source).url !== source.url)
      findings.push(finding("attestation_metadata_ambiguous", "blocker", "來源 attestation metadata 不一致。", source.id));
  }

  for (const claim of pkg.claims) {
    addClaimFindings(pkg, claim, sourceById, findings, seenCitationKeys, claimAnchors);
    if (["unresolved", "conflicting"].includes(claim.support))
      findings.push(finding("claim_not_resolved", "blocker", "待核或衝突命題不能核准法律交付。", claim.id));
    if (claim.support === "unsupported" && claim.citations.length > 0)
      findings.push(finding("unsupported_claim_has_citation", "warning", "命題標為 unsupported，仍保留引文供人工核對。", claim.id));
  }

  if (pkg.analysis) {
    for (const id of [...pkg.analysis.sourceIds, ...pkg.analysis.syllogisms.flatMap(item => item.sourceIds)])
      if (!sourceIds.has(id))
        findings.push(finding("unknown_analysis_source_id", "blocker", "分析使用未列入研究包的 source ID。"));
    for (const id of pkg.analysis.syllogisms.flatMap(item => item.evidenceIds))
      if (!evidenceIds.has(id))
        findings.push(finding("unknown_analysis_evidence_id", "blocker", "分析使用未列入研究包的 evidence ID。"));
  }
  if (pkg.counterAnalysis) {
    for (const id of [
      ...pkg.counterAnalysis.sourceIds,
      ...pkg.counterAnalysis.syllogisms.flatMap(item => item.sourceIds),
    ])
      if (!sourceIds.has(id))
        findings.push(finding("unknown_counter_source_id", "blocker", "反方分析使用未列入研究包的 source ID。"));
    for (const id of pkg.counterAnalysis.syllogisms.flatMap(item => item.evidenceIds))
      if (!evidenceIds.has(id))
        findings.push(finding("unknown_counter_evidence_id", "blocker", "反方分析使用未列入研究包的 evidence ID。"));
  }

  const generatedText = [
    ...pkg.artifacts.map(item => item.body),
    ...(pkg.analysis ? [JSON.stringify(pkg.analysis)] : []),
    ...(pkg.counterAnalysis ? [JSON.stringify(pkg.counterAnalysis)] : []),
  ].join("\n");
  for (const id of markerIds(generatedText, "source"))
    if (!sourceIds.has(id))
      findings.push(finding("unknown_artifact_source_id", "blocker", "生成物使用未列入研究包的 source ID。"));
  for (const id of markerIds(generatedText, "evidence"))
    if (!evidenceIds.has(id))
      findings.push(finding("unknown_artifact_evidence_id", "blocker", "生成物使用未列入研究包的 evidence ID。"));
  for (const artifact of pkg.artifacts)
    if (!hasSourceMarkers(artifact.body))
      findings.push(
        finding("artifact_unsourced", "blocker", "生成物沒有任何 [source:…] 或 [evidence:…] 依據連結，屬無來源交付。", artifact.title),
      );
  statuteArticleFindings(
    generatedText,
    pkg.sources.filter(source => source.kind === "statute"),
    undefined,
    findings,
    "blocker",
  );

  for (const analysis of [pkg.analysis, pkg.counterAnalysis]) {
    if (!analysis) continue;
    if (!analysis.summary.trim() || analysis.syllogisms.length === 0)
      findings.push(finding("analysis_incomplete", "blocker", "分析需包含摘要及具體三段論。"));
    for (const syllogism of analysis.syllogisms)
      if (
        ![syllogism.issue, syllogism.majorPremise, syllogism.minorPremise, syllogism.application, syllogism.conclusion].every(
          x => x.trim(),
        ) ||
        !syllogism.sourceIds.length ||
        !syllogism.evidenceIds.length
      )
        findings.push(finding("syllogism_incomplete", "blocker", "三段論前提、涵攝、結論與來源／卷證連結不可留空。"));
  }
  if (validateLegalReferences(generatedText, pkg).length)
    findings.push(finding("generated_reference_invalid", "blocker", "分析或生成物含未提供的案號、網址或逐字引文。"));

  const blockers = findings.filter(item => item.severity === "blocker");
  return {
    packageHash: hashLegalPackage(pkg),
    status: blockers.length === 0 ? "review_ready" : "blocked",
    findings,
    sourceCount: pkg.sources.length,
    attestedSourceCount,
    claimCount: pkg.claims.length,
    supportedClaimCount: pkg.claims.filter(item => item.support === "supported").length,
    disclaimer: LEGAL_DISCLAIMER,
    substantiveNote: LEGAL_SUBSTANTIVE_NOTE,
    indexDisclosure: LEGAL_INDEX_DISCLOSURE,
    pendingReviewClaimIds: pkg.claims
      .filter(item => item.support === "supported" && item.review !== "human_verified")
      .map(item => item.id),
    pendingSourceIds: pkg.sources
      .filter(item => item.retrievalStatus !== "retrieved" || !item.identityConfirmed || item.privacy !== "cleared")
      .map(item => item.id),
    claimAnchors,
  };
}

export function exportLegalMarkdown(pkg: LegalPackage, audit?: ReturnType<typeof auditLegalPackage>): string {
  return renderLegalMarkdown(pkg, hashLegalPackage(pkg), audit);
}

export { sourceMetadataForComparison };
