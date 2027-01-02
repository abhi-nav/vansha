#!/usr/bin/env bash
# Puts the app on the server.
#   ./deploy.sh                                  update the app (uses the saved domain)
#   ./deploy.sh setup tree.example.com           first time, or to change the domain: saves it in deploy/server.env
#   ./deploy.sh setup tree.example.com --with-data   the same, and copy this computer's accounts and trees
#   ./deploy.sh status                           are the containers and the public site up?
#   ./deploy.sh logs                             follow the app logs (Ctrl+C to stop)
#   ./deploy.sh db | backup                      open the live database, or back it up on the server
#   ./deploy.sh move-db                          once: from its own container into the Postgres of the server
#   ./deploy.sh remove-old-db                    after that: delete the old container and its data
# DEPLOY_SERVER=user@host uses another server for one run.
set -euo pipefail
cd "$(dirname "$0")"
SETTINGS=deploy/server.env
SERVER=ubuntu@130.210.118.186
DOMAIN=
# shellcheck source=deploy/server.env
[ ! -f "$SETTINGS" ] || . "$SETTINGS"
SERVER=${DEPLOY_SERVER:-$SERVER}
usage() { sed -n '3,11p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 1; }
on_server() {
  ssh -t "$SERVER" "cd ~/vansha && if docker info >/dev/null 2>&1; then d=docker; else d='sudo docker'; fi; \$d compose $*"
}

# sends the database script along, so the server always has the newest one
db_tool() {
  scp -q deploy/db.sh "$SERVER:vansha/db.sh"
  scp -q deploy/compose.yaml "$SERVER:vansha/compose.next.yaml"
  ssh -t "$SERVER" "bash ~/vansha/db.sh $1"
}

explain() {
  cat <<TXT
familytree deploy: puts the newest version on ${DOMAIN:-the server (no domain saved yet)}

  On this Mac
    1. Builds the API and the web app. If that fails, nothing is sent
    2. Packs the built app; from server/.env only the mail settings go along
  Then on the server ($SERVER, folder ~/vansha)
    3. Replaces the app files; the running app is not affected yet
    4. Stops if less than 1500 MB of disk is free
       Backs up the database, builds the Docker image and restarts the app
    5. Waits until the app answers; if it does not, shows its log and stops
    6. Checks the web address and the HTTPS certificate

  Not touched: accounts, trees and passwords on the server.
  Not included: going back to the old version by itself.

  See also: familytree -h
TXT
}

OPTION=
case "${1:-}" in
  -h|--help|help) explain; exit ;;
  "") [ $# -eq 0 ] || usage ;;
  setup)
    DOMAIN=${2:-$DOMAIN}
    OPTION=${3:-}
    if [ "$DOMAIN" = --with-data ]; then echo "Give the domain first: ./deploy.sh setup tree.example.com --with-data" >&2; exit 1; fi ;;
  status)
    on_server ps
    curl -fsS -o /dev/null -w "https://$DOMAIN -> HTTP %{http_code}\n" "https://$DOMAIN/" || { echo "https://$DOMAIN is not reachable" >&2; exit 1; }
    exit ;;
  logs) on_server logs -f --tail 100 app; exit ;;
  db) db_tool open; exit ;;
  backup) db_tool backup; exit ;;
  move-db)
    db_tool move
    # one copy away from the server as well
    mkdir -p "$HOME/Backups/familytree"
    f="$(ssh "$SERVER" 'ls -1t ~/vansha/backups/*.dump | head -1')"
    scp -q "$SERVER:$f" "$HOME/Backups/familytree/" && echo "A copy of the backup is on this Mac: ~/Backups/familytree/$(basename "$f")"
    port="$(ssh "$SERVER" "sed -n 's/^HOST_PORT=//p' ~/vansha/.env")"
    if curl -s -o /dev/null --max-time 5 "http://${SERVER_ADDRESS:-$DOMAIN}:$port/"; then
      echo "Note: port $port of the server can be reached from outside. Run familytree deploy soon; it closes that."
    fi
    exit ;;
  remove-old-db) db_tool remove-old; exit ;;
  *) usage ;;
esac
if [ -z "$DOMAIN" ]; then echo "No domain saved yet. Run once: ./deploy.sh setup tree.example.com" >&2; exit 1; fi
if ! [[ $DOMAIN =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || { [ -n "$OPTION" ] && [ "$OPTION" != --with-data ]; }; then usage; fi

work=$(mktemp -d /tmp/vansha.XXXXXX)
ssh_opts=(-o ControlMaster=auto -o "ControlPath=$work/ssh" -o ControlPersist=120)
finish() { ssh "${ssh_opts[@]}" -O exit "$SERVER" >/dev/null 2>&1 || true; rm -rf "$work"; }
trap finish EXIT

# the new settings have no database container, so the data has to be moved first
if [ "$(ssh "${ssh_opts[@]}" "$SERVER" 'if [ ! -f ~/vansha/root-db.done ] && grep -qs "image: postgres" ~/vansha/compose.yaml; then echo move; fi')" = move ]; then
  echo "The live data is still in its own container. Move it first: familytree move-db. Nothing was sent." >&2
  exit 1
fi

echo "Building the app..."
npm run build > "$work/build.log" 2>&1 || { tail -30 "$work/build.log"; echo "The build failed; nothing was sent." >&2; exit 1; }

pkg=$work/pkg
mkdir -p "$pkg/app.new/server" "$pkg/app.new/web"
cp deploy/compose.yaml deploy/remote.sh deploy/db.sh "$pkg/"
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

# saved only after it worked, so a mistyped domain is never remembered
if [ "${1:-}" = setup ]; then
  printf '# Where this app is deployed. Written by "deploy.sh setup"; no secrets in here.\nSERVER=%s\nDOMAIN=%s\n' "$SERVER" "$DOMAIN" > "$SETTINGS"
fi
