#!/usr/bin/env bash
# Idempotent bootstrap for the Velplay365 application server.
set -euo pipefail

APP_DIR="${APP_DIR:-/var/www/velplay365}"
DEPLOY_USER="${DEPLOY_USER:-${SUDO_USER:-ubuntu}}"
NODE_MAJOR="${NODE_MAJOR:-20}"
ENABLE_TLS="${ENABLE_TLS:-1}"
LOCAL_DB="${LOCAL_DB:-1}"
case "${MYSQL_REMOTE_ACCESS:-1}" in
  1|true|TRUE|yes|on) MYSQL_REMOTE_ACCESS=1 ;;
  *) MYSQL_REMOTE_ACCESS=0 ;;
esac

log() { printf '\n==> %s\n' "$*"; }

# True when systemd knows the unit (aliases included). Not written as
# `systemctl list-unit-files | grep -q`: under pipefail, grep exits on its first
# match, systemctl dies of SIGPIPE writing its last line, and the test fails.
unit_exists() {
  local state
  state="$(systemctl show -p LoadState --value "$1" 2>/dev/null)" || return 1
  [[ -n "$state" && "$state" != not-found ]]
}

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

# Add a 2 GB swap file when the instance has no swap at all. It is created
# before the package installs so MySQL and native wheel builds have headroom.
if ! awk 'NR > 1 { found = 1 } END { exit !found }' /proc/swaps; then
  log "Adding 2 GB swap at /swapfile"
  if ! swapon /swapfile 2>/dev/null; then
    rm -f /swapfile
    fallocate -l 2G /swapfile || dd if=/dev/zero of=/swapfile bs=1M count=2048
    chmod 600 /swapfile
    mkswap /swapfile
    swapon /swapfile
  fi
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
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

rm -f /etc/nginx/sites-enabled/default
systemctl enable --now nginx

if [[ "$LOCAL_DB" == 1 ]]; then
  db_service=""
  for service in mysql mysqld mariadb; do
    if unit_exists "${service}.service"; then
      # Resolve aliases (mysqld -> mariadb) because systemctl refuses to enable them.
      db_service="$(systemctl show -p Id --value "${service}.service")"
      break
    fi
  done
  if [[ -z "$db_service" ]]; then
    echo "MySQL was installed but no mysql, mysqld or mariadb service exists" >&2
    systemctl list-unit-files 'mysql*' 'mariadb*' >&2 || true
    exit 1
  fi
  systemctl enable --now "$db_service"

  # Remote access: listen on every interface instead of 127.0.0.1. The
  # distribution's config files (mysqld.cnf, 50-server.cnf) are changed in
  # place from bind-address = 127.0.0.1 to 0.0.0.0, and a drop-in that sorts
  # after them sets the same value, so it also wins over any other address.
  # remote-deploy.sh renames the application account to MYSQL_USER@'%'.
  db_conf_dir=""
  for dir in /etc/mysql/mysql.conf.d /etc/mysql/mariadb.conf.d /etc/my.cnf.d; do
    if [[ -d "$dir" ]]; then
      db_conf_dir="$dir"
      break
    fi
  done
  if [[ -z "$db_conf_dir" ]]; then
    echo "Cannot find the MySQL server configuration directory" >&2
    exit 1
  fi
  remote_conf="$db_conf_dir/zz-velplay365-remote.cnf"
  remote_conf_body=$'# Managed by .github/deploy/server-setup.sh (MYSQL_REMOTE_ACCESS).\n[mysqld]\nbind-address = 0.0.0.0'
  restart_db=0
  if [[ "$MYSQL_REMOTE_ACCESS" == 1 ]]; then
    bind_from='127\.0\.0\.1'
    bind_to='0.0.0.0'
  else
    bind_from='0\.0\.0\.0'
    bind_to='127.0.0.1'
  fi
  # Anchored at the line start, so mysqlx-bind-address is left alone.
  bind_line="^([[:space:]]*bind[-_]address[[:space:]]*=[[:space:]]*)${bind_from}[[:space:]]*$"
  for conf in /etc/mysql/my.cnf /etc/mysql/conf.d/*.cnf /etc/mysql/mysql.conf.d/*.cnf \
      /etc/mysql/mariadb.conf.d/*.cnf /etc/my.cnf /etc/my.cnf.d/*.cnf; do
    [[ -f "$conf" && "$conf" != "$remote_conf" ]] || continue
    if grep -Eq "$bind_line" "$conf"; then
      log "Setting bind-address = $bind_to in $conf"
      # /etc/mysql/my.cnf is a symlink managed by update-alternatives.
      sed -E -i --follow-symlinks "s/${bind_line}/\\1${bind_to}/" "$conf"
      restart_db=1
    fi
  done
  if [[ "$MYSQL_REMOTE_ACCESS" == 1 ]]; then
    if [[ "$(cat "$remote_conf" 2>/dev/null)" != "$remote_conf_body" ]]; then
      log "Enabling MySQL remote access on port 3306"
      printf '%s\n' "$remote_conf_body" > "$remote_conf"
      chmod 644 "$remote_conf"
      restart_db=1
    fi
    if command -v ufw >/dev/null 2>&1 && [[ "$(ufw status 2>/dev/null)" == *"Status: active"* ]]; then
      ufw allow 3306/tcp
    fi
    if command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
      firewall-cmd --permanent --add-port=3306/tcp
      firewall-cmd --reload
    fi
  elif [[ -f "$remote_conf" ]]; then
    log "Disabling MySQL remote access"
    rm -f "$remote_conf"
    restart_db=1
  fi
  running_bind() { mysql --batch --skip-column-names -e 'SELECT @@bind_address' 2>/dev/null || true; }
  # Empty (unknown) when the query fails; only a known local address counts.
  local_only_bind() { [[ -n "$1" && "$1" != 0.0.0.0 && "$1" != '*' && "$1" != '::' ]]; }
  # A changed file only takes effect after a restart, including one an earlier
  # deploy wrote without restarting.
  if [[ "$MYSQL_REMOTE_ACCESS" == 1 ]] && local_only_bind "$(running_bind)"; then
    restart_db=1
  fi
  if [[ "$restart_db" == 1 ]]; then
    systemctl restart "$db_service"
  fi
  if [[ "$MYSQL_REMOTE_ACCESS" == 1 ]]; then
    bind_now="$(running_bind)"
    if local_only_bind "$bind_now"; then
      echo "MySQL still listens on $bind_now instead of 0.0.0.0. bind-address settings:" >&2
      grep -rnE '^[[:space:]]*bind[-_]address' /etc/mysql /etc/my.cnf /etc/my.cnf.d 2>/dev/null >&2 || true
      exit 1
    elif [[ -z "$bind_now" ]]; then
      echo "WARNING: cannot read MySQL's bind_address; check that it listens on 0.0.0.0:3306"
    else
      log "MySQL listens on $bind_now:3306"
    fi
  fi
fi

if command -v certbot >/dev/null 2>&1; then
  install -d -m 755 /etc/letsencrypt/renewal-hooks/deploy
  cat > /etc/letsencrypt/renewal-hooks/deploy/reload-nginx <<'EOF'
#!/usr/bin/env sh
systemctl reload nginx
EOF
  chmod 755 /etc/letsencrypt/renewal-hooks/deploy/reload-nginx
  for timer in certbot.timer certbot-renew.timer; do
    if unit_exists "$timer"; then
      systemctl enable --now "$timer"
      break
    fi
  done
fi

install -d -m 755 /var/www
install -d -m 755 -o "$DEPLOY_USER" -g "$DEPLOY_USER" "$APP_DIR"
chown -R "$DEPLOY_USER:$DEPLOY_USER" "$APP_DIR"

log "Server setup complete (node $(node -v), python $(python3 --version 2>&1), pm2 $(pm2 -v | tail -n1))"
