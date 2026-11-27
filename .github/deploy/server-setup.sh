#!/usr/bin/env bash
# Idempotent bootstrap for the Mahakal World application server.
set -euo pipefail

APP_DIR="${APP_DIR:-/var/www/mahakalworld}"
DEPLOY_USER="${DEPLOY_USER:-${SUDO_USER:-ubuntu}}"
NODE_MAJOR="${NODE_MAJOR:-20}"
ENABLE_TLS="${ENABLE_TLS:-1}"
LOCAL_DB="${LOCAL_DB:-1}"

log() { printf '\n==> %s\n' "$*"; }

if [[ "$(id -u)" -ne 0 ]]; then
  echo "server-setup.sh must run as root" >&2
  exit 1
fi
if ! id "$DEPLOY_USER" >/dev/null 2>&1; then
  echo "Deploy user '$DEPLOY_USER' does not exist" >&2
  exit 1
fi

if command -v cloud-init >/dev/null 2>&1; then
  cloud-init status --wait >/dev/null 2>&1 || true
fi

if command -v apt-get >/dev/null 2>&1; then
  PKG=apt
  export DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=a
  APT=(apt-get -y -o DPkg::Lock::Timeout=600)
  "${APT[@]}" update
  "${APT[@]}" install --no-install-recommends \
    ca-certificates curl gnupg rsync openssl tar git \
    build-essential pkg-config python3 python3-dev python3-pip python3-venv \
    default-libmysqlclient-dev nginx
  if [[ "$LOCAL_DB" == 1 ]]; then
    "${APT[@]}" install --no-install-recommends mysql-server mysql-client
  else
    "${APT[@]}" install --no-install-recommends default-mysql-client
  fi
  if [[ "$ENABLE_TLS" == 1 ]]; then
    "${APT[@]}" install --no-install-recommends certbot
  fi
elif command -v dnf >/dev/null 2>&1; then
  PKG=dnf
  dnf install -y \
    ca-certificates curl-minimal rsync openssl tar git gcc gcc-c++ make pkgconf-pkg-config \
    python3 python3-devel python3-pip nginx mariadb105-devel
  if [[ "$LOCAL_DB" == 1 ]]; then
    dnf install -y mariadb105-server || dnf install -y mariadb-server
  else
    dnf install -y mariadb105 || dnf install -y mariadb
  fi
  if [[ "$ENABLE_TLS" == 1 ]]; then
    dnf install -y certbot || true
  fi
else
  echo "Unsupported OS: apt-get or dnf is required" >&2
  exit 1
fi

current_node_major=""
if command -v node >/dev/null 2>&1; then
  current_node_major="$(node -p 'process.versions.node.split(".")[0]')"
fi
if [[ "$current_node_major" != "$NODE_MAJOR" ]]; then
  log "Installing Node.js ${NODE_MAJOR}.x"
  if [[ "$PKG" == apt ]]; then
    curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
    "${APT[@]}" install nodejs
  else
    curl -fsSL "https://rpm.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
    dnf install -y nodejs
  fi
fi

if ! command -v pm2 >/dev/null 2>&1; then
  log "Installing PM2"
  npm install -g pm2@latest
fi

# Small instances cannot build native Python wheels and run six processes
# reliably without swap. Add it once when RAM is under 4 GB.
mem_kb="$(awk '/MemTotal/ {print $2}' /proc/meminfo)"
if [[ "$mem_kb" -lt 4000000 ]] && ! swapon --show | grep -q .; then
  log "Adding 4 GB swap"
  if [[ ! -f /swapfile ]]; then
    fallocate -l 4G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=4096
    chmod 600 /swapfile
    mkswap /swapfile
  fi
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

rm -f /etc/nginx/sites-enabled/default
systemctl enable --now nginx

if [[ "$LOCAL_DB" == 1 ]]; then
  for service in mysql mysqld mariadb; do
    if systemctl list-unit-files "${service}.service" 2>/dev/null | grep -q "^${service}.service"; then
      systemctl enable --now "$service"
      break
    fi
  done
fi

if command -v certbot >/dev/null 2>&1; then
  install -d -m 755 /etc/letsencrypt/renewal-hooks/deploy
  cat > /etc/letsencrypt/renewal-hooks/deploy/reload-nginx <<'EOF'
#!/usr/bin/env sh
systemctl reload nginx
EOF
  chmod 755 /etc/letsencrypt/renewal-hooks/deploy/reload-nginx
  for timer in certbot.timer certbot-renew.timer; do
    if systemctl list-unit-files "$timer" 2>/dev/null | grep -q "^${timer}"; then
      systemctl enable --now "$timer"
      break
    fi
  done
fi

install -d -m 755 /var/www
install -d -m 755 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$APP_DIR"
chown -R "$DEPLOY_USER:$DEPLOY_USER" "$APP_DIR"

log "Server setup complete (node $(node -v), python $(python3 --version 2>&1), pm2 $(pm2 -v | tail -n1))"
