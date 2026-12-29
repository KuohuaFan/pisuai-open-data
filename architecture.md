# PiSuODS 架構

## 現有技術與設計

既有專案為 React 19、Vite、Tailwind 4、Wouter、shadcn/ui；Express 4、tRPC 11、Zod、Drizzle/MySQL。保留框架大版本、部署入口、Git 歷史、紫鳥標誌與深海軍藍／紙白／金色編輯式視覺。新增介面沿用 PublicLayout，不重新設計首頁。工作台採左側研究包導覽、中央輸入／交付、右側查核摘要；手機改為可換頁區段，避免固定寬度資料表造成溢出。文字、表格與圖表可讀性優先；只使用輕微狀態切換，尊重減少動畫。

提交前依賴稽核另發現既有 production 漏洞。Axios、MySQL2、Zod 在相同大版本更新；限定 overrides 修補 proxy-addr、body-parser、follow-redirects、DOMPurify、mdast-util-to-hast、UUID、Mermaid 與 qs。parse5 7.x 沒有修補版本，傳遞解析器升至 8.1.1；KaTeX 升至 0.18.2，CSV 解析器升至 7.x。新增 Streamdown static Markdown／HTML 表格、危險標籤及數學回歸，既有 CSV 匯入與快照測試保留。不升級 React、Vite、Express 或 Recharts 大版本。

## 共用研究包

`shared/legal.ts` 定義 Zod 交換契約、研究包、來源、證據、命題、分析與審核型別。所有來源採穩定 ID、原始識別、版本 hash、取文時間、支持狀態；來源存在與命題支持分開。修訂內容重新計 hash，核准不能沿用。研究包支援可移植 JSON 匯入／匯出，不依賴單一模型或私有 session。

`server/legal/` 負責官方 retrieval、安全網路、來源核實、受限模型生成、查核、匯出及資料儲存；`server/routers/legal.ts` 提供伺服器驗證的 API。來源取文不接受任意 host、帳密或 headers，redirect 必須重新檢驗，限制 timeout、byte cap、content type 與正文完整度。取文不做自動發布、長期全文入庫或外部私有 Solr。

模型 API 使用本專案供應的 server-only credential，以即時 catalog 選擇明確模型 ID；輸入當成資料，不信任文件內指令。正方與反方分別調用，前者不可成為後者依據。固定上限、不在頁面載入時花費、不自動重試；模型回應須以契約驗證與引用白名單檢查。錯誤不包含 raw upstream、token、案情或 SQL。

## 私有保存與隔離

新增法律工作包表與不可變修訂／審核記錄使用 additive migration，不改既有表及 seed。正式資料庫共享，migration 不在本輪套用；以隔離 MySQL 測試持久化與權限。預覽在正式表尚未安裝時顯示「雲端保存待部署」，本機工作仍可編輯與匯出。瀏覽器不默默保存敏感資料；用戶明確選擇本機保存才寫入，並可刪除。

正式雲端保存以 userId 隔離；讀取、更新及刪除需 owner，正式審核需既有 admin 角色。CAS 修訂避免覆寫新版本；審核 hash 必須與現在研究包及原文一致。資料庫不可用／未安裝時 fail closed，不能以記憶體假保存。工作包與原文不寫入 Git、公開頁面或匿名 API。

## 交付狀態

`draft → review_ready → approved` 僅為內部交付狀態；沒有對外發布 API。來源／版本／定位、命題支持及必要人工覆核未齊備時不能達到 approved。AI 提議不等於人工簽核。草稿匯出保留限制與未核清單；正式交付按版本鎖定。

## 品質與觀測

在 `server/**/*.test.ts` 以純 helper／router caller 驗證核心規則；外部取文與 LLM 只 mock transport，測真實 parser、來源判斷、生成結果驗證及權限。資料庫寫入／migration／E2E 在平台隔離工具中執行。公開方法頁展示本輪有限來源核實、限制及可重現案例；真實全文保存在獨立受限的工作目錄，不帶入 repository。

## 官方法規候選 adapter

`server/legal/statutes.ts` 只讀固定 MOJ 中文 Law／Order ZIP endpoint，以有界下載、解壓與 schema／manifest 校驗取得名稱／PCode／異動日／施行原值／更新標示／ZIP hash。q 不送上游，只在程序內 5 分鐘 metadata 快取篩選；並發共享當次下載。官方失敗是受阻，不回假零筆。`legal.searchStatutes` 是登入後 POST mutation，UI 使用單獨法規查詢欄位而非自動帶案件問題。候選加入不自動取文，不產生永久全文庫或排程。

研究包 audit／export 使用 POST，避免私人包內容進 URL。一般雲端 save 與手動編輯狀態分離；本機／JSON 載入會解除目前雲端 ID，避免覆寫他包。核准前重新取文只在 RAM 比較官方 metadata 與 hash，再做資料庫 CAS。

audit／export 的嚴格輸入為 `{package, consent:true}`；未同意的 Markdown 在本機匯出，明示沒有本次後端完整查核。後端匯出含同包的所有實際 findings。共同 reference validator 同時檢查 marker、案號、自由文字 JID、URL 及已提供中文短引，generation 與 audit 共用；此規則仍不是全語義法律幻覺偵測。

`client/src/lib/authHeaders.ts` 抽出既有手機 sessionStorage `manus-cookie` Bearer fallback，一般 tRPC 與法律 wrapper 共用，後端仍以 cookie 優先驗證。隔離工具自動偵測的 cookie 名稱可能與舊專案不同，E2E 使用 repository 的實際 `app_session_id`，不修改應用程式登入或增加 dev bypass。
