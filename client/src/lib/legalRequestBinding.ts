import { canonicalLegalPackageJson, type LegalPackage } from "@shared/legal";

/**
 * Guards async legal-workbench responses against stale back-fill (P0-4).
 *
 * Every in-flight request takes a ticket bound to (kind, monotonic request id,
 * document version). A response may only be applied when
 *  1. it is still the latest request of its kind (no newer request superseded),
 *  2. the document version has not changed since the request started, and
 *  3. for server responses that echo a package hash, that hash equals the hash
 *     of the package that is actually current in the editor.
 * Otherwise the response is discarded with an explicit notice; the newer
 * research package is never overwritten by an older answer.
 */

export type RequestTicket = {
  kind: string;
  token: number;
  docVersion: number;
};

export type ApplyDecision = "apply" | "superseded" | "stale" | "hash_mismatch";

export type RequestGuard = ReturnType<typeof createRequestGuard>;

export function createRequestGuard() {
  let counter = 0;
  const latest = new Map<string, number>();
  return {
    begin(kind: string, docVersion: number): RequestTicket {
      counter += 1;
      latest.set(kind, counter);
      return { kind, token: counter, docVersion };
    },
    settle(
      ticket: RequestTicket,
      current: { docVersion: number; responsePackageHash?: string; currentPackageHash?: string },
    ): ApplyDecision {
      if (latest.get(ticket.kind) !== ticket.token) return "superseded";
      if (current.docVersion !== ticket.docVersion) return "stale";
      if (
        ticket.docVersion >= 0 &&
        current.responsePackageHash !== undefined &&
        current.currentPackageHash !== undefined &&
        current.responsePackageHash !== current.currentPackageHash
      )
        return "hash_mismatch";
      return "apply";
    },
    isLatest(ticket: RequestTicket): boolean {
      return latest.get(ticket.kind) === ticket.token;
    },
  };
}

export function decisionMessage(decision: Exclude<ApplyDecision, "apply">): string {
  return {
    superseded: "已有較新的請求，此較舊回應已捨棄，未回填研究包。",
    stale: "回應期間研究包已被編輯，舊回應已捨棄，未覆寫較新內容。",
    hash_mismatch: "回應 hash 與目前研究包不符（來源或內容已變更），未回填；請重新操作。",
  }[decision];
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const digest = await subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest))
      .map(byte => byte.toString(16).padStart(2, "0"))
      .join("");
  }
  throw new Error("此環境無法計算研究包 hash；已停用雲端回填以策安全。");
}

/** Same canonical form and SHA-256 as server audit hashLegalPackage(). */
export async function hashLegalPackageBrowser(pkg: LegalPackage): Promise<string> {
  return sha256Hex(canonicalLegalPackageJson(pkg));
}
