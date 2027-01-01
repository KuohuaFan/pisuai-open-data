import { useState } from "react";
import type { OfficialStatuteCandidate } from "../../../../server/legal/statutes";
import type { LegalSource } from "@shared/legal";
import { blankSource, callLegalProcedure } from "@/lib/legalWorkspace";
import { Button } from "@/components/ui/button";
import { LegalPanel, Notice, TextField } from "./LegalPrimitives";

export function StatuteSearch({
  loggedIn,
  sources,
  onAdd,
}: {
  loggedIn: boolean;
  sources: LegalSource[];
  onAdd: (source: LegalSource) => void;
}) {
  const [q, setQ] = useState("");
  const [kind, setKind] = useState<"law" | "order">("law");
  const [rows, setRows] = useState<OfficialStatuteCandidate[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const search = async () => {
    if (!loggedIn) {
      setNotice("法規候選查詢需要登入；可先使用官方入口。");
      return;
    }
    setBusy(true);
    setRows([]);
    try {
      const result = await callLegalProcedure<OfficialStatuteCandidate[]>(
        "legal.searchStatutes",
        { q: q.trim(), kind, limit: 20 }
      );
      setRows(result);
      setNotice(
        result.length
          ? `本批官方資料命中 ${result.length} 筆候選；尚未取文。`
          : "本批官方資料沒有符合候選；不表示法規不存在，請到官方入口人工查詢。"
      );
    } catch (e) {
      setNotice(
        e instanceof Error
          ? e.message
          : "官方資料受阻；請保留待核並到官方入口查詢。"
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <LegalPanel
      kicker="MOJ OFFICIAL CANDIDATES"
      title="官方法規候選搜尋"
      description="以法規名稱或 PCode 篩選官方中文法律／命令整批 metadata。查詢只送此獨立欄位，不自動附帶案件問題與卷證；官方請求不附關鍵字。候選須再逐筆取文及核對適用版本。"
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_130px_auto] sm:items-end">
        <TextField
          label="法規名稱／PCode（最多 120 字）"
          value={q}
          onChange={setQ}
          placeholder="民法 或 B0000001"
        />
        <div>
          <label className="mb-2 block text-xs font-bold">資料類別</label>
          <select
            value={kind}
            onChange={e => setKind(e.target.value as "law" | "order")}
            className="h-10 w-full border border-ink/15 bg-paper px-3 text-sm"
          >
            <option value="law">中文法律</option>
            <option value="order">中文命令</option>
          </select>
        </div>
        <Button
          type="button"
          className="rounded-none"
          disabled={!loggedIn || busy || !q.trim() || q.length > 120}
          onClick={search}
        >
          {busy ? "讀取官方資料…" : "查詢法規候選"}
        </Button>
      </div>
      {notice && (
        <div className="mt-4">
          <Notice tone="warning">{notice}</Notice>
        </div>
      )}
      <div className="mt-4 space-y-3">
        {rows.map(r => (
          <div
            key={r.id}
            className="min-w-0 border border-ink/10 bg-paper-deep p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <strong className="text-sm">
                {r.title} · {r.pcode}
              </strong>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="rounded-none"
                disabled={
                  sources.length >= 20 || sources.some(s => s.id === r.id)
                }
                onClick={() =>
                  onAdd({
                    ...blankSource("statute"),
                    id: r.id,
                    title: r.title,
                    url: r.url,
                    identifier: r.pcode,
                    documentDate: "",
                    versionNote:
                      `官方異動日：${r.modifiedDate}；施行原值：${r.effectiveDateRaw}；施行註記：${r.effectiveNote}`.slice(
                        0,
                        2000
                      ),
                    note: `官方bulk候選；更新標示：${r.snapshotUpdateDate}；ZIP hash：${r.zipHash}。未完成逐筆取文與有效版本核實。`,
                  })
                }
              >
                加入候選（未取文）
              </Button>
            </div>
            <p className="mt-3 break-words text-xs leading-6 text-muted-foreground">
              更新標示：{r.snapshotUpdateDate}；異動日：
              {r.modifiedDate || "待核"}；施行日原值：
              {r.effectiveDateRaw || "待核"}
              <br />
              {r.effectiveNote}
              <br />
              {r.url}
            </p>
          </div>
        ))}
      </div>
    </LegalPanel>
  );
}
