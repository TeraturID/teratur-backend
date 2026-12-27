import { aiRepo } from "./ai.repo.js";
import { billingService } from "../billing/billing.service.js";
import { HttpError } from "../../middleware/errorHandler.js";
import type { RequestContext } from "../../types/hono.js";
import { db } from "../../db/client.js";
import { eq, and, isNull } from "drizzle-orm";
import { aiConversations, aiMessages } from "../../db/schema/ai.js";
import { getWitaDateString, getWitaDateNDaysAgo, getWitaYesterdayString, witaDayRangeToUtc } from "../../lib/time.js";
import {
  aiServiceChatResponseSchema,
  aiServiceHelpResponseSchema,
  type AiDraftPayload,
  type AiMetaPayload,
  type AiServiceChatResponse,
  type AiServiceHelpResponse,
  type AiSourceRefPayload,
} from "./ai.schemas.js";
import {
  buildLocalAnalysis,
  detectLocalIntent,
  searchLocalGuides,
  type LocalIntent,
} from "./ai.fallback.js";

// ---------------------------------------------------------------------------
// Tipe & konstanta
// ---------------------------------------------------------------------------

/** Batas waktu panggilan ke layanan FastAPI teratur-ai. */
const AI_TIMEOUT_MS = 60_000;
const GROWTH_PLANS = new Set(['growth', 'pro', 'business']);

export interface AiServiceConfig {
  url?: string | undefined;
  apiKey?: string | undefined;
}

export interface AiAttachmentInput {
  type?: 'image' | undefined;
  mimeType?: string | undefined;
  dataBase64: string;
  fileName?: string | undefined;
}

export interface AiChatBody {
  conversationId?: string | undefined;
  message: string;
  clientMessageId?: string | undefined;
  attachments?: AiAttachmentInput[] | undefined;
  history?: Array<{ role: 'user' | 'assistant'; text: string }> | undefined;
  mode?: 'auto' | 'chat' | 'record' | 'help' | undefined;
}

export interface AiHelpBody {
  question: string;
}

export interface AiCapabilities {
  canSave: string[];
  reasons: Record<string, string>;
}

type AiIntent = 'record' | 'analysis' | 'help' | 'greeting' | 'clarify';

interface ChatResultData {
  reply: string;
  intent: AiIntent;
  module: string | null;
  drafts: AiDraftPayload[];
  sources: AiSourceRefPayload[];
  suggestions: string[];
  meta: AiMetaPayload;
}

type AiMode = 'auto' | 'chat' | 'record' | 'help';

const EMPTY_CATALOG = {
  ingredients: [] as unknown[],
  suppliers: [] as unknown[],
  warehouses: [] as unknown[],
  products: [] as unknown[],
  staff: [] as unknown[],
  outlets: [] as unknown[],
};

// ---------------------------------------------------------------------------
// Kapabilitas simpan sesuai hak akses route backend (owner/admin/staff + paket)
// ---------------------------------------------------------------------------

export function resolveCapabilities(
  ctx: Pick<RequestContext, 'orgRole' | 'staffRole' | 'planCode' | 'activeOutletId'>
): AiCapabilities {
  const isOwnerAdmin = ctx.orgRole === 'owner' || ctx.orgRole === 'admin';
  const staffRole = ctx.orgRole === 'staff' ? ctx.staffRole : null;
  // Samakan dengan perilaku authorizeStaff() saat ini: allowedStaffRoles dicocokkan
  // langsung dengan nilai ctx.staffRole (tanpa alias), sehingga kapabilitas draf
  // tidak pernah menawarkan modul yang akan ditolak backend saat disimpan.
  const staffRoleValue: string | null = staffRole ? String(staffRole) : null;
  const isStaffIn = (allowed: string[]) => staffRoleValue !== null && allowed.includes(staffRoleValue);
  const hasOutlet = Boolean(ctx.activeOutletId);
  const isGrowth = GROWTH_PLANS.has(ctx.planCode);
  const canSave: string[] = [];
  const reasons: Record<string, string> = {};

  const allow = (module: string) => {
    if (!canSave.includes(module)) canSave.push(module);
  };
  const deny = (module: string, reason: string) => {
    reasons[module] = reason;
  };

  // expenses: POST /expenses -> requireOutlet + authorizeStaff(['manager'])
  if (!hasOutlet) {
    deny('expenses', 'Pilih outlet aktif terlebih dahulu.');
  } else if (!(isOwnerAdmin || isStaffIn(['manager']))) {
    deny('expenses', 'Hanya Owner, Admin, atau Store Manager yang dapat mencatat pengeluaran.');
  } else {
    allow('expenses');
  }

  // products, ingredients, staff, payroll: authorize('owner', 'admin')
  for (const module of ['products', 'ingredients', 'staff', 'payroll']) {
    if (isOwnerAdmin) allow(module);
    else deny(module, 'Hanya Owner atau Admin yang dapat melakukan aksi ini.');
  }

  // suppliers: requirePlan('growth') + authorize('owner', 'admin')
  if (!isOwnerAdmin) {
    deny('suppliers', 'Hanya Owner atau Admin yang dapat menambah pemasok.');
  } else if (!isGrowth) {
    deny('suppliers', 'Fitur pemasok membutuhkan paket minimal growth.');
  } else {
    allow('suppliers');
  }

  // warehouses: POST /outlets/:outletId/warehouses -> authorize('owner', 'admin')
  if (!isOwnerAdmin) {
    deny('warehouses', 'Hanya Owner atau Admin yang dapat menambah gudang.');
  } else if (!hasOutlet) {
    deny('warehouses', 'Pilih outlet aktif terlebih dahulu.');
  } else {
    allow('warehouses');
  }

  // stock_adjustment: POST /inventory/adjustments -> requireOutlet + authorizeStaff(['manager'])
  if (!hasOutlet) {
    deny('stock_adjustment', 'Pilih outlet aktif terlebih dahulu.');
  } else if (!(isOwnerAdmin || isStaffIn(['manager']))) {
    deny('stock_adjustment', 'Hanya Owner, Admin, atau Store Manager yang dapat menyesuaikan stok.');
  } else {
    allow('stock_adjustment');
  }

  // waste: requirePlan('growth') + requireOutlet + authorize('owner', 'admin', 'staff')
  if (!isGrowth) {
    deny('waste', 'Fitur catat waste membutuhkan paket minimal growth.');
  } else if (!hasOutlet) {
    deny('waste', 'Pilih outlet aktif terlebih dahulu.');
  } else {
    allow('waste');
  }

  // opname: requirePlan('growth') + requireOutlet + authorizeStaff(['manager', 'barista', 'kitchen'])
  if (!isGrowth) {
    deny('opname', 'Fitur stok opname membutuhkan paket minimal growth.');
  } else if (!hasOutlet) {
    deny('opname', 'Pilih outlet aktif terlebih dahulu.');
  } else if (!(isOwnerAdmin || isStaffIn(['manager', 'barista', 'kitchen']))) {
    deny('opname', 'Hanya Owner, Admin, Store Manager, Barista, atau Kitchen yang dapat membuat stok opname.');
  } else {
    allow('opname');
  }

  // transfer: requirePlan('growth') + requireIdempotencyKey + authorizeStaff(['manager'])
  if (!isGrowth) {
    deny('transfer', 'Fitur transfer stok membutuhkan paket minimal growth.');
  } else if (!hasOutlet) {
    deny('transfer', 'Pilih outlet aktif terlebih dahulu.');
  } else if (!(isOwnerAdmin || isStaffIn(['manager']))) {
    deny('transfer', 'Hanya Owner, Admin, atau Store Manager yang dapat membuat transfer stok.');
  } else {
    allow('transfer');
  }

  // shift_open & shift_close: requireOutlet + authorizeStaff(['manager', 'cashier'])
  for (const module of ['shift_open', 'shift_close']) {
    if (!hasOutlet) {
      deny(module, 'Pilih outlet aktif terlebih dahulu.');
    } else if (!(isOwnerAdmin || isStaffIn(['manager', 'cashier']))) {
      deny(module, 'Hanya Owner, Admin, Store Manager, atau Kasir yang dapat mengelola shift.');
    } else {
      allow(module);
    }
  }

  return { canSave, reasons };
}

function filterDraftsByCapabilities(
  drafts: AiDraftPayload[],
  capabilities: AiCapabilities
): { drafts: AiDraftPayload[]; note: string } {
  const allowed = new Set(capabilities.canSave);
  const kept: AiDraftPayload[] = [];
  const notes: string[] = [];
  for (const draft of drafts) {
    if (allowed.has(draft.module)) {
      kept.push(draft);
      continue;
    }
    const label = draft.moduleLabel || draft.module;
    const reason = capabilities.reasons[draft.module];
    notes.push(
      `Peran Anda belum memiliki akses untuk menyimpan draf ${label}.${reason ? ` Alasan: ${reason}` : ''} Minta Owner/Admin melakukannya atau gunakan akun dengan hak akses yang sesuai.`
    );
  }
  return { drafts: kept, note: notes.join(' ') };
}

// ---------------------------------------------------------------------------
// Helper panggilan layanan FastAPI (teratur-ai)
// ---------------------------------------------------------------------------

const normalizeBaseUrl = (url?: string): string => (url ?? '').trim().replace(/\/+$/, '');

async function callAiServiceJson(
  config: AiServiceConfig | undefined,
  path: string,
  payload: unknown,
  requestId: string
): Promise<unknown | null> {
  const baseUrl = normalizeBaseUrl(config?.url);
  if (!baseUrl) return null;

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), AI_TIMEOUT_MS) : null;
  try {
    const apiKey = (config?.apiKey ?? '').trim();
    const response = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
        'X-Request-Id': requestId,
      },
      body: JSON.stringify(payload),
      ...(controller ? { signal: controller.signal } : {}),
    });

    if (!response.ok) {
      let detail = '';
      try {
        detail = (await response.text()).slice(0, 300);
      } catch {
        detail = '';
      }
      console.warn(
        JSON.stringify({
          level: 'warn',
          message: 'Layanan AI mengembalikan status non-OK',
          path,
          status: response.status,
          requestId,
          detail,
        })
      );
      return null;
    }

    return (await response.json()) as unknown;
  } catch (err) {
    console.warn(
      JSON.stringify({
        level: 'warn',
        message: 'Layanan AI tidak dapat dihubungi',
        path,
        requestId,
        error: err instanceof Error ? err.message : String(err),
      })
    );
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const DATA_URL_RE = /^data:(image\/[a-z0-9.+-]+);base64,([\s\S]+)$/i;
const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

function normalizeAttachments(
  attachments?: AiAttachmentInput[]
): Array<{ type: 'image'; mimeType: string; dataBase64: string; fileName?: string }> {
  const out: Array<{ type: 'image'; mimeType: string; dataBase64: string; fileName?: string }> = [];
  for (const att of attachments ?? []) {
    if (!att || typeof att.dataBase64 !== 'string') continue;
    let raw = att.dataBase64.trim();
    let mime = (att.mimeType ?? 'image/jpeg').trim().toLowerCase();
    const match = DATA_URL_RE.exec(raw);
    if (match) {
      mime = (match[1] ?? mime).toLowerCase();
      raw = match[2] ?? '';
    }
    raw = raw.replace(/\s+/g, '');
    if (mime === 'image/jpg') mime = 'image/jpeg';
    if (!ALLOWED_IMAGE_MIMES.has(mime)) mime = 'image/jpeg';
    if (raw.length < 16) continue;
    out.push({
      type: 'image',
      mimeType: mime,
      dataBase64: raw.slice(0, 900_000),
      ...(att.fileName ? { fileName: att.fileName.slice(0, 160) } : {}),
    });
    if (out.length >= 4) break;
  }
  return out;
}

function sanitizeHistory(
  items?: Array<{ role: 'user' | 'assistant'; text: string }>
): Array<{ role: 'user' | 'assistant'; text: string }> {
  if (!Array.isArray(items)) return [];
  const out: Array<{ role: 'user' | 'assistant'; text: string }> = [];
  for (const item of items.slice(-8)) {
    if (!item || (item.role !== 'user' && item.role !== 'assistant')) continue;
    const text = typeof item.text === 'string' ? item.text.trim().slice(0, 2000) : '';
    if (text) out.push({ role: item.role, text });
  }
  return out;
}

const SUGGESTION_HELP = [
  'Cara menambah pengeluaran',
  'Cara membuat menu dan resep',
  'Cara menghitung HPP dan margin',
];

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

export const aiService = {
  async getAggregatedContext(
    organizationId: string,
    outletId: string | null,
    range: 'today' | 'yesterday' | 'week' | 'month',
    planCode: string = 'starter'
  ) {
    const dates = this.resolveDates(range);
    return await aiRepo.getBusinessContext(organizationId, outletId, dates.from, dates.to, planCode);
  },

  async enforceDailyQuota(ctx: RequestContext) {
    const dailyLimit = billingService.getAiLimit(ctx.planCode);
    const todayStr = getWitaDateString();
    const { start, end } = witaDayRangeToUtc(todayStr);
    const used = await aiRepo.countUserMessages(ctx.organizationId, start, end);
    if (used >= dailyLimit) {
      throw new HttpError(
        403,
        'AI_LIMIT_EXCEEDED',
        `Batas pesan AI harian untuk paket ${ctx.planCode} (${dailyLimit} pesan/hari) telah tercapai. Upgrade paket untuk menambah kuota.`
      );
    }
    return { dailyLimit, used };
  },

  async buildContextPayload(
    ctx: RequestContext,
    options: { includeCatalog: boolean; business?: unknown }
  ) {
    const today = getWitaDateString();
    const dates = this.resolveDates('week');
    const needBusiness = options.business === undefined;
    const [business, catalog, outletName, userName] = await Promise.all([
      needBusiness
        ? aiRepo.getBusinessContext(ctx.organizationId, ctx.activeOutletId, dates.from, dates.to, ctx.planCode)
        : Promise.resolve(options.business),
      options.includeCatalog
        ? aiRepo.getCatalog(ctx.organizationId, ctx.activeOutletId)
        : Promise.resolve(EMPTY_CATALOG),
      aiRepo.getOutletName(ctx.organizationId, ctx.activeOutletId),
      aiRepo.getUserName(ctx.userId),
    ]);
    const capabilities = resolveCapabilities(ctx);
    return {
      organizationId: ctx.organizationId,
      outletId: ctx.activeOutletId,
      outletName,
      userId: ctx.userId,
      userName,
      orgRole: ctx.orgRole,
      staffRole: ctx.staffRole,
      staffId: ctx.staffId,
      planCode: ctx.planCode,
      today,
      business,
      catalog,
      capabilities,
    };
  },

  localFallbackChat(args: {
    ctx: RequestContext;
    message: string;
    hasAttachments: boolean;
    mode: AiMode;
    business: unknown;
    outletName: string | null;
    startedAt: number;
  }): ChatResultData {
    const meta: AiMetaPayload = {
      mode: 'fallback',
      visionUsed: false,
      model: null,
      latencyMs: Date.now() - args.startedAt,
      degraded: true,
    };

    if (args.hasAttachments) {
      return {
        reply:
          'Maaf, foto belum dapat saya baca karena layanan AI (teratur-ai) sedang tidak dapat dihubungi. Silakan coba beberapa saat lagi, atau ketik datanya secara manual.',
        intent: 'clarify',
        module: null,
        drafts: [],
        sources: [],
        suggestions: SUGGESTION_HELP,
        meta,
      };
    }

    const detected: LocalIntent = detectLocalIntent(args.message);
    let intent: LocalIntent = detected;
    if (args.mode === 'help') intent = 'help';
    else if (args.mode === 'record') intent = 'record';
    else if (args.mode === 'chat' && (detected === 'record' || detected === 'help')) intent = 'analysis';

    if (intent === 'help') {
      const help = searchLocalGuides(args.message);
      return {
        reply: help.answer,
        intent: 'help',
        module: null,
        drafts: [],
        sources: help.sources,
        suggestions: help.suggestions,
        meta,
      };
    }

    if (intent === 'record') {
      return {
        reply:
          'Layanan AI (teratur-ai) sedang tidak dapat dihubungi sehingga saya belum bisa mengubah perintah pencatatan menjadi draf formulir. Silakan coba beberapa saat lagi, atau catat lewat menu terkait di TERATUR.',
        intent: 'clarify',
        module: null,
        drafts: [],
        sources: [],
        suggestions: ['Cara menambah pengeluaran', 'Cara membuat menu dan resep', ...SUGGESTION_HELP.slice(2)],
        meta,
      };
    }

    if (intent === 'greeting' || intent === 'clarify') {
      if (intent === 'greeting') {
        return {
          reply: `Halo! Saya Asisten AI TERATUR${args.outletName ? ` untuk outlet ${args.outletName}` : ''}. Saya bisa membantu menganalisis data bisnis dan menjelaskan cara memakai fitur TERATUR. Saat ini layanan AI utama sedang tidak dapat dihubungi, jadi saya menjawab dari data dan panduan lokal.`,
          intent: 'greeting',
          module: null,
          drafts: [],
          sources: [],
          suggestions: [
            'Stok kritis apa saja?',
            'Menu apa yang paling laris?',
            'Cara menambah pengeluaran',
          ],
          meta,
        };
      }
      return {
        reply:
          'Maaf, saya belum menangkap maksud pesan Anda. Saya bisa membantu analisis data bisnis (mis. "stok kritis apa saja?"), menjelaskan cara memakai fitur (mis. "cara menambah pengeluaran"), atau memproses perintah pencatatan saat layanan AI utama tersedia.',
        intent: 'clarify',
        module: null,
        drafts: [],
        sources: [],
        suggestions: ['Stok kritis apa saja?', 'Cara menambah pengeluaran', 'Cara membuat menu dan resep'],
        meta,
      };
    }

    const analysis = buildLocalAnalysis(args.message, args.business, args.outletName);
    return {
      reply: analysis.reply,
      intent: 'analysis',
      module: null,
      drafts: [],
      sources: [],
      suggestions: analysis.suggestions,
      meta,
    };
  },

  // --- POST /ai/chat: proxy ke FastAPI teratur-ai + simpan metadata/draf ---
  async chat(ctx: RequestContext, body: AiChatBody, config?: AiServiceConfig) {
    await this.enforceDailyQuota(ctx);

    let conversationId = body.conversationId;
    if (conversationId) {
      const [conv] = await db
        .select({ id: aiConversations.id })
        .from(aiConversations)
        .where(
          and(
            eq(aiConversations.id, conversationId),
            eq(aiConversations.organizationId, ctx.organizationId),
            isNull(aiConversations.deletedAt),
          ),
        );
      if (!conv) {
        throw new HttpError(404, 'NOT_FOUND', 'Percakapan tidak ditemukan');
      }
    } else {
      const [conv] = await db
        .insert(aiConversations)
        .values({ organizationId: ctx.organizationId, userId: ctx.userId })
        .returning();
      if (!conv) throw new HttpError(500, 'INTERNAL_ERROR', 'Gagal membuat percakapan');
      conversationId = conv.id;
    }

    const dbHistory = await aiRepo.getRecentHistory(conversationId, 8);
    const history = dbHistory.length > 0 ? dbHistory : sanitizeHistory(body.history);

    const messageText = (body.message || '').trim();
    const attachments = normalizeAttachments(body.attachments);
    const mode: AiMode = body.mode ?? 'auto';

    await db.insert(aiMessages).values({
      organizationId: ctx.organizationId,
      conversationId,
      role: 'user',
      text: messageText || '[Lampiran foto]',
      ...(body.clientMessageId ? { clientMessageId: body.clientMessageId } : {}),
    });

    const startedAt = Date.now();
    const serviceContext = await this.buildContextPayload(ctx, { includeCatalog: true });
    const capabilities = serviceContext.capabilities;

    const rawResponse = await callAiServiceJson(
      config,
      '/v1/chat',
      {
        requestId: ctx.requestId,
        message: messageText,
        history,
        attachments,
        mode,
        context: serviceContext,
      },
      ctx.requestId
    );
    const parsedResponse = rawResponse === null ? null : aiServiceChatResponseSchema.safeParse(rawResponse);
    const aiResponse: AiServiceChatResponse | null = parsedResponse?.success ? parsedResponse.data : null;

    let result: ChatResultData;
    if (aiResponse) {
      const { drafts, note } = filterDraftsByCapabilities(aiResponse.drafts, capabilities);
      let reply = aiResponse.reply;
      let intent: AiIntent = aiResponse.intent;
      if (note) {
        if (drafts.length > 0) {
          reply = `${reply}\n\n${note}`;
        } else {
          reply = note;
          intent = 'clarify';
        }
      }
      result = {
        reply,
        intent,
        module: drafts[0]?.module ?? null,
        drafts,
        sources: aiResponse.sources,
        suggestions: aiResponse.suggestions,
        meta: {
          mode: aiResponse.meta.mode,
          visionUsed: aiResponse.meta.visionUsed,
          model: aiResponse.meta.model ?? null,
          latencyMs: aiResponse.meta.latencyMs || Date.now() - startedAt,
          degraded: aiResponse.meta.degraded,
        },
      };
    } else {
      result = this.localFallbackChat({
        ctx,
        message: messageText,
        hasAttachments: attachments.length > 0,
        mode,
        business: serviceContext.business,
        outletName: serviceContext.outletName,
        startedAt,
      });
    }

    const [assistantMsg] = await db
      .insert(aiMessages)
      .values({
        organizationId: ctx.organizationId,
        conversationId,
        role: 'assistant',
        text: result.reply,
        suggestions: result.suggestions,
        intent: result.intent,
        module: result.module,
        drafts: result.drafts as unknown as Record<string, unknown>[],
        sources: result.sources as unknown as Record<string, unknown>[],
        meta: result.meta as unknown as Record<string, unknown>,
      })
      .returning();

    return {
      conversationId,
      message: {
        id: assistantMsg!.id,
        role: 'assistant' as const,
        text: result.reply,
        createdAt: assistantMsg!.createdAt,
        suggestions: result.suggestions,
        intent: result.intent,
        module: result.module,
        drafts: result.drafts,
        sources: result.sources,
        meta: result.meta,
      },
    };
  },

  // --- POST /ai/help: RAG Pusat Bantuan (proxy /v1/help FastAPI + fallback lokal) ---
  async help(ctx: RequestContext, body: AiHelpBody, config?: AiServiceConfig) {
    await this.enforceDailyQuota(ctx);
    const startedAt = Date.now();
    const serviceContext = await this.buildContextPayload(ctx, { includeCatalog: false });

    const rawResponse = await callAiServiceJson(
      config,
      '/v1/help',
      { question: body.question, context: serviceContext },
      ctx.requestId
    );
    const parsedResponse = rawResponse === null ? null : aiServiceHelpResponseSchema.safeParse(rawResponse);
    const aiResponse: AiServiceHelpResponse | null = parsedResponse?.success ? parsedResponse.data : null;

    if (aiResponse) {
      return {
        answer: aiResponse.answer,
        sources: aiResponse.sources,
        suggestions: aiResponse.suggestions,
        meta: {
          ...aiResponse.meta,
          model: aiResponse.meta.model ?? null,
          latencyMs: aiResponse.meta.latencyMs || Date.now() - startedAt,
        },
      };
    }

    const local = searchLocalGuides(body.question);
    return {
      answer: local.answer,
      sources: local.sources,
      suggestions: local.suggestions,
      meta: {
        mode: 'fallback' as const,
        visionUsed: false,
        model: null,
        latencyMs: Date.now() - startedAt,
        degraded: true,
      },
    };
  },

  // --- POST /ai/advisor: analisis bisnis (memakai FastAPI teratur-ai bila tersedia) ---
  async forwardToRagService(
    ctx: RequestContext,
    prompt: string,
    range: 'today' | 'yesterday' | 'week' | 'month',
    config?: {
      url?: string | undefined;
      apiKey?: string | undefined;
      aiUrl?: string | undefined;
      aiApiKey?: string | undefined;
    }
  ) {
    const businessContext = await this.getAggregatedContext(
      ctx.organizationId,
      ctx.activeOutletId,
      range,
      ctx.planCode
    );

    // 1) Layanan AI utama (FastAPI teratur-ai)
    const aiUrl = normalizeBaseUrl(config?.aiUrl);
    if (aiUrl) {
      const serviceContext = await this.buildContextPayload(ctx, {
        includeCatalog: true,
        business: businessContext,
      });
      const rawResponse = await callAiServiceJson(
        { url: aiUrl, apiKey: config?.aiApiKey },
        '/v1/chat',
        {
          requestId: ctx.requestId,
          message: prompt,
          history: [],
          attachments: [],
          mode: 'auto',
          context: serviceContext,
        },
        ctx.requestId
      );
      const parsed = rawResponse === null ? null : aiServiceChatResponseSchema.safeParse(rawResponse);
      if (parsed?.success) return parsed.data;
    }

    // 2) Legacy RAG service (bila dikonfigurasi)
    const ragServiceUrl = normalizeBaseUrl(config?.url);
    const ragApiKey = config?.apiKey;
    const payload = {
      organizationId: ctx.organizationId,
      outletId: ctx.activeOutletId,
      userId: ctx.userId,
      userRole: ctx.orgRole,
      planCode: ctx.planCode,
      prompt,
      context: businessContext,
    };

    if (!ragServiceUrl) {
      return {
        answer: `[MOCK RAG RESPONSE] Server RAG belum dihubungkan (AI_SERVICE_URL / RAG_SERVICE_URL belum diset). Berikut data context yang telah disiapkan untuk di-forward`,
        forwardPayload: payload,
      };
    }

    try {
      const response = await fetch(`${ragServiceUrl}/v1/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(ragApiKey ? { authorization: `Bearer ${ragApiKey}` } : {}),
          'X-Request-Id': ctx.requestId,
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errText = await response.text();
        throw new HttpError(
          502,
          'BAD_GATEWAY',
          `Gagal mendapatkan respon dari RAG Service: ${response.statusText}`,
          { details: errText }
        );
      }

      return await response.json();
    } catch (err) {
      if (err instanceof HttpError) throw err;
      throw new HttpError(503, 'SERVICE_UNAVAILABLE', 'RAG Service tidak dapat dihubungi', {
        message: err instanceof Error ? err.message : String(err),
      });
    }
  },

  resolveDates(range: string) {
    const todayStr = getWitaDateString();

    if (range === 'yesterday') {
      const y = getWitaYesterdayString();
      return { from: y, to: y };
    }

    if (range === 'month') {
      const m = getWitaDateNDaysAgo(30);
      return { from: m, to: todayStr };
    }

    const w = getWitaDateNDaysAgo(7);
    return { from: w, to: todayStr };
  },

  async getConversation(ctx: RequestContext, conversationId: string) {
    const [conv] = await db
      .select()
      .from(aiConversations)
      .where(
        and(
          eq(aiConversations.id, conversationId),
          eq(aiConversations.organizationId, ctx.organizationId),
          isNull(aiConversations.deletedAt),
        ),
      );
    if (!conv) throw new HttpError(404, 'NOT_FOUND', 'Percakapan tidak ditemukan');
    const messages = await db
      .select()
      .from(aiMessages)
      .where(eq(aiMessages.conversationId, conversationId))
      .orderBy(aiMessages.createdAt);
    return {
      id: conv.id,
      messages: messages.map((row) => ({
        id: row.id,
        role: row.role,
        text: row.text,
        createdAt: row.createdAt,
        suggestions: row.suggestions ?? null,
        ...(row.intent ? { intent: row.intent } : {}),
        ...(row.module ? { module: row.module } : {}),
        ...(row.drafts && row.drafts.length > 0 ? { drafts: row.drafts } : {}),
        ...(row.sources && row.sources.length > 0 ? { sources: row.sources } : {}),
        ...(row.meta ? { meta: row.meta } : {}),
      })),
    };
  },

  async resetConversation(ctx: RequestContext, conversationId: string) {
    const [conv] = await db
      .select()
      .from(aiConversations)
      .where(
        and(
          eq(aiConversations.id, conversationId),
          eq(aiConversations.organizationId, ctx.organizationId),
          isNull(aiConversations.deletedAt),
        ),
      );
    if (!conv) throw new HttpError(404, 'NOT_FOUND', 'Percakapan tidak ditemukan');
    await db
      .update(aiConversations)
      .set({ deletedAt: new Date() })
      .where(eq(aiConversations.id, conversationId));
    const [fresh] = await db
      .insert(aiConversations)
      .values({ organizationId: ctx.organizationId, userId: ctx.userId })
      .returning();
    return { conversationId: fresh!.id };
  },
};
