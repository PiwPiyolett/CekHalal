// Pencarian potongan teks yang relevan (BM25 ringan).
// Frekuensi kata dihitung pada teks yang spasinya dihapus, sehingga teks PDF yang spasinya
// berantakan (misalnya "Lemba ga Pemeriksa", "y a ng") tetap dapat ditemukan.
const STOP = new Set(
  ("dan yang di ke dari untuk dengan atau pada dalam ini itu adalah oleh sebagai tidak akan harus telah apa apakah bagaimana " +
    "berapa siapa kapan mana kenapa mengapa saja ada juga bisa dapat kami kita saya anda nya lah kah " +
    "the of and to in for a an is are be by on with what how").split(" "),
);

const norm = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "");
export const compact = (s) => norm(s).replace(/[^a-z0-9]/g, "");

export function tokens(s) {
  return norm(s).replace(/[^a-z0-9.\s]/g, " ").split(/\s+/).map((w) => w.replace(/^\.+|\.+$/g, "")).filter((w) => w.length > 2 && !STOP.has(w));
}

export function chunk(text, size = 1200, overlap = 150) {
  const out = [];
  const paras = text.split(/\n\s*\n/);
  let buf = "";
  for (const p of paras) {
    if ((buf + "\n\n" + p).length > size && buf) {
      out.push(buf.trim());
      buf = buf.slice(-overlap) + "\n\n" + p;
    } else buf = buf ? buf + "\n\n" + p : p;
    while (buf.length > size * 1.6) { out.push(buf.slice(0, size)); buf = buf.slice(size - overlap); }
  }
  if (buf.trim()) out.push(buf.trim());
  return out;
}

function count(hay, needle) {
  let n = 0, i = hay.indexOf(needle);
  while (i >= 0) { n++; i = hay.indexOf(needle, i + needle.length); }
  return n;
}

/** chunks: [{text, ...meta}] -> k potongan teratas untuk query, masing-masing dengan skor */
export function topChunks(chunks, query, k = 3) {
  const q = [...new Set(tokens(query).map(compact).filter((w) => w.length > 2))];
  if (!q.length || !chunks.length) return [];
  const N = chunks.length;
  const comp = chunks.map((c) => c._c || compact(c.text));
  const lens = comp.map((c) => c.length / 6 || 1);
  const avg = lens.reduce((s, x) => s + x, 0) / N || 1;
  const df = Object.fromEntries(q.map((w) => [w, comp.filter((t) => t.includes(w)).length]));
  return chunks
    .map((c, i) => {
      let score = 0;
      for (const w of q) {
        const f = count(comp[i], w);
        if (!f) continue;
        const idf = Math.log(1 + (N - df[w] + 0.5) / (df[w] + 0.5));
        score += idf * ((f * 2.2) / (f + 1.2 * (0.25 + 0.75 * (lens[i] / avg))));
      }
      const { _c, ...rest } = c;
      return { ...rest, score: Math.round(score * 100) / 100 };
    })
    .filter((c) => c.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
}

/** Potongan cuplikan di sekitar kata kunci pertama yang cocok (untuk halaman Pencarian). */
export function snippet(text, query, len = 260) {
  const t = String(text).replace(/\s+/g, " ");
  const low = norm(t);
  let at = -1;
  for (const w of tokens(query)) { at = low.indexOf(w); if (at >= 0) break; }
  if (at < 0) return t.slice(0, len) + (t.length > len ? "…" : "");
  const start = Math.max(0, at - Math.floor(len / 3));
  return (start > 0 ? "…" : "") + t.slice(start, start + len) + (start + len < t.length ? "…" : "");
}
