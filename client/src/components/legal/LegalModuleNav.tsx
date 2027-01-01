import { LEGAL_MODULES } from "@shared/legal";

export type LegalModuleKey = (typeof LEGAL_MODULES)[number][0];

export function LegalModuleNav({
  active,
  onChange,
  counts,
}: {
  active: LegalModuleKey;
  onChange: (key: LegalModuleKey) => void;
  counts: { sources: number; evidence: number; claims: number };
}) {
  const countFor = (key: LegalModuleKey) =>
    key === "sources"
      ? counts.sources
      : key === "evidence"
        ? counts.evidence
        : key === "audit"
          ? counts.claims
          : undefined;
  return (
    <aside className="lg:sticky lg:top-24 lg:self-start">
      <div className="border border-ink/10 bg-navy p-3 text-white">
        <p className="px-3 py-2 font-mono text-[10px] tracking-[.2em] text-gold">
          RESEARCH PACKAGE
        </p>
        <nav
          className="grid grid-cols-2 gap-1 lg:grid-cols-1"
          aria-label="法律研究包模組導覽"
        >
          {LEGAL_MODULES.map(([key, label], index) => {
            const count = countFor(key);
            return (
              <button
                key={key}
                type="button"
                aria-current={active === key ? "page" : undefined}
                onClick={() => onChange(key)}
                className={`flex min-w-0 items-center justify-between gap-2 px-3 py-3 text-left text-sm transition-colors ${active === key ? "bg-gold text-navy" : "text-white/70 hover:bg-white/10 hover:text-white"}`}
              >
                <span className="flex min-w-0 items-center gap-3">
                  <span className="font-mono text-[10px] opacity-70">
                    0{index + 1}
                  </span>
                  <span className="truncate">{label}</span>
                </span>
                {count !== undefined && (
                  <span className="font-mono text-[10px] opacity-70">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>
      <div className="mt-4 hidden border-l-2 border-gold bg-paper-deep p-4 text-xs leading-6 text-ink/70 lg:block">
        手機版會切換單一模組，表格保留橫向捲動；任何 AI／敏感 request
        都不在頁面載入時自動送出。
      </div>
    </aside>
  );
}
