import { useMemo, useState } from "react";
import {
  ExternalLink,
  FileCheck2,
  FileText,
  Lock,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import { LEGAL_INDEX_DISCLOSURE, type LegalSource } from "@shared/legal";
import {
  OFFICIAL_PORTAL_LINKS,
  sourceStatusLabel,
  type PortalEntry,
} from "@/lib/legalWorkspace";
import { Button } from "@/components/ui/button";
import {
  LegalPanel,
  EmptyState,
  FieldLabel,
  Notice,
  ScrollTable,
  StatusBadge,
  TextField,
} from "./LegalPrimitives";

const statusTone: Record<
  LegalSource["retrievalStatus"],
  "neutral" | "gold" | "jade" | "red"
> = {
  candidate: "gold",
  retrieved: "jade",
  blocked: "red",
  not_found: "red",
  identity_mismatch: "red",
  incomplete: "red",
};

type SourceLibraryProps = {
  sources: LegalSource[];
  onChange: (source: LegalSource) => void;
  onAdd: (source: LegalSource) => void;
  onRemove: (id: string) => void;
  onRetrieve: (source: LegalSource) => Promise<void>;
  onPortalSearch: (query: string) => Promise<PortalEntry[]>;
  busyId?: string | null;
};

export function SourceLibrary({
  sources,
  onChange,
  onAdd,
  onRemove,
  onRetrieve,
  onPortalSearch,
  busyId,
}: SourceLibraryProps) {
  const [keyword, setKeyword] = useState("");
  const [portalResults, setPortalResults] = useState<PortalEntry[]>([]);
  const [portalBusy, setPortalBusy] = useState(false);
  const [showAdd, setShowAdd] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [draft, setDraft] = useState<LegalSource | null>(null);

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return sources;
    return sources.filter(source =>
      [
        source.title,
        source.identifier,
        source.court,
        source.caseNumber,
        source.note,
      ].some(value => value.toLowerCase().includes(q))
    );
  }, [keyword, sources]);

  const updateDraft = (patch: Partial<LegalSource>) =>
    setDraft(current => (current ? { ...current, ...patch } : current));
  const startAdd = () => {
    setDraft({
      id: `src-${Date.now().toString(36)}`,
      kind: "judgment",
      title: "",
      url: "",
      identifier: "",
      court: "",
      caseNumber: "",
      documentDate: "",
      effectiveDate: "",
      versionNote: "",
      structure: "",
      fullText: "",
      textHash: "",
      fetchedAt: "",
      retrievalStatus: "candidate",
      identityConfirmed: false,
      attestation: "",
      privacy: "pending",
      note: "候選來源；尚未向官方取文。",
    });
    setShowAdd(true);
  };

  const doPortalSearch = async () => {
    setPortalBusy(true);
    try {
      setPortalResults(await onPortalSearch(keyword.trim()));
    } finally {
      setPortalBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <LegalPanel
        kicker="01 / SOURCE GOVERNANCE"
        title="法規・裁判來源庫"
        description="來源庫先儲存候選與官方入口，不把搜尋結果、URL、HTTP 200、使用者填寫的 JID 或摘要誤當作核實。取文必須由使用者明確點選，並維持身分、正文、版本和命題支持的分離。"
        actions={
          <Button
            type="button"
            size="sm"
            className="rounded-none"
            onClick={startAdd}
          >
            <Plus className="size-4" />
            新增候選來源
          </Button>
        }
      >
        <div className="grid gap-3 md:grid-cols-[1fr_auto]">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              value={keyword}
              onChange={event => setKeyword(event.target.value)}
              placeholder="本地搜尋標題、PCode、JID、法院…"
              className="h-10 w-full rounded-none border border-ink/15 bg-paper pl-10 pr-3 text-sm outline-none focus:border-gold-dark"
            />
          </div>
          <Button
            type="button"
            variant="outline"
            className="rounded-none"
            onClick={doPortalSearch}
            disabled={portalBusy}
          >
            {portalBusy ? "查詢中…" : "查官方入口"}
          </Button>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          {OFFICIAL_PORTAL_LINKS.map(portal => (
            <a
              key={portal.url}
              href={portal.url}
              target="_blank"
              rel="noreferrer"
              className="border border-ink/10 bg-paper-deep p-4 transition-colors hover:border-gold-dark"
            >
              <span className="flex items-start justify-between gap-2 text-sm font-bold text-ink">
                <span>{portal.title}</span>
                <ExternalLink className="size-3.5 shrink-0 text-gold-dark" />
              </span>
              <span className="mt-2 block text-xs leading-5 text-muted-foreground">
                {portal.description}
              </span>
            </a>
          ))}
        </div>
        {portalResults.length > 0 && (
          <div className="mt-4 border-l-2 border-gold bg-paper-deep p-4">
            <p className="eyebrow">
              OFFICIAL PORTAL RESULTS · NOT ACQUIRED SOURCES
            </p>
            <div className="mt-3 grid gap-2">
              {portalResults.map((portal, index) => (
                <a
                  key={`${portal.url}-${index}`}
                  href={portal.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/10 pb-2 text-sm hover:text-gold-dark"
                >
                  <span>
                    <strong>{portal.title}</strong>
                    <span className="ml-2 text-xs text-muted-foreground">
                      {portal.description}
                    </span>
                  </span>
                  <ExternalLink className="size-3.5 shrink-0" />
                </a>
              ))}
            </div>
          </div>
        )}
        <div className="mt-6 flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <StatusBadge tone="gold">
            候選{" "}
            {
              sources.filter(source => source.retrievalStatus === "candidate")
                .length
            }
          </StatusBadge>
          <StatusBadge tone="jade">
            已取文{" "}
            {
              sources.filter(source => source.retrievalStatus === "retrieved")
                .length
            }
          </StatusBadge>
          <StatusBadge tone="red">
            待核／受阻{" "}
            {
              sources.filter(
                source =>
                  source.retrievalStatus !== "candidate" &&
                  source.retrievalStatus !== "retrieved"
              ).length
            }
          </StatusBadge>
          <span>{LEGAL_INDEX_DISCLOSURE}搜尋只作用於本研究包，未自動外送。</span>
        </div>
      </LegalPanel>

      {showAdd && draft && (
        <LegalPanel
          kicker="CANDIDATE INTAKE"
          title="新增候選來源"
          description="只建立候選記錄，不代表官方全文已取得或身分已核實。"
        >
          <div className="grid gap-4 md:grid-cols-2">
            <div>
              <FieldLabel>來源型別</FieldLabel>
              <select
                value={draft.kind}
                onChange={event =>
                  updateDraft({
                    kind: event.target.value as LegalSource["kind"],
                  })
                }
                className="h-10 w-full rounded-none border border-ink/15 bg-paper px-3 text-sm"
              >
                <option value="judgment">裁判</option>
                <option value="statute">法規</option>
                <option value="material">其他材料</option>
              </select>
            </div>
            <TextField
              label="標題"
              value={draft.title}
              onChange={value => updateDraft({ title: value })}
              placeholder="例：最高法院 95 年臺上字第 4074 號（候選）"
            />
            <TextField
              label="官方 HTTPS URL"
              type="url"
              value={draft.url}
              onChange={value => updateDraft({ url: value })}
              placeholder="https://…"
            />
            <TextField
              label={draft.kind === "statute" ? "PCode" : "JID／原始識別碼"}
              value={draft.identifier}
              onChange={value => updateDraft({ identifier: value })}
              placeholder={
                draft.kind === "statute" ? "法規 PCode" : "候選 JID 或案號識別"
              }
            />
            <TextField
              label="法院／機關"
              value={draft.court}
              onChange={value => updateDraft({ court: value })}
            />
            <TextField
              label="案號／條號"
              value={draft.caseNumber}
              onChange={value => updateDraft({ caseNumber: value })}
            />
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              type="button"
              className="rounded-none"
              disabled={!draft.title.trim() || !draft.url.trim()}
              onClick={() => {
                onAdd({
                  ...draft,
                  title: draft.title.trim(),
                  url: draft.url.trim(),
                });
                setDraft(null);
                setShowAdd(false);
              }}
            >
              儲存候選記錄
            </Button>
            <Button
              type="button"
              variant="ghost"
              className="rounded-none"
              onClick={() => {
                setDraft(null);
                setShowAdd(false);
              }}
            >
              取消
            </Button>
          </div>
        </LegalPanel>
      )}

      {filtered.length === 0 ? (
        <EmptyState
          title="尚無符合的來源"
          copy={
            sources.length
              ? "請清除搜尋字詞或使用新增候選來源。"
              : "先新增候選來源，或從官方入口人工確認後建立來源記錄。"
          }
        />
      ) : (
        <LegalPanel
          kicker="SOURCE REGISTER"
          title={`${filtered.length} 筆來源記錄`}
          description="表格可橫向捲動；候選、取文、身分、待核狀態各自顯示。"
        >
          <ScrollTable>
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-ink/10 bg-paper-deep text-[10px] tracking-wide text-muted-foreground">
                  <th className="px-3 py-3">來源</th>
                  <th className="px-3 py-3">識別與日期</th>
                  <th className="px-3 py-3">狀態</th>
                  <th className="px-3 py-3">隱私／原文</th>
                  <th className="px-3 py-3">操作</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map(source => {
                  const bodyAvailable = Boolean(source.fullText.trim());
                  const displayTone =
                    source.retrievalStatus === "retrieved" && !bodyAvailable
                      ? "gold"
                      : statusTone[source.retrievalStatus];
                  return (
                    <tr
                      key={source.id}
                      className="border-b border-ink/10 align-top last:border-0"
                    >
                      <td className="px-3 py-4">
                        <p className="max-w-[260px] font-semibold leading-5 text-ink">
                          {source.title || "未命名來源"}
                        </p>
                        <p className="mt-1 max-w-[260px] truncate text-muted-foreground">
                          {source.url || "尚未填入 URL"}
                        </p>
                        <p className="mt-2 text-[10px] text-muted-foreground">
                          {source.kind === "statute"
                            ? "法規"
                            : source.kind === "judgment"
                              ? "裁判"
                              : "材料"}{" "}
                          · {source.court || "法院待核"}
                        </p>
                      </td>
                      <td className="px-3 py-4">
                        <p>{source.identifier || "識別碼待補"}</p>
                        <p className="mt-1 text-muted-foreground">
                          {source.caseNumber || "案號／條號待補"}
                        </p>
                        <p className="mt-1 text-muted-foreground">
                          {source.documentDate || "日期待核"}
                        </p>
                      </td>
                      <td className="px-3 py-4">
                        <StatusBadge tone={displayTone}>
                          {source.retrievalStatus === "retrieved" &&
                          !bodyAvailable
                            ? "已取文 metadata／正文未儲存"
                            : sourceStatusLabel(source.retrievalStatus)}
                        </StatusBadge>
                        <p className="mt-2 text-[11px] leading-5 text-muted-foreground">
                          {source.identityConfirmed
                            ? "身分已由取文結果標記"
                            : "身分未核實"}
                        </p>
                        <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                          {bodyAvailable ? "有私有正文預覽" : "無可引用正文"}
                        </p>
                        <p className="mt-1 max-w-[240px] text-[10px] leading-5 text-muted-foreground">
                          {source.structure || "結構未檢驗（僅手動登錄，不代表完整）"}
                        </p>
                      </td>
                      <td className="px-3 py-4">
                        <div className="flex items-center gap-1 text-[11px] text-muted-foreground">
                          <Lock className="size-3" />
                          {source.privacy === "cleared"
                            ? "已清除"
                            : source.privacy === "restricted"
                              ? "受限"
                              : "待清除"}
                        </div>
                        {bodyAvailable && (
                          <button
                            type="button"
                            className="mt-2 inline-flex items-center gap-1 font-semibold text-gold-dark hover:underline"
                            onClick={() =>
                              setPreviewId(
                                previewId === source.id ? null : source.id
                              )
                            }
                          >
                            <FileText className="size-3.5" />
                            {previewId === source.id ? "收起預覽" : "預覽正文"}
                          </button>
                        )}
                        {previewId === source.id && (
                          <pre className="mt-3 max-h-48 w-[250px] overflow-auto whitespace-pre-wrap border border-ink/10 bg-paper-deep p-3 font-mono text-[10px] leading-5 text-ink/75">
                            {source.fullText.slice(0, 12_000)}
                          </pre>
                        )}
                      </td>
                      <td className="px-3 py-4">
                        <div className="flex min-w-[130px] flex-wrap gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="rounded-none"
                            disabled={!source.url || busyId === source.id}
                            onClick={() => void onRetrieve(source)}
                          >
                            {busyId === source.id ? "取文中…" : "受限官方取文"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="rounded-none text-destructive"
                            onClick={() => onRemove(source.id)}
                          >
                            <Trash2 className="size-3.5" />
                            清除
                          </Button>
                        </div>
                        <div className="mt-3 flex flex-wrap gap-1">
                          <button
                            type="button"
                            className="text-[10px] text-muted-foreground underline"
                            onClick={() =>
                              onChange({
                                ...source,
                                privacy:
                                  source.privacy === "cleared"
                                    ? "pending"
                                    : "cleared",
                              })
                            }
                          >
                            {source.privacy === "cleared"
                              ? "標記待清除"
                              : "標記已清除"}
                          </button>
                          {bodyAvailable && (
                            <button
                              type="button"
                              className="ml-2 text-[10px] text-destructive underline"
                              onClick={() =>
                                onChange({
                                  ...source,
                                  fullText: "",
                                  textHash: "",
                                  fetchedAt: "",
                                  attestation: "",
                                  privacy: "cleared",
                                  note: "使用者已手動清除正文；來源 metadata 保留；重新引用前必須再次官方取文。",
                                })
                              }
                            >
                              刪除正文
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </ScrollTable>
          <Notice tone="warning">
            <span>
              來源存在與命題支持分離。雲端研究包儲存後會清空官方正文；「已取文
              metadata／正文未儲存」不能作為可引用來源，必須重新官方取文。正文預覽只存在目前使用者工作包，不能由前端自動公開。
            </span>
          </Notice>
        </LegalPanel>
      )}
    </div>
  );
}
