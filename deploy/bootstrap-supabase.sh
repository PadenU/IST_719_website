#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 2 ]]; then
  echo "Usage: $0 <public-api-url> <site-url>" >&2
  exit 2
fi

public_api_url="${1%/}"
site_url="${2%/}/"
supabase_dir="/opt/ist719/supabase"

if [[ ! -d "$supabase_dir" ]]; then
  echo "Supabase directory not found: $supabase_dir" >&2
  exit 1
fi

# The EC2 instance has 4 GiB RAM and no swap. A small swap file prevents the
# Docker stack from being killed during image startup or database migrations.
if ! swapon --show=NAME --noheadings | grep -q .; then
  if [[ ! -e /swapfile ]]; then
    timestamp="$(date +%Y%m%d%H%M%S)"
    sudo cp -a /etc/fstab "/etc/fstab.ist719.bak.${timestamp}"
    sudo fallocate -l 2G /swapfile
    sudo chmod 600 /swapfile
    sudo mkswap /swapfile >/dev/null
  fi
  sudo swapon /swapfile
  if ! grep -qE '^/swapfile[[:space:]]' /etc/fstab; then
    echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
  fi
fi

cd "$supabase_dir"

if [[ ! -f .env ]]; then
  cp .env.example .env
  sh utils/generate-keys.sh --update-env >/dev/null
fi

set_env() {
  local key="$1"
  local value="$2"
  if grep -q "^${key}=" .env; then
    sed -i "s|^${key}=.*$|${key}=${value}|" .env
  else
    printf '%s=%s\n' "$key" "$value" >> .env
  fi
}

set_env SUPABASE_PUBLIC_URL "$public_api_url"
set_env API_EXTERNAL_URL "${public_api_url}/auth/v1"
set_env SITE_URL "$site_url"
set_env ADDITIONAL_REDIRECT_URLS "${site_url}**"
set_env ENABLE_EMAIL_AUTOCONFIRM true
set_env API_GW_HTTP_PORT '127.0.0.1:8000'
set_env STUDIO_DEFAULT_ORGANIZATION IST719
set_env STUDIO_DEFAULT_PROJECT IST719-Course

chmod 600 .env

echo "Bootstrap configuration complete."
echo "Public API URL: $public_api_url"
echo "Site URL: $site_url"
echo "Swap:"
swapon --show
echo "Secret file permissions:"
stat -c '%a %U:%G %n' .env
