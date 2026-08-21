#!/usr/bin/env bash
set -euo pipefail

supabase_dir="/opt/ist719/supabase"
edge_dir="/opt/ist719/edge"

cd "$supabase_dir"
docker compose up -d \
  db \
  auth \
  rest \
  storage \
  imgproxy \
  meta \
  studio \
  api-gw

cd "$edge_dir"
docker compose up -d

echo "IST719 backend containers started."
