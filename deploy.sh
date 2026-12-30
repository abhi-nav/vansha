#!/usr/bin/env bash
# Puts the app on the server. Run it again after any change to update.
#   ./deploy.sh tree.example.com               update the app
#   ./deploy.sh tree.example.com --with-data   first time: also copy this computer's accounts and trees
# The server is ubuntu@130.210.118.186 unless DEPLOY_SERVER says otherwise.
set -euo pipefail
cd "$(dirname "$0")"
SERVER=${DEPLOY_SERVER:-ubuntu@130.210.118.186}
DOMAIN=${1:-}
OPTION=${2:-}
if ! [[ $DOMAIN =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || { [ -n "$OPTION" ] && [ "$OPTION" != --with-data ]; }; then
  echo "Usage: ./deploy.sh tree.yourdomain.com [--with-data]" >&2
  exit 1
fi

work=$(mktemp -d /tmp/vansha.XXXXXX)
ssh_opts=(-o ControlMaster=auto -o "ControlPath=$work/ssh" -o ControlPersist=120)
finish() { ssh "${ssh_opts[@]}" -O exit "$SERVER" >/dev/null 2>&1 || true; rm -rf "$work"; }
trap finish EXIT

echo "Building the app..."
npm run build > "$work/build.log" 2>&1 || { tail -30 "$work/build.log"; echo "The build failed; nothing was sent." >&2; exit 1; }

pkg=$work/pkg
mkdir -p "$pkg/app.new/server" "$pkg/app.new/web"
cp deploy/compose.yaml deploy/remote.sh "$pkg/"
cp deploy/Dockerfile "$pkg/app.new/"
cp -R server/dist server/package.json server/package-lock.json "$pkg/app.new/server/"
cp -R web/dist "$pkg/app.new/web/"
umask 077
# only the mail settings go along; the database address stays here
if [ -f server/.env ]; then grep -E '^[[:space:]]*(SMTP_[A-Z]+|MAIL_FROM)[[:space:]]*=' server/.env > "$pkg/mail.env" || rm -f "$pkg/mail.env"; fi
if [ "$OPTION" = --with-data ]; then npm --prefix server run -s data:export -- "$pkg/transfer.json"; fi

echo "Sending it to $SERVER..."
COPYFILE_DISABLE=1 tar --no-xattrs -czf - -C "$pkg" . | ssh "${ssh_opts[@]}" "$SERVER" \
  'set -e; umask 077; mkdir -p ~/vansha; cd ~/vansha; rm -rf app.new; tar -xzf - --no-same-permissions; rm -rf app; mv app.new app; chmod -R go+rX app'
ssh -t "${ssh_opts[@]}" "$SERVER" "bash ~/vansha/remote.sh $DOMAIN"
