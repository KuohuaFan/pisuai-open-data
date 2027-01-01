import { LEGAL_CASE_CANDIDATES } from "@shared/legalCases";
import type { ComponentType } from "react";
import { Link } from "wouter";
import {
  AlertTriangle,
  CalendarClock,
  ChartNoAxesCombined,
  FileCheck2,
  FileSearch,
  Fingerprint,
  Gavel,
  LockKeyhole,
  ShieldCheck,
  UserCheck,
} from "lucide-react";
import PublicLayout from "@/components/PublicLayout";
import { SectionHeading } from "@/components/DataPrimitives";
import { Button } from "@/components/ui/button";

const verificationLayers: Array<
  [string, ComponentType<{ className?: string }>, string, string]
> = [
  [
    "01",
    Fingerprint,
    "來源身分",
    "官方 HTTPS、允許 host/path、PCode 或 JID、法院／案號／日期；使用者填寫的識別碼不自動視為已核。",
  ],
  [
    "02",
    FileSearch,
    "正文完整度",
    "限制逾時、大小、content type 與錯誤頁；沒有可靠官方原文就維持待核，不能以摘要或 HTTP 200 代替。",
  ],
  [
    "03",
    FileCheck2,
    "版本與基準日",
    "保留取文時間、正文 hash、施行日／裁判日期，對照研究包分析基準日；修法後適用需另行人工判斷。",
  ],
  [
    "04",
    Gavel,
    "引用定位",
    "短引使用 Unicode code-point 起含終不含；唯一命中才可自動定位，重複或找不到時要求人工指定並維持待核。",
  ],
  [
    "05",
    ShieldCheck,
    "命題支持",
    "來源存在、命題支持、說話者與個案關聯分離；裁判評論、使用者文章與模型摘要不能冒充裁判原文。",
  ],
  [
    "06",
    LockKeyhole,
    "隱私與權利",
    "正文只在目前使用者私有工作包預覽；手動清除、privacy 狀態與使用資格要分開確認，雲端儲存不長期保留官方全文。",
  ],
  [
    "07",
    UserCheck,
    "人工審核",
    "結構查核與 AI 草稿都不是法律正確性判定；正式 approved 需版本 hash、管理者、時間與意見，不能由前端自行發布。",
  ],
] as const;

const principles: Array<
  [ComponentType<{ className?: string }>, string, string]
> = [
  [
    CalendarClock,
    "日期先於結論",
    "每一份研究包固定法域與分析基準日。來源的裁判日期、法規施行日、取文日和版本 hash 彼此不同，不能以其中一個日期推測全部法律效果。",
  ],
  [
    ChartNoAxesCombined,
    "圖表只呈現包內資料",
    "時間軸、證據方向、來源狀態、命題支持和三段論矩陣都由目前研究包實際資料產生。沒有資料就顯示空狀態，不生成勝率、風險機率或虛構頻率。",
  ],
  [
    ShieldCheck,
    "受限模型，不是簽核者",
    "GPT-6.1 Sol 只能在使用者登入、明確勾選雲端內容處理及可能 AI 費用後，於按鈕點選時產生受限草稿；錯誤保留輸入，不自動重試或外送。",
  ],
];

export default function LegalMethodology() {
  return (
    <PublicLayout>
      <main>
        <section className="border-b border-ink/10 bg-paper-deep">
          <div className="container py-16 sm:py-20">
            <SectionHeading
              kicker="LEGAL WORKBENCH · METHOD"
              title="先把可核對的邊界說清楚。"
              copy="PiSuODS 法律工作台把研究問題、事實、來源、卷證、命題、分析與交付拆成同一份版本化研究包。它是受控研究工具，不是自動法律意見、法院檢索結果或發布系統。"
            />
            <div className="mt-8 flex flex-wrap gap-3">
              <Button asChild className="rounded-none">
                <Link href="/legal">進入法律工作台</Link>
              </Button>
              <a
                href="https://judgment.judicial.gov.tw/FJUD/default.aspx"
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-10 items-center gap-2 border border-ink/15 bg-paper px-4 text-sm font-semibold text-ink hover:border-gold-dark hover:text-gold-dark"
              >
                <FileSearch className="size-4" />
                司法院裁判書官方入口
              </a>
              <a
                href="https://law.moj.gov.tw/"
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-10 items-center gap-2 border border-ink/15 bg-paper px-4 text-sm font-semibold text-ink hover:border-gold-dark hover:text-gold-dark"
              >
                <Gavel className="size-4" />
                全國法規資料庫入口
              </a>
            </div>
          </div>
        </section>

        <section className="container py-16 sm:py-20">
          <div className="grid gap-12 lg:grid-cols-[.7fr_1.3fr]">
            <div>
              <p className="eyebrow">SEVEN LAYERS</p>
              <h2 className="mt-4 font-serif text-4xl font-semibold leading-tight text-ink sm:text-5xl">
                七層核實，
                <br />
                不跳過人工。
              </h2>
              <p className="mt-5 text-sm leading-7 text-ink/65">
                每一層都是可回溯的限制條件，不是把整份研究包一次打成綠燈。任何一層缺口都應在來源、命題或交付物中保留待核標章。
              </p>
            </div>
            <div className="divide-y divide-ink/10 border-y border-ink/10">
              {verificationLayers.map(([number, Icon, title, copy]) => (
                <div
                  key={number}
                  className="grid gap-4 py-6 sm:grid-cols-[52px_42px_150px_1fr] sm:items-start"
                >
                  <span className="font-mono text-xs font-bold tracking-[.18em] text-gold-dark">
                    {number}
                  </span>
                  <Icon className="size-5 text-jade-dark" />
                  <strong className="font-serif text-lg text-ink">
                    {title}
                  </strong>
                  <p className="text-sm leading-7 text-ink/65">{copy}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="container border-t border-ink/10 py-16">
          <h2 className="font-serif text-3xl font-semibold text-ink">
            五案候選與有限核查
          </h2>
          <p className="mt-5 text-sm leading-7 text-ink/65">
            本輪核對代表性案件官方身分及命題依據；不是全國裁判全文索引，也不證明首見、零筆或穩定多數見解。工作台示範仍全部為候選：JID
            留空、無正文與本次取文收據，不預先核准引用。
          </p>
          <div className="mt-6 space-y-4">
            {LEGAL_CASE_CANDIDATES.map(item => (
              <article
                key={item.id}
                className="min-w-0 border border-ink/10 bg-paper-deep p-5"
              >
                <a
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm font-bold text-gold-dark underline"
                >
                  {item.title} · {item.date}
                </a>
                <p className="mt-3 text-sm leading-7 text-ink/65">
                  {item.assessment}
                </p>
              </article>
            ))}
          </div>
          <p className="mt-6 text-sm leading-7 text-ink/65">
            法規搜尋使用全國法規資料庫中文法律／命令 bulk，在伺服器短暫快取
            metadata 後依法規名稱／PCode 篩選；候選不證明適用版本。99991231
            等原值不能當真實施行日，分段施行與另定日期須人工核對。司法院會員
            Auth／JList／JDoc API、PDF／OCR 和全國歷史裁判全文索引未於本輪接入。
          </p>
        </section>
        <section className="bg-navy text-white">
          <div className="container py-16 sm:py-20">
            <p className="eyebrow !text-jade">OPERATING PRINCIPLES</p>
            <h2 className="mt-4 max-w-3xl font-serif text-4xl font-semibold leading-tight sm:text-5xl">
              來源存在，不等於命題支持。
            </h2>
            <div className="mt-12 grid gap-px bg-white/10 md:grid-cols-3">
              {principles.map(([Icon, title, copy]) => (
                <article key={title} className="bg-navy p-7">
                  <Icon className="size-6 text-gold" />
                  <h3 className="mt-6 font-serif text-2xl font-semibold">
                    {title}
                  </h3>
                  <p className="mt-4 text-sm leading-7 text-white/60">{copy}</p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="container py-16 sm:py-20">
          <div className="grid gap-12 lg:grid-cols-2">
            <div>
              <p className="eyebrow">PERMISSIONS & PRIVACY</p>
              <h2 className="mt-4 font-serif text-4xl font-semibold leading-tight text-ink">
                私有編輯優先，明確點選才外送。
              </h2>
            </div>
            <div className="space-y-5 text-sm leading-8 text-ink/68">
              <p>
                未登入時仍可在瀏覽器內編輯研究問題、事實、候選來源、卷證、命題與圖表。法律來源官方入口查詢、受限取文、查核、分析、生成和雲端工作區操作不會在頁面載入時自動發生。
              </p>
              <p>
                分析、反方、查核和生成需要登入，並在按鈕附近明確勾選“允許雲端內容處理”及可能
                AI
                費用。請求失敗時保留輸入、顯示實際限制，不把失敗轉換為成功或假裝已有結果。
              </p>
              <p>
                本機儲存只有使用者明確點選才寫入
                localStorage，並提示未加密；頁面提供刪除按鈕。雲端儲存需 owner
                權限與修訂 CAS，管理者核准另受 admin
                權限控制，不提供發布或排程。
              </p>
              <div className="flex items-start gap-3 border-l-4 border-gold bg-paper-deep p-5 text-sm leading-7 text-ink/75">
                <AlertTriangle className="mt-1 size-5 shrink-0 text-gold-dark" />
                <span>
                  雲端工作區只儲存可移植研究包 metadata；官方 source.fullText
                  會被清空。讀取後若正文為空，不能當作可引用全文，必須重新從受限官方入口取文。
                </span>
              </div>
            </div>
          </div>
        </section>

        <section className="border-t border-ink/10 bg-paper-deep">
          <div className="container py-16 sm:py-20">
            <div className="grid gap-10 lg:grid-cols-[.75fr_1.25fr]">
              <div>
                <p className="eyebrow">WHAT THIS IS NOT</p>
                <h2 className="mt-4 font-serif text-4xl font-semibold leading-tight text-ink">
                  不自動發布，
                  <br />
                  不自動排程。
                </h2>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                {[
                  [
                    "不是官方檢索結果",
                    "官方入口提供發現路徑；候選清單不是已取文結果，JID、URL 和摘要都不能替代身分核實。",
                  ],
                  [
                    "不是法律正確性綠燈",
                    "規則查核關注資料鏈、定位和結構；AI 建議與 supported 結構標記仍須律師人工確認語義與個案關聯。",
                  ],
                  [
                    "不是公開全文倉庫",
                    "正文預覽只給目前使用者的私有工作包，受權利、個資與必要短引審查約束。",
                  ],
                  [
                    "不是發布／排程工具",
                    "草稿可以下載但持續標記待審；approved 需受控人工簽核，沒有對外發布 API 或自動排程。",
                  ],
                ].map(([title, copy]) => (
                  <div
                    key={title}
                    className="border border-ink/10 bg-paper p-5"
                  >
                    <h3 className="font-serif text-xl font-semibold text-ink">
                      {title}
                    </h3>
                    <p className="mt-3 text-sm leading-7 text-ink/65">{copy}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>
      </main>
    </PublicLayout>
  );
}
