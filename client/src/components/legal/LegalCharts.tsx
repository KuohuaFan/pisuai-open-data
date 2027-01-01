import { legalChartData, type LegalPackage } from "@shared/legal";
import {
  EmptyState,
  LegalPanel,
  MiniStat,
  ScrollTable,
} from "./LegalPrimitives";
import {
  directionLabel,
  sourceStatusLabel,
  supportLabel,
  downloadText,
  csvCell,
  safeFilename,
} from "@/lib/legalWorkspace";
import { Button } from "@/components/ui/button";

type Props = { pkg: LegalPackage };
const barColor: Record<string, string> = {
  supports: "bg-jade",
  opposes: "bg-destructive",
  unknown: "bg-muted-foreground",
  retrieved: "bg-jade",
  candidate: "bg-gold",
  blocked: "bg-destructive",
  incomplete: "bg-destructive",
  not_found: "bg-destructive",
  identity_mismatch: "bg-destructive",
  supported: "bg-gold",
  partial: "bg-gold",
  unsupported: "bg-destructive",
  conflicting: "bg-destructive",
  unresolved: "bg-muted-foreground",
};
function Distribution({
  title,
  rows,
  label,
}: {
  title: string;
  rows: Array<{ key: string; count: number }>;
  label: (key: string) => string;
}) {
  const max = Math.max(...rows.map(row => row.count), 0);
  return (
    <div className="min-w-0 border border-ink/10 bg-paper p-4">
      <p className="font-serif text-lg font-semibold text-ink">{title}</p>
      {max === 0 ? (
        <div className="mt-5">
          <EmptyState
            title="暫無資料"
            copy="資料加入研究包後，才顯示實際分布。"
          />
        </div>
      ) : (
        <div className="mt-5 space-y-3">
          {rows.map(row => (
            <div
              key={row.key}
              className="grid grid-cols-[90px_minmax(0,1fr)_24px] items-center gap-3 text-xs"
            >
              <span className="truncate text-muted-foreground">
                {label(row.key)}
              </span>
              <div className="h-2 bg-paper-deep">
                <div
                  className={`h-2 ${barColor[row.key] ?? "bg-navy"}`}
                  style={{ width: `${(row.count / max) * 100}%` }}
                />
              </div>
              <strong className="text-right text-ink">{row.count}</strong>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
export function LegalCharts({ pkg }: Props) {
  const chart = legalChartData(pkg);
  const matrix = [
    ...(pkg.analysis?.syllogisms.map(x => ({ ...x, side: "正方" })) ?? []),
    ...(pkg.counterAnalysis?.syllogisms.map(x => ({ ...x, side: "反方" })) ??
      []),
  ];
  const csv = () => {
    const rows = [
      [
        "分支",
        "爭點",
        "大前提",
        "小前提",
        "涵攝",
        "結論",
        "來源IDs",
        "卷證IDs",
        "不確定性",
      ],
      ...matrix.map(x => [
        x.side,
        x.issue,
        x.majorPremise,
        x.minorPremise,
        x.application,
        x.conclusion,
        x.sourceIds.join(";"),
        x.evidenceIds.join(";"),
        x.uncertainty,
      ]),
    ];
    downloadText(
      "\uFEFF" + rows.map(r => r.map(csvCell).join(",")).join("\n") + "\n",
      safeFilename("syllogism-matrix", "csv"),
      "text/csv;charset=utf-8"
    );
  };
  return (
    <LegalPanel
      kicker="08 / EVIDENCE VISUALIZATION"
      title="圖表與時間軸"
      description="只呈現目前研究包資料；命題支持由使用者標記，並非法律語義核實或勝訴率。"
      actions={
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="rounded-none"
          onClick={csv}
        >
          三段論矩陣 CSV
        </Button>
      }
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <MiniStat
          label="時間軸節點"
          value={chart.timeline.length}
          note="只計有日期卷證"
        />
        <MiniStat
          label="證據筆數"
          value={pkg.evidence.length}
          note="支持／反向／不明"
        />
        <MiniStat label="三段論" value={matrix.length} note="正方＋反方" />
      </div>
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <Distribution
          title="證據方向"
          rows={chart.evidence}
          label={key =>
            directionLabel(key as Parameters<typeof directionLabel>[0])
          }
        />
        <Distribution
          title="來源狀態（非引用核准）"
          rows={chart.sources}
          label={key =>
            sourceStatusLabel(key as Parameters<typeof sourceStatusLabel>[0])
          }
        />
        <Distribution
          title="命題支持（人工標記）"
          rows={chart.claims}
          label={key => supportLabel(key as Parameters<typeof supportLabel>[0])}
        />
        <div className="min-w-0 border border-ink/10 bg-paper p-4">
          <p className="font-serif text-lg font-semibold text-ink">
            命題與來源關聯
          </p>
          {!pkg.claims.length ? (
            <EmptyState title="尚無命題" copy="不製造矩陣或統計。" />
          ) : (
            <ul className="mt-4 space-y-3 text-xs leading-6">
              {pkg.claims.map(c => (
                <li key={c.id}>
                  <strong>{c.proposition}</strong>
                  <p className="text-muted-foreground">
                    {supportLabel(c.support)} · 引用來源：
                    {c.citations.map(q => q.sourceId).join("、") || "尚未建立"}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <div className="mt-6 min-w-0">
        <h3 className="mb-3 font-serif text-lg font-semibold">
          構成要件—事實—卷證三段論矩陣
        </h3>
        {!matrix.length ? (
          <EmptyState
            title="尚無三段論矩陣"
            copy="請在正方或反方面板編輯前提、涵攝、結論與來源／卷證 IDs。"
          />
        ) : (
          <ScrollTable>
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="bg-paper-deep">
                  {[
                    "分支／爭點",
                    "大前提",
                    "小前提",
                    "涵攝／結論",
                    "来源／卷證",
                    "不確定性",
                  ].map(x => (
                    <th key={x} className="px-3 py-3">
                      {x}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrix.map((x, i) => (
                  <tr key={i} className="border-t border-ink/10 align-top">
                    <td className="px-3 py-3">
                      {x.side}
                      <br />
                      {x.issue}
                    </td>
                    <td className="px-3 py-3">{x.majorPremise}</td>
                    <td className="px-3 py-3">{x.minorPremise}</td>
                    <td className="px-3 py-3">
                      {x.application}
                      <br />
                      {x.conclusion}
                    </td>
                    <td className="px-3 py-3">
                      {x.sourceIds.join("、")}
                      <br />
                      {x.evidenceIds.join("、")}
                    </td>
                    <td className="px-3 py-3">{x.uncertainty}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollTable>
        )}
      </div>
      <div className="mt-6 border-l-2 border-gold bg-paper-deep p-4">
        <p className="eyebrow">TIMELINE</p>
        {!chart.timeline.length ? (
          <p className="mt-3 text-sm text-muted-foreground">
            尚無帶日期卷證；不虛構時間軸。
          </p>
        ) : (
          <div className="mt-4 space-y-3">
            {chart.timeline.map(x => (
              <div key={x.id} className="grid gap-2 sm:grid-cols-[110px_1fr]">
                <span className="font-mono text-xs text-gold-dark">
                  {x.date}
                </span>
                <div className="border-l border-gold/50 pl-4 text-sm">
                  <strong>{x.title}</strong>
                  <p className="text-xs text-muted-foreground">
                    {x.locator || "定位待補"}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
        {pkg.evidence.some(x => !x.date) && (
          <p className="mt-4 text-xs text-muted-foreground">
            日期未知（仍保留，不加入有日期排序）：
            {pkg.evidence
              .filter(x => !x.date)
              .map(x => x.title)
              .join("、")}
          </p>
        )}
      </div>
    </LegalPanel>
  );
}
