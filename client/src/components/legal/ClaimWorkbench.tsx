import { useMemo, useState } from "react";
import { CheckCircle2, Plus, Quote, Trash2 } from "lucide-react";
import type { LegalClaim, LegalPackage, LegalSource } from "@shared/legal";
import {
  makeCitationFromQuote,
  newId,
  supportLabel,
} from "@/lib/legalWorkspace";
import { claimReviewLabel, claimRoleLabel } from "@shared/legal";
import { unicodeQuote } from "@shared/legal";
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
  claims: LegalClaim[];
  sources: LegalSource[];
  onChange: (claims: LegalClaim[]) => void;
};

const statusTone: Record<
  LegalClaim["support"],
  "neutral" | "gold" | "jade" | "red"
> = {
  supported: "jade",
  partial: "gold",
  unsupported: "red",
  conflicting: "red",
  unresolved: "neutral",
};

export function ClaimWorkbench({ claims, sources, onChange }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(
    claims[0]?.id ?? null
  );
  const selected =
    claims.find(claim => claim.id === selectedId) ?? claims[0] ?? null;
  const [quoteSourceId, setQuoteSourceId] = useState("");
  const [quoteText, setQuoteText] = useState("");
  const [manualStart, setManualStart] = useState("");
  const [manualEnd, setManualEnd] = useState("");
  const [speaker, setSpeaker] =
    useState<LegalClaim["citations"][number]["speaker"]>("unknown");
  const quoteSource = sources.find(source => source.id === quoteSourceId);
  const quoteHits = useMemo(() => {
    if (!quoteSource?.fullText || !quoteText.trim()) return null;
    const points = Array.from(quoteSource.fullText);
    const needle = Array.from(quoteText);
    let count = 0;
    for (let index = 0; index <= points.length - needle.length; index += 1)
      if (points.slice(index, index + needle.length).join("") === quoteText)
        count += 1;
    return count;
  }, [quoteSource, quoteText]);
  const updateSelected = (patch: Partial<LegalClaim>) => {
    if (selected)
      onChange(
        claims.map(claim =>
          claim.id === selected.id ? { ...claim, ...patch } : claim
        )
      );
  };
  const addClaim = () => {
    const claim: LegalClaim = {
      id: newId("claim"),
      proposition: "",
      support: "unresolved",
      role: "material",
      review: "pending",
      reviewNote: "",
      rationale: "",
      citations: [],
    };
    onChange([...claims, claim]);
    setSelectedId(claim.id);
  };
  const addCitation = () => {
    if (!selected || !quoteSource || !quoteText.trim()) return;
    const automatic = makeCitationFromQuote(quoteSource, quoteText.trim());
    const manual =
      Number.isInteger(Number(manualStart)) &&
      Number.isInteger(Number(manualEnd)) &&
      Number(manualStart) >= 0 &&
      Number(manualEnd) > Number(manualStart)
        ? {
            start: Number(manualStart),
            end: Number(manualEnd),
            unit: "unicode-code-point" as const,
          }
        : null;
    const position = automatic ?? manual;
    if (!position) return;
    const next = {
      sourceId: quoteSource.id,
      quote: quoteText.trim(),
      ...position,
      speaker,
    };
    updateSelected({ citations: [...selected.citations, next] });
    setQuoteText("");
    setManualStart("");
    setManualEnd("");
    setSpeaker("unknown");
  };
  return (
    <div className="space-y-6">
      <LegalPanel
        kicker="03 / CLAIM REGISTER"
        title="命題與引用定位"
        description="命題支持、來源存在與人工可引用決定分開。`unicodeQuote` 僅在正文中的引文出現一次時自動定位；零次或多次都不會自動透過。"
      >
        {claims.length === 0 ? (
          <div>
            <EmptyState
              title="尚無命題"
              copy="新增命題後，再挑選已取文正文來建立短引。"
            />
            <Button
              type="button"
              className="mt-3 rounded-none"
              onClick={addClaim}
            >
              新增命題
            </Button>
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[minmax(230px,.65fr)_minmax(0,1.35fr)]">
            <div className="space-y-2">
              {claims.map(claim => (
                <button
                  key={claim.id}
                  type="button"
                  onClick={() => setSelectedId(claim.id)}
                  className={`w-full border p-3 text-left transition-colors ${selectedId === claim.id ? "border-gold-dark bg-paper-deep" : "border-ink/10 bg-paper hover:border-gold/60"}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="line-clamp-2 text-sm font-semibold text-ink">
                      {claim.proposition || "未命名命題"}
                    </span>
                    <span
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[9px] font-bold ${statusTone[claim.support] === "jade" ? "border-jade/40 bg-jade/10 text-jade-dark" : statusTone[claim.support] === "gold" ? "border-gold/40 bg-gold/10 text-gold-dark" : statusTone[claim.support] === "red" ? "border-destructive/30 bg-destructive/10 text-destructive" : "border-ink/15 bg-paper-deep text-muted-foreground"}`}
                    >
                      {supportLabel(claim.support)}
                    </span>
                  </div>
                  <span className="mt-2 block text-[10px] text-muted-foreground">
                    {claim.citations.length} 筆引用 · {claim.id}
                  </span>
                </button>
              ))}
              <Button
                type="button"
                variant="outline"
                className="w-full rounded-none"
                onClick={addClaim}
              >
                <Plus className="size-4" />
                新增命題
              </Button>
            </div>
            {selected && (
              <div className="min-w-0 space-y-4">
                <TextFieldArea
                  label="命題"
                  value={selected.proposition}
                  onChange={value => updateSelected({ proposition: value })}
                  rows={3}
                  placeholder="只寫可被來源、卷證與反方檢驗的敘述。"
                />
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-2 block text-xs font-bold tracking-wide text-ink/75">
                      支持狀態
                    </label>
                    <select
                      value={selected.support}
                      onChange={event =>
                        updateSelected({
                          support: event.target.value as LegalClaim["support"],
                        })
                      }
                      className="h-10 w-full rounded-none border border-ink/15 bg-paper px-3 text-sm"
                    >
                      <option value="unresolved">待核</option>
                      <option value="supported">支持</option>
                      <option value="partial">部分支持</option>
                      <option value="unsupported">不支持</option>
                      <option value="conflicting">衝突</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-2 block text-xs font-bold tracking-wide text-ink/75">
                      命題角色
                    </label>
                    <select
                      value={selected.role}
                      onChange={event =>
                        updateSelected({
                          role: event.target.value as LegalClaim["role"],
                        })
                      }
                      className="h-10 w-full rounded-none border border-ink/15 bg-paper px-3 text-sm"
                    >
                      <option value="material">{claimRoleLabel("material")}</option>
                      <option value="rebutted">{claimRoleLabel("rebutted")}</option>
                      <option value="background">{claimRoleLabel("background")}</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-2 block text-xs font-bold tracking-wide text-ink/75">
                      人工覆核
                    </label>
                    <select
                      value={selected.review}
                      onChange={event =>
                        updateSelected({
                          review: event.target.value as LegalClaim["review"],
                        })
                      }
                      className="h-10 w-full rounded-none border border-ink/15 bg-paper px-3 text-sm"
                    >
                      <option value="pending">{claimReviewLabel("pending")}</option>
                      <option value="human_verified">{claimReviewLabel("human_verified")}</option>
                      <option value="human_rejected">{claimReviewLabel("human_rejected")}</option>
                    </select>
                  </div>
                </div>
                <TextField
                  label="人工覆核註記（標示覆核者與依據；重大命題無支持時不可核准）"
                  value={selected.reviewNote}
                  onChange={value => updateSelected({ reviewNote: value })}
                />
                <div className="flex items-end">
                    <Button
                      type="button"
                      variant="ghost"
                      className="rounded-none text-destructive"
                      onClick={() => {
                        onChange(
                          claims.filter(claim => claim.id !== selected.id)
                        );
                        setSelectedId(
                          claims.find(claim => claim.id !== selected.id)?.id ??
                            null
                        );
                      }}
                    >
                      <Trash2 className="size-4" />
                      刪除命題
                    </Button>
                  </div>
                <TextFieldArea
                  label="理由與不確定性"
                  value={selected.rationale}
                  onChange={value => updateSelected({ rationale: value })}
                  rows={4}
                  placeholder="說明為何支持、反向或仍待核；不要把 AI 建議寫成法律正確。"
                />
                <div className="border border-ink/10 bg-paper-deep p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="eyebrow">UNICODE QUOTE</p>
                      <h3 className="mt-1 font-serif text-lg text-ink">
                        建立唯一定位短引
                      </h3>
                    </div>
                    <Quote className="size-5 text-gold-dark" />
                  </div>
                  <p className="mt-2 text-xs leading-6 text-muted-foreground">
                    只能從「已取文」正文建立
                    citation；評論、使用者文章和摘要不能冒充裁判
                    quote。重複短引需要人工填入 code-point
                    起含、終不含；說話者也必須由人工確認。
                  </p>
                  <div className="mt-4 grid gap-3 md:grid-cols-[1fr_1.5fr]">
                    <div>
                      <label className="mb-2 block text-xs font-bold tracking-wide text-ink/75">
                        正文來源
                      </label>
                      <select
                        value={quoteSourceId}
                        onChange={event => {
                          const id = event.target.value;
                          const source = sources.find(item => item.id === id);
                          setQuoteSourceId(id);
                          setQuoteText("");
                          setSpeaker(
                            source?.kind === "statute" ? "statute" : "court"
                          );
                        }}
                        className="h-10 w-full rounded-none border border-ink/15 bg-paper px-3 text-sm"
                      >
                        <option value="">選擇已取文來源</option>
                        {sources
                          .filter(
                            source =>
                              source.retrievalStatus === "retrieved" &&
                              source.fullText
                          )
                          .map(source => (
                            <option key={source.id} value={source.id}>
                              {source.title}
                            </option>
                          ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-2 block text-xs font-bold tracking-wide text-ink/75">
                        原文短引
                      </label>
                      <input
                        value={quoteText}
                        onChange={event => setQuoteText(event.target.value)}
                        className="h-10 w-full rounded-none border border-ink/15 bg-paper px-3 text-sm outline-none focus:border-gold-dark"
                        placeholder="貼上正文中的短引，不是評論摘要"
                      />
                    </div>
                  </div>
                  <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_1fr]">
                    <div>
                      <label className="mb-2 block text-xs font-bold tracking-wide text-ink/75">
                        說話者／文字角色
                      </label>
                      <select
                        value={speaker}
                        onChange={event =>
                          setSpeaker(
                            event.target
                              .value as LegalClaim["citations"][number]["speaker"]
                          )
                        }
                        className="h-10 w-full rounded-none border border-ink/15 bg-paper px-3 text-sm"
                      >
                        <option value="court">法院／裁判理由</option>
                        <option value="statute">法規本文</option>
                        <option value="party">
                          當事人說法（不作法院支持）
                        </option>
                        <option value="lower-court">
                          下級審說法（不作本院支持）
                        </option>
                        <option value="commentary">
                          評論（不能作法院支持）
                        </option>
                        <option value="unknown">不明（查核會阻擋）</option>
                      </select>
                    </div>
                    <p className="self-end text-xs leading-6 text-muted-foreground">
                      來源為法規時請選「法規本文」；裁判 quote
                      請確認是否真為法院理由，不能由來源標題推定。
                    </p>
                  </div>
                  {quoteSource && quoteText.trim() && (
                    <div className="mt-3 border border-ink/10 bg-paper p-3 text-xs leading-6">
                      <p>
                        目前來源正文長度：
                        {Array.from(
                          quoteSource.fullText
                        ).length.toLocaleString()}{" "}
                        code points
                      </p>
                      <p className="mt-1">
                        自動搜尋結果：
                        {quoteHits === 1 ? (
                          <span className="font-bold text-jade-dark">
                            唯一命中，可建立定位
                          </span>
                        ) : quoteHits === 0 ? (
                          <span className="font-bold text-destructive">
                            找不到，請確認正文或手動定位
                          </span>
                        ) : (
                          <span className="font-bold text-destructive">
                            {quoteHits} 次命中，必須人工指定定位
                          </span>
                        )}
                      </p>
                      {quoteHits !== 1 && (
                        <div className="mt-3 grid gap-3 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-[10px] font-bold">
                              起（含，code point）
                            </label>
                            <input
                              inputMode="numeric"
                              value={manualStart}
                              onChange={event =>
                                setManualStart(event.target.value)
                              }
                              className="h-9 w-full border border-ink/15 bg-paper px-2 text-xs"
                            />
                          </div>
                          <div>
                            <label className="mb-1 block text-[10px] font-bold">
                              終（不含，code point）
                            </label>
                            <input
                              inputMode="numeric"
                              value={manualEnd}
                              onChange={event =>
                                setManualEnd(event.target.value)
                              }
                              className="h-9 w-full border border-ink/15 bg-paper px-2 text-xs"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                  <Button
                    type="button"
                    className="mt-3 rounded-none"
                    disabled={
                      !quoteSource ||
                      !quoteText.trim() ||
                      (quoteHits !== 1 &&
                        !(Number(manualEnd) > Number(manualStart)))
                    }
                    onClick={addCitation}
                  >
                    <CheckCircle2 className="size-4" />
                    加入可追溯引用
                  </Button>
                </div>
                {selected.citations.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="min-w-[680px] w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-ink/10 text-[10px] text-muted-foreground">
                          <th className="px-2 py-2">來源</th>
                          <th className="px-2 py-2">短引</th>
                          <th className="px-2 py-2">code-point</th>
                          <th className="px-2 py-2">操作</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selected.citations.map((citation, index) => (
                          <tr
                            key={`${citation.sourceId}-${index}`}
                            className="border-b border-ink/10"
                          >
                            <td className="px-2 py-3">
                              {sources.find(
                                source => source.id === citation.sourceId
                              )?.title || citation.sourceId}
                            </td>
                            <td className="max-w-[300px] whitespace-pre-wrap px-2 py-3">
                              {citation.quote}
                            </td>
                            <td className="px-2 py-3 font-mono">
                              [{citation.start}, {citation.end})
                            </td>
                            <td className="px-2 py-3">
                              <button
                                type="button"
                                className="text-destructive underline"
                                onClick={() =>
                                  updateSelected({
                                    citations: selected.citations.filter(
                                      (_, citationIndex) =>
                                        citationIndex !== index
                                    ),
                                  })
                                }
                              >
                                移除
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                {selected.support === "supported" &&
                  selected.citations.length === 0 && (
                    <Notice tone="warning">
                      命題被標為「支持」但沒有 citation；建議維持待核或補上唯一
                      code-point 定位。規則檢查不是法律正確性判定。
                    </Notice>
                  )}
              </div>
            )}
          </div>
        )}
      </LegalPanel>
    </div>
  );
}
