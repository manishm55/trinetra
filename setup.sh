#!/usr/bin/env bash
set -e

# ==============================================================================
#  Trinetra RDF System - One-Click Linux Setup & Deployment Script
# ==============================================================================

echo "======================================================================"
echo "          Starting Trinetra Linux Setup & Deployment                  "
echo "======================================================================"

# 1. Ensure script is run with root privileges
if [ "$EUID" -ne 0 ]; then
  echo "[!] Please run this script with sudo: sudo ./setup.sh"
  exit 1
fi

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
echo "[i] Project Directory: $PROJECT_DIR"

# 2. Install System Dependencies & Build Tools
echo "----------------------------------------------------------------------"
echo "[+] Updating system packages and installing build essentials..."
apt update -y
apt install -y build-essential python3 curl git nginx ufw

# 3. Check / Install Node.js v20 LTS
if ! command -v node &> /dev/null; then
    echo "[+] Node.js not detected. Installing Node.js 20 LTS..."
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
    apt install -y nodejs
else
    echo "[i] Node.js version $(node -v) is already installed."
fi

# 4. Install PM2 Globally
if ! command -v pm2 &> /dev/null; then
    echo "[+] Installing PM2 process manager..."
    npm install -g pm2
else
    echo "[i] PM2 is already installed."
fi

# 5. Build Backend
echo "----------------------------------------------------------------------"
echo "[+] Setting up Backend..."
cd "$PROJECT_DIR/backend"
echo "[+] Installing backend npm dependencies (compiling native modules)..."
npm install

echo "[+] Building backend TypeScript..."
npm run build

# 6. Start Backend via PM2 & Enable Auto-Start on System Boot
echo "[+] Starting Backend service with PM2..."
# Stop existing PM2 process if running
pm2 delete trinetra-backend 2>/dev/null || true
# Start backend
pm2 start dist/server.js --name "trinetra-backend"
pm2 save

echo "[+] Enabling Backend startup on Linux boot..."
# Detect systemd path and set up PM2 service dynamically
PM2_PATH=$(which pm2)
$PM2_PATH startup systemd -u root --hp /root --force || true
pm2 save

# 7. Build Frontend
echo "----------------------------------------------------------------------"
echo "[+] Setting up Frontend..."
cd "$PROJECT_DIR/frontend"
echo "[+] Installing frontend npm dependencies..."
npm install

echo "[+] Building frontend static bundle (Vite)..."
npm run build

# 8. Configure Nginx & Enable Auto-Start on Boot
echo "----------------------------------------------------------------------"
echo "[+] Configuring Nginx Reverse Proxy..."

NGINX_CONF="/etc/nginx/sites-available/trinetra"

cat << 'EOF' > "$NGINX_CONF"
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;

    # Serve Frontend Static Files
    location / {
        root /var/www/trinetra/frontend/dist;
        index index.html;
        try_files $uri $uri/ /index.html;
    }

    # Backend API Proxy
    location /api/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }

    # WebSocket Support (Socket.io)
    location /socket.io/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "Upgrade";
        proxy_set_header Host $host;
    }
}
EOF

# Link current directory to /var/www/trinetra if not already linked/copied
if [ "$PROJECT_DIR" != "/var/www/trinetra" ]; then
    echo "[+] Linking project directory to /var/www/trinetra..."
    mkdir -p /var/www
    rm -rf /var/www/trinetra
    ln -s "$PROJECT_DIR" /var/www/trinetra
fi

# Enable site configuration
rm -f /etc/nginx/sites-enabled/default
ln -sf /etc/nginx/sites-available/trinetra /etc/nginx/sites-enabled/trinetra

# Test, enable auto-start, and restart Nginx
nginx -t
systemctl enable nginx
systemctl restart nginx

# 9. Configure Firewall
echo "----------------------------------------------------------------------"
echo "[+] Configuring Firewall (UFW)..."
ufw allow OpenSSH || true
ufw allow 'Nginx Full' || true
echo "y" | ufw enable || true

# 10. Summary & Output
SERVER_IP=$(hostname -I | awk '{print $1}')

echo "======================================================================"
echo "          Trinetra System Successfully Installed & Running!           "
echo "======================================================================"
echo ""
echo "  Frontend URL : http://$SERVER_IP/"
echo "  Backend Status: Active (PM2)"
echo ""
echo "  Useful Commands:"
echo "    - Check backend logs   : pm2 logs trinetra-backend"
echo "    - Restart backend      : pm2 restart trinetra-backend"
echo "    - Check Nginx status   : systemctl status nginx"
echo ""
echo "======================================================================"
