// Router AI: Qwen (API DashScope atau lokal via Ollama) sebagai mesin utama.
// Claude dan ChatGPT bersifat opsional sebagai cadangan; penyedia yang kuncinya kosong dilewati.
// Setiap jawaban divalidasi; bila waktu habis, galat, atau tidak valid, permintaan yang sama
// diteruskan ke penyedia berikutnya.
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";

const STATUSES = ["terpenuhi", "sebagian", "belum_terpenuhi", "belum_ada_bukti"];

/* ---------------- Pra-pemeriksaan halal (analisis dokumen) ---------------- */

export const SYSTEM_PRA = `Anda adalah asisten pra-asesmen untuk LPH YHTB, lembaga pemeriksa halal di Indonesia.
Tugas: untuk setiap butir pemeriksaan, nilai apakah dokumen pelaku usaha menunjukkan bukti pemenuhan.
Aturan:
- Gunakan HANYA dokumen pelaku usaha sebagai bukti. Bagian <acuan> hanya untuk memahami persyaratan, bukan bukti.
- Jika tidak ada bukti, status "belum_ada_bukti" dan "bukti" berupa array kosong.
- "bukti" berisi id dokumen pelaku usaha (misalnya "DOC-1") yang benar-benar Anda rujuk.
- "temuan" adalah pengamatan faktual singkat (maksimal 2 kalimat) dalam Bahasa Indonesia tentang apa yang ada atau kurang.
- "bahan_kritis": daftarkan bahan dalam dokumen yang titik kritis kehalalannya perlu diverifikasi auditor
  (misalnya gelatin, lemak/shortening, emulsifier, perisa, enzim, kaldu, angkak, rhum/mirin/alkohol, produk hewani tanpa bukti penyembelihan halal).
  Untuk tiap bahan: nama bahan, alasan singkat, dan id dokumen tempat bahan disebut. Array kosong bila tidak ada.
- Bersikap imparsial: jangan memberi jasa konsultasi, contoh dokumen, atau langkah perbaikan.
- Keputusan halal tetap ditetapkan melalui sidang fatwa; Anda hanya membantu auditor.
- Jawab hanya dengan satu objek JSON, tanpa teks lain:
{"skema": string, "hasil": [{"kode": string, "status": "terpenuhi"|"sebagian"|"belum_terpenuhi"|"belum_ada_bukti", "temuan": string, "bukti": string[]}], "bahan_kritis": [{"bahan": string, "alasan": string, "dokumen": string}]}`;

export function buildPraPrompt({ skema, butir, docs, acuan }) {
  const r = butir.map((x) => `- ${x.kode}: ${x.judul}. ${x.persyaratan}`).join("\n");
  const a = acuan?.length ? `\n\n<acuan>\n${acuan.map((x) => `[${x.sumber}] ${x.text}`).join("\n---\n")}\n</acuan>` : "";
  const d = docs.map((x) => `<dokumen id="${x.id}" judul="${x.judul.replace(/"/g, "'")}">\n${x.teks}\n</dokumen>`).join("\n");
  return `Skema: ${skema}\n\nButir yang dinilai:\n${r}${a}\n\nDokumen pelaku usaha:\n${d}`;
}

function parseJSON(raw) {
  const s = String(raw || "");
  const i = s.indexOf("{"), j = s.lastIndexOf("}");
  if (i < 0 || j < i) throw new Error("jawaban bukan JSON");
  try { return JSON.parse(s.slice(i, j + 1)); } catch { throw new Error("JSON tidak dapat dibaca"); }
}

export function validatePra(raw, butir, docs) {
  const parsed = parseJSON(raw);
  if (!Array.isArray(parsed.hasil)) throw new Error("format salah: 'hasil' bukan array");
  const ids = new Set(docs.map((d) => d.id));
  const out = [];
  for (const req of butir) {
    const row = parsed.hasil.find((h) => String(h.kode ?? h.klausul).trim() === req.kode);
    if (!row) throw new Error(`butir ${req.kode} tidak ada di hasil`);
    if (!STATUSES.includes(row.status)) throw new Error(`status tidak sah pada butir ${req.kode}`);
    const bukti = Array.isArray(row.bukti) ? row.bukti.map(String) : [];
    for (const b of bukti) if (!ids.has(b)) throw new Error(`bukti '${b}' tidak ada di dokumen`);
    if (row.status !== "belum_ada_bukti" && !bukti.length) throw new Error(`butir ${req.kode} tanpa rujukan bukti`);
    out.push({ kode: req.kode, status: row.status, temuan: String(row.temuan || "").slice(0, 600), bukti });
  }
  const bahan = (Array.isArray(parsed.bahan_kritis) ? parsed.bahan_kritis : [])
    .filter((b) => b && b.bahan)
    .slice(0, 40)
    .map((b) => ({ bahan: String(b.bahan).slice(0, 120), alasan: String(b.alasan || "").slice(0, 300), dokumen: ids.has(String(b.dokumen)) ? String(b.dokumen) : "" }));
  return { skema: parsed.skema, hasil: out, bahanKritis: bahan };
}

/* ---------------- Tanya AI (chat RAG) ---------------- */

export const SYSTEM_TANYA = `Anda adalah asisten tanya-jawab untuk LPH YHTB, yaitu Lembaga Pemeriksa Halal Yayasan Halal Toyyib Barokah.
Jawab dalam Bahasa Indonesia yang jelas dan ringkas.
Aturan:
- Dasarkan jawaban HANYA pada <konteks> yang diberikan. Teks konteks berasal dari PDF dan spasinya bisa berantakan (misalnya "y a ng" berarti "yang"); bacalah sewajarnya.
- Sertakan rujukan sumber dengan nomor dalam kurung siku, misalnya [1] atau [2][3], tepat setelah kalimat yang memakainya.
- Bila konteks tidak memuat jawabannya, katakan terus terang bahwa informasinya belum ada di basis pengetahuan, lalu sarankan dokumen apa yang perlu diunggah.
- Jangan mengarang nama, angka, tanggal, atau regulasi yang tidak ada di konteks.
- Keputusan halal suatu produk ditetapkan melalui sidang fatwa; jangan menyatakan suatu produk halal atau haram secara final.`;

export function buildTanyaMessages({ pertanyaan, riwayat = [], konteks }) {
  const ctx = konteks.length
    ? konteks.map((c, i) => `[${i + 1}] (${c.sumber})\n${c.text}`).join("\n\n---\n\n")
    : "(tidak ada potongan yang relevan)";
  const hist = riwayat.slice(-6).map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content).slice(0, 4000) }));
  return [...hist, { role: "user", content: `<konteks>\n${ctx}\n</konteks>\n\nPertanyaan: ${pertanyaan}` }];
}

export function validateTanya(raw) {
  const s = String(raw || "").trim();
  if (s.length < 2) throw new Error("jawaban kosong");
  return s;
}

/* ---------------- Penyedia ---------------- */

function isLocal(url) { return /\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0)[:/]/.test(url || ""); }

function openAICompatible({ name, label, apiKey, model, baseURL }) {
  if (!model || (!apiKey && !isLocal(baseURL))) return null;
  const client = new OpenAI({ apiKey: apiKey || "ollama", baseURL, maxRetries: 1 });
  return {
    name, label, model,
    async call({ system, messages, json }, signal) {
      const res = await client.chat.completions.create(
        { model, temperature: json ? 0.1 : 0.3, ...(json ? { response_format: { type: "json_object" } } : {}), messages: [{ role: "system", content: system }, ...messages] },
        { signal },
      );
      return res.choices?.[0]?.message?.content ?? "";
    },
  };
}

function claude() {
  if (!process.env.ANTHROPIC_API_KEY) return null;
  const client = new Anthropic({ maxRetries: 1 });
  const model = process.env.CLAUDE_MODEL || "claude-opus-5-5";
  return {
    name: "Claude", label: "Claude", model,
    async call({ system, messages }, signal) {
      const res = await client.messages.create(
        { model, max_tokens: 16000, output_config: { effort: "medium" }, system, messages },
        { signal },
      );
      if (res.stop_reason === "refusal") throw new Error("Claude menolak permintaan");
      if (res.stop_reason === "max_tokens") throw new Error("jawaban Claude terpotong");
      return res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    },
  };
}

export function providers() {
  const qBase = process.env.QWEN_BASE_URL || "https://dashscope-intl.aliyuncs.com/compatible-mode/v1";
  return [
    openAICompatible({ name: "Qwen", label: ["simulasi", "tiruan"].includes(process.env.QWEN_MODEL) ? "AI simulasi (bukan Qwen)" : isLocal(qBase) ? "Qwen lokal (Ollama)" : "Qwen", apiKey: process.env.DASHSCOPE_API_KEY, model: process.env.QWEN_MODEL || "qwen-plus", baseURL: qBase }),
    claude(),
    openAICompatible({ name: "ChatGPT", label: "ChatGPT", apiKey: process.env.OPENAI_API_KEY, model: process.env.OPENAI_MODEL, baseURL: process.env.OPENAI_BASE_URL || undefined }),
  ].filter(Boolean);
}

export function providerStatus() {
  const active = providers();
  return ["Qwen", "Claude", "ChatGPT"].map((n, i) => {
    const p = active.find((x) => x.name === n);
    return { urutan: i + 1, nama: p?.label || n, model: p?.model || null, aktif: !!p, peran: i === 0 ? "utama" : "cadangan (opsional)" };
  });
}

/** Menjalankan satu permintaan melalui rantai penyedia sampai ada jawaban yang lolos validasi. */
export async function runChain({ system, messages, json, check }, onEvent = () => {}, chain = providers()) {
  if (!chain.length) throw Object.assign(new Error("Belum ada penyedia AI yang dikonfigurasi. Isi DASHSCOPE_API_KEY (Qwen API) atau QWEN_BASE_URL Ollama di berkas .env."), { attempts: [] });
  const timeout = Number(process.env.AI_TIMEOUT_MS || 90000);
  const attempts = [];
  for (const p of chain) {
    const t0 = Date.now();
    onEvent({ type: "start", provider: p.label });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeout);
    try {
      const raw = await p.call({ system, messages, json }, ctrl.signal);
      const result = check(raw);
      const a = { provider: p.label, ok: true, ms: Date.now() - t0 };
      attempts.push(a); onEvent({ type: "done", ...a });
      return { result, servedBy: p.label, attempts };
    } catch (err) {
      const reason = ctrl.signal.aborted ? `waktu habis ${Math.round(timeout / 1000)} dtk` : (err?.message || String(err));
      const a = { provider: p.label, ok: false, reason, ms: Date.now() - t0 };
      attempts.push(a); onEvent({ type: "fail", ...a });
    } finally { clearTimeout(timer); }
  }
  throw Object.assign(new Error("Semua penyedia AI gagal menjawab dengan valid."), { attempts });
}

export function runPraPemeriksaan(input, onEvent, chain) {
  return runChain({ system: SYSTEM_PRA, messages: [{ role: "user", content: buildPraPrompt(input) }], json: true, check: (raw) => validatePra(raw, input.butir, input.docs) }, onEvent, chain);
}

export function runTanya(input, onEvent, chain) {
  return runChain({ system: SYSTEM_TANYA, messages: buildTanyaMessages(input), json: false, check: validateTanya }, onEvent, chain);
}
