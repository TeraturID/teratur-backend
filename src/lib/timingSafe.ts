/**
 * Perbandingan string constant-time (panjang byte boleh berbeda; hanya panjang
 * yang berpotensi terlihat, bukan posisi karakter yang berbeda).
 */
export const timingSafeEqualString = (a: string, b: string): boolean => {
  const encoder = new TextEncoder();
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const maxLength = Math.max(aBytes.length, bBytes.length);

  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLength; i += 1) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }

  return diff === 0;
};
