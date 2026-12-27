import z from "zod";

export const askAdvisorSchema = z.object({
  prompt: z.string().min(1, 'Pertanyaan wajib diisi').max(1000),
  range: z.enum(['today', 'yesterday', 'week', 'month']).default('week'),
});

export const aiAttachmentSchema = z.object({
  type: z.literal('image').default('image'),
  mimeType: z
    .enum(['image/jpeg', 'image/jpg', 'image/png', 'image/webp'])
    .default('image/jpeg'),
  // Menerima base64 mentah atau data URL (`data:image/jpeg;base64,...`).
  dataBase64: z
    .string()
    .min(16, 'Data gambar tidak valid')
    .max(1_000_000, 'Ukuran gambar terlalu besar (maksimal sekitar 750 KB)'),
  fileName: z.string().max(160).optional(),
});

export const aiHistoryItemSchema = z.object({
  role: z.enum(['user', 'assistant']),
  text: z.string().min(1).max(4000),
});

// Kontrak endpoint chat AI (dipakai halaman chat-ai + integrasi AI Agents).
export const aiChatSchema = z
  .object({
    conversationId: z.string().uuid().optional(),
    message: z.string().trim().max(6000, 'Pesan terlalu panjang').default(''),
    clientMessageId: z.string().max(120).optional(),
    attachments: z.array(aiAttachmentSchema).max(4, 'Maksimal 4 lampiran gambar').optional(),
    history: z.array(aiHistoryItemSchema).max(12).optional(),
    mode: z.enum(['auto', 'chat', 'record', 'help']).default('auto'),
  })
  .refine((value) => value.message.length > 0 || (value.attachments?.length ?? 0) > 0, {
    message: 'Pesan atau lampiran gambar wajib diisi',
    path: ['message'],
  });

export const aiHelpSchema = z.object({
  question: z.string().trim().min(1, 'Pertanyaan wajib diisi').max(1500),
});

// ---- Bentuk respons layanan FastAPI (teratur-ai) yang diproxy backend ----

export const aiSourceRefSchema = z
  .object({
    id: z.string().default(''),
    title: z.string().default(''),
    category: z.string().default('Panduan'),
    snippet: z.string().default(''),
    score: z.number().default(0),
  });

export type AiSourceRefPayload = z.infer<typeof aiSourceRefSchema>;

export const aiDraftSchema = z
  .object({
    id: z.string(),
    module: z.string(),
    moduleLabel: z.string().default(''),
    title: z.string().default(''),
    data: z.record(z.any()).default({}),
    computed: z.record(z.any()).default({}),
    missingFields: z.array(z.string()).default([]),
    missingLabels: z.array(z.string()).default([]),
    warnings: z.array(z.string()).default([]),
    confidence: z.number().min(0).max(1).default(0.8),
    requiresConfirmation: z.boolean().default(true),
    autoSaveEligible: z.boolean().default(false),
    source: z.enum(['text', 'ocr']).default('text'),
    receipt: z.record(z.any()).nullable().optional(),
  })
  .passthrough();

export type AiDraftPayload = z.infer<typeof aiDraftSchema>;

export const aiMetaSchema = z.object({
  mode: z.enum(['llm', 'fallback']).default('fallback'),
  visionUsed: z.boolean().default(false),
  model: z.string().nullable().optional(),
  latencyMs: z.number().default(0),
  degraded: z.boolean().default(false),
});

export type AiMetaPayload = z.infer<typeof aiMetaSchema>;

export const aiServiceChatResponseSchema = z.object({
  reply: z.string().min(1),
  intent: z.enum(['record', 'analysis', 'help', 'greeting', 'clarify']).default('greeting'),
  module: z.string().nullable().optional(),
  drafts: z.array(aiDraftSchema).default([]),
  sources: z.array(aiSourceRefSchema).default([]),
  suggestions: z.array(z.string()).default([]),
  meta: aiMetaSchema.default({
    mode: 'fallback',
    visionUsed: false,
    model: null,
    latencyMs: 0,
    degraded: false,
  }),
});

export type AiServiceChatResponse = z.infer<typeof aiServiceChatResponseSchema>;

export const aiServiceHelpResponseSchema = z.object({
  answer: z.string().min(1),
  sources: z.array(aiSourceRefSchema).default([]),
  suggestions: z.array(z.string()).default([]),
  meta: aiMetaSchema.default({
    mode: 'fallback',
    visionUsed: false,
    model: null,
    latencyMs: 0,
    degraded: false,
  }),
});

export type AiServiceHelpResponse = z.infer<typeof aiServiceHelpResponseSchema>;
