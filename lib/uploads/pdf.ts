import { proofKeyBelongsTo, readObject } from "./signer.ts";
import { formatMegabytes, MAX_PROOF_BYTES, verifyProof } from "./verify.ts";

// The quotation and brochure that go out with the HRDC grant email: a stored
// PDF, up to 10 MB, uploaded for this record (`prefix`). The bytes are read
// back, because the browser's file name and type prove nothing (§14).
export async function checkPdf(
  key: string,
  prefix: string,
  read: typeof readObject = readObject,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; message: string }> {
  const bytes = proofKeyBelongsTo(key, prefix) ? await read(key) : null;
  if (!bytes?.length)
    return { ok: false, message: "The file didn't upload. Try again." };
  const file = verifyProof(bytes);
  if (!file.ok && file.reason === "too_large")
    return {
      ok: false,
      message: `That file is ${formatMegabytes(file.bytes)}. The limit is ${formatMegabytes(MAX_PROOF_BYTES)}.`,
    };
  if (!file.ok || file.contentType !== "application/pdf")
    return { ok: false, message: "Upload a PDF file." };
  return { ok: true, bytes };
}
