/**
 * Shared date normalization used by both the official retriever and the audit.
 *
 * Rules (P0-1):
 *  - ROC dates with or without 中華民國/民國 prefix ("民國113年9月20日",
 *    "113年9月20日", "113.09.20", "113/9/20") normalize to Gregorian ISO.
 *  - Gregorian "2024-09-20", "2024/9/20", "2024.09.20", "2024年9月20日" and
 *    compact "20240920" are accepted.
 *  - Impossible calendar dates (2024-02-30, month 13) are rejected, not coerced.
 *  - The MOJ sentinel 99991231 ("施行日期未定") stays unknown.
 *  - Judgment dates come only from explicit 裁判/判決/宣判/裁定日期 fields or the
 *    closing 中華民國…日 line; other dates inside reasoning never feed the
 *    identity. Multiple distinct explicit values are a conflict, not "first wins".
 */

export type NormalizedDate =
  | { ok: true; iso: string; calendar: "roc" | "gregorian" }
  | { ok: false; reason: "empty" | "invalid" | "sentinel" | "unsupported" };

const FULLWIDTH = /[\uFF10-\uFF19\uFF0F\uFF0E\uFF0D\uFF1A]/g;

export function normalizeDigits(value: string): string {
  return value.normalize("NFKC").replace(FULLWIDTH, char =>
    String.fromCharCode(char.charCodeAt(0) - 0xfee0),
  );
}

function toIso(year: number, month: number, day: number): string | null {
  if (![year, month, day].every(Number.isInteger)) return null;
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > 31)
    return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const ROC_PATTERN =
  /^(?:(?:中華民國|民國)\s*)?(\d{2,3})\s*(?:年|[./-])\s*(\d{1,2})\s*(?:月|[./-])\s*(\d{1,2})\s*日?/;
const GREGORIAN_SEPARATED =
  /^(\d{4})\s*(?:年|-|\.|\/)\s*(\d{1,2})\s*(?:月|-|\.|\/)\s*(\d{1,2})\s*日?/;
const GREGORIAN_COMPACT = /^(\d{4})(\d{2})(\d{2})(?!\d)/;

/** Normalize one date token. The token may carry trailing text after the date. */
export function normalizeOfficialDate(raw: string): NormalizedDate {
  const value = normalizeDigits(String(raw ?? ""))
    .replace(/[\s\u3000]+/g, " ")
    .trim();
  if (!value) return { ok: false, reason: "empty" };
  if (/^99991231|^9999[-/.年]12[-/.月]31/.test(value))
    return { ok: false, reason: "sentinel" };

  const roc = value.match(ROC_PATTERN);
  if (roc) {
    const iso = toIso(Number(roc[1]) + 1911, Number(roc[2]), Number(roc[3]));
    return iso ? { ok: true, iso, calendar: "roc" } : { ok: false, reason: "invalid" };
  }
  const compact = value.match(GREGORIAN_COMPACT);
  if (compact) {
    const iso = toIso(Number(compact[1]), Number(compact[2]), Number(compact[3]));
    return iso ? { ok: true, iso, calendar: "gregorian" } : { ok: false, reason: "invalid" };
  }
  const separated = value.match(GREGORIAN_SEPARATED);
  if (separated) {
    const iso = toIso(Number(separated[1]), Number(separated[2]), Number(separated[3]));
    return iso ? { ok: true, iso, calendar: "gregorian" } : { ok: false, reason: "invalid" };
  }
  // A three-part date that parsed nowhere is either malformed (e.g. 113月9日) or
  // simply not a date at all. Report invalid only when it looks date-shaped.
  if (/^\d{2,4}\s*[年./-]/.test(value)) return { ok: false, reason: "invalid" };
  return { ok: false, reason: "unsupported" };
}

export type DateObservation = {
  origin: "explicit" | "closing";
  label: string;
  raw: string;
  value: NormalizedDate;
};

const EXPLICIT_LABELS = [
  "官方裁判日期",
  "裁判日期",
  "判決日期",
  "裁定日期",
  "宣判日期",
  "JudgmentDate",
];
const EXPLICIT_PATTERN = new RegExp(
  `(?:${EXPLICIT_LABELS.join("|")})\\s*[:：]\\s*([^\\n]{2,60})`,
  "gi",
);
const CLOSING_PATTERN = /中華民國\s*\d{2,3}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日/g;

/**
 * Collect the dates that may legitimately identify a judgment. Reasoning text is
 * never scanned for "any date"; only explicit labelled fields and the closing
 * 中華民國…日 line (the signing date) are considered.
 */
export const JUDGMENT_CLOSING_WINDOW = 300;

export function observeJudgmentDates(text: string): DateObservation[] {
  const observations: DateObservation[] = [];
  for (const match of Array.from(text.matchAll(EXPLICIT_PATTERN))) {
    const raw = (match[1] ?? "").trim();
    if (!raw) continue;
    observations.push({
      origin: "explicit",
      label: match[0].split(/[:：]/)[0]?.trim() ?? "裁判日期",
      raw,
      value: normalizeOfficialDate(raw),
    });
  }
  if (observations.length === 0) {
    // The signing date only counts inside the closing block (last 300 code points);
    // a date quoted in reasoning near the header must not become the judgment date.
    const points = Array.from(text);
    const closingTail = points.length > JUDGMENT_CLOSING_WINDOW ? points.slice(-JUDGMENT_CLOSING_WINDOW).join("") : text;
    const closings = Array.from(closingTail.matchAll(CLOSING_PATTERN));
    const last = closings.at(-1);
    if (last) {
      observations.push({
        origin: "closing",
        label: "中華民國簽發日期",
        raw: last[0],
        value: normalizeOfficialDate(last[0]),
      });
    }
  }
  return observations;
}

export type DerivedJudgmentDate =
  | { status: "ok"; iso: string; origin: DateObservation["origin"] }
  | { status: "missing" }
  | { status: "invalid"; raw: string }
  | { status: "conflict"; values: string[] };

export function deriveJudgmentDate(text: string): DerivedJudgmentDate {
  const observations = observeJudgmentDates(text);
  if (observations.length === 0) return { status: "missing" };
  const invalid = observations.find(item => !item.value.ok);
  if (invalid)
    return {
      status: "invalid",
      raw: invalid.raw.slice(0, 40),
    };
  const values = Array.from(
    new Set(
      observations.map(item => (item.value.ok ? item.value.iso : "")).filter(Boolean),
    ),
  );
  if (values.length > 1) return { status: "conflict", values };
  return { status: "ok", iso: values[0], origin: observations[0].origin };
}

/** Compare two ISO calendar dates (YYYY-MM-DD). Same day is allowed. */
export function compareIsoDates(a: string, b: string): number {
  return a === b ? 0 : a < b ? -1 : 1;
}
