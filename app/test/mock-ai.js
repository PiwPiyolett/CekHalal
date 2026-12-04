// Server AI tiruan yang meniru endpoint chat completions (format OpenAI, dipakai Qwen/DashScope/Ollama)
// untuk uji tanpa kunci API.
// Pemakaian: MOCK_MODE=ok|gagal|tidak_valid PORT=4010 node test/mock-ai.js
import http from "node:http";
const mode = process.env.MOCK_MODE || "ok";
const port = Number(process.env.PORT || 4010);
http.createServer((req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    if (mode === "gagal") { res.writeHead(503, { "content-type": "application/json" }); return res.end(JSON.stringify({ error: { message: "layanan sibuk (tiruan)" } })); }
    const reqBody = JSON.parse(body);
    const last = reqBody.messages.at(-1).content;
    const prompt = typeof last === "string" ? last : last.map((b) => b.text || "").join("");
    let content;
    if (prompt.includes("Butir yang dinilai")) {
      const kode = [...prompt.matchAll(/^- ([A-Z]\.\d+): /gm)].map((m) => m[1]);
      const docs = [...prompt.matchAll(/<dokumen id="([^"]+)"/g)].map((m) => m[1]);
      let hasil = kode.map((k, i) => ({ kode: k, status: ["terpenuhi", "sebagian", "belum_ada_bukti"][i % 3], temuan: `Pengamatan tiruan untuk butir ${k}.`, bukti: i % 3 === 2 ? [] : [docs[0]] }));
      if (mode === "tidak_valid") hasil = hasil.slice(1);
      const bahan_kritis = /gelatin/i.test(prompt) ? [{ bahan: "Gelatin", alasan: "Sumber hewan perlu dibuktikan halal (tiruan).", dokumen: docs[0] }] : [];
      content = JSON.stringify({ skema: "tiruan", hasil, bahan_kritis });
    } else {
      const n = (prompt.match(/^\[\d+\] \(/gm) || []).length;
      content = n ? `Jawaban tiruan berdasarkan basis pengetahuan [1]${n > 1 ? "[2]" : ""}.` : "Informasi itu belum ada di basis pengetahuan (tiruan).";
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ id: "mock", object: "chat.completion", created: 0, model: "mock", choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content } }] }));
  });
}).listen(port, "127.0.0.1", () => console.log(`AI tiruan (${mode}) di http://127.0.0.1:${port}/v1`));
