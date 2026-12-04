// Uji ujung ke ujung tiga peran: klien mengajukan -> AI pra-asesmen -> auditor menerbitkan laporan -> klien melihat laporan.
// Pemakaian (server sudah berjalan dengan akun contoh): BASE=http://127.0.0.1:3000 npm run smoke
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
const BASE = process.env.BASE || "http://127.0.0.1:3000";
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "contoh");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (c, m) => { if (!c) { console.error("GAGAL:", m); process.exit(1); } console.log("✓", m); };

async function as(username, password) {
  const r = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password }) });
  if (!r.ok) throw new Error(`login ${username} gagal`);
  const cookie = r.headers.get("set-cookie").split(";")[0];
  return async (url, opt = {}) => {
    const res = await fetch(BASE + url, { ...opt, headers: { cookie, ...(opt.json ? { "content-type": "application/json" } : {}), ...(opt.headers || {}) }, body: opt.json ? JSON.stringify(opt.json) : opt.body });
    const b = await res.json().catch(() => ({}));
    return { status: res.status, ...b, _list: Array.isArray(b) ? b : undefined };
  };
}

const anon = await fetch(BASE + "/api/pengajuan");
ok(anon.status === 401, "tanpa login ditolak (401)");

const admin = await as("admin", "admin123");
let refs; for (let i = 0; i < 40; i++) { refs = (await admin("/api/admin/referensi"))._list; if (refs.every((r) => !["antre", "mengindeks"].includes(r.st))) break; await sleep(500); }
ok(refs.some((r) => r.st === "terindeks"), `admin: berkas referensi terindeks (${refs.map((r) => r.t).join(", ")})`);

const klien = await as("klien", "klien123");
ok((await klien("/api/admin/referensi")).status === 403, "klien tidak bisa membuka menu admin (403)");
const t = await klien("/api/tanya", { method: "POST", json: { pertanyaan: "Apa saja persyaratan dokumen untuk sertifikasi halal?" } });
ok(t.jawaban, `klien: Tanya AI dijawab ${t.dijawabOleh}, sumber teratas ${t.sumber?.[0]?.sumber}`);

const fd = new FormData(); fd.append("skema", "dokumen"); fd.append("pelakuUsaha", "UMKM Dapur Berkah (Cianjur)"); fd.append("produk", "Keripik singkong pedas, nastar nanas");
for (const n of (await fs.readdir(dir)).sort()) fd.append("berkas", new Blob([await fs.readFile(path.join(dir, n))], { type: "text/plain" }), n);
const { id } = await klien("/api/pengajuan", { method: "POST", body: fd });
let p; for (let i = 0; i < 900; i++) { p = await klien("/api/pengajuan/" + id); if (p.status !== "diproses") break; await sleep(1000); }
ok(p.status === "menunggu_review", `klien: pengajuan ${id} selesai dianalisis AI, skor ${p.ai?.skor}% (${p.ai?.dijawabOleh})`);
ok(!p.review, "klien belum melihat tinjauan auditor sebelum laporan terbit");

const auditor = await as("auditor", "auditor123");
const antre = (await auditor("/api/pengajuan"))._list;
ok(antre.some((x) => x.id === id), "auditor: pengajuan muncul di antrean");
ok((await auditor("/api/pengajuan", { method: "POST", body: new FormData() })).status === 403, "auditor tidak bisa membuat pengajuan (403)");
const butir = Object.fromEntries(p.ai.hasil.map((h) => [h.kode, { status: h.status, catatan: h.temuan }]));
butir["D.8"] = { status: "tidak_berlaku", catatan: "Permohonan baru." };
const rv = await auditor(`/api/pengajuan/${id}/review`, { method: "POST", json: { butir, catatanUmum: "Dokumen umumnya lengkap.", bahanCatatan: "Gelatin: minta sertifikat halal pemasok.", rekomendasi: "perlu_perbaikan_dokumen", terbitkan: true } });
ok(rv.status === "laporan_terbit" && rv.laporan?.nomor, `auditor: laporan ${rv.laporan?.nomor} terbit, skor auditor ${rv.review?.skor}%`);

const akhir = await klien("/api/pengajuan/" + id);
ok(akhir.laporan?.nomor === rv.laporan.nomor && akhir.review, "klien: dapat melihat laporan yang terbit");
const log = (await admin("/api/admin/log"))._list;
ok(log.length >= 2, `admin: log mencatat ${log.length} aktivitas`);
