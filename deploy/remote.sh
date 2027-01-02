#!/usr/bin/env bash
# Runs on the server; started by deploy.sh. Usage: remote.sh DOMAIN
# Everything it creates: ~/vansha, one container named vansha, one nginx site, and the database vansha (see db.sh).
set -euo pipefail
umask 077
DOMAIN=$1
BASE=$HOME/vansha
cd "$BASE"
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
die() { printf '\n\033[31mStopped: %s\033[0m\n' "$*" >&2; exit 1; }

command -v docker >/dev/null || die "Docker is not installed on this server."
DOCKER=(docker)
docker info >/dev/null 2>&1 || DOCKER=(sudo docker)
"${DOCKER[@]}" compose version >/dev/null 2>&1 || die "The Docker Compose plugin is missing. Install it with: sudo apt install docker-compose-v2"
compose() { "${DOCKER[@]}" compose --env-file "$BASE/.env" -f "$BASE/compose.yaml" "$@"; }

free_mb=$(df -Pm / | awk 'NR==2 {print $4}')
[ "$free_mb" -ge 1500 ] || die "only ${free_mb} MB of disk is free; about 1500 MB is needed. Nothing was changed."

# a site for this name that we did not make is left alone
SITE=/etc/nginx/sites-available/vansha
names=$(sudo nginx -T 2>/dev/null | awk '/^# configuration file /{f=$4; next} !/^[ \t]*#/ && /server_name[ \t]/{print f, $0}' | grep -v "/vansha:" || true)
if grep -E "server_name[^;]*[ \t]${DOMAIN//./\\.}([ \t;]|$)" <<<"$names" >/dev/null; then
  die "nginx already has a site for $DOMAIN. Choose another name, or remove that site first. Nothing was changed."
fi

if [ ! -f .env ]; then
  say "First run: creating passwords and picking a free port"
  port=4010
  while ss -tlnH "sport = :$port" | grep -q . || grep -qsx "HOST_PORT=$port" "$HOME"/*/.env; do port=$((port + 1)); done
  printf 'DB_PASSWORD=%s\nHOST_PORT=%s\n' "$(openssl rand -hex 24)" "$port" > .env
fi
[ -f app.env ] || printf 'JWT_SECRET=%s\nKEY_ENCRYPTION_SECRET=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > app.env
# the address can change between runs, the secrets must not
grep -v '^APP_URL=' app.env > app.env.new
echo "APP_URL=https://$DOMAIN" >> app.env.new
mv app.env.new app.env
port=$(sed -n 's/^HOST_PORT=//p' .env)

say "Building and starting the app"
if [ -f root-db.done ]; then bash db.sh backup; else bash db.sh make; fi
compose build --quiet app
if [ -f transfer.json ]; then
  say "Copying your accounts and trees"
  compose run --rm -T --no-deps app node dist/transfer.js import < transfer.json || echo "The data already on the server was kept as it is."
  rm -f transfer.json
fi
compose up -d app
for i in $(seq 1 30); do
  curl -fsS "http://127.0.0.1:$port/api/auth/me" >/dev/null 2>&1 && break
  if [ "$i" = 30 ]; then compose logs --tail 30 app; die "the app did not start; its last messages are above."; fi
  sleep 1
done
compose logs --tail 5 --no-log-prefix app | grep -E '^Email' || true
# old copies of our own image only
"${DOCKER[@]}" image prune -f --filter "label=com.docker.compose.project=vansha" >/dev/null || true

# checked before nginx is touched, so changing the name cannot take a working site down
if ! grep -q "server_name $DOMAIN;" "$SITE" 2>/dev/null || ! sudo grep -q "ssl_certificate " "$SITE"; then
  mine=$(curl -4fsS --max-time 10 https://api.ipify.org 2>/dev/null || true)
  points_to=$(getent ahostsv4 "$DOMAIN" | awk 'NR==1 {print $1}' || true)
  if [ -z "$points_to" ]; then
    die "$DOMAIN does not exist in DNS yet. Add an A record for it pointing to ${mine:-this server}, wait a few minutes, and run the same command again. The app itself is already running."
  fi
  [ -z "$mine" ] || [ "$points_to" = "$mine" ] || echo "Note: $DOMAIN points to $points_to, not directly to this server ($mine). That is fine behind Cloudflare; otherwise fix the DNS record."
fi

if [ ! -f "$SITE" ] || ! grep -q "server_name $DOMAIN;" "$SITE"; then
  say "Adding $DOMAIN to nginx"
  [ -f "$SITE" ] && sudo cp "$SITE" "$SITE.previous"
  ipv6=""
  if ss -6 -tlnH "sport = :80" 2>/dev/null | grep -q .; then ipv6="listen [::]:80;"; fi
  sudo tee "$SITE" >/dev/null <<NGINX
server {
    listen 80;
    $ipv6
    server_name $DOMAIN;

    # tree files with photos can be large
    client_max_body_size 25m;

    location / {
        proxy_pass http://127.0.0.1:$port;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 180s;
    }
}
NGINX
  sudo chmod 644 "$SITE"
  sudo ln -sfn "$SITE" /etc/nginx/sites-enabled/vansha
  if ! sudo nginx -t; then
    sudo rm -f /etc/nginx/sites-enabled/vansha "$SITE"
    die "nginx did not accept the configuration, so the new site was switched off again. Your other sites are unaffected."
  fi
  sudo systemctl reload nginx
fi

if ! sudo grep -q "ssl_certificate " "$SITE"; then
  say "Setting up HTTPS"
  sudo certbot --nginx --redirect -d "$DOMAIN" || die "the certificate could not be issued; certbot explains why above. The app is running, but sign-in needs HTTPS. Fix the cause and run the same command again."
fi
say "Done: https://$DOMAIN"
