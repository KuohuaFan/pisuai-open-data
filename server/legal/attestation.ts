import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { LegalSource } from "@shared/legal";

const ATTESTATION_VERSION = "legal-attestation-v1";
export const ATTESTATION_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export type SourceAttestationPayload = {
  v: string;
  actorId: number;
  fetchedAt: string;
  textHash: string;
  metadataHash: string;
};

function secret(): string {
  return process.env.JWT_SECRET ?? "";
}

function base64Url(value: string | Uint8Array): string {
  return Buffer.from(value).toString("base64url");
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, stableValue(item)]),
    );
  }
  return value;
}

function canonical(value: unknown): string {
  return JSON.stringify(stableValue(value));
}

export function sourceAttestationMetadata(source: LegalSource): Record<string, unknown> {
  return {
    id: source.id,
    kind: source.kind,
    title: source.title,
    url: source.url,
    identifier: source.identifier,
    court: source.court,
    caseNumber: source.caseNumber,
    documentDate: source.documentDate,
    effectiveDate: source.effectiveDate,
    versionNote: source.versionNote,
    retrievalStatus: source.retrievalStatus,
    identityConfirmed: source.identityConfirmed,
  };
}

export function sourceBodyHash(source: LegalSource): string {
  return createHash("sha256")
    .update(source.fullText, "utf8")
    .digest("hex");
}

function metadataHash(source: LegalSource): string {
  return createHmac("sha256", secret() || "legal-missing-secret")
    .update(canonical(sourceAttestationMetadata(source)), "utf8")
    .digest("hex");
}

function signingInput(payload: SourceAttestationPayload): string {
  return `${base64Url(canonical(payload))}`;
}

function signature(payload: SourceAttestationPayload): string {
  if (!secret()) throw new Error("LEGAL_ATTESTATION_SECRET_MISSING");
  return base64Url(
    createHmac("sha256", secret())
      .update(signingInput(payload), "utf8")
      .digest(),
  );
}

export function signSourceAttestation(
  source: LegalSource,
  actorId: number,
  fetchedAt = source.fetchedAt,
): string {
  if (!Number.isSafeInteger(actorId) || actorId <= 0) {
    throw new Error("LEGAL_ATTESTATION_ACTOR_INVALID");
  }
  const payload: SourceAttestationPayload = {
    v: ATTESTATION_VERSION,
    actorId,
    fetchedAt,
    textHash: source.textHash,
    metadataHash: metadataHash(source),
  };
  return `${signingInput(payload)}.${signature(payload)}`;
}

export function decodeSourceAttestation(
  value: string,
): SourceAttestationPayload | null {
  const [encoded, provided] = value.split(".");
  if (!encoded || !provided) return null;
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as SourceAttestationPayload;
    if (
      payload.v !== ATTESTATION_VERSION ||
      !Number.isSafeInteger(payload.actorId) ||
      payload.actorId <= 0 ||
      typeof payload.fetchedAt !== "string" ||
      typeof payload.textHash !== "string" ||
      typeof payload.metadataHash !== "string"
    ) return null;
    return payload;
  } catch {
    return null;
  }
}

export type SourceAttestationVerification = {
  valid: boolean;
  reason:
    | "ok"
    | "missing"
    | "malformed"
    | "secret_missing"
    | "bad_signature"
    | "actor_mismatch"
    | "expired"
    | "future"
    | "modified";
  actorId?: number;
};

export function verifySourceAttestation(
  source: LegalSource,
  expectedActorId: number,
  now = Date.now(),
): SourceAttestationVerification {
  if (!source.attestation) return { valid: false, reason: "missing" };
  if (!secret()) return { valid: false, reason: "secret_missing" };
  const decoded = decodeSourceAttestation(source.attestation);
  if (!decoded) return { valid: false, reason: "malformed" };
  if (decoded.actorId !== expectedActorId) {
    return { valid: false, reason: "actor_mismatch", actorId: decoded.actorId };
  }
  const [encoded, provided] = source.attestation.split(".");
  if (!encoded || !provided) return { valid: false, reason: "malformed" };
  const expected = signature(decoded);
  const providedBytes = Buffer.from(provided, "base64url");
  const expectedBytes = Buffer.from(expected, "base64url");
  if (
    providedBytes.length !== expectedBytes.length ||
    !timingSafeEqual(providedBytes, expectedBytes)
  ) {
    return { valid: false, reason: "bad_signature", actorId: decoded.actorId };
  }
  const fetched = Date.parse(decoded.fetchedAt);
  if (!Number.isFinite(fetched)) return { valid: false, reason: "malformed" };
  if (fetched > now + 5 * 60 * 1000) {
    return { valid: false, reason: "future", actorId: decoded.actorId };
  }
  if (now - fetched > ATTESTATION_MAX_AGE_MS) {
    return { valid: false, reason: "expired", actorId: decoded.actorId };
  }
  if (decoded.textHash !== source.textHash || decoded.metadataHash !== metadataHash(source)) {
    return { valid: false, reason: "modified", actorId: decoded.actorId };
  }
  if (decoded.fetchedAt !== source.fetchedAt) {
    return { valid: false, reason: "modified", actorId: decoded.actorId };
  }
  return { valid: true, reason: "ok", actorId: decoded.actorId };
}

export function attestationActorId(source: LegalSource): number | null {
  return decodeSourceAttestation(source.attestation)?.actorId ?? null;
}
