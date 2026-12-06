#!/usr/bin/env bash
set -euo pipefail

# Read-only preflight inspection for an existing EC2 instance.
# Checks OS, Node.js, web server (Nginx/Caddy/Apache), running services, and free ports
# without modifying any existing files or processes.

echo "=== OS & Architecture ==="
cat /etc/os-release | grep -E '^(NAME|VERSION_ID)=' || true
uname -m

echo ""
echo "=== Listening TCP Ports ==="
sudo ss -tulpn | grep LISTEN || true

echo ""
echo "=== Node.js & Process Managers ==="
node -v 2>/dev/null || echo "node: not installed"
npm -v 2>/dev/null || echo "npm: not installed"
pm2 list 2>/dev/null || echo "pm2: not running or not installed"
docker ps --format "table {{.Names}}\t{{.Ports}}\t{{.Status}}" 2>/dev/null || echo "docker: not running or not installed"

echo ""
echo "=== Web Server Sites (Nginx / Caddy / Apache) ==="
if command -v nginx >/dev/null 2>&1; then
  nginx -v
  ls -la /etc/nginx/sites-enabled 2>/dev/null || true
  ls -la /etc/nginx/conf.d 2>/dev/null || true
elif command -v caddy >/dev/null 2>&1; then
  caddy version
else
  echo "Neither nginx nor caddy detected in PATH"
fi
