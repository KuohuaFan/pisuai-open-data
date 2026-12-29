import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { legalPackageSchema, type LegalPackage } from "../../shared/legal";
import { protectedProcedure, adminProcedure, router } from "../_core/trpc";
import {
  auditLegalPackage,
  hashLegalPackage,
  refreshSourcesForApproval,
} from "../legal/service";
import { getLegalWorkspaceStore } from "../legalWorkspaceStore";

const idSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
export const legalWorkspacesRouter = router({
  availability: protectedProcedure.query(() =>
    getLegalWorkspaceStore().availability()
  ),
  list: protectedProcedure.query(({ ctx }) =>
    getLegalWorkspaceStore().list(ctx.user.id)
  ),
  get: protectedProcedure
    .input(z.object({ id: idSchema }).strict())
    .query(({ ctx, input }) =>
      getLegalWorkspaceStore().get(ctx.user.id, input.id)
    ),
  save: protectedProcedure
    .input(
      z
        .object({
          id: idSchema.optional(),
          expectedRevision: z.number().int().positive().optional(),
          package: legalPackageSchema,
        })
        .strict()
    )
    .mutation(({ ctx, input }) => {
      if (input.id && input.expectedRevision === undefined)
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "更新研究包必須提供預期修訂版本。",
        });
      return getLegalWorkspaceStore().save(ctx.user.id, {
        ...input,
        packageHash: hashLegalPackage(input.package),
      });
    }),
  approve: adminProcedure
    .input(
      z
        .object({
          id: idSchema,
          expectedRevision: z.number().int().positive(),
          packageHash: z.string().regex(/^[a-f0-9]{64}$/),
          note: z.string().trim().min(10).max(2000),
        })
        .strict()
    )
    .mutation(async ({ ctx, input }) => {
      const store = getLegalWorkspaceStore();
      const { workspace, ownerId } = await store.getForApproval(
        ctx.user.role,
        input.id
      );
      if (
        workspace.revision !== input.expectedRevision ||
        workspace.packageHash !== input.packageHash
      )
        throw new TRPCError({
          code: "CONFLICT",
          message: "研究包版本已變更，請重新覆核。",
        });
      // No transaction is held during official network calls. Commit below rechecks CAS.
      let refreshed: LegalPackage;
      try {
        refreshed = await refreshSourcesForApproval(workspace.package, ownerId);
      } catch {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "官方原文重取受阻或版本改變；請重新取文、保存並人工覆核，不能沿用舊核准。",
        });
      }
      const audit = auditLegalPackage(refreshed, ownerId);
      if (hashLegalPackage(refreshed) !== input.packageHash)
        throw new TRPCError({
          code: "CONFLICT",
          message: "來源或正文已變更，原人工核准不得沿用。",
        });
      if (audit.status !== "review_ready")
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "來源、命題支持或版本尚未通過查核，不能人工核准交付。",
        });
      return store.approve({
        ...input,
        reviewerId: ctx.user.id,
        reviewerRole: ctx.user.role,
      });
    }),
  remove: protectedProcedure
    .input(
      z
        .object({ id: idSchema, expectedRevision: z.number().int().positive() })
        .strict()
    )
    .mutation(({ ctx, input }) =>
      getLegalWorkspaceStore().remove(
        ctx.user.id,
        input.id,
        input.expectedRevision
      )
    ),
});
