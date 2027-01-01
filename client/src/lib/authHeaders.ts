import { COOKIE_NAME } from "@shared/const";

/** Same cookie-first server policy; Bearer is a fallback when iframe cookies are blocked. */
export function previewAuthHeaders(
  storage?: Pick<Storage, "getItem">
): Record<string, string> {
  try {
    const session =
      storage ??
      (typeof window !== "undefined" ? window.sessionStorage : undefined);
    const raw = session?.getItem("manus-cookie");
    if (!raw) return {};
    const prefix = `${COOKIE_NAME}=`;
    const pair = raw.split(";").find(item => item.trim().startsWith(prefix));
    const token = pair?.trim().slice(prefix.length);
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}
