import type { MiddlewareHandler } from 'hono';
import type { AppEnv } from '../types/hono.js';

/**
 * User-agent crawler AI / scraper / bot pencari yang tidak punya alasan
 * memanggil API aplikasi. Pencocokan substring case-insensitive.
 */
export const DEFAULT_BLOCKED_BOT_PATTERNS: readonly string[] = [
  // AI / LLM crawler & data harvester
  'gptbot',
  'chatgpt-user',
  'oai-searchbot',
  'claudebot',
  'claude-web',
  'anthropic-ai',
  'ccbot',
  'google-extended',
  'perplexitybot',
  'perplexity-user',
  'bytespider',
  'amazonbot',
  'applebot',
  'meta-externalagent',
  'meta-externalfetcher',
  'facebookbot',
  'cohere-ai',
  'diffbot',
  'omgilibot',
  'omgili',
  'imagesiftbot',
  'youbot',
  'timpibot',
  'ai2bot',
  'img2dataset',
  'webzio-extended',
  'icc-crawler',
  // Search engine / SEO crawler (API tidak untuk diindeks)
  'googlebot',
  'bingbot',
  'duckduckbot',
  'yandexbot',
  'baiduspider',
  'yahoo! slurp',
  'sogou',
  'ahrefsbot',
  'semrushbot',
  'mj12bot',
  'dotbot',
  'dataforseo',
  'blexbot',
  'serpstatbot',
  'petalbot',
  // Framework scraping / otomasi generik
  'scrapy',
  'python-requests',
  'python-urllib',
  'aiohttp',
  'libwww-perl',
  'headlesschrome',
  'phantomjs',
];

const EXEMPT_PATHS = new Set(['/health', '/healthz', '/robots.txt']);

export const parseExtraBotPatterns = (raw?: string): string[] =>
  (raw ?? '')
    .split(',')
    .map((pattern) => pattern.trim().toLowerCase())
    .filter(Boolean);

export const isBlockedBotUserAgent = (
  userAgent: string | undefined,
  extraPatterns?: string
): boolean => {
  if (!userAgent) return false;

  const normalized = userAgent.toLowerCase();
  if (DEFAULT_BLOCKED_BOT_PATTERNS.some((pattern) => normalized.includes(pattern))) {
    return true;
  }

  return parseExtraBotPatterns(extraPatterns).some((pattern) => normalized.includes(pattern));
};

/**
 * Menolak crawler/scraper sebelum request menyentuh rate limiter maupun D1.
 * Health check dan robots.txt dikecualikan agar monitoring tetap berjalan.
 */
export const botGuard: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (EXEMPT_PATHS.has(c.req.path)) {
    await next();
    return;
  }

  if (isBlockedBotUserAgent(c.req.header('user-agent'), c.env.BLOCKED_BOT_UA)) {
    c.header('Cache-Control', 'no-store');
    return c.json(
      {
        error: {
          code: 'FORBIDDEN_BOT',
          message: 'Akses ditolak',
        },
        requestId: c.get('requestId') ?? 'unknown',
      },
      403
    );
  }

  await next();
};
