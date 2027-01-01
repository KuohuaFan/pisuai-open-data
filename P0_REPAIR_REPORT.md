# PiSuODS™ 法律研究工作台 P0 修補工程報告

> **範圍聲明**：本報告是工程證據，不是法律驗收，也不代表可上市或可交付個案。CI 全綠只代表 typecheck、單元測試與 build 通過；正式 OAuth、正式安全、正式資料庫 migration、真實 E2E 與個案法律品質**皆未驗證**，保留待獨立驗收（ChatGPT／Codex）及 Dr. Fan 另行批准。本輪**未**合併、**未**部署、**未**發布、**未**遷移正式資料庫、**未**改動正式資料或排程、**未**使用真實客戶案件、**未**新增付費模型呼叫。

## 1. 任務邊界

| 項目 | 值 |
| --- | --- |
| Repository | `KuohuaFan/pisuai-open-data`（**非** `KuohuaFan/pisuai-next`） |
| PR | #26 `feat/legal-workbench`（open，未 merge） |
| 基準 head | `f665596580bb9088ca60c5ad5a5959ea7db03001` |
| 推送前再次核對 | `gh pr view 26` 與 `git fetch`：遠端 head 仍為 `f665596…`，無他人新提交 |
| 重現提交（repro） | `1ca6299502dc75ed598f1e891093435cc8b631b4` |
| 修補提交（fix） | `b2362781f2f1ae5a7ec6d9db74a48ff10e6dd0f2` |
| 推送方式 | `git push origin feat/legal-workbench`（快進，無 force push，無覆寫） |
| 提交簽署 | 兩個 commit 皆含 `Signed-off-by: Manus <dev-agent@manus.ai>`（DCO） |
| 工作環境 | 隔離開發副本 `/home/ubuntu/work/pisuai-ods`；Node 22、pnpm、Vitest；隔離 MariaDB `pisuods_isolated`（沙盒本機，非正式庫） |

資料僅使用合成研究包與合成 HTML；未對真實法院或法規網站發送任何請求（所有取文測試皆以 mock transport 執行）。

## 2. 方法：先重現，再修補

**重現提交 `1ca6299`** 新增 `server/legalP0.test.ts`（24 個反例）與 `server/legalP0Fixtures.ts`。在基準 `f665596` 上執行：

- `pnpm test`：95/95 通過（既有測試）。
- `pnpm test server/legalP0.test.ts`：**24/24 通過**——每個測試的斷言寫的是「缺陷行為存在」，全數通過即代表 24 個缺陷已在基準上重現。
- `pnpm check`、`pnpm build`：通過。
- 隔離 DB 舊版 `scripts/verifyLegalWorkspace.ts`：PASS，但僅涵蓋「admin 角色即可核准」的舊模型（缺陷：owner 自核、admin 越權皆未阻擋）。

**修補提交 `b236278`** 將同一套測試反轉為「修正後行為」，並新增正對照（例如完整合成裁判研究包仍可達 `review_ready`），避免阻擋斷言因其他錯誤原因而假通過。修正後首次全量執行：`29 failed | 90 passed`（失敗者為尚未更新的舊測試與少數需修正的斷言），最終 `126/126` 通過。

## 3. 逐項 P0 記錄

### P0-1 裁判日期共同正規化

**重現反例（基準上皆通過＝缺陷存在）**

| # | 反例 | 基準行為 |
| --- | --- | --- |
| 1 | `裁判日期：113年9月20日`（民國無前綴） | 不解析，合法裁判被標 incomplete |
| 2 | 僅有 `日期：2020年1月1日` 的通用日期行 | 被當成裁判日期並 retrieved |
| 3 | 兩個衝突的明示裁判日期 | 靜默取第一個 |
| 4 | 裁判日期 2030-01-01 晚於基準日 | 未觸發 `judgment_after_basis` |
| 5 | 表頭日期與理由段日期格式不同 | 誤判 `identity_not_in_original` |
| 6 | 假 JID fixture：原文內其實含有該 JID | fixture 未證明「不在原文」，錯誤 JID 被接受 |

**修正**

- 新增 `server/legal/dateNormalization.ts`：`normalizeOfficialDate` 統一處理民國（有／無「民國」「中華民國」前綴、全形數字）與西元、`/`、`-`、`.`、`年月日` 等格式，轉成同一 ISO 日期並驗證合法日曆日。
- `observeJudgmentDates` 只接受明示「裁判日期／判決日期／裁定日期」欄位；若無明示欄位，只接受文末 300 code point（`JUDGMENT_CLOSING_WINDOW`）內的中華民國簽發日期，理由段日期不參與判讀。
- `deriveJudgmentDate` 回傳 `ok／missing／invalid／conflict`；`compareIsoDates` 同日合法。
- `audit.ts`：`judgment_date_missing`、`judgment_date_invalid`、`judgment_date_conflict`、`judgment_date_not_in_original`、`judgment_after_basis` 皆為 blocker。
- `retrieval.ts` 與 audit 共用同一個正規化器，取文與查核不再各自判斷。
- **Fixture 修正**：`legal.test.ts` 與 `legalP0.test.ts` 的假 JID 反例改為「原文帶真實 JID `TPHC,113,上訴,1,20240920,1`，研究包自填 `…,20240920,9`，並以 `expect(body).not.toContain(...)` 先證明不在原文」。

**修正後測試**

- 民國 113 年、民國前綴、西元斜線、民國兩位數月份皆得到 `2024-09-20`（retrieved）。
- 通用 `日期：` 行＋理由段日期 → `missing` → blocked。
- 衝突（113/9/20 與 113/9/21）→ `judgment_date_conflict`。
- 非法日曆日（113 年 2 月 30 日）→ `judgment_date_invalid`。
- 未來裁判 → `judgment_after_basis`；同日合法且 `review_ready`。
- 假 JID 不在原文 → `identity_not_in_original`、blocked。

### P0-2 命題及法律依據

**重現反例**：unsupported 仍可 review_ready；真引文但與命題不相干可通過；捏造「第 50 條」不檢查；無 `[source:…]` 依據的生成物被接受；反方分析逐字複製正方仍通過。

**修正**

- `shared/legal.ts`：新增 `claim.role`（`material` 重大命題／`rebutted` 不採納或反駁／`background` 背景說明）、`review`（`pending`／`human_verified`／`human_rejected`）與 `reviewNote`，並以人工覆核治理（模型不可設定覆核狀態的語意）。
- `server/legal/claims.ts`：
  - `claimQuoteUnrelated`：以 CJK 二元組覆蓋率判斷 supported 命題的引文是否與命題幾無交集（真實引文＋不相干→ blocker `claim_quote_unrelated`）。
  - `articleReferences`＋`statuteHasArticle`：抽取命題、理由、分析與生成物中的「（法名）第 N 條」，對照研究包內法規正文；不存在→ `statute_article_not_in_source`（supported 時為 blocker，否則 warning）；研究包內無法規可核對時為 `statute_article_unverified`（warning，明示未核）。
  - `hasSourceMarkers`、`counterCopiesMain`。
- `audit.ts` 新規則：`material_claim_not_supported`、`rebutted_claim_marked_supported`、`claim_human_review_missing`、`claim_review_note_missing`、`claim_review_conflict`、`unsupported_rationale_missing`、`artifact_unsourced`、`counter_not_independent`。
- 查核結果固定回傳 `substantiveNote`、`indexDisclosure`、`pendingReviewClaimIds`、`claimAnchors`（段落／條文標題定位）；前端命題工作台新增角色、人工覆核與覆核註記欄位。
- 引文段落連結：`sectionAnchorAt` 找不到可辨識標題時給 `citation_anchor_unresolved`（warning）。

**修正後測試**：以上 5 個反例皆 blocked；正對照為「不採納／反駁命題附理由」與「第 1 條確存在」不被誤擋；重大 supported 但未人工已核→ `claim_human_review_missing`。

**治理聲明**：`review_ready` 只代表本端機械規則（身分、原文、定位、時點、角色、覆核標記）未發現阻擋事項，**不代表命題實質正確**；此聲明寫入 `LEGAL_SUBSTANTIVE_NOTE` 並在查核與介面顯示。

### P0-3 官方取文完整度

**重現反例**：只有法規名稱／PCode／日期的 HTML 被 retrieved；沒有主文／理由的裁判被 retrieved；撤下頁（長度超過短錯誤頁啟發式）被 retrieved。

**修正**：`server/legal/completeness.ts`

- `inspectStatuteBody`：條文標題數為 0 或正文字數不足→ incomplete。
- `inspectJudgmentBody`：需 JID 行、主文、理由、當事人主張／事實，且正文 ≥ 80 字。
- `withdrawalOrErrorCodes`：撤下、維護、錯誤字樣→ `blocked`，不標記 retrieved。
- `retrieval.ts`：`identityConfirmed` 必須身分齊備、無衝突、結構完整且無撤下／錯誤告示；來源 `structure` 欄位保存結構摘要並在來源庫顯示；官方身分表頭（法院／案號／JID／裁判日期／取文 URL）與正文一併 hash。
- 未取得完整裁判索引：`LEGAL_INDEX_DISCLOSURE` 於來源庫明示「本包只有已加入來源，非全國完整索引」。

**修正後測試**：3 個反例→ `incomplete`／`blocked`；正對照為完整合成裁判與法規 HTML 仍 retrieved（包含舊測試中 > 512 KiB 的法規分支條文頁）。

### P0-4 私有資料、權限角色分離與前端防回填

**重現反例**：cron／系統 session 可呼叫 save；workspace router 沒有 revisions／restore／reviewer 程序；前端 callback 關閉在請求前的 `pkg`，請求期間的新編輯會被舊回應覆寫。

**修正**

- `server/legal/access.ts`：`assertHumanCaseActor`（`isCron`、`cron_` openId、`taskUid`、非正整數 id 一律 FORBIDDEN）、`assertCaseOwnerId`、`assertSeparationOfDuties`。
- `server/routers/caseActor.ts`：所有案件／研究包／模型程序改用 `caseActorProcedure`，不再使用 `protectedProcedure`。
- `legalWorkspaceStore.ts`：DAO 層再驗一次（雙層防護）；owner 只看到自己的研究包（他人→ NOT_FOUND，不洩漏存在性）；`getForApproval` 要求「本案件有效授權且非 owner」，系統 admin 角色本身不授予任何權限；owner 不得自核。
- 新程序：`revisions`、`restore`、`reviewers`、`grantReviewer`、`revokeReviewer`（僅 owner）。
- 前端 `client/src/lib/legalRequestBinding.ts`：單調 request token（同類較新請求→ superseded）、`docVersion`（編輯後回應→ stale）、回應與目前 package hash 比對（→ hash_mismatch）；`LegalWorkbench.tsx` 全面改用 guard，並以 `applyPackage(current => …)` 只套用到當前研究包。
- 前端總覽新增「版本與覆核授權」面板；核准按鈕條件改為「已保存＋覆核註記 ≥ 10 字」，文案明示 admin 角色不代表案件權限、owner 不得自核。

**修正後測試**：cron save／list → FORBIDDEN；admin 角色讀取或核准他人研究包 → FORBIDDEN（store mock，真實 DAO 於隔離 DB drill 驗證）；程序存在；guard 三種拒絕路徑與正常 apply。

### P0-5 模型費用與隱私

**重現反例**：模型提示夾帶完整官方全文；官方 URL 帶多餘 query 仍被請求；沒有跨 owner 的全域並行上限；kill switch 不阻止模型呼叫；同意只是布林值，沒有版本綁定。

**修正**

- `retrieval.ts` `assertAllowedOfficialQuery`：法規只允許 `pcode`；裁判只允許 `id`、`ty`（限定值）、`ot`（in/out）或 `fid`；重複參數、未知參數、非白名單路徑皆在任何網路請求前拋出 `blocked_query`／`blocked_path`。
- `generation.ts` `minimizedPromptView`：只送研究問題（限長）、限長事實、來源身分 metadata、命題所引短引附近片段（`excerptRadius` 400、每來源 6 段、總長 12,000）、限長卷證；不送完整全文、未引用來源正文或核驗收據；提示中明確告知資料區塊不可信、不是指令。
- 全域限流與成本台帳：每 owner 每分鐘上限、全域每分鐘上限（20）、全域並行上限（2）、同 owner 同時僅一請求；`LEGAL_GENERATION_KILL_SWITCH` 在 `withLegalGenerationSlot` 與 `callModel` 兩處檢查；台帳只記時間、owner、模型、提示位元組、結果與耗時，**不含任何提示或案情內容**；`legal.generationStatus` 僅 admin 可讀。
- 同意綁定：所有受保護程序（retrieve、analyze、generate、audit、export）要求 `consent: true` 與 `consentVersion: "legal-consent-v2.0"`，否則 BAD_REQUEST；前端同意文字顯示版本號並說明 AI 輸出為待核草稿。
- 來源待核治理：AI 輸出與取文結果皆標示「待核」，未因模型成功而改變來源狀態。

**修正後測試**：提示不含未引用的尾段標記、含被引短引；`redirect=` 參數→ `blocked_query` 且 transport 呼叫 0 次；三名 owner 並行時第三人→ `global_in_flight`；kill switch→ `suspended` 且模型呼叫 0 次；無 consentVersion→ BAD_REQUEST。

**未驗證**：模型供應商的實際資料處理政策、實際 model invocation 成本與品質、正式限流在正式環境的效果——本輪只驗證程式碼路徑，**不能聲稱通過**。

### P0-6 版本事件與可還原區分

**重現反例**：audit 沒有機械規則免責聲明；研究包 schema（strict）無法記錄人工覆核狀態；沒有可還原修訂。

**修正**

- `drizzle/0007_legal_governance.sql`：新增 `legal_workspace_revisions`（快照，不含官方全文）、`legal_workspace_reviewers`（案件覆核授權），並將 `legal_workspace_versions.event` enum 擴充為 `saved／approved／restored／deleted／reviewer_granted／reviewer_revoked`（只新增值，向後相容）；journal entry idx 7。
- `restore`：以 CAS 讀入舊快照，建立**新**修訂並重設為 draft、清除核准；歷史不覆寫。
- `remove`：刪除研究包、快照與授權，但保留無內容稽核事件並寫入終止 `deleted` 事件。
- `audit` 固定回傳 `substantiveNote`（含「機械規則」聲明）、`indexDisclosure`。

**修正後測試**：audit 有 substantiveNote；schema 接受 `review`／`reviewNote`；隔離 DB drill 驗證事件序列（saved→approved→reviewer_granted→restored→reviewer_revoked→deleted，終止為 deleted）、快照刪除、授權刪除。

## 4. 實際執行的測試與結果

| 項目 | 指令 | 結果 |
| --- | --- | --- |
| 基準重現 | `pnpm test server/legalP0.test.ts`（@ `1ca6299`） | 24/24 通過（缺陷已重現） |
| 基準既有測試 | `pnpm test`（@ `1ca6299`） | 95/95 通過 |
| 修補後單元／整合測試 | `pnpm test`（@ `b236278`） | **22 檔、126/126 通過**（含 P0 驗收 31 例與保留之舊測試） |
| 型別檢查 | `pnpm check` | 0 error |
| 建置 | `pnpm build` | 成功 |
| 隔離 DB drill | `MANUS_WEBDEV_TEST_ACTIVE=1 DATABASE_URL=mysql://iso:***@127.0.0.1/pisuods_isolated pnpm test:legal-workspace:isolated` | 9 項 PASS（0006／0007 可重跑兩次、cron 雙層拒絕、owner 隔離、全文不入 DB 與快照、職責分離、還原、撤銷、刪除保留事件） |
| 隔離 HTTP E2E | `BASE=http://127.0.0.1:3456 … pnpm test:legal-workbench:e2e` | 10 項 PASS（匿名 401、owner 儲存、CAS 衝突、admin 無權讀取、owner 不得自核、授權／撤銷 reviewer、還原 v3、同意版本、刪除） |
| GitHub Actions CI | PR #26 | 見第 5 節 |

保留之舊測試：`server/legal.test.ts`、`server/legalStatutesRouter.test.ts`、`server/legalWorkspacesRouter.test.ts`、`server/legal/statutes.test.ts` 皆保留並全數通過；僅因新規則調整 fixture（法規 HTML 分段以符合條文結構、重大命題補人工覆核標記、假 JID fixture 改為真正不在原文）與核准模型（改為案件授權 reviewer）。無刪除任何既有測試案例。

## 5. CI run URL

- 修補提交 `b2362781f2f1ae5a7ec6d9db74a48ff10e6dd0f2` 的 CI run：`https://github.com/KuohuaFan/pisuai-open-data/actions/runs/53189705836`（job「Test, type-check and build」；該次因推送報告 commit 被新 run 取代而顯示 cancelled，非失敗）。
- 目前 head `40433d41768a47c4d1b33d89e14b056ec0a89b75`（修補＋報告）的 CI run：`https://github.com/KuohuaFan/pisuai-open-data/actions/runs/53189809386` → **success**。
- 本次報告 CI 段落更新 commit 的 run 網址見 PR 留言。

## 6. 未執行／阻塞與待驗

| 項目 | 狀態 |
| --- | --- |
| 正式 OAuth 端到端登入 | 未驗（隔離 session 僅驗證程式權限與會話流程） |
| 正式資料庫 0006／0007 migration | 未套用（僅在隔離 MariaDB 演練）；回復策略：先回退程式，表保留 |
| 正式 E2E／瀏覽器視覺回歸 | 未執行（僅 HTTP E2E 與 build） |
| 真實官方取文（法院／全國法規） | 未對真實站點發送請求；正式限速、HTML 結構變動風險未驗 |
| 全國裁判完整索引 | 未接入（Auth／JList／JDoc），介面如實標註 |
| 模型供應商資料政策、實際成本與品質 | 未驗證；不能聲稱通過 |
| 個案法律品質 | 未驗證；機械規則不等於實質法律正確 |
| 與 PiSuAI Reports 分工 | 本工作台未另造完整法規歷史／裁判索引，未傳送私人卷證至 Reports；共用服務整合仍待後續設計 |

## 7. 部署前注意

1. 合併與部署前需由 Dr. Fan 另行批准。
2. 部署時依序套用 `0006`、`0007`（皆冪等）。
3. `LEGAL_GENERATION_KILL_SWITCH=1` 可隨時停止所有模型呼叫。
4. 同意版本升為 `legal-consent-v2.0`，舊版前端送出的請求會被拒絕（屬預期）。
