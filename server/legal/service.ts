import {
  legalPackageSchema,
  type LegalArtifact,
  type LegalAnalysis,
  type LegalAudit,
  type LegalPackage,
} from "@shared/legal";
import {
  auditLegalPackage,
  exportLegalMarkdown,
  hashLegalPackage,
  normalizedLegalPackage,
} from "./audit";
import {
  retrieveOfficialSource,
  sourceMetadataForComparison,
} from "./retrieval";
import { generateLegalAnalysis, generateLegalArtifact } from "./generation";
import { signSourceAttestation } from "./attestation";

export { auditLegalPackage, exportLegalMarkdown, hashLegalPackage, generateLegalAnalysis, generateLegalArtifact };
export type { LegalAudit, LegalAnalysis, LegalArtifact };

export async function refreshSourcesForApproval(
  pkg: LegalPackage,
  ownerId: number,
): Promise<LegalPackage> {
  const parsed = legalPackageSchema.parse(pkg);
  if (parsed.sources.length > 20) throw new Error("LEGAL_SOURCE_LIMIT");
  const refreshed: LegalPackage = {
    ...parsed,
    sources: parsed.sources.map(source => ({ ...source })),
  };
  for (let index = 0; index < parsed.sources.length; index += 1) {
    const original = parsed.sources[index];
    if (!original || (original.kind !== "statute" && original.kind !== "judgment")) {
      throw new Error("LEGAL_SOURCE_KIND_UNSUPPORTED");
    }
    const fetched = await retrieveOfficialSource({
      url: original.url,
      kind: original.kind,
      expectedIdentifier: original.identifier || original.caseNumber || undefined,
      id: original.id,
      actorId: ownerId,
    });
    const refreshedMetadata = {
      ...fetched,
      // privacy/note are local governance fields, not fields re-derived from
      // the official response. Preserve them in this RAM-only copy so the
      // signed metadata comparison remains meaningful after DB redaction.
      privacy: original.privacy,
      note: original.note,
    };
    if (
      fetched.textHash !== original.textHash ||
      sourceMetadataForComparison(refreshedMetadata) !== sourceMetadataForComparison(original)
    ) {
      throw new Error("LEGAL_SOURCE_CHANGED");
    }
    const ramSource = {
      ...refreshedMetadata,
      fullText: fetched.fullText,
    };
    refreshed.sources[index] = {
      ...ramSource,
      // The original saved package may have privacy/note governance fields that
      // are not present in the official response. Sign the exact RAM metadata,
      // never the redacted DB object and never overwrite the saved package.
      attestation: signSourceAttestation(ramSource, ownerId, fetched.fetchedAt),
    };
  }
  return legalPackageSchema.parse(refreshed);
}

export function hashWithoutOfficialFullText(pkg: LegalPackage): string {
  return hashLegalPackage(pkg);
}

export { normalizedLegalPackage };
