import { logger } from './logger.js';
import { HttpError } from '../middleware/errorHandler.js';

const MAILJET_SEND_URL = 'https://api.mailjet.com/v3.1/send';

export interface MailerConfig {
  NODE_ENV?: string | undefined;
  MAILJET_API_KEY?: string | undefined;
  MAILJET_SECRET_KEY?: string | undefined;
  MAIL_FROM_EMAIL?: string | undefined;
  MAIL_FROM_NAME?: string | undefined;
  MAIL_REPLY_TO?: string | undefined;
  APP_URL?: string | undefined;
  CORS_ORIGINS?: string | undefined;
}

export interface SendEmailInput {
  toEmail: string;
  toName?: string;
  subject: string;
  text: string;
  html: string;
}

export const isMailerConfigured = (config: MailerConfig): boolean => {
  return Boolean(
    config.MAILJET_API_KEY &&
      config.MAILJET_SECRET_KEY &&
      config.MAIL_FROM_EMAIL
  );
};

const escapeHtml = (value: string): string => {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

const encodeBasicAuth = (user: string, pass: string): string => {
  const bytes = new TextEncoder().encode(`${user}:${pass}`);
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary);
};

const wrapHtmlTemplate = (title: string, bodyContent: string): string => {
  return `<!DOCTYPE html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)}</title>
</head>
<body style="margin: 0; padding: 24px 16px; font-family: Arial, Helvetica, sans-serif; line-height: 1.6; color: #1f2937; background-color: #ffffff;">
  <div style="max-width: 520px; margin: 0 auto;">
    ${bodyContent}
    <hr style="border: none; border-top: 1px solid #e5e7eb; margin: 24px 0 16px;" />
    <p style="font-size: 12px; color: #6b7280; margin: 0;">
      Email ini dikirim secara otomatis oleh sistem Teratur (teratur.co.id). Mohon tidak membalas langsung jika tidak diperlukan.
    </p>
  </div>
</body>
</html>`;
};

export const sendEmail = async (
  input: SendEmailInput,
  config: MailerConfig
): Promise<void> => {
  if (!isMailerConfigured(config)) {
    if (config.NODE_ENV === 'production') {
      logger.warn(
        'Mailjet belum dikonfigurasi (MAILJET_API_KEY, MAILJET_SECRET_KEY, MAIL_FROM_EMAIL)'
      );
    }
    return;
  }

  const credentials = encodeBasicAuth(
    config.MAILJET_API_KEY!,
    config.MAILJET_SECRET_KEY!
  );

  const replyToEmail = config.MAIL_REPLY_TO || 'halo@teratur.co.id';

  const response = await fetch(MAILJET_SEND_URL, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      Messages: [
        {
          From: {
            Email: config.MAIL_FROM_EMAIL,
            Name: config.MAIL_FROM_NAME || 'Teratur',
          },
          ReplyTo: {
            Email: replyToEmail,
            Name: config.MAIL_FROM_NAME || 'Tim Teratur',
          },
          To: [
            {
              Email: input.toEmail,
              ...(input.toName ? { Name: input.toName } : {}),
            },
          ],
          Subject: input.subject,
          TextPart: input.text,
          HTMLPart: input.html,
        },
      ],
    }),
    signal: AbortSignal.timeout(10_000),
  });

  const payload = (await response.json().catch(() => null)) as {
    Messages?: Array<{ Status?: string; Errors?: unknown }>;
  } | null;

  const messageStatus = payload?.Messages?.[0]?.Status;
  if (!response.ok || messageStatus === 'error') {
    logger.error(
      { status: response.status, payload, to: input.toEmail },
      'Gagal mengirim email melalui Mailjet'
    );
    throw new HttpError(
      502,
      'EMAIL_DELIVERY_FAILED',
      'Gagal mengirim email. Silakan coba lagi beberapa saat.'
    );
  }
};

export const sendOtpEmail = async (
  params: {
    toEmail: string;
    toName?: string;
    otpCode: string;
    expiresMinutes?: number;
  },
  config: MailerConfig
): Promise<void> => {
  const expiresMinutes = params.expiresMinutes ?? 10;
  const safeName = escapeHtml(params.toName || 'Pengguna');
  const safeOtp = escapeHtml(params.otpCode);
  const subject = 'Kode Verifikasi OTP Teratur';

  const html = wrapHtmlTemplate(
    subject,
    `
    <h2 style="margin: 0 0 12px; color: #111827;">Verifikasi Email Teratur</h2>
    <p style="margin: 0 0 12px;">Halo ${safeName},</p>
    <p style="margin: 0 0 12px;">Kami menerima permintaan verifikasi untuk akun Teratur Anda. Gunakan kode OTP berikut untuk melanjutkan proses masuk atau pendaftaran:</p>
    <div style="font-size: 28px; font-weight: bold; letter-spacing: 6px; padding: 14px 20px; background: #f3f4f6; border-radius: 8px; display: inline-block; margin: 8px 0 16px; color: #111827;">
      ${safeOtp}
    </div>
    <p style="margin: 0;">Kode ini berlaku selama <strong>${expiresMinutes} menit</strong>. Demi keamanan akun Anda, jangan bagikan kode ini kepada siapa pun termasuk pihak yang mengatasnamakan Teratur.</p>
    `
  );

  await sendEmail(
    {
      toEmail: params.toEmail,
      ...(params.toName ? { toName: params.toName } : {}),
      subject,
      text: `Halo ${params.toName || 'Pengguna'},\n\nKami menerima permintaan verifikasi untuk akun Teratur Anda.\nKode OTP verifikasi Anda adalah: ${params.otpCode}\nKode ini berlaku selama ${expiresMinutes} menit. Jangan bagikan kode ini kepada siapa pun.\n\nSalam,\nTim Teratur (teratur.co.id)`,
      html,
    },
    config
  );
};

export const sendPasswordResetEmail = async (
  params: {
    toEmail: string;
    toName?: string;
    resetToken: string;
    expiresMinutes?: number;
  },
  config: MailerConfig
): Promise<void> => {
  const expiresMinutes = params.expiresMinutes ?? 60;
  const baseUrl = (
    config.APP_URL ||
    config.CORS_ORIGINS?.split(',')[0]?.trim() ||
    'http://localhost:5173'
  ).replace(/\/$/, '');
  const resetUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(params.resetToken)}`;

  const safeName = escapeHtml(params.toName || 'Pengguna');
  const safeUrl = escapeHtml(resetUrl);
  const safeToken = escapeHtml(params.resetToken);
  const subject = 'Reset Password Akun Teratur';

  const html = wrapHtmlTemplate(
    subject,
    `
    <h2 style="margin: 0 0 12px; color: #111827;">Reset Password Teratur</h2>
    <p style="margin: 0 0 12px;">Halo ${safeName},</p>
    <p style="margin: 0 0 16px;">Kami menerima permintaan untuk mereset password akun Anda. Klik tombol di bawah ini untuk membuat password baru:</p>
    <p style="margin: 0 0 20px;">
      <a href="${safeUrl}" style="background: #111827; color: #ffffff; padding: 12px 20px; border-radius: 6px; text-decoration: none; display: inline-block; font-weight: bold;">
        Reset Password
      </a>
    </p>
    <p style="font-size: 13px; color: #4b5563; margin: 0 0 12px;">
      Jika tombol tidak berfungsi, salin tautan ini ke browser:<br/>
      <span style="word-break: break-all;">${safeUrl}</span>
    </p>
    <p style="font-size: 13px; color: #4b5563; margin: 0 0 12px;">
      Token reset: <code>${safeToken}</code>
    </p>
    <p style="margin: 0;">Tautan ini berlaku selama <strong>${expiresMinutes} menit</strong>. Abaikan email ini jika Anda tidak merasa melakukan permintaan reset password.</p>
    `
  );

  await sendEmail(
    {
      toEmail: params.toEmail,
      ...(params.toName ? { toName: params.toName } : {}),
      subject,
      text: `Halo ${params.toName || 'Pengguna'},\n\nKami menerima permintaan untuk mereset password akun Anda.\nSilakan buka tautan berikut untuk membuat password baru (berlaku ${expiresMinutes} menit):\n${resetUrl}\n\nAtau gunakan token reset: ${params.resetToken}\n\nJika Anda tidak merasa meminta reset password, abaikan email ini.\n\nSalam,\nTim Teratur (teratur.co.id)`,
      html,
    },
    config
  );
};

