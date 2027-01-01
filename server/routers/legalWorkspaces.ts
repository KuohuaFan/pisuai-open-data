import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { legalPackageSchema, type LegalPackage } from "../../shared/legal";
import { router } from "../_core/trpc";
import {
  auditLegalPackage,
  hashLegalPackage,
  refreshSourcesForApproval,
} from "../legal/service";
import { assertSeparationOfDuties } from "../legal/access";
import { getLegalWorkspaceStore } from "../legalWorkspaceStore";
import { caseActorProcedure } from "./caseActor";

const idSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/);
const userIdSchema = z.number().int().positive();

export const legalWorkspacesRouter = router({
  availability: caseActorProcedure.query(() => getLegalWorkspaceStore().availability()),
  list: caseActorProcedure.query(({ ctx }) => getLegalWorkspaceStore().list(ctx.user.id)),
  get: caseActorProcedure
    .input(z.object({ id: idSchema }).strict())
    .query(({ ctx, input }) => getLegalWorkspaceStore().get(ctx.user.id, input.id)),
  save: caseActorProcedure
    .input(
      z
        .object({
          id: idSchema.optional(),
          expectedRevision: z.number().int().positive().optional(),
          package: legalPackageSchema,
        })
        .strict(),
    )
    .mutation(({ ctx, input }) => {
      if (input.id && input.expectedRevision === undefined)
        throw new TRPCError({ code: "BAD_REQUEST", message: "更新研究包必須提供預期修訂版本。" });
      return getLegalWorkspaceStore().save(ctx.user.id, {
        ...input,
        packageHash: hashLegalPackage(input.package),
      });
    }),

  /** Owner-only restorable snapshots (redacted; never official full text). */
  revisions: caseActorProcedure
    .input(z.object({ id: idSchema }).strict())
    .query(({ ctx, input }) => getLegalWorkspaceStore().revisions(ctx.user.id, input.id)),
  restore: caseActorProcedure
    .input(
      z
        .object({
          id: idSchema,
          fromRevision: z.number().int().positive(),
          expectedRevision: z.number().int().positive(),
        })
        .strict(),
    )
    .mutation(({ ctx, input }) =>
      getLegalWorkspaceStore().restore(ctx.user.id, input),
    ),

  /** Case-scoped reviewer grants; only the owner may grant or revoke. */
  reviewers: caseActorProcedure
    .input(z.object({ id: idSchema }).strict())
    .query(({ ctx, input }) => getLegalWorkspaceStore().reviewers(ctx.user.id, input.id)),
  grantReviewer: caseActorProcedure
    .input(
      z
        .object({
          id: idSchema,
          reviewerId: userIdSchema,
          expectedRevision: z.number().int().positive(),
        })
        .strict(),
    )
    .mutation(({ ctx, input }) => {
      assertSeparationOfDuties(ctx.user.id, input.reviewerId);
      return getLegalWorkspaceStore().grantReviewer(ctx.user.id, input);
    }),
  revokeReviewer: caseActorProcedure
    .input(z.object({ id: idSchema, reviewerId: userIdSchema }).strict())
    .mutation(({ ctx, input }) => getLegalWorkspaceStore().revokeReviewer(ctx.user.id, input)),

  approve: caseActorProcedure
    .input(
      z
        .object({
          id: idSchema,
          expectedRevision: z.number().int().positive(),
          packageHash: z.string().regex(/^[a-f0-9]{64}$/),
          note: z.string().trim().min(10).max(2000),
        })
        .strict(),
    )
    .mutation(async ({ ctx, input }) => {
      const store = getLegalWorkspaceStore();
      // Store-level check: active case grant and reviewer ≠ owner (P0-4).
      const { workspace, ownerId } = await store.getForApproval(ctx.user.id, input.id);
      if (workspace.revision !== input.expectedRevision || workspace.packageHash !== input.packageHash)
        throw new TRPCError({ code: "CONFLICT", message: "研究包版本已變更，請重新覆核。" });
      // No transaction is held during official network calls. Commit rechecks CAS.
      let refreshed: LegalPackage;
      try {
        refreshed = await refreshSourcesForApproval(workspace.package, ownerId);
      } catch {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "官方原文重取受阻或版本改變；請重新取文、保存並人工覆核，不能沿用舊核准。",
        });
      }
      const audit = auditLegalPackage(refreshed, ownerId);
      if (hashLegalPackage(refreshed) !== input.packageHash)
        throw new TRPCError({ code: "CONFLICT", message: "來源或正文已變更，原人工核准不得沿用。" });
      if (audit.status !== "review_ready")
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "來源、命題支持、人工覆核標記或版本尚未通過查核，不能人工核准交付。",
        });
      return store.approve({
        id: input.id,
        expectedRevision: input.expectedRevision,
        packageHash: input.packageHash,
        reviewerId: ctx.user.id,
        note: input.note,
      });
    }),
  remove: caseActorProcedure
    .input(z.object({ id: idSchema, expectedRevision: z.number().int().positive() }).strict())
    .mutation(({ ctx, input }) =>
      getLegalWorkspaceStore().remove(ctx.user.id, input.id, input.expectedRevision),
    ),
});
