import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { LEGAL_CONSENT_VERSION, legalPackageSchema } from "@shared/legal";
import { adminProcedure, publicProcedure, router } from "../_core/trpc";
import {
  auditLegalPackage,
  exportLegalMarkdown,
  generateLegalAnalysis,
  generateLegalArtifact,
  hashLegalPackage,
} from "../legal/service";
import { LegalRetrievalError, retrieveOfficialSource } from "../legal/retrieval";
import {
  LegalGenerationError,
  legalGenerationStatus,
  withLegalGenerationSlot,
} from "../legal/generation";
import { searchOfficialStatutes, OfficialStatuteSearchError } from "../legal/statutes";
import { caseActorProcedure } from "./caseActor";

/**
 * Consent must match the current notice version, so an old checkbox state or a
 * replayed payload cannot silently authorise a new data-flow notice (P0-5).
 */
const consentSchema = z
  .object({
    consent: z.literal(true),
    consentVersion: z.literal(LEGAL_CONSENT_VERSION),
  })
  .strict();

const retrieveInputSchema = z
  .object({
    url: z.string().max(2048),
    kind: z.enum(["statute", "judgment"]),
    expectedIdentifier: z.string().max(300).optional(),
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).optional(),
  })
  .strict();

const analyzeInputSchema = consentSchema.extend({
  package: legalPackageSchema,
  side: z.enum(["main", "counter"]),
});

const generateInputSchema = consentSchema.extend({
  package: legalPackageSchema,
  kind: z.enum(["research-report", "pleading", "case-analysis"]),
});

const packageInputSchema = consentSchema.extend({ package: legalPackageSchema });

function safeRetrievalError(error: unknown): never {
  if (error instanceof LegalRetrievalError) {
    const code =
      error.code === "invalid_url" ||
      error.code === "blocked_host" ||
      error.code === "blocked_path" ||
      error.code === "blocked_query" ||
      error.code === "redirect_blocked"
        ? "BAD_REQUEST"
        : error.code === "timeout"
          ? "TIMEOUT"
          : "PRECONDITION_FAILED";
    throw new TRPCError({
      code,
      message:
        error.code === "blocked_query"
          ? "官方取文網址含不必要或非官方查詢參數，已拒絕；僅允許識別單一法規／裁判的官方參數。"
          : "官方來源目前無法完成受限取文，請保留待核狀態或人工導入。",
    });
  }
  throw new TRPCError({
    code: "PRECONDITION_FAILED",
    message: "官方來源目前無法完成受限取文，請保留待核狀態或人工導入。",
  });
}

function safeGenerationError(error: unknown): never {
  if (error instanceof LegalGenerationError) {
    const code =
      error.code === "rate_limited" ||
      error.code === "in_flight" ||
      error.code === "global_rate_limited" ||
      error.code === "global_in_flight" ||
      error.code === "suspended"
        ? "TOO_MANY_REQUESTS"
        : error.code === "timeout"
          ? "TIMEOUT"
          : error.code === "not_configured" ||
              error.code === "model_unavailable" ||
              error.code === "catalog_failed"
            ? "PRECONDITION_FAILED"
            : "INTERNAL_SERVER_ERROR";
    throw new TRPCError({
      code,
      message:
        error.code === "suspended"
          ? "法律 AI 生成已由全域停止控制暫停。"
          : error.code.startsWith("global")
            ? "法律 AI 生成已達全域限流，請稍後再試；未產生交付。"
            : "法律受限草稿服務目前無法完成；未產生或保存正式法律交付。",
    });
  }
  throw new TRPCError({
    code: "INTERNAL_SERVER_ERROR",
    message: "法律受限草稿服務目前無法完成；未產生或保存正式法律交付。",
  });
}

const officialPortals = [
  {
    title: "全國法規資料庫",
    url: "https://law.moj.gov.tw/",
    description: "官方法規搜尋入口；本端不把入口搜尋結果當成已核實法規正文。",
  },
  {
    title: "司法院裁判書查詢",
    url: "https://judgment.judicial.gov.tw/FJUD/default.aspx",
    description: "官方裁判搜尋入口；候選裁判仍須個別取文、核對法院案號日期與 JID；本端未建立完整裁判索引。",
  },
  {
    title: "司法院裁判書資料服務",
    url: "https://cons.judicial.gov.tw/",
    description: "官方裁判資料服務入口；不代表本端已取得特定裁判全文。",
  },
] as const;

export const legalRouter = router({
  searchStatutes: caseActorProcedure
    .input(
      z
        .object({
          q: z.string().trim().min(1).max(120),
          kind: z.enum(["law", "order"]),
          limit: z.number().int().min(1).max(20).optional(),
        })
        .strict(),
    )
    .mutation(async ({ input }) => {
      try {
        return await searchOfficialStatutes(input);
      } catch (error) {
        throw new TRPCError({
          code:
            error instanceof OfficialStatuteSearchError && error.code === "timeout"
              ? "TIMEOUT"
              : "PRECONDITION_FAILED",
          message: "官方法規候選資料目前受阻；未把失敗當成零筆，請到全國法規資料庫人工查詢。",
        });
      }
    }),

  officialPortals: publicProcedure
    .input(z.object({ q: z.string().max(200).optional() }).strict().optional())
    .query(({ input }) => {
      const q = input?.q?.trim().toLocaleLowerCase();
      if (!q) return officialPortals;
      return officialPortals.filter(portal =>
        `${portal.title} ${portal.description}`.toLocaleLowerCase().includes(q),
      );
    }),

  retrieve: caseActorProcedure.input(retrieveInputSchema).mutation(async ({ ctx, input }) => {
    try {
      return await retrieveOfficialSource({ ...input, actorId: ctx.user.id });
    } catch (error) {
      return safeRetrievalError(error);
    }
  }),

  audit: caseActorProcedure.input(packageInputSchema).mutation(({ ctx, input }) => {
    try {
      return auditLegalPackage(input.package, ctx.user.id);
    } catch {
      throw new TRPCError({ code: "BAD_REQUEST", message: "研究包查核輸入無法驗證。" });
    }
  }),

  analyze: caseActorProcedure.input(analyzeInputSchema).mutation(async ({ ctx, input }) => {
    const packageHash = hashLegalPackage(input.package);
    try {
      const result = await withLegalGenerationSlot(ctx.user.id, () =>
        generateLegalAnalysis(input.package, input.side),
      );
      return { result, packageHash, consentVersion: LEGAL_CONSENT_VERSION };
    } catch (error) {
      return safeGenerationError(error);
    }
  }),

  generate: caseActorProcedure.input(generateInputSchema).mutation(async ({ ctx, input }) => {
    const packageHash = hashLegalPackage(input.package);
    try {
      const result = await withLegalGenerationSlot(ctx.user.id, () =>
        generateLegalArtifact(input.package, input.kind),
      );
      return { result, packageHash, consentVersion: LEGAL_CONSENT_VERSION };
    } catch (error) {
      return safeGenerationError(error);
    }
  }),

  export: caseActorProcedure.input(packageInputSchema).mutation(({ ctx, input }) => {
    try {
      const pkg = input.package;
      const audit = auditLegalPackage(pkg, ctx.user.id);
      return {
        filename: `${
          pkg.title
            .replace(/[^A-Za-z0-9_-]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 80) || "legal-research"
        }.md`,
        markdown: exportLegalMarkdown(pkg, audit),
        packageHash: hashLegalPackage(pkg),
      };
    } catch {
      throw new TRPCError({ code: "BAD_REQUEST", message: "研究包匯出輸入無法驗證。" });
    }
  }),

  /** System-admin ops view of the cost ledger: aggregate counts, no case content. */
  generationStatus: adminProcedure.query(() => legalGenerationStatus()),
});
