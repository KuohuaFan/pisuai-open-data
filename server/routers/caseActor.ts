import { protectedProcedure } from "../_core/trpc";
import { assertHumanCaseActor } from "../legal/access";

/** Every legal case/workspace/model procedure must use this instead of protectedProcedure. */
export const caseActorProcedure = protectedProcedure.use(({ ctx, next }) => {
  assertHumanCaseActor(ctx.user);
  return next();
});
