import { useMemo } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  CircleSlash2,
  RefreshCw,
} from "lucide-react";
import type { LegalAudit, LegalPackage } from "@shared/legal";
import {
  claimSupport,
  sourceExistence,
  supportLabel,
} from "@/lib/legalWorkspace";
import { Button } from "@/components/ui/button";
import {
  EmptyState,
  LegalPanel,
  MiniStat,
  Notice,
  ScrollTable,
  StatusBadge,
} from "./LegalPrimitives";

type Props = {
  pkg: LegalPackage;
  audit: LegalAudit | null;
  onAudit: () => void;
  busy?: boolean;
  loggedIn: boolean;
  consent: boolean;
  onConsentChange: (value: boolean) => void;
};

export function LegalAuditPanel({
  pkg,
  audit,
  onAudit,
  busy,
  loggedIn,
  consent,
  onConsentChange,
}: Props) {
  const localFindings = useMemo(() => {
    const findings: Array<{
      code: string;
      severity: "blocker" | "warning";
      message: string;
      entityId?: string;
    }> = [];
    pkg.sources.forEach(source => {
      if (source.retrievalStatus !== "retrieved")
        findings.push({
          code: "SOURCE_NOT_RETRIEVED",
          severity: "blocker",
          message: `來源仍是${source.retrievalStatus === "candidate" ? "候選" : "待核／受阻"}，不可視為官方全文已核。`,
          entityId: source.id,
        });
      if (source.retrievalStatus === "retrieved" && !source.fullText.trim())
        findings.push({
          code: "SOURCE_FULLTEXT_NOT_AVAILABLE",
          severity: "blocker",
          message:
            "來源 metadata 可保留，但官方正文未在目前私有工作包；不可引用，需重新取文。",
          entityId: source.id,
        });
      if (!source.identityConfirmed)
        findings.push({
          code: "IDENTITY_PENDING",
          severity: "blocker",
          message: "來源身分尚未由官方取文結果核對。",
          entityId: source.id,
        });
    });
    pkg.claims.forEach(claim => {
      if (claim.support === "supported" && claim.citations.length === 0)
        findings.push({
          code: "SUPPORTED_WITHOUT_CITATION",
          severity: "blocker",
          message: "命題標為支持但沒有短引定位。",
          entityId: claim.id,
        });
      if (claim.support === "unresolved")
        findings.push({
          code: "CLAIM_UNRESOLVED",
          severity: "warning",
          message: "命題尚待核，不能作為已證實法律結論。",
          entityId: claim.id,
        });
      claim.citations.forEach(citation => {
        const source = pkg.sources.find(item => item.id === citation.sourceId);
        if (!source)
          findings.push({
            code: "CITATION_SOURCE_MISSING",
            severity: "blocker",
            message: "引用指向不存在的來源 ID。",
            entityId: claim.id,
          });
        else if (!source.fullText || source.retrievalStatus !== "retrieved")
          findings.push({
            code: "CITATION_TEXT_UNAVAILABLE",
            severity: "blocker",
            message: "引用來源沒有已取文正文，或取文狀態不是 retrieved。",
            entityId: claim.id,
          });
      });
    });
    return findings;
  }, [pkg]);
  const findings = audit?.findings ?? localFindings;
  const sourceData = sourceExistence(pkg);
  const claimData = claimSupport(pkg);
  return (
    <LegalPanel
      kicker="06 / RULE & AI AUDIT"
      title="法律幻覺查核"
      description="規則查核只檢查資料鏈、身份與引用結構，不冒稱法律正確，也不宣稱百分之百偵測幻覺。來源存在與命題支持始終分開顯示。"
      actions={
        <Button
          type="button"
          size="sm"
          className="rounded-none"
          onClick={onAudit}
          disabled={!loggedIn || !consent || busy}
        >
          <RefreshCw className={`size-4 ${busy ? "animate-spin" : ""}`} />
          {busy ? "查核中…" : "執行受保護查核"}
        </Button>
      }
    >
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-4">
          <MiniStat
            label="來源總數"
            value={audit?.sourceCount ?? pkg.sources.length}
            note="存在不等於支持"
          />
          <MiniStat
            label="已 attested"
            value={
              audit?.attestedSourceCount ??
              pkg.sources.filter(source => Boolean(source.attestation)).length
            }
            note="需要官方流程"
          />
          <MiniStat
            label="命題總數"
            value={audit?.claimCount ?? pkg.claims.length}
            note="保留 unresolved"
          />
          <MiniStat
            label="結構支持標記"
            value={
              audit?.supportedClaimCount ??
              pkg.claims.filter(claim => claim.support === "supported").length
            }
            note="非法律語義確認"
          />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex items-start gap-2 border border-ink/10 bg-paper-deep p-3 text-xs leading-5">
            <input
              type="checkbox"
              checked={consent}
              onChange={event => onConsentChange(event.target.checked)}
              className="mt-1"
            />
            我明確同意把本研究包送至受保護查核服務處理；可能產生 AI／服務費用。
          </label>
          <Notice tone={loggedIn ? "info" : "warning"}>
            {loggedIn
              ? "已登入；查核 request 仍只會在你點選按鈕後送出。"
              : "查核需要登入；未登入時只能檢視本地規則結果。"}
          </Notice>
        </div>
        <Notice tone="warning">
          「結構支持標記」只代表命題欄位標記與資料鏈可供檢查，不代表機械證明法律語義支持；仍須人工閱讀原文、版本與個案關聯。
        </Notice>
        {findings.length === 0 ? (
          <Notice tone="success">
            <CheckCircle2 className="mr-1 inline size-4" />
            目前沒有本地規則 finding，但這不是法律正確性綠燈，仍須人工審核。
          </Notice>
        ) : (
          <div>
            <div className="mb-3 flex items-center justify-between">
              <p className="text-xs font-bold tracking-wide text-ink/75">
                BLOCKED / WARNING FINDINGS
              </p>
              <span className="text-xs text-muted-foreground">
                {findings.length} 筆
              </span>
            </div>
            <div className="space-y-2">
              {findings.map((finding, index) => (
                <div
                  key={`${finding.code}-${finding.entityId ?? index}`}
                  className={`flex items-start gap-3 border px-3 py-3 text-xs leading-6 ${finding.severity === "blocker" ? "border-destructive/25 bg-destructive/10" : "border-gold/35 bg-gold/10"}`}
                >
                  <span className="mt-1 shrink-0">
                    {finding.severity === "blocker" ? (
                      <CircleSlash2 className="size-4 text-destructive" />
                    ) : (
                      <AlertTriangle className="size-4 text-gold-dark" />
                    )}
                  </span>
                  <span>
                    <strong className="mr-2 font-mono text-[10px]">
                      {finding.code}
                    </strong>
                    {finding.message}
                    {finding.entityId && (
                      <span className="ml-2 font-mono text-[10px] text-muted-foreground">
                        #{finding.entityId}
                      </span>
                    )}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
        <div className="grid min-w-0 grid-cols-1 gap-6 lg:grid-cols-2">
          <div>
            <p className="mb-3 text-xs font-bold tracking-wide text-ink/75">
              來源存在檢視
            </p>
            <ScrollTable>
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-ink/10 bg-paper-deep">
                    <th className="px-3 py-2">來源</th>
                    <th className="px-3 py-2">取文／身分</th>
                    <th className="px-3 py-2">正文</th>
                  </tr>
                </thead>
                <tbody>
                  {sourceData.map(source => (
                    <tr key={source.id} className="border-b border-ink/10">
                      <td className="max-w-[220px] px-3 py-3">
                        {source.title}
                      </td>
                      <td className="px-3 py-3">
                        <StatusBadge
                          tone={
                            source.status === "retrieved" &&
                            source.identityConfirmed
                              ? "jade"
                              : "gold"
                          }
                        >
                          {source.status}
                        </StatusBadge>
                        <p className="mt-1 text-[10px] text-muted-foreground">
                          {source.identityConfirmed ? "身分有標記" : "身分待核"}
                        </p>
                      </td>
                      <td className="px-3 py-3">
                        {source.hasFullText ? "有" : "無"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollTable>
          </div>
          <div>
            <p className="mb-3 text-xs font-bold tracking-wide text-ink/75">
              命題支持檢視
            </p>
            <ScrollTable>
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-ink/10 bg-paper-deep">
                    <th className="px-3 py-2">命題</th>
                    <th className="px-3 py-2">狀態</th>
                    <th className="px-3 py-2">引用</th>
                  </tr>
                </thead>
                <tbody>
                  {claimData.map(claim => (
                    <tr key={claim.id} className="border-b border-ink/10">
                      <td className="max-w-[220px] px-3 py-3">
                        {claim.proposition}
                      </td>
                      <td className="px-3 py-3">
                        <StatusBadge
                          tone={
                            claim.support === "supported"
                              ? "jade"
                              : claim.support === "unresolved"
                                ? "gold"
                                : "red"
                          }
                        >
                          {supportLabel(claim.support)}
                        </StatusBadge>
                      </td>
                      <td className="px-3 py-3">{claim.citationCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ScrollTable>
          </div>
        </div>
        <Notice tone="warning">
          {audit?.disclaimer ??
            "規則檢查與 AI 建議不宣稱法律正確；未知／未核實不得變成綠燈。"}
        </Notice>
      </div>
    </LegalPanel>
  );
}
