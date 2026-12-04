// Menjalankan LPH YHTB dengan AI simulasi (tanpa kunci Qwen) di semua sistem operasi: npm run mock-sim
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
const app = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const sim = spawn(process.execPath, ["test/simulasi-ai.js"], { cwd: app, stdio: "inherit", env: { ...process.env, PORT: process.env.SIM_PORT || "4010" } });
const srv = spawn(process.execPath, ["server.js"], { cwd: app, stdio: "inherit", env: { ...process.env, DATA_DIR: "data-simulasi", QWEN_BASE_URL: `http://127.0.0.1:${process.env.SIM_PORT || 4010}/v1`, QWEN_MODEL: "simulasi", PORT: process.env.APP_PORT || "3030" } });
console.log(`Buka http://127.0.0.1:${process.env.APP_PORT || 3030} (tekan Ctrl+C untuk berhenti)`);
const stop = () => { sim.kill(); srv.kill(); process.exit(0); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
srv.on("exit", stop);
