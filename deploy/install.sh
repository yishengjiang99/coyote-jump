#!/usr/bin/env bash
# Install or update Coyote Jump on the grepawk.com host. Run as root from the checkout:
#   git clone https://github.com/yishengjiang99/coyote-jump /opt/coyote-jumper   (first time)
#   bash /opt/coyote-jumper/deploy/install.sh                                    (every update; does git pull)
# Idempotent. Never prints the API key. Backs up the nginx site before editing, runs nginx -t, and
# restores the backup if the check fails.
set -euo pipefail
APP=/opt/coyote-jumper
WEB=/var/www/jumper
SITE=/etc/nginx/sites-available/finalcut
FINALCUT_ENV=/home/finalcut/apps/pages/finalcut/.env
ENVFILE=/etc/coyote-jumper.env
SNIPPET=/etc/nginx/snippets/coyote-jumper.locations.conf

cd "$APP"
git pull --ff-only -q || echo "git pull skipped"

# 0. Node dependencies (MCP SDK). Never install dev deps.
if [ -f package-lock.json ]; then
  npm ci --omit=dev --no-audit --no-fund
else
  npm install --omit=dev --no-audit --no-fund
fi

# 1. static files (only what the browser needs)
mkdir -p "$WEB"
rsync -a --delete --exclude='.git' --include='/index.html' --include='/style.css' --include='/tools.json' \
  --include='/src/***' --include='/examples/***' --include='/schema/***' --include='/docs/***' --exclude='*' "$APP/" "$WEB/"
chmod -R a+rX "$WEB"

# 2. env file: copy only XAI_API_TOKEN from finalcut's env (value never printed)
if [ ! -s "$ENVFILE" ] || ! grep -q '^XAI_API_TOKEN=.' "$ENVFILE"; then
  umask 077
  grep -m1 '^XAI_API_TOKEN=' "$FINALCUT_ENV" > "$ENVFILE"
  chmod 600 "$ENVFILE"; chown root:root "$ENVFILE"
fi
echo "env file: $(stat -c '%a %U:%G' "$ENVFILE"), XAI_API_TOKEN lines: $(grep -c '^XAI_API_TOKEN=.' "$ENVFILE")"

# 3. systemd unit
install -m 644 "$APP/deploy/coyote-jumper.service" /etc/systemd/system/coyote-jumper.service
systemctl daemon-reload
systemctl enable coyote-jumper >/dev/null 2>&1 || true
systemctl restart coyote-jumper

# 4. nginx: snippet + one include line in the grepawk.com server block
mkdir -p /root/nginx-backups
BK=/root/nginx-backups/finalcut.coyote-jumper.$(date +%Y%m%d%H%M%S)
cp -a "$SITE" "$BK.site"
if [ -f "$SNIPPET" ]; then cp -a "$SNIPPET" "$BK.snippet"; fi
echo "nginx backup: $BK.site"

install -m 644 "$APP/deploy/nginx-jumper.locations.conf" "$SNIPPET"
if ! grep -q 'BEGIN coyote-jumper' "$SITE"; then
  grep -q '^    # Serve static files' "$SITE" || { echo "nginx anchor not found in $SITE; not editing"; exit 1; }
  python3 - "$SITE" <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
block = "    # BEGIN coyote-jumper (managed by coyote-jump deploy/install.sh)\n    include /etc/nginx/snippets/coyote-jumper.locations.conf;\n    # END coyote-jumper\n\n"
anchor = "    # Serve static files"
i = s.index(anchor)
open(p, 'w').write(s[:i] + block + s[i:])
PY
fi
if ! nginx -t 2>/dev/null; then
  echo "nginx -t failed, restoring backup"
  cp -a "$BK.site" "$SITE"
  if [ -f "$BK.snippet" ]; then cp -a "$BK.snippet" "$SNIPPET"; fi
  nginx -t
  exit 1
fi
systemctl reload nginx
ok=0
for i in 1 2 3 4 5 6 8 10; do
  if curl -fsS http://127.0.0.1:8793/jumper/api/health; then echo; ok=1; break; fi
  sleep 1
done
[ "$ok" = 1 ] || { echo "health check failed"; exit 1; }
echo "installed: https://grepawk.com/jumper/"
