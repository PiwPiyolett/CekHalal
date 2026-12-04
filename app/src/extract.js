// Ubah berkas unggahan menjadi teks polos.
import fs from "node:fs/promises";
import path from "node:path";
import mammoth from "mammoth";
import { extractText as pdfText, getDocumentProxy } from "unpdf";

export const SUPPORTED = [".pdf", ".docx", ".txt", ".md", ".csv"];

/** Mengembalikan daftar halaman [{hal, teks}]. Berkas selain PDF dianggap satu halaman (hal = null). */
export async function extractPages(filePath, originalName) {
  const ext = path.extname(originalName || filePath).toLowerCase();
  if (ext === ".pdf") {
    const pdf = await getDocumentProxy(new Uint8Array(await fs.readFile(filePath)));
    const { text } = await pdfText(pdf, { mergePages: false });
    return text.map((t, i) => ({ hal: i + 1, teks: clean(t) })).filter((p) => p.teks);
  }
  if (ext === ".docx") {
    const { value } = await mammoth.extractRawText({ path: filePath });
    return [{ hal: null, teks: clean(value) }];
  }
  if ([".txt", ".md", ".csv"].includes(ext)) {
    return [{ hal: null, teks: clean(await fs.readFile(filePath, "utf8")) }];
  }
  throw new Error(`Format ${ext || "tanpa ekstensi"} belum didukung. Gunakan PDF, DOCX, TXT, MD, atau CSV.`);
}

export async function extractText(filePath, originalName) {
  const pages = await extractPages(filePath, originalName);
  return pages.map((p) => (p.hal ? `[Hal. ${p.hal}]\n${p.teks}` : p.teks)).join("\n\n");
}

function clean(t) {
  return String(t || "").replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}
