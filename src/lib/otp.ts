const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

const sha256Hex = async (input: string): Promise<string> => {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return toHex(new Uint8Array(digest));
};

export const generateOtpCode = (): string => {
  const range = 900_000;
  const maxUnbiased = Math.floor(0x1_0000_0000 / range) * range;
  const buf = new Uint32Array(1);
  let val: number;
  do {
    crypto.getRandomValues(buf);
    val = buf[0]!;
  } while (val >= maxUnbiased);
  return String(100_000 + (val % range));
};

export const hashOtpCode = async (
  email: string,
  code: string,
  pepper = 'default_otp_pepper_secret'
): Promise<string> => {
  return sha256Hex(`${pepper}:${email.toLowerCase()}:${code}`);
};

export const generateOpaqueToken = (): string => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return toHex(bytes);
};

export const hashToken = async (rawToken: string): Promise<string> => {
  return sha256Hex(rawToken);
};
