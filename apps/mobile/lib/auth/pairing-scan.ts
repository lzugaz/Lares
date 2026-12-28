/** A scanned code is read only when it is a Lares pairing link; any other code is ignored. */
export function scannedPairingLink(data: string): string | null {
  const link = data.trim();
  return /^lares:\/\/pair\?/i.test(link) ? link : null;
}
