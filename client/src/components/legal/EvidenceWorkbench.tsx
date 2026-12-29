import { useRef, useState } from "react";
import { FileInput, Plus, Trash2, Upload } from "lucide-react";
import type { LegalEvidence } from "@shared/legal";
import { blankEvidence, parsePlainTextEvidence } from "@/lib/legalWorkspace";
import { Button } from "@/components/ui/button";
import {
  EmptyState,
  LegalPanel,
  Notice,
  ScrollTable,
  TextField,
  TextFieldArea,
} from "./LegalPrimitives";

type Props = {
  evidence: LegalEvidence[];
  onChange: (items: LegalEvidence[]) => void;
};

export function EvidenceWorkbench({ evidence, onChange }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<LegalEvidence | null>(null);
  const [importNote, setImportNote] = useState("");
  const openNew = () => {
    setDraft(blankEvidence());
    setEditing("new");
  };
  const openEdit = (item: LegalEvidence) => {
    setDraft({ ...item });
    setEditing(item.id);
  };
  const save = () => {
    if (!draft?.title.trim()) return;
    const next = evidence.some(item => item.id === draft.id)
      ? evidence.map(item =>
          item.id === draft.id ? { ...draft, title: draft.title.trim() } : item
        )
      : [...evidence, { ...draft, title: draft.title.trim() }];
    onChange(next);
    setEditing(null);
    setDraft(null);
  };
  const importText = async (file: File) => {
    if (file.size > 100_000) {
      setImportNote("檔案超過 100 KB，未讀取；請分段導入。");
      return;
    }
    const text = await file.text();
    if (text.length > 20_000) {
      setImportNote("內容超過 20,000 字，未截斷或載入；請分段導入。");
      return;
    }
    onChange([...evidence, parsePlainTextEvidence(text, file.name)]);
    setImportNote(
      `已匯入 ${file.name}；內容保留為純文字，未進行 OCR、頁面驗證或外送。`
    );
  };
  return (
    <div className="space-y-6">
      <LegalPanel
        kicker="02 / EVIDENCE REGISTER"
        title="卷證整理"
        description="事實與證據分開記錄；每一筆證據必須由使用者補充檔案、定位、待證事實和方向。純文字匯入不是 OCR，也不代表檔案已驗證。"
        actions={
          <div className="flex flex-wrap gap-2">
            <input
              ref={inputRef}
              type="file"
              accept=".txt,.md,text/plain,text/markdown"
              className="hidden"
              onChange={event => {
                const file = event.target.files?.[0];
                if (file) void importText(file);
                event.currentTarget.value = "";
              }}
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-none"
              onClick={() => inputRef.current?.click()}
            >
              <Upload className="size-4" />
              匯入 TXT／Markdown
            </Button>
            <Button
              type="button"
              size="sm"
              className="rounded-none"
              onClick={openNew}
            >
              <Plus className="size-4" />
              新增卷證
            </Button>
          </div>
        }
      >
        {importNote && (
          <div className="mb-4">
            <Notice tone="success">{importNote}</Notice>
          </div>
        )}
        {evidence.length === 0 ? (
          <EmptyState
            title="尚無卷證"
            copy="新增一筆，或匯入不含敏感個資的純文字檔案。"
          />
        ) : (
          <ScrollTable>
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-ink/10 bg-paper-deep text-[10px] tracking-wide text-muted-foreground">
                  <th className="px-3 py-3">卷證</th>
                  <th className="px-3 py-3">日期／定位</th>
                  <th className="px-3 py-3">待證事實</th>
                  <th className="px-3 py-3">方向</th>
                  <th className="px-3 py-3">操作</th>
                </tr>
              </thead>
              <tbody>
                {evidence.map(item => (
                  <tr
                    key={item.id}
                    className="border-b border-ink/10 align-top last:border-0"
                  >
                    <td className="px-3 py-4">
                      <p className="font-semibold text-ink">{item.title}</p>
                      <p className="mt-1 text-muted-foreground">
                        {item.document || "檔案待補"}
                      </p>
                      <details className="mt-2 max-w-[280px]">
                        <summary className="cursor-pointer text-gold-dark">
                          檢視內容
                        </summary>
                        <p className="mt-2 whitespace-pre-wrap leading-5 text-ink/70">
                          {item.content || "尚無內容"}
                        </p>
                      </details>
                    </td>
                    <td className="px-3 py-4">
                      <p>{item.date || "日期待補"}</p>
                      <p className="mt-1 text-muted-foreground">
                        {item.locator || "定位待補"}
                      </p>
                    </td>
                    <td className="max-w-[240px] px-3 py-4 leading-5 text-ink/75">
                      {item.fact || "待證事實待補"}
                    </td>
                    <td className="px-3 py-4">
                      <span
                        className={`rounded-full border px-2 py-1 text-[10px] font-bold ${item.direction === "supports" ? "border-jade/40 bg-jade/10 text-jade-dark" : item.direction === "opposes" ? "border-destructive/30 bg-destructive/10 text-destructive" : "border-ink/15 bg-paper-deep text-muted-foreground"}`}
                      >
                        {item.direction === "supports"
                          ? "支持"
                          : item.direction === "opposes"
                            ? "反向"
                            : "不明"}
                      </span>
                    </td>
                    <td className="px-3 py-4">
                      <div className="flex min-w-[120px] flex-wrap gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="rounded-none"
                          onClick={() => openEdit(item)}
                        >
                          編輯
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="rounded-none text-destructive"
                          onClick={() =>
                            onChange(
                              evidence.filter(value => value.id !== item.id)
                            )
                          }
                        >
                          <Trash2 className="size-3.5" />
                          刪除
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollTable>
        )}
      </LegalPanel>
      {editing && draft && (
        <LegalPanel
          kicker="EVIDENCE EDITOR"
          title={editing === "new" ? "新增卷證" : "編輯卷證"}
          description="內容只留在本機編輯狀態，除非你在其他面板明確同意並點選受保護服務。"
        >
          <div className="grid gap-4 md:grid-cols-2">
            <TextField
              label="標題"
              value={draft.title}
              onChange={value => setDraft({ ...draft, title: value })}
              placeholder="例如：心理評估摘要"
            />
            <TextField
              label="檔名稱／來源"
              value={draft.document}
              onChange={value => setDraft({ ...draft, document: value })}
            />
            <TextField
              label="日期"
              type="date"
              value={draft.date}
              onChange={value => setDraft({ ...draft, date: value })}
            />
            <TextField
              label="頁碼／段落定位"
              value={draft.locator}
              onChange={value => setDraft({ ...draft, locator: value })}
            />
            <div>
              <label className="mb-2 block text-xs font-bold tracking-wide text-ink/75">
                證據方向
              </label>
              <select
                value={draft.direction}
                onChange={event =>
                  setDraft({
                    ...draft,
                    direction: event.target.value as LegalEvidence["direction"],
                  })
                }
                className="h-10 w-full rounded-none border border-ink/15 bg-paper px-3 text-sm"
              >
                <option value="supports">支持</option>
                <option value="opposes">反向</option>
                <option value="unknown">不明</option>
              </select>
            </div>
          </div>
          <div className="mt-4 grid gap-4">
            <TextFieldArea
              label="待證事實"
              value={draft.fact}
              onChange={value => setDraft({ ...draft, fact: value })}
              rows={3}
              placeholder="這份卷證要支持、反向或尚不能確認哪個事實？"
            />
            <TextFieldArea
              label="內容／純文位元組錄"
              hint="不可冒充官方全文"
              value={draft.content}
              onChange={value => setDraft({ ...draft, content: value })}
              rows={7}
            />
          </div>
          <div className="mt-4 flex gap-2">
            <Button
              type="button"
              className="rounded-none"
              onClick={save}
              disabled={!draft.title.trim()}
            >
              儲存卷證
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="rounded-none"
              onClick={() => {
                setEditing(null);
                setDraft(null);
              }}
            >
              取消
            </Button>
          </div>
        </LegalPanel>
      )}
    </div>
  );
}
