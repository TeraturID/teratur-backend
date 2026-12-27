/**
 * Fallback lokal ketika layanan FastAPI `teratur-ai` tidak dapat dihubungi.
 * Tidak mengarang data: jawaban analisis disusun dari konteks bisnis nyata,
 * jawaban bantuan diambil dari ringkasan panduan Pusat Bantuan TERATUR.
 */

export interface LocalSourceRef {
  id: string;
  title: string;
  category: string;
  snippet: string;
  score: number;
}

export interface LocalGuide {
  id: string;
  title: string;
  category: string;
  keywords: string[];
  content: string;
}

export const LOCAL_GUIDES: LocalGuide[] = [
  {
    id: 'guide-pengeluaran',
    title: 'Cara Menambah Pengeluaran',
    category: 'Panduan',
    keywords: ['pengeluaran', 'tambah pengeluaran', 'catat pengeluaran', 'biaya', 'belanja', 'struk', 'nota', 'pembelian', 'vendor', 'qris'],
    content:
      "Buka menu Pengeluaran lalu klik tombol tambah pengeluaran. Isi form: Tanggal, Kategori Pengeluaran (Bahan Baku, Kemasan & Packaging, Biaya Operasional, Gaji & Upah, Utilitas (Listrik/Air/Gas), Peralatan & Inventaris, Transportasi & Logistik, Lain-lain), Nama Barang / Jenis Biaya, Jumlah (Qty), Satuan, Harga per Satuan (Total dihitung otomatis = Qty x Harga), Nama Pemasok / Vendor, Metode Pembayaran (Tunai, Transfer Bank, QRIS, Kartu Debit), Status Pembayaran (Lunas, Belum Bayar, Kredit), dan Catatan Tambahan, lalu klik 'Simpan Pengeluaran'. Anda juga bisa memakai Chat AI: tulis perintah seperti 'Saya beli susu 2 liter, harga per liter 18 ribu, bayar pakai QRIS' atau kirim foto struk, periksa kartu formulirnya, lalu klik 'Simpan Pengeluaran'.",
  },
  {
    id: 'guide-menu',
    title: 'Membuat Menu & Resep (BOM)',
    category: 'Panduan',
    keywords: ['menu', 'produk', 'resep', 'bom', 'sku', 'harga jual', 'jenis menu', 'tambah menu', 'buat menu', 'hpp'],
    content:
      "Buka halaman Produk lalu tambah produk. Isi Nama Menu, Kategori (default 'Coffee Shop'), SKU Produk (bisa dibuat dengan generator SKU otomatis), Harga Menu, dan Jenis Menu ('Diracik saat order', 'Stok jadi (ready stock)', atau 'Pre-order'). Pada bagian resep, pilih Bahan/Kemasan dari master bahan baku dan isi Qty/Menu; satuan mengikuti bahan dan Nilai HPP dihitung otomatis (Qty x biaya bahan). Periksa total HPP dan margin, lalu simpan. Anda juga bisa membuat menu lewat Chat AI, mis. 'Buat menu Kopi Susu harga 22000'.",
  },
  {
    id: 'guide-hpp',
    title: 'Cara Menghitung HPP dan Margin Menu',
    category: 'Panduan',
    keywords: ['hpp', 'harga pokok penjualan', 'margin', 'laba', 'biaya bahan', 'profit', 'preview hpp', 'rugi'],
    content:
      "HPP menu dihitung dari total biaya resep: HPP = jumlah (Qty setiap bahan x biaya bahan per satuan), lalu dijumlahkan. Margin = Harga Menu - HPP, dan persentase margin = (Margin / Harga Menu) x 100%. Kategori margin: 'Margin Sehat' bila minimal 40%, 'Margin Tipis' bila 20-39%, 'Margin Rendah' bila di bawah 20%, dan 'Rugi' bila negatif. Nilai HPP dan margin tampil otomatis di form Produk.",
  },
  {
    id: 'guide-opname',
    title: 'Panduan Stock Opname',
    category: 'Panduan',
    keywords: ['opname', 'stock opname', 'stok fisik', 'selisih stok', 'audit', 'rekonsiliasi'],
    content:
      "Buka menu Persediaan lalu tab Stock Opname. Klik tambah opname, pilih Bahan Baku, isi 'Stok Fisik Opname' sesuai hitungan di gudang, dan tambahkan 'Keterangan / Alasan Selisih' bila ada perbedaan dengan stok sistem. Owner/Admin kemudian menyetujui (approve) atau meminta audit ulang (reject). Fitur ini membutuhkan paket Growth.",
  },
  {
    id: 'guide-waste',
    title: 'Mencatat Bahan Baku Rusak atau Kadaluwarsa (Waste)',
    category: 'Persediaan & Stok',
    keywords: ['waste', 'rusak', 'kadaluwarsa', 'kadaluarsa', 'terbuang', 'hilang', 'kerugian', 'barang rusak'],
    content:
      "Buka menu Manajemen Persediaan, pilih tab 'Waste & Barang Rusak', lalu klik 'Catat Waste / Rusak'. Pilih Bahan Baku, isi Jumlah, Alasan Waste (Kadaluwarsa, Rusak / Pecah, Hasil Trial/Gagal, atau Hilang), dan Estimasi Kerugian (Rp). Sistem otomatis memotong stok dan mencatat kerugian. Fitur ini membutuhkan paket Growth.",
  },
  {
    id: 'guide-transfer',
    title: 'Transfer Stok Antar Gudang',
    category: 'Panduan',
    keywords: ['transfer', 'gudang', 'antar gudang', 'pindah stok'],
    content:
      "Buka menu Persediaan lalu tab Transfer. Pilih Gudang / Outlet Asal dan Gudang / Outlet Tujuan, pilih Bahan Baku, isi Jumlah Transfer dan catatan opsional, lalu klik 'Kirim Transfer'. Transfer berstatus dalam perjalanan dan diselesaikan lewat tombol terima di gudang tujuan. Fitur ini membutuhkan paket Growth.",
  },
  {
    id: 'guide-adjustment',
    title: 'Penyesuaian (Adjustment) Stok',
    category: 'Panduan',
    keywords: ['adjustment', 'penyesuaian', 'stok masuk', 'stok keluar', 'koreksi stok', 'restock'],
    content:
      "Buka menu Persediaan lalu pilih Penyesuaian Stok. Pilih Barang Inventaris (SKU), tentukan Jenis Transaksi Stok ('Stok Masuk (Pembelian / Restock)' atau 'Stok Keluar (Rusak / Kadaluarsa / Adjustment)'), isi Jumlah (Qty), dan Catatan / Alasan, lalu klik 'Simpan Adjustment'.",
  },
  {
    id: 'guide-bahan',
    title: 'Menambah Bahan Baku di Master Data',
    category: 'Panduan',
    keywords: ['bahan baku', 'tambah bahan', 'master data', 'sku bahan', 'satuan', 'stok minimal', 'harga beli'],
    content:
      "Buka Master Data lalu halaman Bahan Baku dan klik tambah. Isi SKU / Kode Bahan, Nama Bahan Baku, Kategori (Susu & Olahan, Biji Kopi, Sirup & Pemanis, Kemasan, Bubuk Flavor, Lainnya), Satuan Ukur (ml, gram, kg, pcs, liter, botol, karton, pouch, pack, orang, bulan), Harga Beli per Satuan, Stok Minimal Alert, dan Pemasok / Supplier Utama (opsional), lalu klik 'Simpan Bahan Baku'.",
  },
  {
    id: 'guide-supplier-gudang',
    title: 'Menambah Supplier dan Gudang',
    category: 'Panduan',
    keywords: ['supplier', 'pemasok', 'vendor', 'gudang', 'warehouse', 'kode gudang', 'gudang utama'],
    content:
      "Supplier: buka Master Data lalu Suppliers, isi Nama Perusahaan / Supplier, No. Telepon / WhatsApp, Email Pemesanan, dan Catatan Tambahan, lalu simpan (membutuhkan paket Growth). Gudang: buka Master Data lalu Gudang, isi Nama Gudang / Lokasi Simpan dan Kode Gudang, centang 'Jadikan gudang utama outlet' bila perlu, lalu simpan.",
  },
  {
    id: 'guide-staff-payroll',
    title: 'Menambah Karyawan dan Payroll',
    category: 'Panduan',
    keywords: ['karyawan', 'staf', 'staff', 'payroll', 'gaji', 'bonus', 'potongan', 'kepegawaian'],
    content:
      "Karyawan: buka menu Karyawan lalu tambah staf. Isi Nama Lengkap Karyawan, Posisi / Jabatan (Store Manager, Head Barista, Barista, Kasir, Cook, Helper), Status Kepegawaian (Full-Time, Part-Time, Kontrak), Nomor WhatsApp, Email, dan Gaji Pokok Bulanan (Rp). Payroll: pilih Staf, atur Periode Mulai dan Periode Selesai, isi Gaji Pokok, Bonus, Potongan, dan Catatan, lalu simpan; total bersih dihitung otomatis. Pengelolaan karyawan & payroll hanya untuk Owner/Admin.",
  },
  {
    id: 'guide-shift',
    title: 'Buka dan Tutup Shift Kasir',
    category: 'Kasir & POS',
    keywords: ['shift', 'buka shift', 'tutup shift', 'modal kas', 'kas awal', 'uang fisik', 'laci', 'selisih kas'],
    content:
      "Buka shift: pilih Shift (Shift Pagi / Shift Malam), isi Modal Kas Awal (Rp), pilih Kasir yang Bertugas, lalu simpan. Tutup shift: hitung seluruh uang fisik di laci kasir dan isi 'Hitungan Uang Fisik Aktual di Laci (Rp)'; sistem membandingkan dengan kas yang diharapkan dan menampilkan selisih bila ada.",
  },
  {
    id: 'guide-chat-ai',
    title: 'Menggunakan Asisten AI & Foto Struk',
    category: 'Panduan',
    keywords: ['chat ai', 'asisten ai', 'foto struk', 'kamera', 'ocr', 'catat otomatis', 'simpan otomatis', 'asisten keuangan'],
    content:
      "Buka menu Chat AI. Anda dapat mengetik pertanyaan atau perintah, menekan tombol kamera untuk memotret struk, atau mengunggah foto dari galeri. Asisten AI akan memahami pesan, memilih modul formulir yang tepat, lalu menampilkan kartu formulir yang bisa diedit dengan label yang sama seperti halaman aslinya. Periksa hasilnya lalu klik tombol simpan (mis. 'Simpan Pengeluaran'); data tersimpan melalui alur backend yang sama dan dashboard ikut diperbarui.",
  },
  {
    id: 'faq-rop',
    title: 'Fungsi dan rumus Re-Order Point (ROP)',
    category: 'Persediaan & Stok',
    keywords: ['rop', 're-order', 'reorder', 'stok minimum', 'lead time', 'peringatan stok', 'kritis'],
    content:
      "Fitur Re-Order Point (ROP) memberi peringatan otomatis saat stok bahan baku mendekati batas kritis minimum. Rumus ROP TERATUR = Stok Minimum + (Rata-rata Pemakaian Harian x Lead Time Pengiriman Supplier). Saat sisa stok menyentuh ROP, sistem memberi rekomendasi jumlah barang yang perlu di-order ulang.",
  },
  {
    id: 'faq-export',
    title: 'Export laporan ke Excel atau PDF',
    category: 'Laporan & Omset',
    keywords: ['export', 'excel', 'pdf', 'laporan', 'unduh', 'download', 'rekap'],
    content:
      "Semua laporan (Laporan Transaksi Penjualan, Laporan Pengeluaran, Laporan Stok, dan Rekap Kasir) dapat diekspor. Buka halaman laporan, klik tombol 'Export' di sudut kanan atas, lalu pilih 'Export Excel (.xlsx)' atau 'Export PDF (.pdf)'.",
  },
  {
    id: 'faq-qris',
    title: 'Pembayaran QRIS di Kasir',
    category: 'Kasir & POS',
    keywords: ['qris', 'bayar', 'kasir', 'pos', 'transaksi', 'scan', 'struk'],
    content:
      "Pada layar Kasir POS, pilih menu yang dipesan konsumen, lalu pada metode pembayaran pilih 'QRIS'. Sistem menampilkan kode QRIS dinamis. Minta konsumen memindai lewat aplikasi m-banking atau e-wallet. Setelah pembayaran berhasil, klik 'Konfirmasi Lunas' untuk mencetak struk.",
  },
];

const STOPWORDS = new Set([
  'yang', 'dan', 'di', 'ke', 'dari', 'untuk', 'pada', 'dengan', 'atau', 'juga', 'saya', 'aku', 'kami', 'kita',
  'kamu', 'anda', 'nya', 'ini', 'itu', 'apa', 'apakah', 'bagaimana', 'gimana', 'cara', 'caranya', 'adalah',
  'akan', 'sudah', 'belum', 'bisa', 'dapat', 'tolong', 'mohon', 'mau', 'ingin', 'tanya', 'dong', 'ya', 'nih',
  'the', 'a', 'an', 'of', 'to', 'in', 'on', 'for', 'is', 'how', 'what', 'do', 'i', 'my', 'can',
]);

const tokenize = (text: string): string[] => {
  const tokens = (text || '').toLowerCase().match(/[a-z0-9]+/g) ?? [];
  return tokens.filter((t) => t.length >= 2 && !STOPWORDS.has(t));
};

const scoreGuide = (guide: LocalGuide, lowerQuestion: string, tokens: string[]): number => {
  let score = 0;
  for (const keyword of guide.keywords) {
    if (lowerQuestion.includes(keyword)) score += keyword.includes(' ') ? 4 : 3;
  }
  const titleTokens = tokenize(guide.title);
  const bodyTokens = new Set(tokenize(guide.content));
  for (const token of tokens) {
    if (titleTokens.includes(token)) score += 2;
    else if (bodyTokens.has(token)) score += 1;
  }
  return score;
};

export function searchLocalGuides(question: string): {
  answer: string;
  sources: LocalSourceRef[];
  suggestions: string[];
} {
  const lower = (question || '').toLowerCase();
  const tokens = tokenize(question);
  const scored = LOCAL_GUIDES.map((guide) => ({ guide, score: scoreGuide(guide, lower, tokens) }))
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  if (scored.length === 0) {
    return {
      answer:
        'Layanan AI sedang tidak dapat dihubungi, jadi saya jawab dari ringkasan panduan lokal. Saya bisa bantu topik: menambah pengeluaran, membuat menu & resep, menghitung HPP dan margin, stok opname, waste, transfer stok, penyesuaian stok, bahan baku, supplier & gudang, karyawan & payroll, serta buka/tutup shift. Silakan sebutkan topik yang ingin dijelaskan.',
      sources: [],
      suggestions: [
        'Cara menambah pengeluaran',
        'Cara membuat menu dan resep',
        'Cara menghitung HPP dan margin',
      ],
    };
  }

  const best = scored[0]!.guide;
  const answer =
    scored.length === 1
      ? best.content
      : `${best.content}\n\nPanduan terkait lain: ${scored
          .slice(1)
          .map((item) => item.guide.title)
          .join(', ')}.`;

  const sources: LocalSourceRef[] = scored.map((item, index) => ({
    id: item.guide.id,
    title: item.guide.title,
    category: item.guide.category,
    snippet: item.guide.content.length > 170 ? `${item.guide.content.slice(0, 170)}…` : item.guide.content,
    score: Math.round((item.score + (3 - index) * 0.1) * 100) / 100,
  }));

  return {
    answer,
    sources,
    suggestions: ['Cara menambah pengeluaran', 'Cara membuat menu dan resep', 'Cara menghitung HPP dan margin'],
  };
}

export type LocalIntent = 'record' | 'analysis' | 'help' | 'greeting' | 'clarify';

const HELP_RE = /\b(cara|bagaimana|gimana|langkah|tutorial|panduan|apa itu|apakah itu|dimana|di mana|fungsi|kegunaan|maksud|arti|fitur|bisa apa|bedanya|perbedaan)\b/i;
const ANALYSIS_RE = /\b(berapa|brp|hitung|tampilkan|tunjukkan|lihat|cek|rekap|laporan|analisis|analisa|analisa|ringkasan|performa|perbandingan|bandingkan|persentase|total|jumlah|terlaris|paling laris|terbesar|terbanyak|kritis|menipis|habis|rendah|tertinggi|terendah|tren|trend|prediksi|rekomendasi|saran|ide|evaluasi|kenapa|mengapa|apakah|siapa)\b/i;
const ANALYSIS_CONTEXT_RE = /\b(omset|penjualan|pendapatan|revenue|stok|stocks?|bahan|produk|menu|hpp|margin|laba|untung|rugi|profit|pengeluaran|biaya|opex|waste|kerugian|transaksi|pesanan|kasir|outlet|toko|bisnis|shift|gaji|karyawan|supplier|pemasok|listrik|air|gaji|periode|minggu|bulan|hari ini|kemarin)\b/i;
const RECORD_START_RE = /^(tolong\s+|bantu\s+|mohon\s+|coba\s+)?(catat|catatkan|simpan|tambah|tambahkan|buat|buatkan|bikin|bikinkan|beli|membeli|input|rekam|transfer|pindahkan|buang|waste|opname|stock opname|buka shift|tutup shift|bayar|gaji|setor|isi stok|restock|belanja)\b/i;
const RECORD_COMMAND_RE = /\b(catat|simpan)\s+(pengeluaran|pembelian|belanja|pemasukan|waste|opname|transfer|gaji|payroll|shift)\b/i;
const GREETING_RE = /^(halo+|hai+|hi+|hello|hey|pagi|siang|sore|malam|selamat\s+(pagi|siang|sore|malam)|assalamualaikum|permisi|test|tes)\b/i;

export function detectLocalIntent(message: string, hasImages: boolean = false): LocalIntent {
  const text = (message || '').trim();
  if (hasImages) return 'record';
  if (!text) return 'greeting';
  if (GREETING_RE.test(text) && text.length <= 40) return 'greeting';
  if (RECORD_START_RE.test(text) || RECORD_COMMAND_RE.test(text)) return 'record';
  if (HELP_RE.test(text) && !/\b(saya|aku)\s+(mau|ingin|barusan|udah|sudah)?\s*(beli|membeli|jual|menjual)\b/i.test(text)) {
    // Pertanyaan "berapa pengeluaran listrik saya?" adalah analisis, bukan bantuan cara pakai.
    if (!/^(berapa|brp|tampilkan|tunjukkan|lihat|cek)\b/i.test(text)) return 'help';
  }
  if (ANALYSIS_RE.test(text) || ANALYSIS_CONTEXT_RE.test(text)) return 'analysis';
  return 'clarify';
}

const formatIdr = (value: unknown): string => {
  const n = Number(value);
  const safe = Number.isFinite(n) ? Math.round(n) : 0;
  return `Rp ${safe.toLocaleString('id-ID')}`;
};

const formatNumber = (value: unknown): string => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0';
  return Number.isInteger(n) ? n.toLocaleString('id-ID') : n.toLocaleString('id-ID', { maximumFractionDigits: 2 });
};

export function buildLocalAnalysis(
  message: string,
  business: any,
  outletName?: string | null,
): { reply: string; suggestions: string[] } {
  const lower = (message || '').toLowerCase();
  const period = business?.period ?? {};
  const fin = business?.financials ?? {};
  const periodLabel = period?.from && period?.to ? `${period.from} s.d. ${period.to}` : 'periode ini';
  const scope = outletName ? `outlet ${outletName}` : 'seluruh outlet';
  const sections: string[] = [];

  const wantsStock = /(stok|kritis|reorder|re-order|habis|menipis|bahan)/.test(lower);
  const wantsSales = /(omset|penjualan|pendapatan|revenue|transaksi|laris|terjual|produk|menu|pesanan)/.test(lower);
  const wantsFinance = /(hpp|margin|laba|untung|rugi|profit|biaya|pengeluaran|opex|waste|kerugian|efisiensi|hemat|listrik|air|gaji|sewa)/.test(lower);

  if (wantsStock) {
    const items: any[] = Array.isArray(business?.lowStockItems) ? business.lowStockItems : [];
    if (items.length === 0) {
      sections.push(`Tidak ada bahan baku yang mencapai batas stok minimum pada ${scope} (${periodLabel}).`);
    } else {
      const lines = items
        .map((item) => `• ${item.name}: sisa ${formatNumber(item.qtyOnHand)} ${item.uom ?? ''} (minimum ${formatNumber(item.minStock ?? 0)} ${item.uom ?? ''})`.trim())
        .join('\n');
      sections.push(`Stok kritis / mendekati minimum di ${scope} (${periodLabel}):\n${lines}\nSegera reorder ke supplier agar operasional tidak terganggu.`);
    }
  }

  if (wantsSales) {
    const top: any[] = Array.isArray(business?.topProducts) ? business.topProducts : [];
    const topLines = top.length
      ? top.map((item, idx) => `${idx + 1}. ${item.name} — ${formatNumber(item.totalQty)} terjual (${formatIdr(item.totalSalesIdr)})`).join('\n')
      : 'Belum ada data penjualan pada periode ini.';
    sections.push(
      `Ringkasan penjualan ${scope} (${periodLabel}):\n• Omset bersih: ${formatIdr(fin.omsetNetIdr)}\n• Jumlah transaksi: ${formatNumber(fin.totalTransactions ?? 0)}\nMenu terlaris:\n${topLines}`
    );
  }

  if (wantsFinance || sections.length === 0) {
    const cats: any[] = Array.isArray(business?.expensesByCategory) && business.expensesByCategory.length
      ? business.expensesByCategory
      : Array.isArray(business?.topExpenseCategories)
        ? business.topExpenseCategories
        : [];
    const catLines = cats.length
      ? cats
          .slice(0, 6)
          .map((c) => `• ${c.label ?? c.category}: ${formatIdr(c.totalIdr)}`)
          .join('\n')
      : 'Belum ada data pengeluaran pada periode ini.';
    sections.push(
      `Ringkasan keuangan ${scope} (${periodLabel}):\n• Omset bersih: ${formatIdr(fin.omsetNetIdr)}\n• HPP: ${formatIdr(fin.cogsIdr)}\n• Laba kotor: ${formatIdr(fin.grossProfitIdr)} (${formatNumber(fin.grossMarginPct)}%)\n• Biaya operasional: ${formatIdr(fin.opexIdr)}\n• Laba bersih: ${formatIdr(fin.nettProfitIdr)} (${formatNumber(fin.nettMarginPct)}%)\n• Kerugian waste: ${formatIdr(fin.wasteLossIdr)}\nPengeluaran per kategori:\n${catLines}`
    );
  }

  const reply = `Layanan AI sedang tidak dapat dihubungi, jadi berikut ringkasan dari data bisnis TERATUR.\n\n${sections.join('\n\n')}`;
  return {
    reply,
    suggestions: ['Stok kritis apa saja?', 'Menu apa yang paling laris?', 'Berapa pengeluaran listrik saya?'],
  };
}
