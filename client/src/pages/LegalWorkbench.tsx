import { StatuteSearch } from "@/components/legal/StatuteSearch";
import { renderLegalMarkdown } from "@shared/legalExport";
import { useMemo, useRef, useState } from "react";
import { startLogin } from "@/const";
import { useAuth } from "@/_core/hooks/useAuth";
import PublicLayout from "@/components/PublicLayout";
import { Button } from "@/components/ui/button";
import {
  LEGAL_DISCLAIMER,
  LEGAL_MODEL,
  LEGAL_PROMPT_VERSION,
  emptyLegalPackage,
  legalChartData,
  legalPackageSchema,
  type LegalAnalysis,
  type LegalArtifact,
  type LegalAudit,
  type LegalPackage,
  type LegalSource,
} from "@shared/legal";
import { ArtifactWorkbench } from "@/components/legal/ArtifactWorkbench";
import { AnalysisWorkbench } from "@/components/legal/AnalysisWorkbench";
import { ClaimWorkbench } from "@/components/legal/ClaimWorkbench";
import { EvidenceWorkbench } from "@/components/legal/EvidenceWorkbench";
import { LegalAuditPanel } from "@/components/legal/LegalAuditPanel";
import { LegalCharts } from "@/components/legal/LegalCharts";
import {
  LegalModuleNav,
  type LegalModuleKey,
} from "@/components/legal/LegalModuleNav";
import {
  EmptyState,
  LegalPanel,
  MiniStat,
  Notice,
  TextField,
  TextFieldArea,
} from "@/components/legal/LegalPrimitives";
import { SourceLibrary } from "@/components/legal/SourceLibrary";
import {
  callLegalProcedure,
  cloneLegalPackage,
  DEMO_PACKAGE,
  downloadText,
  evidenceCsv,
  loadLocalPackage,
  OFFICIAL_PORTAL_LINKS,
  packageCharCount,
  packageJson,
  packageSizeLabel,
  removeLocalPackage,
  safeFilename,
  saveLocalPackage,
  validateLegalPackage,
  type PortalEntry,
} from "@/lib/legalWorkspace";

type SavedListItem = {
  id: string;
  title: string;
  revision: number;
  status: "draft" | "review_ready" | "approved";
  updatedAt: number;
};
type PendingImport = { package: LegalPackage; filename: string };

function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : "法律服務暫時不可用；目前輸入未清除。";
}

function updatePackageField(
  pkg: LegalPackage,
  patch: Partial<LegalPackage>
): LegalPackage {
  return { ...pkg, ...patch };
}

function LocalPackageActions({
  pkg,
  onPackage,
  onNotice,
}: {
  pkg: LegalPackage;
  onPackage: (pkg: LegalPackage) => void;
  onNotice: (
    message: string,
    tone?: "info" | "warning" | "danger" | "success"
  ) => void;
}) {
  const importRef = useRef<HTMLInputElement>(null);
  const [pending, setPending] = useState<PendingImport | null>(null);
  const [sizeWarning, setSizeWarning] = useState("");
  const importJson = async (file: File) => {
    if (file.size > 2_100_000) {
      setSizeWarning("JSON 檔案過大，未讀取或覆蓋目前研究包。");
      return;
    }
    const raw = await file.text();
    if (raw.length > 700_000) {
      setSizeWarning("JSON 超過 700 KB，未載入，也未覆蓋目前研究包。");
      return;
    }
    try {
      const parsed = validateLegalPackage(JSON.parse(raw));
      if (!parsed.success) {
        setSizeWarning(
          parsed.error.issues[0]?.message ?? "JSON 契約驗證失敗，未載入。"
        );
        return;
      }
      setSizeWarning("");
      setPending({ package: parsed.data, filename: file.name });
    } catch {
      setSizeWarning("JSON 格式無法解析，未載入目前研究包。");
    }
  };
  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
      <input
        ref={importRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={event => {
          const file = event.target.files?.[0];
          if (file) void importJson(file);
          event.currentTarget.value = "";
        }}
      />
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="rounded-none"
        onClick={() => importRef.current?.click()}
      >
        匯入 JSON
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="rounded-none"
        onClick={() =>
          downloadText(
            packageJson(pkg),
            safeFilename(pkg.title, "json"),
            "application/json;charset=utf-8"
          )
        }
      >
        匯出 JSON
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="rounded-none"
        onClick={() =>
          downloadText(
            evidenceCsv(pkg),
            safeFilename(`${pkg.title}-evidence`, "csv"),
            "text/csv;charset=utf-8"
          )
        }
      >
        證據 CSV
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="rounded-none text-muted-foreground"
        onClick={() => {
          const result = loadLocalPackage();
          if (result.ok && result.package) onPackage(result.package);
          onNotice(result.message, result.ok ? "success" : "warning");
        }}
      >
        載入本機
      </Button>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="rounded-none text-destructive"
        onClick={() => onNotice(removeLocalPackage().message, "info")}
      >
        刪除本機
      </Button>
      {pending && (
        <div className="fixed inset-0 z-[70] grid place-items-center bg-navy/45 p-5">
          <div className="w-full max-w-lg border border-ink/10 bg-paper p-6 shadow-2xl">
            <p className="eyebrow">IMPORT REVIEW</p>
            <h3 className="mt-2 font-serif text-2xl font-semibold">
              確認覆蓋目前編輯？
            </h3>
            <p className="mt-3 text-sm leading-7 text-ink/70">
              已透過 Zod 契約驗證：{pending.filename}
              。為避免未確認內容被默默覆蓋，請明確選擇載入；目前研究包尚未變更。
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                className="rounded-none"
                onClick={() => setPending(null)}
              >
                取消
              </Button>
              <Button
                type="button"
                className="rounded-none"
                onClick={() => {
                  onPackage(cloneLegalPackage(pending.package));
                  setPending(null);
                  onNotice(
                    "已載入並覆蓋目前編輯；尚未自動送出或雲端儲存。",
                    "success"
                  );
                }}
              >
                確認載入
              </Button>
            </div>
          </div>
        </div>
      )}
      {sizeWarning && (
        <span className="basis-full text-xs text-destructive">
          {sizeWarning}
        </span>
      )}
    </div>
  );
}

function OverviewModule({
  pkg,
  onChange,
  onNotice,
  onCloud,
  cloudList,
  cloudBusy,
  onSaveCloud,
  onLoadCloud,
  onRemoveCloud,
  cloudId,
  cloudRevision,
  loggedIn,
}: {
  pkg: LegalPackage;
  onChange: (pkg: LegalPackage) => void;
  onNotice: (
    message: string,
    tone?: "info" | "warning" | "danger" | "success"
  ) => void;
  onCloud: () => void;
  cloudList: SavedListItem[];
  cloudBusy: boolean;
  onSaveCloud: () => void;
  onLoadCloud: (id: string) => void;
  onRemoveCloud: (item: SavedListItem) => void;
  cloudId?: string;
  cloudRevision?: number;
  loggedIn: boolean;
}) {
  const [showCloud, setShowCloud] = useState(false);
  return (
    <div className="space-y-6">
      <LegalPanel
        kicker="00 / RESEARCH BRIEF"
        title="研究問題與範圍"
        description="研究包以臺灣法域與分析基準日為固定邊界；示範內容為合成資料，不能替代個案法律意見。"
        actions={
          <LocalPackageActions
            pkg={pkg}
            onPackage={onChange}
            onNotice={onNotice}
          />
        }
      >
        <div className="grid gap-4 md:grid-cols-[1.5fr_.5fr_.5fr]">
          <TextField
            label="研究包標題"
            value={pkg.title}
            onChange={value =>
              onChange(updatePackageField(pkg, { title: value }))
            }
          />
          <div>
            <label className="mb-2 block text-xs font-bold tracking-wide text-ink/75">
              法域
            </label>
            <select
              value={pkg.jurisdiction}
              disabled
              className="h-10 w-full rounded-none border border-ink/15 bg-paper px-3 text-sm"
            >
              <option value="TW">TW｜臺灣</option>
            </select>
          </div>
          <TextField
            label="分析基準日"
            type="date"
            value={pkg.basisDate}
            onChange={value =>
              onChange(updatePackageField(pkg, { basisDate: value }))
            }
          />
        </div>
        <div className="mt-4 grid gap-4">
          <TextFieldArea
            label="研究問題"
            value={pkg.question}
            onChange={value =>
              onChange(updatePackageField(pkg, { question: value }))
            }
            rows={4}
            placeholder="請輸入可被來源、卷證與反方檢驗的問題。"
          />
          <TextFieldArea
            label="事實（與卷證分開）"
            hint="可編輯；示範資料請勿當作真實案件"
            value={pkg.facts}
            onChange={value =>
              onChange(updatePackageField(pkg, { facts: value }))
            }
            rows={7}
            placeholder="哪些是目前接受的事實？哪些仍待證？"
          />
        </div>
        <div className="mt-5 grid gap-4 sm:grid-cols-4">
          <MiniStat
            label="來源"
            value={pkg.sources.length}
            note="候選／取文分開"
          />
          <MiniStat
            label="卷證"
            value={pkg.evidence.length}
            note="支持／反向／不明"
          />
          <MiniStat
            label="命題"
            value={pkg.claims.length}
            note="支持仍須引文"
          />
          <MiniStat
            label="包大小"
            value={packageSizeLabel(pkg)}
            note="上限 700 KB"
          />
        </div>
      </LegalPanel>
      <LegalPanel
        kicker="CLOUD WORKSPACE"
        title="雲端儲存（明確點選）"
        description="瀏覽器不會自動儲存敏感內容；雲端儲存需要登入，若後端尚未部署，失敗時維持本機編輯並明確提示，不視為成功。"
        actions={
          <Button
            type="button"
            variant="outline"
            className="rounded-none"
            onClick={() => {
              setShowCloud(value => !value);
              if (!showCloud) onCloud();
            }}
            disabled={!loggedIn}
          >
            {showCloud ? "收起雲端清單" : "檢視我的雲端包"}
          </Button>
        }
      >
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            className="rounded-none"
            onClick={onSaveCloud}
            disabled={!loggedIn || cloudBusy}
          >
            {cloudBusy
              ? "儲存中…"
              : cloudId
                ? `儲存新修訂（v${cloudRevision ?? 1}）`
                : "儲存至雲端"}
          </Button>
          {!loggedIn && (
            <button
              type="button"
              className="text-xs font-semibold text-gold-dark underline"
              onClick={() => startLogin()}
            >
              登入後啟用
            </button>
          )}
          <span className="text-xs text-muted-foreground">
            只有點選儲存才 request；來源正文不會被長期雲端儲存。
          </span>
        </div>
        {showCloud && (
          <div className="mt-5">
            {cloudList.length === 0 ? (
              <EmptyState
                title="尚無雲端研究包"
                copy="清單為空或服務待部署；本機編輯仍可繼續。"
              />
            ) : (
              <div className="space-y-2">
                {cloudList.map(item => (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center justify-between gap-3 border border-ink/10 bg-paper p-3 text-xs"
                  >
                    <div>
                      <strong>{item.title}</strong>
                      <span className="ml-2 text-muted-foreground">
                        v{item.revision} · {item.status} ·{" "}
                        {new Date(item.updatedAt).toLocaleString("zh-TW")}
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="rounded-none"
                        disabled={cloudBusy}
                        onClick={() => onLoadCloud(item.id)}
                      >
                        載入
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="rounded-none text-destructive"
                        disabled={cloudBusy}
                        onClick={() => onRemoveCloud(item)}
                      >
                        刪除
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </LegalPanel>
      <Notice tone="warning">{LEGAL_DISCLAIMER}</Notice>
    </div>
  );
}

export default function LegalWorkbench() {
  const { user, loading } = useAuth();
  const loggedIn = Boolean(user);
  const [pkg, setPkg] = useState<LegalPackage>(() =>
    cloneLegalPackage(DEMO_PACKAGE)
  );
  const [active, setActiveState] = useState<LegalModuleKey>(() => {
    const key = new URLSearchParams(window.location.search).get("module");
    return [
      "overview",
      "sources",
      "evidence",
      "analysis",
      "counter",
      "audit",
      "artifacts",
      "charts",
    ].includes(key ?? "")
      ? (key as LegalModuleKey)
      : "overview";
  });
  const setActive = (key: LegalModuleKey) => {
    setActiveState(key);
    const url = new URL(window.location.href);
    url.searchParams.set("module", key);
    window.history.replaceState(null, "", url.pathname + url.search);
  };
  const [notice, setNotice] = useState<{
    message: string;
    tone: "info" | "warning" | "danger" | "success";
  } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [consent, setConsent] = useState(false);
  const [audit, setAudit] = useState<LegalAudit | null>(null);
  const [cloudList, setCloudList] = useState<SavedListItem[]>([]);
  const [cloudId, setCloudId] = useState<string | undefined>();
  const [cloudRevision, setCloudRevision] = useState<number | undefined>();
  const [cloudHash, setCloudHash] = useState<string | undefined>();

  const [approvalNote, setApprovalNote] = useState("");
  const [approvalStatus, setApprovalStatus] = useState("尚未核准");
  const updatePkg = (next: LegalPackage) => {
    setPkg(next);
    setAudit(null);
    setNotice(null);
    setCloudHash(undefined);
    setApprovalStatus("內容變更，需重新保存與核准");
  };
  const replacePkg = (next: LegalPackage) => {
    updatePkg(next);
    setCloudId(undefined);
    setCloudRevision(undefined);
  };
  const approveCloud = async () => {
    if (!cloudId || !cloudRevision || !cloudHash || user?.role !== "admin") {
      notify("請先保存目前版本；核准需要管理者權限。", "warning");
      return;
    }
    setBusy("legalWorkspaces.approve");
    try {
      await callLegalProcedure("legalWorkspaces.approve", {
        id: cloudId,
        expectedRevision: cloudRevision,
        packageHash: cloudHash,
        note: approvalNote,
      });
      setApprovalStatus("已核准此雲端版本（非公開發布）");
      notify("人工核准完成並鎖定版本；仍未公開發布。", "success");
    } catch (error) {
      notify(errorMessage(error), "danger");
    } finally {
      setBusy(null);
    }
  };
  const notify = (
    message: string,
    tone: "info" | "warning" | "danger" | "success" = "info"
  ) => setNotice({ message, tone });
  const packageForRequest = () => {
    const result = legalPackageSchema.safeParse(pkg);
    if (!result.success) {
      notify(
        result.error.issues[0]?.message ?? "研究包契約驗證失敗；未送出。",
        "warning"
      );
      return null;
    }
    if (packageCharCount(result.data) > 700_000) {
      notify("研究包超過 700 KB；未送出，請縮小全文或證據內容。", "warning");
      return null;
    }
    return result.data;
  };
  const protectedRequest = async <T,>(
    path: string,
    input: unknown,
    onSuccess: (value: T) => void
  ) => {
    if (!loggedIn) {
      notify("此服務需要登入；輸入仍保留在本機編輯狀態。", "warning");
      return;
    }
    if (!consent) {
      notify(
        "請先明確勾選雲端內容處理與可能 AI 費用，再點選服務按鈕。",
        "warning"
      );
      return;
    }
    const checked = packageForRequest();
    if (!checked) return;
    setBusy(path);
    try {
      const value = await callLegalProcedure<T>(path, {
        ...(input as object),
        package: checked,
        consent: true,
      });
      onSuccess(value);
    } catch (error) {
      notify(errorMessage(error), "danger");
    } finally {
      setBusy(null);
    }
  };
  const updateSource = (source: LegalSource) =>
    updatePkg({
      ...pkg,
      sources: pkg.sources.map(item => (item.id === source.id ? source : item)),
    });
  const retrieveSource = async (source: LegalSource) => {
    if (!loggedIn) {
      notify("官方受限取文需要登入；目前只保留候選來源。", "warning");
      return;
    }
    if (source.kind === "material") {
      notify("其他材料請使用人工純文字導入，不會冒充官方裁判取文。", "warning");
      return;
    }
    const kind = source.kind;
    setBusy(`retrieve:${source.id}`);
    try {
      const result = await callLegalProcedure<LegalSource>("legal.retrieve", {
        url: source.url,
        kind,
        expectedIdentifier: source.identifier || undefined,
        id: source.id,
      });
      updateSource(result);
      notify("取文結果已回填；身分、完整度與命題支持仍分開待核。", "success");
    } catch (error) {
      notify(errorMessage(error), "danger");
    } finally {
      setBusy(null);
    }
  };
  const portalSearch = async (query: string): Promise<PortalEntry[]> => {
    setBusy("officialPortals");
    try {
      return await callLegalProcedure<PortalEntry[]>("legal.officialPortals", {
        q: query,
      });
    } catch (error) {
      notify(errorMessage(error), "danger");
      return OFFICIAL_PORTAL_LINKS;
    } finally {
      setBusy(null);
    }
  };
  const analyze = async (side: "main" | "counter") =>
    protectedRequest<{
      summary: string;
      issues: string[];
      syllogisms: LegalAnalysis["syllogisms"];
      arguments: string[];
      gaps: string[];
      sourceIds: string[];
    }>("legal.analyze", { side }, value => {
      updatePkg({
        ...pkg,
        [side === "main" ? "analysis" : "counterAnalysis"]: value,
      });
      notify(
        side === "main"
          ? "正方草稿已回填；仍需人工審核。"
          : "獨立反方草稿已回填；仍需人工審核。",
        "success"
      );
    });
  const runAudit = async () => {
    if (!loggedIn) {
      notify("查核服務需要登入；目前只顯示本地規則結果。", "warning");
      return;
    }
    if (!consent) {
      notify(
        "請先明確勾選雲端內容處理與可能 AI 費用，再執行受保護查核。",
        "warning"
      );
      return;
    }
    const checked = packageForRequest();
    if (!checked) return;
    setBusy("legal.audit");
    try {
      const value = await callLegalProcedure<LegalAudit>("legal.audit", {
        package: checked,
        consent: true,
      });
      setAudit(value);
      notify(
        value.status === "review_ready"
          ? "服務回傳 review_ready；仍不等於正式交付。"
          : "查核阻擋發現已更新，維持待核。",
        value.status === "review_ready" ? "success" : "warning"
      );
    } catch (error) {
      notify(errorMessage(error), "danger");
    } finally {
      setBusy(null);
    }
  };
  const generate = async (kind: LegalArtifact["kind"]) =>
    protectedRequest<LegalArtifact>("legal.generate", { kind }, value => {
      updatePkg({ ...pkg, artifacts: [...pkg.artifacts, value] });
      notify("生成物已回填並標記待審。", "success");
    });
  const exportMarkdown = async () => {
    if (!loggedIn || !consent) {
      const checked = packageForRequest();
      if (checked) {
        downloadText(
          renderLegalMarkdown(checked, undefined, audit),
          safeFilename(pkg.title, "md"),
          "text/markdown;charset=utf-8"
        );
        notify("已在本機匯出完整待審草稿；未外送。", "success");
      }
      return;
    }
    const checked = packageForRequest();
    if (!checked) return;
    setBusy("legal.export");
    try {
      const value = await callLegalProcedure<{
        filename: string;
        markdown: string;
        packageHash: string;
      }>("legal.export", { package: checked, consent: true });
      setCloudHash(value.packageHash);
      downloadText(
        `<!-- 待審草稿；不構成法律意見 -->\n\n${value.markdown}`,
        safeFilename(value.filename || pkg.title, "md"),
        "text/markdown;charset=utf-8"
      );
      notify("已下載待審 Markdown；仍不構成正式交付。", "success");
    } catch (error) {
      notify(errorMessage(error), "danger");
    } finally {
      setBusy(null);
    }
  };
  const saveLocal = () => {
    const result = saveLocalPackage(pkg);
    notify(result.message, result.ok ? "success" : "danger");
  };
  const loadCloudList = async () => {
    if (!loggedIn) {
      notify("檢視雲端清單需要登入。", "warning");
      return;
    }
    setBusy("legalWorkspaces.list");
    try {
      const list = await callLegalProcedure<SavedListItem[]>(
        "legalWorkspaces.list",
        undefined
      );
      setCloudList(list);
      notify("雲端清單已更新；未自動載入研究包正文。", "success");
    } catch (error) {
      notify(errorMessage(error), "danger");
    } finally {
      setBusy(null);
    }
  };
  const saveCloud = async () => {
    if (!loggedIn) {
      notify("雲端儲存需要登入；輸入仍保留。", "warning");
      return;
    }
    const checked = packageForRequest();
    if (!checked) return;
    setBusy("legalWorkspaces.save");
    try {
      const value = await callLegalProcedure<any>("legalWorkspaces.save", {
        id: cloudId,
        expectedRevision: cloudId ? cloudRevision : undefined,
        package: checked,
      });
      setCloudId(value.id);
      setCloudRevision(value.revision);
      setCloudHash(value.packageHash);
      notify(
        `雲端儲存成功（v${value.revision}）；官方正文不會被長期儲存。`,
        "success"
      );
      await loadCloudList();
    } catch (error) {
      notify(errorMessage(error), "danger");
    } finally {
      setBusy(null);
    }
  };
  const loadCloud = async (id: string) => {
    if (!window.confirm("載入雲端包會取代目前編輯，是否繼續？")) return;
    setBusy(`get:${id}`);
    try {
      const value = await callLegalProcedure<any>("legalWorkspaces.get", {
        id,
      });
      const parsed = validateLegalPackage(value.package);
      if (!parsed.success) throw new Error("雲端研究包契約驗證失敗，未載入。");
      updatePkg(parsed.data);
      setApprovalStatus(
        value.status === "approved"
          ? "此保存版本曾經核准（正文仍需重新取文）"
          : "尚未核准"
      );
      setCloudId(value.id);
      setCloudRevision(value.revision);
      setCloudHash(value.packageHash);
      notify(
        "已載入雲端研究包；官方正文可能未儲存，請回到來源庫重新確認。",
        "success"
      );
    } catch (error) {
      notify(errorMessage(error), "danger");
    } finally {
      setBusy(null);
    }
  };
  const removeCloud = async (item: SavedListItem) => {
    if (!window.confirm(`確定刪除「${item.title}」？`)) return;
    setBusy(`remove:${item.id}`);
    try {
      await callLegalProcedure("legalWorkspaces.remove", {
        id: item.id,
        expectedRevision: item.revision,
      });
      setCloudList(current => current.filter(value => value.id !== item.id));
      if (cloudId === item.id) {
        setCloudId(undefined);
        setCloudRevision(undefined);
        setCloudHash(undefined);
      }
      notify("已刪除雲端研究包。", "success");
    } catch (error) {
      notify(errorMessage(error), "danger");
    } finally {
      setBusy(null);
    }
  };
  const chartSummary = useMemo(() => legalChartData(pkg), [pkg]);

  const activeContent = {
    overview: (
      <OverviewModule
        pkg={pkg}
        onChange={replacePkg}
        onNotice={notify}
        onCloud={loadCloudList}
        cloudList={cloudList}
        cloudBusy={Boolean(busy)}
        onSaveCloud={saveCloud}
        onLoadCloud={loadCloud}
        onRemoveCloud={removeCloud}
        cloudId={cloudId}
        cloudRevision={cloudRevision}
        loggedIn={loggedIn}
      />
    ),
    sources: (
      <div className="space-y-6">
        <StatuteSearch
          loggedIn={loggedIn}
          sources={pkg.sources}
          onAdd={source =>
            updatePkg({ ...pkg, sources: [...pkg.sources, source] })
          }
        />
        <SourceLibrary
          sources={pkg.sources}
          onChange={updateSource}
          onAdd={source =>
            updatePkg({ ...pkg, sources: [...pkg.sources, source] })
          }
          onRemove={id =>
            updatePkg({
              ...pkg,
              sources: pkg.sources.filter(source => source.id !== id),
            })
          }
          onRetrieve={retrieveSource}
          onPortalSearch={portalSearch}
          busyId={busy?.startsWith("retrieve:") ? busy.slice(9) : null}
        />
      </div>
    ),
    evidence: (
      <EvidenceWorkbench
        evidence={pkg.evidence}
        onChange={evidence => updatePkg({ ...pkg, evidence })}
      />
    ),
    analysis: (
      <AnalysisWorkbench
        pkg={pkg}
        side="main"
        analysis={pkg.analysis}
        onChange={analysis => updatePkg({ ...pkg, analysis })}
        onAnalyze={analyze}
        busy={busy === "legal.analyze"}
        loggedIn={loggedIn}
        consent={consent}
        onConsentChange={setConsent}
      />
    ),
    counter: (
      <AnalysisWorkbench
        pkg={pkg}
        side="counter"
        analysis={pkg.counterAnalysis}
        onChange={counterAnalysis => updatePkg({ ...pkg, counterAnalysis })}
        onAnalyze={analyze}
        busy={busy === "legal.analyze"}
        loggedIn={loggedIn}
        consent={consent}
        onConsentChange={setConsent}
      />
    ),
    audit: (
      <div className="space-y-6">
        <ClaimWorkbench
          claims={pkg.claims}
          sources={pkg.sources}
          onChange={claims => updatePkg({ ...pkg, claims })}
        />
        <LegalAuditPanel
          pkg={pkg}
          audit={audit}
          onAudit={runAudit}
          busy={busy === "legal.audit"}
          loggedIn={loggedIn}
          consent={consent}
          onConsentChange={setConsent}
        />
        <LegalPanel
          kicker="HUMAN APPROVAL"
          title="版本鎖定與人工核准"
          description="需先保存當前雲端版本；核准前後端重新取得官方原文、驗證 hash 與全部閘門。修改會撤銷舊核准；沒有公開發布 API。"
        >
          <p className="mb-4 text-sm">{approvalStatus}</p>
          <TextFieldArea
            label="人工覆核意見（至少 10 字）"
            value={approvalNote}
            onChange={setApprovalNote}
            rows={3}
          />
          <Button
            type="button"
            className="mt-4 rounded-none"
            disabled={
              user?.role !== "admin" ||
              !cloudId ||
              !cloudHash ||
              approvalNote.trim().length < 10 ||
              Boolean(busy)
            }
            onClick={approveCloud}
          >
            核准此保存版本
          </Button>
          {user?.role !== "admin" && (
            <p className="mt-3 text-xs text-muted-foreground">
              只有管理者能核准；一般會員不能自行取得核准狀態。
            </p>
          )}
        </LegalPanel>
      </div>
    ),
    artifacts: (
      <ArtifactWorkbench
        pkg={pkg}
        artifacts={pkg.artifacts}
        onGenerate={generate}
        onExport={exportMarkdown}
        busy={busy === "legal.generate" || busy === "legal.export"}
        loggedIn={loggedIn}
        consent={consent}
        onConsentChange={setConsent}
      />
    ),
    charts: <LegalCharts pkg={pkg} />,
  }[active];

  return (
    <PublicLayout>
      <main className="min-h-screen bg-paper">
        <section className="border-b border-ink/10 bg-paper-deep">
          <div className="container py-14 sm:py-20">
            <div className="flex flex-wrap items-end justify-between gap-8">
              <div>
                <p className="eyebrow">PISUODS · PRIVATE LEGAL WORKBENCH</p>
                <h1 className="mt-4 max-w-4xl font-serif text-4xl font-semibold leading-tight text-ink sm:text-6xl">
                  把法律研究拆成
                  <br />
                  <span className="text-gold-dark">可核對的工作包。</span>
                </h1>
                <p className="mt-5 max-w-2xl text-sm leading-7 text-ink/65">
                  八個模組、同一份版本化研究包；候選不是取文，取文不是支持，AI
                  不是簽核。
                </p>
              </div>
              <div className="w-full max-w-sm border-l-2 border-gold bg-paper p-5">
                <p className="font-mono text-[10px] tracking-[.18em] text-gold-dark">
                  LOCAL-FIRST RESEARCH
                </p>
                <p className="mt-3 text-sm leading-7 text-ink/70">
                  {loading
                    ? "正在確認登入狀態…"
                    : loggedIn
                      ? "已登入。雲端操作仍採明確點選，不自動儲存。"
                      : "未登入。本機編輯可繼續；敏感、付費與雲端操作會停用。"}
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <StatusLine label="schema" value="1.0" />
                  <StatusLine label="model" value={LEGAL_MODEL} />
                  <StatusLine
                    label="size"
                    value={`${Math.ceil(packageCharCount(pkg) / 1024)} KB`}
                  />
                </div>
                {!loggedIn && (
                  <Button
                    type="button"
                    className="mt-4 w-full rounded-none"
                    onClick={() => startLogin()}
                  >
                    登入以啟用受保護服務
                  </Button>
                )}
              </div>
            </div>
          </div>
        </section>
        <div className="container py-8">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="font-mono text-[10px] tracking-[.18em] text-muted-foreground">
                CURRENT PACKAGE
              </span>
              <span className="text-sm font-semibold text-ink">
                {pkg.title}
              </span>
              {cloudId && (
                <span className="font-mono text-[10px] text-muted-foreground">
                  cloud:{cloudId} · rev:{cloudRevision}
                </span>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="rounded-none"
                onClick={saveLocal}
              >
                明確儲存本機
              </Button>
              {cloudHash && (
                <span className="self-center text-[10px] text-muted-foreground">
                  hash 已記錄：{cloudHash.slice(0, 12)}…
                </span>
              )}
            </div>
          </div>
          {notice && (
            <div className="mb-5">
              <Notice tone={notice.tone}>{notice.message}</Notice>
            </div>
          )}
          <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
            <LegalModuleNav
              active={active}
              onChange={setActive}
              counts={{
                sources: pkg.sources.length,
                evidence: pkg.evidence.length,
                claims: pkg.claims.length,
              }}
            />
            <div className="min-w-0">{activeContent}</div>
          </div>
        </div>
      </main>
    </PublicLayout>
  );
}

function StatusLine({ label, value }: { label: string; value: string }) {
  return (
    <span className="inline-flex items-center gap-2 border border-ink/10 bg-paper-deep px-2 py-1 font-mono text-[9px] text-muted-foreground">
      <span className="text-gold-dark">{label}</span>
      {value}
    </span>
  );
}
