// LPH YHTB v2.0 - Platform RAG pemeriksaan halal dalam satu aplikasi, dengan tiga peran:
//   admin   : unggah berkas referensi (basis pengetahuan), kelola pengguna, lihat log & status AI
//   auditor : meninjau hasil pra-asesmen, memverifikasi per butir, menerbitkan laporan
//   klien   : mengunggah dokumen dan menjalankan simulasi pra-asesmen, melihat laporan
// Semua peran dapat memakai Tanya AI. Mesin AI utama: Qwen.
import express from "express";
import multer from "multer";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { extractPages, extractText, SUPPORTED } from "./src/extract.js";
import { Store } from "./src/store.js";
import { chunk, compact, topChunks, snippet } from "./src/retrieval.js";
import { runPraPemeriksaan, runTanya, providerStatus } from "./src/ai-router.js";
import { PERAN, attachUser, need, login, logout, seedUsers, pubUser, hashPassword, AKUN_CONTOH } from "./src/auth.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const DATA = process.env.DATA_DIR || path.join(here, "data-runtime");
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";
const MAX_DOC_CHARS = Number(process.env.MAX_DOC_CHARS || 60000);
const TOP_K = Number(process.env.TANYA_TOP_K || 6);
const JENIS = ["Profil lembaga", "Regulasi", "Fatwa MUI", "Pedoman / SOP internal", "Checklist audit", "Lainnya"];
const SKEMA_REF = ["umum", "dokumen", "sjph"];
const REKOMENDASI = ["lanjut_audit_lapangan", "perlu_perbaikan_dokumen", "ditolak"];
const STATUS_BUTIR = ["terpenuhi", "sebagian", "belum_terpenuhi", "belum_ada_bukti", "tidak_berlaku"];

const PERSYARATAN = JSON.parse(await fs.readFile(path.join(here, "data", "persyaratan.json"), "utf8"));
const SKEMA = Object.fromEntries(Object.entries(PERSYARATAN).filter(([k]) => !k.startsWith("_")));
const store = new Store(DATA);
await store.init();
store.data.users ||= [];
store.data.pengajuan ||= [];
if (seedUsers(store)) { await store.save(); console.log("Akun contoh dibuat:", AKUN_CONTOH.map((u) => `${u.username}/${u.password}`).join(", ")); }
const upload = multer({ dest: path.join(DATA, "tmp"), limits: { fileSize: 25 * 1024 * 1024, files: 20 } });
const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));
app.use(attachUser(store));
// Data API tidak boleh disimpan di cache peramban (agar setelah keluar, data akun sebelumnya tidak muncul lagi).
app.use("/api", (req, res, next) => { res.setHeader("Cache-Control", "no-store"); next(); });

// Waktu lokal server (mis. WIB), bukan UTC.
const local = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString(); };
const today = () => local().slice(0, 10);
const stamp = () => local().slice(0, 16).replace("T", " ");
const safeName = (s) => String(s).normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 120);
const asyncH = (fn) => (req, res) => fn(req, res).catch((e) => { console.error(e); res.status(500).json({ galat: e.message }); });
const logPush = (row) => { store.data.log.push(row); if (store.data.log.length > 2000) store.data.log.splice(0, store.data.log.length - 2000); };
const trace = (att) => att.map((a) => `${a.provider} ${a.ok ? "✓" : "✗ " + a.reason}`).join(" → ");

/* ---------- Indeks di memori ---------- */
const cache = new Map(); // id -> chunks (dengan _c = teks tanpa spasi)
async function chunksOf(r) {
  if (!cache.has(r.id)) cache.set(r.id, (await store.readIndex(r.id)).map((c) => ({ ...c, refId: r.id, _c: compact(c.text) })));
  return cache.get(r.id);
}
async function activeChunks(filter = () => true) {
  const refs = store.data.referensi.filter((r) => r.aktif && r.status === "terindeks" && filter(r));
  return { refs, chunks: (await Promise.all(refs.map(chunksOf))).flat() };
}

/* ---------- Login ---------- */
app.post("/api/login", asyncH(async (req, res) => {
  const u = login(store, res, req.body.username, req.body.password);
  if (!u) return res.status(401).json({ galat: "Nama pengguna atau sandi salah." });
  res.json(pubUser(u));
}));
app.post("/api/logout", (req, res) => { logout(req, res); res.json({ ok: true }); });
app.get("/api/me", need(), (req, res) => res.json(pubUser(req.user)));
app.post("/api/me/sandi", need(), asyncH(async (req, res) => {
  const pw = String(req.body.sandiBaru || "");
  if (pw.length < 8) return res.status(400).json({ galat: "Sandi baru minimal 8 karakter." });
  req.user.hash = hashPassword(pw); await store.save(); res.json({ ok: true });
}));

/* ---------- Info umum ---------- */
app.get("/api/health", (req, res) => res.json({ ok: true, versi: "2.0.0", penyedia: providerStatus() }));
app.get("/api/status-ai", need(), (req, res) => res.json(providerStatus()));
app.get("/api/skema", need(), (req, res) => res.json(SKEMA));
app.get("/api/statistik", need(), (req, res) => {
  const refs = store.data.referensi.filter((r) => r.status === "terindeks" && r.aktif);
  const mine = req.user.peran === "klien" ? store.data.pengajuan.filter((p) => p.klienId === req.user.id) : store.data.pengajuan;
  res.json({
    referensi: refs.length,
    potongan: refs.reduce((s, r) => s + r.potongan, 0),
    pengajuan: mine.length,
    menungguReview: mine.filter((p) => p.status === "menunggu_review").length,
    laporan: mine.filter((p) => p.status === "laporan_terbit").length,
  });
});

/* ---------- Admin: pengguna ---------- */
app.get("/api/admin/pengguna", need("admin"), (req, res) => res.json(store.data.users.map(pubUser)));
app.post("/api/admin/pengguna", need("admin"), asyncH(async (req, res) => {
  const b = req.body;
  const username = String(b.username || "").trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) return res.status(400).json({ galat: "Nama pengguna 3-32 karakter: huruf kecil, angka, titik, minus, garis bawah." });
  if (store.data.users.some((u) => u.username === username)) return res.status(400).json({ galat: "Nama pengguna sudah dipakai." });
  if (!PERAN.includes(b.peran)) return res.status(400).json({ galat: "Peran tidak dikenal." });
  if (String(b.password || "").length < 8) return res.status(400).json({ galat: "Sandi minimal 8 karakter." });
  const u = { id: store.nextId(), username, nama: String(b.nama || username).slice(0, 120), peran: b.peran, perusahaan: String(b.perusahaan || "").slice(0, 160), hash: hashPassword(b.password), aktif: true };
  store.data.users.push(u); await store.save(); res.status(201).json(pubUser(u));
}));
app.post("/api/admin/pengguna/:id", need("admin"), asyncH(async (req, res) => {
  const u = store.data.users.find((x) => x.id === Number(req.params.id));
  if (!u) return res.status(404).json({ galat: "Pengguna tidak ditemukan." });
  if ("aktif" in req.body) {
    if (u.id === req.user.id && !req.body.aktif) return res.status(400).json({ galat: "Tidak bisa menonaktifkan akun sendiri." });
    u.aktif = !!req.body.aktif;
  }
  if (req.body.password) {
    if (String(req.body.password).length < 8) return res.status(400).json({ galat: "Sandi minimal 8 karakter." });
    u.hash = hashPassword(req.body.password);
  }
  await store.save(); res.json(pubUser(u));
}));

/* ---------- Admin: berkas referensi (basis pengetahuan) ---------- */
const pubRef = (r) => ({ id: r.id, sk: r.skema, t: r.judul, f: r.namaBerkas, j: r.jenis, v: r.versi, use: r.dipakai, st: r.status, ch: r.potongan, hal: r.halaman || null, d: r.diunggah, on: r.aktif, err: r.galat || undefined, pg: r.progres || 0, seed: !!r.bawaan });

app.get("/api/admin/referensi", need("admin"), (req, res) => res.json(store.data.referensi.map(pubRef).reverse()));

app.post("/api/admin/referensi", need("admin"), upload.single("berkas"), asyncH(async (req, res) => {
  const f = req.file; const b = req.body;
  const fail = async (code, msg) => { if (f) await fs.rm(f.path, { force: true }); res.status(code).json({ galat: msg }); };
  if (!f) return fail(400, "Pilih berkas yang akan diunggah.");
  if (!SUPPORTED.includes(path.extname(f.originalname).toLowerCase())) return fail(400, `Format belum didukung. Gunakan ${SUPPORTED.join(", ")}.`);
  if (!SKEMA_REF.includes(b.skema)) return fail(400, "Kategori skema tidak dikenal.");
  if (!JENIS.includes(b.jenis)) return fail(400, "Jenis dokumen tidak dikenal.");
  const dipakai = [].concat(b.dipakai || []).filter((x) => ["pra", "tanya"].includes(x));
  if (!dipakai.length) return fail(400, "Pilih minimal satu penggunaan.");
  const r = await addRef({ src: f.path, move: true, namaBerkas: f.originalname, judul: b.judul, skema: b.skema, jenis: b.jenis, versi: b.versi, dipakai });
  res.status(201).json(pubRef(r));
}));

async function addRef({ src, move, namaBerkas, judul, skema, jenis, versi, dipakai, bawaan = false }) {
  const id = store.nextId();
  const dir = path.join(DATA, "referensi", skema);
  await fs.mkdir(dir, { recursive: true });
  const dest = path.join(dir, `${id}-${safeName(namaBerkas)}`);
  if (move) await fs.rename(src, dest); else await fs.copyFile(src, dest);
  const r = { id, skema, judul: (judul || namaBerkas).trim().slice(0, 200), namaBerkas, path: dest, jenis, versi: (versi || "").trim() || "-", dipakai, status: "antre", potongan: 0, aktif: true, diunggah: today(), bawaan };
  store.data.referensi.push(r); await store.save();
  indexRef(r);
  return r;
}

const findRef = (req) => store.data.referensi.find((x) => x.id === Number(req.params.id));

app.post("/api/admin/referensi/:id/aktif", need("admin"), asyncH(async (req, res) => {
  const r = findRef(req);
  if (!r) return res.status(404).json({ galat: "Referensi tidak ditemukan." });
  r.aktif = !!req.body.aktif; await store.save(); res.json(pubRef(r));
}));

app.post("/api/admin/referensi/:id/indeks-ulang", need("admin"), asyncH(async (req, res) => {
  const r = findRef(req);
  if (!r) return res.status(404).json({ galat: "Referensi tidak ditemukan." });
  indexRef(r); res.json(pubRef(r));
}));

app.delete("/api/admin/referensi/:id", need("admin"), asyncH(async (req, res) => {
  const r = findRef(req);
  if (!r) return res.status(404).json({ galat: "Referensi tidak ditemukan." });
  store.data.referensi = store.data.referensi.filter((x) => x !== r);
  cache.delete(r.id);
  await Promise.all([fs.rm(r.path, { force: true }), fs.rm(store.indexPath(r.id), { force: true })]);
  await store.save(); res.json({ ok: true });
}));

async function indexRef(r) {
  try {
    r.status = "mengindeks"; r.progres = 10; delete r.galat; await store.save();
    const pages = await extractPages(r.path, r.namaBerkas);
    r.progres = 50; await store.save();
    if (pages.reduce((s, p) => s + p.teks.replace(/\s/g, "").length, 0) < 200) throw new Error("Teks tidak terbaca atau terlalu sedikit. Mungkin PDF hasil pindai: jalankan OCR dulu atau unggah versi teks.");
    const parts = [];
    for (const p of pages) for (const t of chunk(p.teks)) parts.push({ text: t, hal: p.hal, sumber: p.hal ? `${r.judul}, hal. ${p.hal}` : `${r.judul} #${parts.length + 1}` });
    await store.writeIndex(r.id, parts);
    cache.delete(r.id);
    Object.assign(r, { status: "terindeks", potongan: parts.length, halaman: pages.some((p) => p.hal) ? pages.length : null, progres: 100 });
  } catch (e) {
    Object.assign(r, { status: "gagal", galat: e.message, potongan: 0 });
  }
  await store.save();
}

app.get("/api/admin/log", need("admin"), (req, res) => res.json([...store.data.log].reverse().slice(0, 300)));

/* ---------- Pencarian (admin, auditor) ---------- */
app.get("/api/cari", need("admin", "auditor"), asyncH(async (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 300);
  const k = Math.min(Number(req.query.k) || 10, 30);
  if (!q) return res.json({ q, hasil: [] });
  const { chunks } = await activeChunks((r) => !req.query.skema || r.skema === req.query.skema);
  const refs = new Map(store.data.referensi.map((r) => [r.id, r]));
  const hasil = topChunks(chunks, q, k).map((c) => ({ sumber: c.sumber, hal: c.hal, refId: c.refId, jenis: refs.get(c.refId)?.jenis, skor: c.score, cuplikan: snippet(c.text, q), teks: c.text }));
  res.json({ q, total: chunks.length, hasil });
}));

/* ---------- Tanya AI (semua peran) ---------- */
app.post("/api/tanya", need(), asyncH(async (req, res) => {
  const pertanyaan = String(req.body.pertanyaan || "").trim().slice(0, 2000);
  if (!pertanyaan) return res.status(400).json({ galat: "Tulis pertanyaan dulu." });
  const riwayat = Array.isArray(req.body.riwayat) ? req.body.riwayat.slice(-6) : [];
  const t0 = Date.now();
  const { chunks } = await activeChunks((r) => r.dipakai.includes("tanya"));
  const prevUser = riwayat.filter((m) => m.role === "user").slice(-1).map((m) => m.content).join(" ");
  let konteks = topChunks(chunks, pertanyaan, TOP_K);
  if (konteks.length < 3 && prevUser) konteks = topChunks(chunks, `${pertanyaan} ${prevUser}`, TOP_K);
  const sumber = konteks.map((c, i) => ({ no: i + 1, sumber: c.sumber, hal: c.hal, refId: c.refId, skor: c.score, cuplikan: snippet(c.text, pertanyaan, 220) }));
  const base = { jenis: "tanya", w: stamp(), u: `${req.user.nama} (${req.user.peran})`, k: pertanyaan.slice(0, 140), sc: null };
  try {
    const out = await runTanya({ pertanyaan, riwayat, konteks });
    logPush({ ...base, by: out.servedBy, tr: trace(out.attempts), dur: `${((Date.now() - t0) / 1000).toFixed(1)} dtk` });
    await store.save();
    res.json({ jawaban: out.result, sumber, dijawabOleh: out.servedBy, percobaan: out.attempts });
  } catch (e) {
    logPush({ ...base, by: "Tidak ada", tr: trace(e.attempts || []) || e.message, dur: `${((Date.now() - t0) / 1000).toFixed(1)} dtk` });
    await store.save();
    res.status(502).json({ galat: e.message, sumber, percobaan: e.attempts || [] });
  }
}));

/* ---------- Pengajuan & pra-asesmen ---------- */
const canSee = (u, p) => u.peran !== "klien" || p.klienId === u.id;
const findP = (req) => store.data.pengajuan.find((p) => p.id === req.params.id);
const skorOf = (hasil) => hasil?.length ? Math.round((hasil.reduce((s, h) => s + (h.status === "terpenuhi" ? 1 : h.status === "sebagian" ? 0.5 : 0), 0) / hasil.filter((h) => h.status !== "tidak_berlaku").length || 0) * 100) : null;

function pubP(p, u, full = false) {
  const base = { id: p.id, pelakuUsaha: p.pelakuUsaha, produk: p.produk, skema: p.skema, skemaLabel: SKEMA[p.skema]?.label, klien: p.klienNama, dibuat: p.dibuat, status: p.status, skorAI: p.ai?.skor ?? null, jumlahBerkas: p.berkas.length, auditor: p.review?.auditorNama || null, nomorLaporan: p.laporan?.nomor || null };
  if (!full) return base;
  const out = { ...base, berkas: p.berkas.map(({ id, nama, ukuran, diunggah }) => ({ id, nama, ukuran, diunggah })), butir: SKEMA[p.skema]?.butir || [], ai: p.ai || null, riwayat: p.riwayat || [] };
  // Klien hanya melihat hasil tinjauan auditor setelah laporan terbit.
  if (u.peran !== "klien" || p.status === "laporan_terbit") { out.review = p.review || null; out.laporan = p.laporan || null; }
  return out;
}

app.get("/api/pengajuan", need(), (req, res) => res.json(store.data.pengajuan.filter((p) => canSee(req.user, p)).map((p) => pubP(p, req.user)).reverse()));

app.get("/api/pengajuan/:id", need(), (req, res) => {
  const p = findP(req);
  if (!p || !canSee(req.user, p)) return res.status(404).json({ galat: "Pengajuan tidak ditemukan." });
  res.json(pubP(p, req.user, true));
});

async function saveFiles(p, files) {
  const dir = path.join(DATA, "pengajuan", p.id);
  await fs.mkdir(dir, { recursive: true });
  for (const f of files) {
    const n = p.berkas.length + 1;
    const dest = path.join(dir, `DOC-${n}-${safeName(f.originalname)}`);
    await fs.rename(f.path, dest);
    p.berkas.push({ id: `DOC-${n}`, nama: f.originalname, path: dest, ukuran: f.size, diunggah: stamp() });
  }
}

app.post("/api/pengajuan", need("klien"), upload.array("berkas", 20), asyncH(async (req, res) => {
  const files = req.files || [];
  const cleanup = () => Promise.all(files.map((f) => fs.rm(f.path, { force: true })));
  if (!SKEMA[req.body.skema]) { await cleanup(); return res.status(400).json({ galat: "Skema tidak dikenal." }); }
  if (!files.length) return res.status(400).json({ galat: "Unggah minimal satu dokumen." });
  const bad = files.find((f) => !SUPPORTED.includes(path.extname(f.originalname).toLowerCase()));
  if (bad) { await cleanup(); return res.status(400).json({ galat: `Format ${bad.originalname} belum didukung. Gunakan ${SUPPORTED.join(", ")}.` }); }
  store.data.nomorPengajuan = (store.data.nomorPengajuan || 0) + 1;
  const p = {
    id: `PA-${new Date().getFullYear()}-${String(store.data.nomorPengajuan).padStart(4, "0")}`,
    klienId: req.user.id, klienNama: req.user.nama,
    pelakuUsaha: String(req.body.pelakuUsaha || req.user.perusahaan || req.user.nama).slice(0, 160),
    produk: String(req.body.produk || "").slice(0, 200),
    skema: req.body.skema, dibuat: stamp(), status: "diproses", berkas: [], riwayat: [{ w: stamp(), oleh: req.user.nama, aksi: "Pengajuan dibuat dan dokumen diunggah" }],
  };
  await saveFiles(p, files);
  store.data.pengajuan.push(p); await store.save();
  res.status(202).json({ id: p.id });
  runAnalysis(p, req.user);
}));

app.post("/api/pengajuan/:id/berkas", need("klien"), upload.array("berkas", 20), asyncH(async (req, res) => {
  const files = req.files || [];
  const p = findP(req);
  if (!p || p.klienId !== req.user.id) { await Promise.all(files.map((f) => fs.rm(f.path, { force: true }))); return res.status(404).json({ galat: "Pengajuan tidak ditemukan." }); }
  if (p.status === "laporan_terbit") { await Promise.all(files.map((f) => fs.rm(f.path, { force: true }))); return res.status(400).json({ galat: "Laporan sudah terbit. Buat pengajuan baru untuk dokumen tambahan." }); }
  if (!files.length) return res.status(400).json({ galat: "Pilih dokumen tambahan." });
  await saveFiles(p, files);
  p.riwayat.push({ w: stamp(), oleh: req.user.nama, aksi: `Menambah ${files.length} dokumen dan menjalankan ulang pra-asesmen` });
  p.status = "diproses"; await store.save();
  res.status(202).json({ id: p.id });
  runAnalysis(p, req.user);
}));

app.post("/api/pengajuan/:id/jalankan", need("klien", "auditor"), asyncH(async (req, res) => {
  const p = findP(req);
  if (!p || !canSee(req.user, p)) return res.status(404).json({ galat: "Pengajuan tidak ditemukan." });
  if (p.status === "diproses") return res.status(409).json({ galat: "Pra-asesmen sedang berjalan." });
  if (p.status === "laporan_terbit") return res.status(400).json({ galat: "Laporan sudah terbit." });
  p.riwayat.push({ w: stamp(), oleh: req.user.nama, aksi: "Menjalankan ulang pra-asesmen AI" });
  p.status = "diproses"; await store.save();
  res.status(202).json({ id: p.id });
  runAnalysis(p, req.user);
}));

app.get("/api/pengajuan/:id/berkas/:doc", need(), asyncH(async (req, res) => {
  const p = findP(req);
  const d = p && canSee(req.user, p) && p.berkas.find((b) => b.id === req.params.doc);
  if (!d) return res.status(404).json({ galat: "Berkas tidak ditemukan." });
  res.download(d.path, d.nama);
}));

app.post("/api/pengajuan/:id/review", need("auditor"), asyncH(async (req, res) => {
  const p = findP(req);
  if (!p) return res.status(404).json({ galat: "Pengajuan tidak ditemukan." });
  if (p.status === "diproses") return res.status(409).json({ galat: "Tunggu pra-asesmen AI selesai." });
  if (p.status === "laporan_terbit") return res.status(400).json({ galat: "Laporan sudah terbit dan tidak dapat diubah." });
  const b = req.body || {};
  const butir = {};
  for (const x of SKEMA[p.skema].butir) {
    const r = b.butir?.[x.kode] || {};
    const ai = p.ai?.hasil?.find((h) => h.kode === x.kode);
    butir[x.kode] = { status: STATUS_BUTIR.includes(r.status) ? r.status : ai?.status || "belum_ada_bukti", catatan: String(r.catatan ?? ai?.temuan ?? "").slice(0, 1000) };
  }
  if (b.terbitkan && !REKOMENDASI.includes(b.rekomendasi)) return res.status(400).json({ galat: "Pilih rekomendasi sebelum menerbitkan laporan." });
  p.review = {
    auditorId: req.user.id, auditorNama: req.user.nama, butir,
    bahanCatatan: String(b.bahanCatatan || "").slice(0, 2000),
    catatanUmum: String(b.catatanUmum || "").slice(0, 3000),
    rekomendasi: REKOMENDASI.includes(b.rekomendasi) ? b.rekomendasi : "",
    diperbarui: stamp(),
  };
  p.review.skor = skorOf(Object.entries(butir).map(([kode, v]) => ({ kode, status: v.status })));
  if (b.terbitkan) {
    store.data.nomorLaporan = (store.data.nomorLaporan || 0) + 1;
    p.laporan = { nomor: `LAP/LPH-YHTB/${String(store.data.nomorLaporan).padStart(3, "0")}/${new Date().getFullYear()}`, terbit: stamp(), oleh: req.user.nama };
    p.status = "laporan_terbit";
    p.riwayat.push({ w: stamp(), oleh: req.user.nama, aksi: `Laporan ${p.laporan.nomor} diterbitkan` });
  } else {
    p.status = "ditinjau";
    p.riwayat.push({ w: stamp(), oleh: req.user.nama, aksi: "Tinjauan auditor disimpan (draf)" });
  }
  await store.save();
  res.json(pubP(p, req.user, true));
}));

async function runAnalysis(p, user) {
  const t0 = Date.now();
  const progres = [];
  const say = (m) => { progres.push(m); p.ai = { ...(p.ai || {}), progres: [...progres] }; };
  const { label, butir } = SKEMA[p.skema];
  const percobaan = [];
  p.ai = { progres: [], mulai: stamp() };
  try {
    say(`Membaca ${p.berkas.length} dokumen…`);
    const docs = [];
    for (const b of p.berkas) {
      try {
        const teks = await extractText(b.path, b.nama);
        if (!teks) { say(`Lewati ${b.nama}: teks kosong (mungkin hasil pindai).`); continue; }
        docs.push({ id: b.id, judul: b.nama, teks });
      } catch (e) { say(`Lewati ${b.nama}: ${e.message}`); }
    }
    if (!docs.length) throw new Error("Tidak ada dokumen yang teksnya dapat dibaca.");
    const total = docs.reduce((s, d) => s + d.teks.length, 0);
    const dipangkas = total > MAX_DOC_CHARS;
    if (dipangkas) {
      say(`Dokumen panjang (${total.toLocaleString("id-ID")} karakter). Memilih bagian yang paling relevan untuk tiap butir…`);
      const budget = Math.floor(MAX_DOC_CHARS / docs.length);
      for (const d of docs) {
        const parts = chunk(d.teks).map((text, k) => ({ text, k }));
        const picked = new Map();
        for (const r of butir) for (const c of topChunks(parts, `${r.judul} ${r.persyaratan}`, 2)) picked.set(c.k, c.text);
        let acc = ""; for (const k of [...picked.keys()].sort((a, b) => a - b)) { if ((acc + picked.get(k)).length > budget) break; acc += picked.get(k) + "\n[...]\n"; }
        d.teks = acc || d.teks.slice(0, budget);
      }
    }
    const { refs, chunks } = await activeChunks((r) => r.dipakai.includes("pra") && (r.skema === p.skema || r.skema === "umum"));
    const acuan = new Map();
    for (const r of butir) for (const c of topChunks(chunks, `${r.judul} ${r.persyaratan}`, 1)) acuan.set(c.sumber, c);
    say(`Mengambil acuan dari ${refs.length} berkas referensi (${acuan.size} potongan).`);
    const out = await runPraPemeriksaan({ skema: label, butir, docs, acuan: [...acuan.values()] }, (ev) => {
      if (ev.type === "start") say(`[${ev.provider}] mengirim permintaan…`);
      if (ev.type === "done") say(`[${ev.provider}] jawaban valid (${(ev.ms / 1000).toFixed(1)} dtk).`);
      if (ev.type === "fail") say(`[${ev.provider}] gagal: ${ev.reason} → beralih ke penyedia berikutnya`);
      if (ev.type !== "start") percobaan.push(ev);
    });
    say("Selesai.");
    p.ai = { ...p.ai, hasil: out.result.hasil, bahanKritis: out.result.bahanKritis, dijawabOleh: out.servedBy, dipangkas, acuan: [...acuan.keys()], skor: skorOf(out.result.hasil), selesai: stamp() };
    p.status = p.review ? "ditinjau" : "menunggu_review";
    p.riwayat.push({ w: stamp(), oleh: out.servedBy, aksi: `Pra-asesmen AI selesai, skor ${p.ai.skor}%` });
  } catch (e) {
    say(`Gagal: ${e.message}`);
    p.ai = { ...p.ai, galat: e.message };
    p.status = "gagal";
    p.riwayat.push({ w: stamp(), oleh: "Sistem", aksi: `Pra-asesmen gagal: ${e.message}` });
    if (e.attempts) percobaan.splice(0, percobaan.length, ...e.attempts);
  }
  p.ai.percobaan = percobaan;
  p.ai.durasi = ((Date.now() - t0) / 1000).toFixed(1);
  logPush({ jenis: "pra", w: stamp(), u: `${user.nama} (${user.peran})`, k: `${p.id} · ${p.pelakuUsaha} · ${label}`, by: p.ai.dijawabOleh || "Tidak ada", tr: trace(percobaan), dur: `${p.ai.durasi} dtk`, sc: p.ai.skor ?? null });
  await store.save();
}

/* ---------- Berkas referensi bawaan (Company Profile) ---------- */
async function seed() {
  if (store.data.diisiAwal) return;
  const dir = path.join(here, "data", "seed");
  let meta = [];
  try { meta = JSON.parse(await fs.readFile(path.join(dir, "seed.json"), "utf8")); } catch { /* tidak ada berkas bawaan */ }
  for (const m of meta) {
    try { await addRef({ ...m, src: path.join(dir, m.berkas), move: false, namaBerkas: m.berkas, bawaan: true }); console.log(`Berkas referensi bawaan dimasukkan: ${m.judul}`); }
    catch (e) { console.error(`Gagal memasukkan berkas bawaan ${m.berkas}: ${e.message}`); }
  }
  store.data.diisiAwal = true; await store.save();
}
await seed();
// Pengajuan yang terputus karena server dimulai ulang ditandai agar bisa dijalankan ulang.
for (const p of store.data.pengajuan) if (p.status === "diproses") { p.status = "gagal"; p.ai = { ...(p.ai || {}), galat: "Server dimulai ulang saat pra-asesmen berjalan. Jalankan ulang." }; }
await store.save();

/* ---------- Tampilan ---------- */
app.use(express.static(path.join(here, "public"), { index: "index.html" }));

app.listen(PORT, HOST, () => console.log(`LPH YHTB berjalan di http://${HOST}:${PORT}`));
