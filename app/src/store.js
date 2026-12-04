// Penyimpanan sederhana berbasis berkas JSON (cukup untuk demo dan uji coba).
import fs from "node:fs/promises";
import path from "node:path";

export class Store {
  constructor(dir) { this.dir = dir; this.file = path.join(dir, "db.json"); this.data = { seq: 0, referensi: [], log: [] }; this.q = Promise.resolve(); }
  async init() {
    await fs.mkdir(path.join(this.dir, "index"), { recursive: true });
    await fs.mkdir(path.join(this.dir, "tmp"), { recursive: true });
    try { this.data = JSON.parse(await fs.readFile(this.file, "utf8")); } catch { await this.save(); }
  }
  nextId() { return ++this.data.seq; }
  save() {
    this.q = this.q.then(async () => {
      const tmp = this.file + ".tmp";
      await fs.writeFile(tmp, JSON.stringify(this.data, null, 2));
      await fs.rename(tmp, this.file);
    });
    return this.q;
  }
  indexPath(id) { return path.join(this.dir, "index", `${id}.json`); }
  async writeIndex(id, chunks) { await fs.writeFile(this.indexPath(id), JSON.stringify(chunks)); }
  async readIndex(id) { try { return JSON.parse(await fs.readFile(this.indexPath(id), "utf8")); } catch { return []; } }
}
