import { TRPCError } from "@trpc/server";

/**
 * Case work is restricted to authenticated human users (P0-4).
 *
 * Cron/system sessions are built by the platform with id -1, isCron=true and a
 * "cron_" openId prefix. They must never own, read, save or approve private
 * workspaces, and the audit owner check rejects non-positive owner ids as well.
 * Owner / case-authorised reviewer / system admin are separated: system admin
 * role alone does not grant access to case content or the right to approve.
 */
export type CaseActor = {
  id: number;
  openId?: string | null;
  isCron?: boolean;
  taskUid?: string;
};

export function isSystemCaseActor(user: Partial<CaseActor> | null | undefined): boolean {
  if (!user) return true;
  if (user.isCron) return true;
  if (typeof user.taskUid === "string" && user.taskUid.length > 0) return true;
  if (typeof user.openId === "string" && /^cron_/i.test(user.openId)) return true;
  return !Number.isSafeInteger(user.id) || (user.id ?? 0) <= 0;
}

export function assertHumanCaseActor(user: Partial<CaseActor> | null | undefined): number {
  if (!user || isSystemCaseActor(user))
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "私人法律研究包僅限登入的真人使用者；排程／系統帳號不得存取個案。",
    });
  return user.id as number;
}

/** Store-level guard so DAO calls cannot bypass the router middleware. */
export function assertCaseOwnerId(ownerId: number): void {
  if (!Number.isSafeInteger(ownerId) || ownerId <= 0)
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "研究包擁有人必須為有效的真人使用者識別。",
    });
}

export function assertSeparationOfDuties(ownerId: number, reviewerId: number): void {
  if (!Number.isSafeInteger(reviewerId) || reviewerId <= 0)
    throw new TRPCError({ code: "FORBIDDEN", message: "覆核者必須為有效的真人使用者。" });
  if (ownerId === reviewerId)
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "職責分離：研究包擁有人不得覆核核准自己的研究包；請由案件授權 reviewer 覆核。",
    });
}
