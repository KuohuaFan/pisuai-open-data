import { useState } from "react";
import { Download, FileOutput, LockKeyhole } from "lucide-react";
import { Streamdown } from "streamdown";
import { LEGAL_CONSENT_VERSION, type LegalArtifact, type LegalPackage} from "@shared/legal";
import { Button } from "@/components/ui/button";
import { downloadText, safeFilename } from "@/lib/legalWorkspace";
import { LegalPanel, Notice, StatusBadge } from "./LegalPrimitives";

type Props = {
  pkg: LegalPackage;
  artifacts: LegalArtifact[];
  onGenerate: (kind: LegalArtifact["kind"]) => void;
  onExport: () => void;
  busy?: boolean;
  loggedIn: boolean;
  consent: boolean;
  onConsentChange: (value: boolean) => void;
};
const labels: Record<LegalArtifact["kind"], string> = {
  "research-report": "研究報告",
  pleading: "書狀草稿",
  "case-analysis": "個案分析",
};

export function ArtifactWorkbench({
  pkg,
  artifacts,
  onGenerate,
  onExport,
  busy,
  loggedIn,
  consent,
  onConsentChange,
}: Props) {
  const [selected, setSelected] =
    useState<LegalArtifact["kind"]>("research-report");
  const current = artifacts[artifacts.length - 1];
  return (
    <LegalPanel
      kicker="07 / DRAFT DELIVERY"
      title="書狀與報告生成"
      description="生成只產生受限草稿，不能新增研究包沒有的案號、引文或來源；下載檔案仍保留待審標章，不等同正式交付。"
      actions={
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="rounded-none"
          onClick={onExport}
        >
          <Download className="size-4" />
          匯出研究包 Markdown
        </Button>
      }
    >
      <div className="space-y-5">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex items-start gap-2 border border-ink/10 bg-paper-deep p-3 text-xs leading-5">
            <input
              type="checkbox"
              checked={consent}
              onChange={event => onConsentChange(event.target.checked)}
              className="mt-1"
            />
            {`${LEGAL_CONSENT_VERSION}｜我明確同意本次把最小化後的研究包交給受保護生成服務處理，並理解可能產生 AI
            費用。生成內容仍為待人工覆核草稿。`}
          </label>
          <Notice tone={loggedIn ? "info" : "warning"}>
            {loggedIn
              ? "已登入；只有點選生成才會 request。"
              : "生成需要登入；本機編輯和匯出 JSON 仍可使用。"}
          </Notice>
        </div>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(labels) as LegalArtifact["kind"][]).map(kind => (
            <button
              key={kind}
              type="button"
              onClick={() => setSelected(kind)}
              className={`border px-3 py-2 text-xs font-bold ${selected === kind ? "border-gold-dark bg-paper-deep text-ink" : "border-ink/10 bg-paper text-muted-foreground"}`}
            >
              {labels[kind]}
            </button>
          ))}
          <Button
            type="button"
            className="rounded-none"
            disabled={!loggedIn || !consent || busy}
            onClick={() => onGenerate(selected)}
          >
            <FileOutput className="size-4" />
            {busy ? "生成中…" : `生成${labels[selected]}`}
          </Button>
        </div>
        {current ? (
          <article className="border border-ink/10 bg-paper p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-ink/10 pb-4">
              <div>
                <p className="eyebrow">DRAFT · HUMAN REVIEW REQUIRED</p>
                <h3 className="mt-2 font-serif text-2xl font-semibold">
                  {current.title}
                </h3>
              </div>
              <StatusBadge tone="gold">
                <LockKeyhole className="size-3" />
                待審
              </StatusBadge>
            </div>
            <div className="prose prose-sm mt-5 max-w-none text-ink/80">
              <Streamdown mode="static">{current.body}</Streamdown>
            </div>
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-ink/10 pt-4 text-[10px] text-muted-foreground">
              <span>
                模型：{current.model} · prompt：{current.promptVersion}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="rounded-none"
                onClick={() =>
                  downloadText(
                    `<!-- 待審草稿；不構成法律意見 -->\n\n${current.body}`,
                    safeFilename(current.title, "md"),
                    "text/markdown;charset=utf-8"
                  )
                }
              >
                <Download className="size-3.5" />
                下載此草稿
              </Button>
            </div>
          </article>
        ) : (
          <div className="border border-dashed border-ink/15 px-5 py-9 text-center">
            <p className="font-serif text-lg text-ink/70">尚無生成物</p>
            <p className="mt-2 text-xs leading-6 text-muted-foreground">
              先完成研究包編輯，確認同意雲端內容處理後再明確點選生成。生成失敗時不會清除目前輸入。
            </p>
          </div>
        )}
        <Notice tone="warning">
          正式交付需要來源、版本、定位、命題支持與人工覆核；本頁沒有發布或排程按鈕。
        </Notice>
      </div>
    </LegalPanel>
  );
}
