// Login sederhana berbasis sesi (cookie HttpOnly) dengan tiga peran: admin, auditor, klien.
import crypto from "node:crypto";

export const PERAN = ["admin", "auditor", "klien"];
const SESI_JAM = Number(process.env.SESI_JAM || 12);
const sessions = new Map(); // sid -> { userId, exp }

export function hashPassword(pw, salt = crypto.randomBytes(16).toString("hex")) {
  return `${salt}:${crypto.scryptSync(String(pw), salt, 32).toString("hex")}`;
}
export function checkPassword(pw, stored) {
  const [salt, h] = String(stored || "").split(":");
  if (!salt || !h) return false;
  const a = Buffer.from(h, "hex"), b = crypto.scryptSync(String(pw), salt, 32);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Akun contoh dibuat sekali saat data pengguna masih kosong. Ganti sandinya setelah dipakai sungguhan. */
export const AKUN_CONTOH = [
  { username: "admin", password: "admin123", nama: "Admin LPH YHTB", peran: "admin" },
  { username: "auditor", password: "auditor123", nama: "Auditor Halal", peran: "auditor" },
  { username: "klien", password: "klien123", nama: "UMKM Dapur Berkah", peran: "klien", perusahaan: "UMKM Dapur Berkah (Cianjur)" },
];

export function seedUsers(store) {
  if (store.data.users?.length) return false;
  store.data.users = AKUN_CONTOH.map((u) => ({ id: store.nextId(), username: u.username, nama: u.nama, peran: u.peran, perusahaan: u.perusahaan || "", hash: hashPassword(u.password), aktif: true }));
  return true;
}

export const pubUser = (u) => u && ({ id: u.id, username: u.username, nama: u.nama, peran: u.peran, perusahaan: u.perusahaan || "", aktif: u.aktif !== false });

function parseCookies(h = "") {
  return Object.fromEntries(h.split(";").map((p) => p.trim().split("=")).filter((x) => x[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join("="))]));
}

export function login(store, res, username, password) {
  const u = store.data.users.find((x) => x.username === String(username || "").trim().toLowerCase());
  if (!u || u.aktif === false || !checkPassword(password, u.hash)) return null;
  const sid = crypto.randomBytes(24).toString("hex");
  sessions.set(sid, { userId: u.id, exp: Date.now() + SESI_JAM * 3600e3 });
  res.setHeader("Set-Cookie", `sid=${sid}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESI_JAM * 3600}${process.env.COOKIE_SECURE === "1" ? "; Secure" : ""}`);
  return u;
}

export function logout(req, res) {
  const sid = parseCookies(req.headers.cookie).sid;
  if (sid) sessions.delete(sid);
  res.setHeader("Set-Cookie", "sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0");
}

/** Middleware: isi req.user bila sesi sah. */
export function attachUser(store) {
  return (req, res, next) => {
    const sid = parseCookies(req.headers.cookie).sid;
    const s = sid && sessions.get(sid);
    if (s && s.exp > Date.now()) {
      const u = store.data.users.find((x) => x.id === s.userId && x.aktif !== false);
      if (u) req.user = u;
    } else if (s) sessions.delete(sid);
    next();
  };
}

/** Middleware: hanya peran tertentu. */
export function need(...roles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ galat: "Silakan masuk terlebih dahulu." });
    if (roles.length && !roles.includes(req.user.peran)) return res.status(403).json({ galat: "Peran Anda tidak memiliki akses ke fitur ini." });
    next();
  };
}
