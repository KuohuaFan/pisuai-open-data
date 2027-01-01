import { useState } from "react";
import { LEGAL_CONSENT_VERSION, type LegalAnalysis, type LegalPackage} from "@shared/legal";
import { blankAnalysis } from "@/lib/legalWorkspace";
import { Button } from "@/components/ui/button";
import { LegalPanel, Notice, TextFieldArea } from "./LegalPrimitives";

type Props = {
  pkg: LegalPackage;
  side: "main" | "counter";
  analysis: LegalAnalysis | null;
  onChange: (analysis: LegalAnalysis) => void;
  onAnalyze: (side: "main" | "counter") => void;
  busy?: boolean;
  loggedIn: boolean;
  consent: boolean;
  onConsentChange: (checked: boolean) => void;
};

function ListEditor({
  label,
  items,
  onChange,
  placeholder,
}: {
  label: string;
  items: string[];
  onChange: (items: string[]) => void;
  placeholder: string;
}) {
  return (
    <div>
      <p className="mb-2 text-xs font-bold tracking-wide text-ink/75">
        {label}
      </p>
      <div className="space-y-2">
        {items.map((item, index) => (
          <div key={index} className="flex gap-2">
            <input
              value={item}
              onChange={event =>
                onChange(
                  items.map((value, itemIndex) =>
                    itemIndex === index ? event.target.value : value
                  )
                )
              }
              placeholder={placeholder}
              className="h-9 min-w-0 flex-1 border border-ink/15 bg-paper px-3 text-xs outline-none focus:border-gold-dark"
            />
            <button
              type="button"
              className="px-2 text-xs text-destructive"
              onClick={() =>
                onChange(items.filter((_, itemIndex) => itemIndex !== index))
              }
            >
              移除
            </button>
          </div>
        ))}
      </div>
      <button
        type="button"
        className="mt-2 text-xs font-semibold text-gold-dark underline"
        onClick={() => onChange([...items, ""])}
      >
        ＋新增一列
      </button>
    </div>
  );
}

export function AnalysisWorkbench({
  pkg,
  side,
  analysis,
  onChange,
  onAnalyze,
  busy = false,
  loggedIn,
  consent,
  onConsentChange,
}: Props) {
  const [showEditor, setShowEditor] = useState(Boolean(analysis));
  const current = analysis ?? blankAnalysis();
  const update = (patch: Partial<LegalAnalysis>) => {
    setShowEditor(true);
    onChange({ ...current, ...patch });
  };
  const updateSyllogism = (
    index: number,
    patch: Partial<LegalAnalysis["syllogisms"][number]>
  ) =>
    update({
      syllogisms: current.syllogisms.map((item, itemIndex) =>
        itemIndex === index ? { ...item, ...patch } : item
      ),
    });
  const runDisabled = !loggedIn || !consent || !pkg.question.trim();
  return (
    <LegalPanel
      kicker={
        side === "main"
          ? "04 / MAIN ANALYSIS"
          : "05 / INDEPENDENT COUNTER-ANALYSIS"
      }
      title={side === "main" ? "法律三段論" : "獨立反方研究"}
      description={
        side === "main"
          ? "將爭點、規範前提、事實前提、涵攝和結論拆開；分析只能使用研究包內的來源和卷證。"
          : "反方以原始研究問題獨立啟動，不讀取正方結論後附和；保留相反依據、假設與未解缺口。"
      }
      actions={
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="rounded-none"
          onClick={() => setShowEditor(value => !value)}
        >
          {showEditor ? "收起編輯" : "開啟編輯"}
        </Button>
      }
    >
      <div className="space-y-4">
        <Notice tone="warning">
          模型為 {"GPT-6.1 Sol"}{" "}
          的受限草稿工具，不會因生成成功而變成法律正確。來源 ID、卷證 ID
          與不確定性會保留在結果內。
        </Notice>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex items-start gap-2 border border-ink/10 bg-paper-deep p-3 text-xs leading-5">
            <input
              type="checkbox"
              checked={consent}
              onChange={event => onConsentChange(event.target.checked)}
              className="mt-1"
            />
            {`${LEGAL_CONSENT_VERSION}｜我明確同意本次將最小化後的研究包內容送至受保護雲端 AI
            服務處理，並理解可能產生 AI 費用。AI 輸出僅為待核草稿，來源仍須人工待核。`}
          </label>
          <div className="border border-ink/10 bg-paper-deep p-3 text-xs leading-5 text-muted-foreground">
            {loggedIn
              ? "已登入：可在同意後呼叫受保護分析。"
              : "未登入：分析按鈕停用；本機編輯仍可繼續。"}
          </div>
        </div>
        <Button
          type="button"
          className="rounded-none"
          disabled={runDisabled || busy}
          onClick={() => onAnalyze(side)}
        >
          {busy
            ? "分析中…"
            : side === "main"
              ? "生成正方草稿"
              : "生成獨立反方草稿"}
        </Button>
        {!loggedIn && (
          <p className="text-xs text-destructive">
            登入後才可呼叫付費／敏感服務；未送出時保留目前輸入。
          </p>
        )}
        {(showEditor || Boolean(analysis)) && (
          <div className="space-y-5 border-t border-ink/10 pt-5">
            <TextFieldArea
              label="摘要"
              value={current.summary}
              onChange={value => update({ summary: value })}
              rows={4}
              placeholder="限制為研究包資料支持的草稿摘要。"
            />
            <ListEditor
              label="爭點"
              items={current.issues}
              onChange={issues => update({ issues })}
              placeholder="可被來源與證據核對的爭點"
            />
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold tracking-wide text-ink/75">
                  三段論矩陣
                </p>
                <button
                  type="button"
                  className="text-xs font-semibold text-gold-dark underline"
                  onClick={() =>
                    update({
                      syllogisms: [
                        ...current.syllogisms,
                        {
                          issue: "",
                          majorPremise: "",
                          minorPremise: "",
                          application: "",
                          conclusion: "",
                          sourceIds: [],
                          evidenceIds: [],
                          uncertainty: "",
                        },
                      ],
                    })
                  }
                >
                  ＋新增三段論
                </button>
              </div>
              {current.syllogisms.map((item, index) => (
                <div
                  key={index}
                  className="border border-ink/10 bg-paper-deep p-4"
                >
                  <div className="mb-3 flex items-center justify-between">
                    <span className="font-mono text-[10px] tracking-[.18em] text-gold-dark">
                      SYLLOGISM 0{index + 1}
                    </span>
                    {current.syllogisms.length > 1 && (
                      <button
                        type="button"
                        className="text-xs text-destructive"
                        onClick={() =>
                          update({
                            syllogisms: current.syllogisms.filter(
                              (_, itemIndex) => itemIndex !== index
                            ),
                          })
                        }
                      >
                        移除
                      </button>
                    )}
                  </div>
                  <div className="grid gap-3 md:grid-cols-2">
                    <TextFieldArea
                      label="爭點"
                      value={item.issue}
                      onChange={value =>
                        updateSyllogism(index, { issue: value })
                      }
                      rows={2}
                      placeholder="爭點"
                    />
                    <TextFieldArea
                      label="大前提／規範"
                      value={item.majorPremise}
                      onChange={value =>
                        updateSyllogism(index, { majorPremise: value })
                      }
                      rows={2}
                      placeholder="規範前提，需有來源 ID"
                    />
                    <TextFieldArea
                      label="小前提／事實"
                      value={item.minorPremise}
                      onChange={value =>
                        updateSyllogism(index, { minorPremise: value })
                      }
                      rows={2}
                      placeholder="事實前提，需有證據 ID"
                    />
                    <TextFieldArea
                      label="涵攝／適用"
                      value={item.application}
                      onChange={value =>
                        updateSyllogism(index, { application: value })
                      }
                      rows={2}
                      placeholder="說明如何適用，不補造事實"
                    />
                    <TextFieldArea
                      label="結論"
                      value={item.conclusion}
                      onChange={value =>
                        updateSyllogism(index, { conclusion: value })
                      }
                      rows={2}
                      placeholder="保守結論"
                    />
                    <TextFieldArea
                      label="不確定性與缺口"
                      value={item.uncertainty}
                      onChange={value =>
                        updateSyllogism(index, { uncertainty: value })
                      }
                      rows={2}
                      placeholder="未知、待核、相反依據"
                    />
                  </div>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <TextFieldArea
                      label="來源 IDs（每行一個）"
                      value={item.sourceIds.join("\n")}
                      onChange={value =>
                        updateSyllogism(index, {
                          sourceIds: value
                            .split(/\r?\n/)
                            .map(item => item.trim())
                            .filter(Boolean),
                        })
                      }
                      rows={2}
                      placeholder="src-…"
                    />
                    <TextFieldArea
                      label="證據 IDs（每行一個）"
                      value={item.evidenceIds.join("\n")}
                      onChange={value =>
                        updateSyllogism(index, {
                          evidenceIds: value
                            .split(/\r?\n/)
                            .map(item => item.trim())
                            .filter(Boolean),
                        })
                      }
                      rows={2}
                      placeholder="ev-…"
                    />
                  </div>
                </div>
              ))}
            </div>
            <ListEditor
              label="支持／反向論據"
              items={current.arguments}
              onChange={argumentsList => update({ arguments: argumentsList })}
              placeholder="原始依據與其限制"
            />
            <ListEditor
              label="未解缺口"
              items={current.gaps}
              onChange={gaps => update({ gaps })}
              placeholder="尚未取得、尚待人工查核或版本疑義"
            />
          </div>
        )}
      </div>
    </LegalPanel>
  );
}
