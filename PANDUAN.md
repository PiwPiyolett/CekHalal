# LPH YHTB v2.0 · Panduan

Platform pra-asesmen halal dalam satu aplikasi untuk LPH YHTB (Yayasan Halal Toyyib Barokah). Aplikasi ini dikembangkan dari Portal LSSM (RAG ISO) v0.1. Mesin AI utamanya Qwen.

## Peran dan alur

```
Klien unggah dokumen ──► AI (Qwen) simulasi pra-asesmen ──► Auditor verifikasi per butir ──► Laporan terbit ──► Klien lihat laporan
                                   ▲
                 Admin unggah berkas referensi (acuan AI)
```

| Peran | Akun contoh | Menu |
|---|---|---|
| **Admin** | `admin` / `admin123` | **Berkas referensi** (unggah, indeks, aktif/nonaktif, hapus), **Pengguna** (tambah akun, ganti sandi, nonaktifkan), **Semua pengajuan** (hanya baca), **Log & status AI**, Tanya AI, Pencarian |
| **Auditor** | `auditor` / `auditor123` | **Antrean pra-asesmen**: membuka hasil AI, memverifikasi status dan catatan tiap butir, mencatat bahan kritis, memilih rekomendasi, **Simpan draf** atau **Terbitkan laporan** (nomor `LAP/LPH-YHTB/001/2026`, bisa dicetak atau disimpan sebagai PDF). Juga Tanya AI dan Pencarian referensi. |
| **Klien** | `klien` / `klien123` | **Ajukan pra-asesmen** (unggah dokumen dan pilih skema), **Pengajuan saya** (progres, hasil simulasi AI, tambah dokumen, jalankan ulang simulasi, lihat laporan setelah terbit), Tanya AI |

Akun contoh dibuat otomatis saat data masih kosong. **Ganti sandinya atau nonaktifkan** di menu Pengguna sebelum aplikasi dipakai sungguhan.

Klien hanya melihat pengajuannya sendiri. Catatan auditor baru terlihat oleh klien setelah laporan terbit. Laporan yang sudah terbit tidak dapat diubah.

## Skema pra-asesmen

Butir pemeriksaan ada di `app/data/persyaratan.json`:

- **Kelengkapan dokumen permohonan**: 9 butir, diambil dari daftar persyaratan di Company Profile hal. 7.
- **Kriteria SJPH**: 5 kriteria (komitmen, bahan, proses produk halal, produk, pemantauan dan evaluasi).

Isinya ringkasan buatan sendiri, bukan kutipan regulasi, sehingga perlu dicek dan disesuaikan oleh lembaga. Untuk setiap butir, AI memberi status, temuan, dan dokumen bukti. AI juga menandai bahan kritis seperti gelatin, mentega, perisa, emulsifier, alkohol, dan produk hewani.

## Menjalankan di Mac / laptop

Kebutuhan: Node.js 20 atau lebih baru.

1. Salin `app/.env.example` menjadi `app/.env`, lalu isi salah satu dari dua pilihan berikut:
   - **Qwen API**: isi `DASHSCOPE_API_KEY` dengan kunci dari Alibaba Cloud Model Studio.
   - **Qwen lokal (Ollama)**: jalankan `ollama pull qwen2.5:3b` (untuk RAM 8 GB). Setelah itu isi `QWEN_BASE_URL=http://127.0.0.1:11434/v1`, `QWEN_MODEL=qwen2.5:3b`, dan `AI_TIMEOUT_MS=600000`.
2. Klik dua kali `Mulai-LPH-YHTB.command`, lalu buka http://127.0.0.1:3000.

### Simulasi tanpa kunci Qwen

Klik dua kali `Mulai-Simulasi.command`, lalu buka http://127.0.0.1:3030. Di sini AI diganti **AI simulasi** yang menyalin potongan sumber dan mencocokkan kata kunci. Di aplikasi, penyedianya tertulis "AI simulasi (bukan Qwen)". Data simulasi disimpan terpisah di `app/data-simulasi/`.

Contoh kasus ada di `app/test/contoh/` (UMKM Dapur Berkah, 3 dokumen). Tangkapan layar alur lengkap ketiga peran ada di `simulasi/v2-peran/`.

Untuk uji otomatis ujung ke ujung ketiga peran, jalankan perintah berikut saat server sedang berjalan dengan akun contoh:

```bash
cd app && BASE=http://127.0.0.1:3030 npm run smoke
```

## Memasang di Ubuntu Server

Dari folder `lph-yhtb`:

```bash
sudo DOMAIN=halal.namadomain.co.id ./deploy/install.sh
```

Tambahkan `--ollama` bila ingin memakai Qwen lokal. Kunci API diisi di `/etc/lph-portal/lph.env`, lalu jalankan `sudo systemctl restart lph-portal`. Untuk HTTPS, jalankan `sudo certbot --nginx -d halal.namadomain.co.id`, lalu isi `COOKIE_SECURE=1` di `.env`.

## Data yang perlu dicadangkan

| Lokasi | Isi |
|---|---|
| `app/data-runtime/` (laptop) atau `/var/lib/lph-portal` (server) | Pengguna, pengajuan beserta dokumen klien, hasil AI, tinjauan auditor, laporan, berkas referensi, indeks, dan log |
| `app/data/seed/` | Berkas referensi bawaan (Company Profile). Berkas ini hanya dimasukkan sekali, yaitu saat data masih kosong. |
| `app/data/persyaratan.json` | Butir pra-asesmen |

## Catatan

- Halaman PDF yang hanya berupa gambar (sertifikat, foto, logo) tidak memiliki teks sehingga tidak dapat dicari. Unggah versi teks atau hasil OCR-nya.
- Hasil AI dan laporan pra-asesmen adalah alat bantu. Laporan ini bukan sertifikat halal. Penetapan kehalalan tetap dilakukan melalui audit lapangan dan sidang fatwa.
- Agar Tanya AI dan pra-asesmen makin tajam, admin sebaiknya menambah berkas referensi seperti regulasi JPH, kriteria SJPH BPJPH, fatwa MUI terkait, dan SOP internal.
