// AI SIMULASI (bukan Qwen sungguhan) untuk peragaan tanpa kunci API.
// Meniru endpoint chat completions format OpenAI seperti Qwen/DashScope/Ollama.
// - Tanya AI: menyusun jawaban ekstraktif dari potongan konteks teratas, lengkap dengan nomor rujukan.
// - Pra-pemeriksaan: menilai tiap butir dengan pencocokan kata kunci pada dokumen pelaku usaha.
// Pemakaian: PORT=4010 node test/simulasi-ai.js, lalu jalankan server dengan
//   QWEN_BASE_URL=http://127.0.0.1:4010/v1 QWEN_MODEL=simulasi npm start
import http from "node:http";
const port = Number(process.env.PORT || 4010);

// Rapikan spasi PDF yang pecah ("y a ng" -> "yang") dengan kamus kata kecil: gabungkan potongan bila hasilnya kata yang dikenal.
const KATA=new Set(("yang dan dalam lembaga yayasan menengah mendapatkan masyarakat pertama memenuhi menjadi agama nama bahan produk kami telah berada naungan didirikan tahun dengan tujuan menyediakan usaha melakukan pemeriksaan untuk mendapatkan sertifikasi bagi produknya oleh pembina berfokus membantu para pelaku mengembangkan usahanya sesuai standar semestinya maret kemudian sertifikat akreditasi badan penyelenggaraan penyelenggara jaminan kementerian republik indonesia status pratama tersertifikasi memiliki auditor bersertifikat terdaftar serta lulus kompetensi diselenggarakan hingga awal saat ini menangani beberapa tersebar seperti lainnya pengesahan kemenkumham kemenkumhan diharapkan mampu menjamin kehalalan melalui pengujian terhadap diajukan layanan memastikan bahwa ditetapkan meningkatkan kepercayaan bersertifikasi halal hadir rangka mikro kecil terakreditasi sejak cianjur pembaharuan pembaruan edaran ada sistem penyelia dokumen daftar proses pengelolaan salinan izin jika surat permohonan formulir pendaftaran aspek legal bekerjasama laboratorium mekanisme dibagi tahapan baik terdapat bumi janganlah kamu mengikuti langkah setan sesungguhnya musuh nyata bagimu makanlah makanan wahai manusia ruang lingkup").split(" "));
function rapikan(s){const w=s.replace(/\s+/g," ").trim().split(" ");const out=[];
for(let i=0;i<w.length;){let done=false;for(let n=Math.min(5,w.length-i);n>=2;n--){const seg=w.slice(i,i+n);const j=seg.join("");const core=j.toLowerCase().replace(/^[^a-z]+|[^a-z]+$/g,"");
 if(KATA.has(core)&&!seg.every(x=>KATA.has(x.toLowerCase().replace(/[^a-z]/g,"")))){out.push(j);i+=n;done=true;break}}
 if(!done){out.push(w[i]);i++}}return out.join(" ")}

function jawabTanya(prompt) {
  const ctx = prompt.split("<konteks>")[1]?.split("</konteks>")[0] || "";
  const q = (prompt.split("Pertanyaan:").pop() || "").trim();
  const blocks = [...ctx.matchAll(/\[(\d+)\] \(([^)]+)\)\n([\s\S]*?)(?=\n\n---\n\n|\s*$)/g)].map((m) => ({ n: m[1], sumber: m[2], teks: rapikan(m[3].replace(/^LPH Halal Toyyib Barokah\s*/gm, "")) }));
  if (!blocks.length) return "Informasi tersebut belum ada di basis pengetahuan. Silakan unggah dokumen terkait di menu Basis pengetahuan.";
  const pakai = blocks.slice(0, 2);
  const isi = pakai.map((b) => {
    const t = b.teks.length > 520 ? b.teks.slice(0, 520).replace(/\s\S*$/, "") + "…" : b.teks;
    return `- ${t} [${b.n}]`;
  }).join("\n");
  return `Berdasarkan basis pengetahuan LPH, berikut informasi yang paling relevan untuk pertanyaan "${q}":\n${isi}\n\n*(Jawaban simulasi: disusun dari potongan sumber teratas. Dengan Qwen sungguhan, jawaban akan dirangkum dalam kalimat yang lebih alami.)*`;
}

const KUNCI = {
  "D.1": [/surat permohonan/i], "D.2": [/formulir pendaftaran/i, /identitas/i], "D.3": [/\bNIB\b/i, /nomor induk berusaha/i],
  "D.4": [/penyelia halal/i], "D.5": [/daftar (produk|bahan)/i, /bahan baku/i], "D.6": [/proses (produksi|pengolahan)/i, /diagram alir/i],
  "D.7": [/sistem jaminan produk halal|SJPH/i], "D.8": [/sertifikat halal sebelumnya|pembaruan/i], "D.9": [/PIRT|BPOM|izin edar/i],
  "S.1": [/kebijakan halal/i, /penyelia halal/i, /sosialisasi|pelatihan/i], "S.2": [/bahan/i, /bersertifikat halal/i],
  "S.3": [/fasilitas|peralatan|dapur/i, /penyimpanan|disimpan/i, /terpisah|pemisahan|tidak dipakai untuk/i], "S.4": [/nama produk/i, /kemasan|dikemas/i],
  "S.5": [/audit internal/i, /kaji ulang|evaluasi/i],
};
const KRITIS = [
  [/gelatin/i, "Gelatin", "Umumnya dari hewan; sumber dan bukti halalnya perlu diverifikasi."],
  [/mentega|butter/i, "Mentega", "Turunan susu; perlu cek sertifikat halal (bisa mengandung bahan tambahan hewani)."],
  [/perisa|flavou?r/i, "Perisa", "Perisa dapat memakai pelarut alkohol atau bahan turunan hewan."],
  [/emulsifier|lesitin/i, "Emulsifier", "Bisa berasal dari lemak hewani."],
  [/shortening|lemak/i, "Lemak / shortening", "Sumber lemak perlu dipastikan nabati atau hewani halal."],
  [/rhum|rum\b|mirin|arak|alkohol/i, "Alkohol / khamr", "Tidak boleh dipakai; perlu klarifikasi."],
  [/daging|ayam potong|kaldu/i, "Produk hewani", "Perlu bukti penyembelihan halal atau sertifikat halal pemasok."],
];

function jawabPra(prompt) {
  const butir = [...prompt.matchAll(/^- ([A-Z]\.\d+): /gm)].map((m) => m[1]);
  const docs = [...prompt.matchAll(/<dokumen id="([^"]+)" judul="[^"]*">\n([\s\S]*?)\n<\/dokumen>/g)].map((m) => ({ id: m[1], teks: m[2] }));
  const hasil = butir.map((k) => {
    const pola = KUNCI[k] || [];
    const kena = pola.filter((p) => docs.some((d) => p.test(d.teks)));
    const bukti = [...new Set(docs.filter((d) => pola.some((p) => p.test(d.teks))).map((d) => d.id))];
    const r = pola.length ? kena.length / pola.length : 0;
    let status = r >= 1 ? "terpenuhi" : r > 0 ? "sebagian" : "belum_ada_bukti";
    const semua = docs.map((d) => d.teks).join(" ");
    let khusus = "";
    if (k === "S.2" && /merek belum dicantumkan|belum ada sertifikat/i.test(semua)) status = "sebagian";
    if (k === "D.9" && /belum memiliki PIRT/i.test(semua)) { status = "sebagian"; khusus = "Izin edar PIRT ada untuk keripik singkong, tetapi nastar nanas belum memiliki PIRT."; }
    if (k === "D.8" && /permohonan baru/i.test(semua)) khusus = "Surat menyebut permohonan baru, sehingga salinan sertifikat halal sebelumnya tidak diperlukan; cukup dicatat.";
    if (k === "S.5" && status === "belum_ada_bukti") khusus = "Manual SJPH belum memuat mekanisme audit internal maupun kaji ulang manajemen.";
    const temuan = khusus || (status === "terpenuhi" ? "Dokumen memuat informasi yang diminta butir ini." : status === "sebagian" ? (k === "S.2" ? "Sebagian bahan sudah bersertifikat halal, tetapi ada bahan yang sumber atau bukti halalnya belum dicantumkan." : "Dokumen hanya memuat sebagian informasi yang diminta butir ini.") : "Tidak ditemukan informasi untuk butir ini di dokumen yang diunggah.");
    return { kode: k, status, temuan, bukti: status === "belum_ada_bukti" ? [] : bukti };
  });
  const bahan_kritis = [];
  for (const [p, bahan, alasan] of KRITIS) { const d = docs.find((x) => p.test(x.teks)); if (d) bahan_kritis.push({ bahan, alasan, dokumen: d.id }); }
  return JSON.stringify({ skema: "simulasi", hasil, bahan_kritis });
}

http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const reqBody = JSON.parse(body || "{}");
    const last = reqBody.messages?.at(-1)?.content || "";
    const prompt = typeof last === "string" ? last : last.map((b) => b.text || "").join("");
    const content = prompt.includes("Butir yang dinilai") ? jawabPra(prompt) : jawabTanya(prompt);
    setTimeout(() => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ id: "sim", object: "chat.completion", created: 0, model: "simulasi", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }] }));
    }, 900);
  });
}).listen(port, "127.0.0.1", () => console.log(`AI simulasi di http://127.0.0.1:${port}/v1`));
