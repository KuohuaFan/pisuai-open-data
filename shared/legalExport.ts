import {
  LEGAL_DISCLAIMER,
  type LegalAnalysis,
  type LegalAudit,
  type LegalPackage,
} from "./legal";

/** Deliberately omits official source.fullText and attestation. */
export function renderLegalMarkdown(
  pkg: LegalPackage,
  packageHash = "本機草稿；尚未由後端計算",
  audit?: LegalAudit | null
) {
  const lines = [
    `# ${pkg.title}`,
    "",
    "> 待審法律研究草稿。此匯出不代表 approved、正式交付或發布。",
    `> ${LEGAL_DISCLAIMER}`,
    "",
    `- 法域：${pkg.jurisdiction}`,
    `- 分析基準日：${pkg.basisDate}`,
    `- schema：${pkg.schemaVersion}`,
    `- 研究包 hash：${packageHash}`,
    "",
    "## 研究問題",
    "",
    pkg.question || "（尚未填寫）",
    "",
    "## 事實",
    "",
    pkg.facts || "（尚未填寫）",
    "",
    "## 來源（不含原始全文）",
    "",
  ];
  for (const s of pkg.sources)
    lines.push(
      `### ${s.id}：${s.title}`,
      `- 官方 URL：${s.url || "（待補）"}`,
      `- 類型：${s.kind}；取文：${s.retrievalStatus}；身分標記：${s.identityConfirmed}`,
      `- 身分：${s.identifier || "（待核）"}；法院：${s.court}；案號／條號：${s.caseNumber}`,
      `- 裁判／公布日期：${s.documentDate || "（待核）"}；施行日：${s.effectiveDate || "（待核）"}`,
      `- 版本：${s.versionNote || "（待核）"}`,
      `- 正文 hash：${s.textHash || "（無）"}；取文日：${s.fetchedAt || "（無）"}`,
      `- 使用資格：${s.privacy}；備註：${s.note}`,
      ""
    );
  if (!pkg.sources.length)
    lines.push("（尚無來源；不得從空資料推導結論。）", "");
  lines.push("## 卷證", "");
  for (const e of pkg.evidence)
    lines.push(
      `### ${e.id}：${e.title}`,
      `- 文件：${e.document}；定位：${e.locator || "（待補）"}；日期：${e.date || "（待補）"}`,
      `- 待證事實：${e.fact}`,
      `- 方向：${e.direction}`,
      "",
      e.content,
      ""
    );
  lines.push("## 命題與引用", "");
  for (const c of pkg.claims) {
    lines.push(
      `### ${c.id}：${c.proposition}`,
      `- 支持狀態（人工標記，非機械語義核實）：${c.support}`,
      `- 理由與不確定性：${c.rationale || "（待補）"}`,
      ""
    );
    for (const q of c.citations)
      lines.push(
        `- 引用 ${q.sourceId}（${q.speaker}，Unicode [${q.start}, ${q.end})）：「${q.quote}」`
      );
    lines.push("");
  }
  const appendAnalysis = (title: string, a: LegalAnalysis | null) => {
    lines.push(`## ${title}`, "");
    if (!a) {
      lines.push("（尚未完成；保留缺口。）", "");
      return;
    }
    lines.push(
      a.summary,
      "",
      "### 爭點",
      ...a.issues.map(x => `- ${x}`),
      "",
      "### 論據",
      ...a.arguments.map(x => `- ${x}`),
      "",
      "### 未解缺口",
      ...a.gaps.map(x => `- ${x}`),
      "",
      `來源 IDs：${a.sourceIds.join(", ")}`,
      "",
      "### 三段論"
    );
    for (const s of a.syllogisms)
      lines.push(
        `- 爭點：${s.issue}`,
        `  - 大前提：${s.majorPremise}`,
        `  - 小前提：${s.minorPremise}`,
        `  - 涵攝：${s.application}`,
        `  - 結論：${s.conclusion}`,
        `  - 來源：${s.sourceIds.join(", ")}`,
        `  - 證據：${s.evidenceIds.join(", ")}`,
        `  - 不確定性：${s.uncertainty}`
      );
    lines.push("");
  };
  appendAnalysis("正方分析草稿", pkg.analysis);
  appendAnalysis("獨立反方分析草稿", pkg.counterAnalysis);
  lines.push("## 生成物（均待審）", "");
  for (const a of pkg.artifacts)
    lines.push(
      `### ${a.title}`,
      `類型：${a.kind}；模型：${a.model}；prompt：${a.promptVersion}；時間：${a.createdAt}`,
      "",
      a.body,
      ""
    );
  lines.push(
    "## 狀態與未核清單",
    "",
    "- 所有分析、命題支持與生成物仍須人工覆核；匯出不改變核准狀態。",
    "- 官方原文未隨 Markdown 匯出保存；引用核對須重新取得同版本私有原文。",
    ...pkg.claims
      .filter(c => c.support !== "supported")
      .map(c => `- ${c.id}：${c.support}；${c.rationale || "理由待補"}`),
    ...pkg.sources
      .filter(
        s =>
          s.retrievalStatus !== "retrieved" ||
          !s.identityConfirmed ||
          s.privacy !== "cleared"
      )
      .map(s => `- ${s.id}：${s.retrievalStatus}；身分或使用資格仍待核。`),
    ""
  );
  lines.push("## 實際後端查核 findings", "");
  if (!audit)
    lines.push(
      "尚未執行本次後端完整查核；本機清單不是完整核驗，仍禁止正式核准。",
      ""
    );
  else {
    lines.push(
      `查核狀態：${audit.status}；查核 hash：${audit.packageHash}`,
      ""
    );
    for (const f of audit.findings)
      lines.push(
        `- ${f.severity} / ${f.code}${f.entityId ? ` / ${f.entityId}` : ""}：${f.message}`
      );
    if (!audit.findings.length)
      lines.push("本次無規則 finding；仍須人工語義、版本及使用資格覆核。");
  }
  return lines.join("\n");
}
