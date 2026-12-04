#!/usr/bin/env bash
# Instalasi LPH YHTB v2.0 di Ubuntu Server 22.04 / 24.04.
# Pemakaian (dari folder rag-lph-halal):
#   sudo DOMAIN=portal.namadomain.co.id ./deploy/install.sh            # Qwen lewat API
#   sudo DOMAIN=portal.namadomain.co.id ./deploy/install.sh --ollama   # + Qwen lokal lewat Ollama
set -euo pipefail
[[ $EUID -eq 0 ]] || { echo "Jalankan dengan sudo."; exit 1; }
HERE="$(cd "$(dirname "$0")/.." && pwd)"
DOMAIN="${DOMAIN:-_}"
WITH_OLLAMA=0; [[ "${1:-}" == "--ollama" ]] && WITH_OLLAMA=1
OLLAMA_MODEL="${OLLAMA_MODEL:-qwen2.5:7b}"

echo "==> 1/7 Paket sistem"
apt-get update -y
apt-get install -y nginx apache2-utils ufw fail2ban curl ca-certificates unattended-upgrades

echo "==> 2/7 Node.js 22"
if ! command -v node >/dev/null || [[ "$(node -v | cut -d. -f1 | tr -d v)" -lt 20 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
node -v

echo "==> 3/7 Pengguna layanan dan folder"
id lph &>/dev/null || adduser --system --group --no-create-home lph
mkdir -p /opt/lph-portal /var/lib/lph-portal /etc/lph-portal
rm -rf /opt/lph-portal/app
cp -r "$HERE/app" /opt/lph-portal/app
rm -rf /opt/lph-portal/app/node_modules /opt/lph-portal/app/data-runtime
chown -R lph:lph /var/lib/lph-portal
chmod 750 /var/lib/lph-portal

echo "==> 4/7 Dependensi aplikasi"
cd /opt/lph-portal/app
npm ci --omit=dev
chown -R root:lph /opt/lph-portal/app && chmod -R o-rwx /opt/lph-portal/app

echo "==> 5/7 Konfigurasi"
if [[ ! -f /etc/lph-portal/lph.env ]]; then
  cp "$HERE/deploy/lph.env.example" /etc/lph-portal/lph.env
  sed -i "s#^\# DATA_DIR=.*#DATA_DIR=/var/lib/lph-portal#" /etc/lph-portal/lph.env
  if [[ $WITH_OLLAMA -eq 1 ]]; then
    sed -i "s#^QWEN_BASE_URL=https.*#QWEN_BASE_URL=http://127.0.0.1:11434/v1#; s#^QWEN_MODEL=qwen-plus#QWEN_MODEL=$OLLAMA_MODEL#; s#^AI_TIMEOUT_MS=.*#AI_TIMEOUT_MS=600000#" /etc/lph-portal/lph.env
  fi
fi
chown lph:lph /etc/lph-portal/lph.env && chmod 600 /etc/lph-portal/lph.env
cp "$HERE/deploy/lph-portal.service" /etc/systemd/system/
cp "$HERE/deploy/lph-proxy.conf" /etc/nginx/lph-proxy.conf
sed "s/NAMA_DOMAIN/$DOMAIN/" "$HERE/deploy/nginx-lph.conf" > /etc/nginx/sites-available/lph-portal
ln -sf /etc/nginx/sites-available/lph-portal /etc/nginx/sites-enabled/lph-portal
rm -f /etc/nginx/sites-enabled/default
nginx -t

echo "==> 6/7 Ollama (opsional)"
if [[ $WITH_OLLAMA -eq 1 ]]; then
  command -v ollama >/dev/null || curl -fsSL https://ollama.com/install.sh | sh
  systemctl enable --now ollama
  ollama pull "$OLLAMA_MODEL"
else
  echo "Dilewati. Tambahkan --ollama untuk memasang Qwen lokal."
fi

echo "==> 7/7 Firewall dan layanan"
ufw allow OpenSSH
ufw allow 'Nginx Full'
ufw --force enable
systemctl daemon-reload
systemctl enable --now lph-portal
systemctl reload nginx
sleep 2
curl -fsS http://127.0.0.1:3000/api/health && echo

cat <<MSG

Selesai.
- Isi kunci API di /etc/lph-portal/lph.env, lalu: sudo systemctl restart lph-portal
- Buka http://$DOMAIN, masuk dengan akun contoh admin/admin123, lalu GANTI semua sandi akun contoh di menu Pengguna
- Aktifkan HTTPS: sudo apt install -y certbot python3-certbot-nginx && sudo certbot --nginx -d $DOMAIN
MSG
