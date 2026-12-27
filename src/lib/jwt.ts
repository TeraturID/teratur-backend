import { SignJWT, jwtVerify } from 'jose';

export type AccessTokenPayload = {
  sub: string;
  org: string;
  role: 'owner' | 'admin' | 'staff';
  sid: string;
  typ: 'access';
};

export type OnboardingTokenPayload = {
  sub: string;
  reg: string;
  typ: 'onboarding';
};

const encodeSecret = (secret: string): Uint8Array => new TextEncoder().encode(secret);

export const generateAccessToken = async (
  payload: Omit<AccessTokenPayload, 'typ'>,
  secret: string
): Promise<string> => {
  return new SignJWT({ ...payload, typ: 'access' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(encodeSecret(secret));
};

export const verifyAccessToken = async (
  token: string,
  secret: string
): Promise<AccessTokenPayload | null> => {
  try {
    const { payload } = await jwtVerify(token, encodeSecret(secret), {
      algorithms: ['HS256'],
    });
    if (payload.typ !== 'access') return null;
    return payload as unknown as AccessTokenPayload;
  } catch {
    return null;
  }
};

export const generateOnboardingToken = async (
  userId: string,
  registrationId: string,
  secret: string
): Promise<string> => {
  return new SignJWT({ sub: userId, reg: registrationId, typ: 'onboarding' })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(encodeSecret(secret));
};

export const verifyOnboardingToken = async (
  token: string,
  secret: string
): Promise<OnboardingTokenPayload | null> => {
  try {
    const { payload } = await jwtVerify(token, encodeSecret(secret), {
      algorithms: ['HS256'],
    });
    if (payload.typ !== 'onboarding') return null;
    return payload as unknown as OnboardingTokenPayload;
  } catch {
    return null;
  }
};
