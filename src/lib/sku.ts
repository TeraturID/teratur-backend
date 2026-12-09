export const generateProductSku = (name: string): string => {
  const cleanName = name.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  const initials = cleanName.substring(0, 5) || 'PROD';
  const buf = new Uint8Array(1);
  crypto.getRandomValues(buf);
  const randomNum = String(10 + (buf[0]! % 89));
  return `p-${initials}${randomNum}`;
};
