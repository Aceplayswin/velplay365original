#!/usr/bin/env bash
# Print the canonical public URLs as KEY=value lines for GITHUB_ENV.
set -euo pipefail

valid_host() {
  [[ "$1" =~ ^[A-Za-z0-9.-]+$ ]] && [[ "$1" != .* ]] && [[ "$1" != *..* ]]
}

DOMAIN="${DOMAIN:-mahakalworld.online}"
API_DOMAIN="${API_DOMAIN:-api.mahakalworld.online}"
ADMIN_DOMAIN="${ADMIN_DOMAIN:-admin.mahakalworld.online}"
AFFILIATE_DOMAIN="${AFFILIATE_DOMAIN:-affiliate.mahakalworld.online}"
AFFILIATE_MANAGER_DOMAIN="${AFFILIATE_MANAGER_DOMAIN:-manager.affiliate.mahakalworld.online}"
AGENT_DOMAIN="${AGENT_DOMAIN:-agent.mahakalworld.online}"

for name in DOMAIN API_DOMAIN ADMIN_DOMAIN AFFILIATE_DOMAIN AFFILIATE_MANAGER_DOMAIN AGENT_DOMAIN; do
  value="${!name}"
  if ! valid_host "$value"; then
    echo "::error::$name contains an invalid host name: $value" >&2
    exit 1
  fi
done

# The production domain set is HTTPS. Certificate issuance is handled on the
# server; TLS_EMAIL is optional because certbot can register without email.
SITE_URL="${SITE_URL:-https://$DOMAIN}"
API_URL="${API_URL:-https://$API_DOMAIN}"
ADMIN_URL="${ADMIN_URL:-https://$ADMIN_DOMAIN}"
AFFILIATE_URL="${AFFILIATE_URL:-https://$AFFILIATE_DOMAIN}"
AFFILIATE_MANAGER_URL="${AFFILIATE_MANAGER_URL:-https://$AFFILIATE_MANAGER_DOMAIN}"
AGENT_URL="${AGENT_URL:-https://$AGENT_DOMAIN}"
WS_URL="${WS_URL:-wss://$API_DOMAIN/ws}"

for name in SITE_URL API_URL ADMIN_URL AFFILIATE_URL AFFILIATE_MANAGER_URL AGENT_URL WS_URL; do
  value="${!name}"
  printf '%s=%s\n' "$name" "${value%/}"
done
