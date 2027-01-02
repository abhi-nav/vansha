#!/usr/bin/env bash
# Runs on the server; started by deploy.sh.  db.sh make | open | backup | move | remove-old
# The live database is "vansha" in the Postgres of the server itself (root-db.done says so).
# Before "move" it was in a container of its own, vansha-db-1.
set -euo pipefail
umask 077
cd "$HOME/vansha"
OLD_DB=vansha-db-1
OLD_VOLUME=vansha_db
say() { printf '\n==> %s\n' "$*"; }
die() { printf '\nStopped: %s\n' "$*" >&2; exit 1; }
DOCKER=(docker)
docker info >/dev/null 2>&1 || DOCKER=(sudo docker)
compose() { "${DOCKER[@]}" compose --env-file .env -f compose.yaml "$@"; }
setting() { sed -n "s/^$1=//p" .env; }

admin_sql() { (cd / && sudo -u postgres psql -v ON_ERROR_STOP=1 -qtA "$@"); }
root_as_app() {  # root_as_app psql|pg_dump [options]
  local tool="$1"; shift
  PGPASSWORD="$(setting DB_PASSWORD)" PGCONNECT_TIMEOUT=10 PGTZ=UTC "$tool" -h 127.0.0.1 -p "$(setting DB_PORT)" -U vansha -d vansha "$@"
}
old() { "${DOCKER[@]}" exec -i -e PGTZ=UTC "$OLD_DB" "$@"; }

make_db() {
  local there
  command -v psql >/dev/null && admin_sql -c 'select 1' >/dev/null 2>&1 || die "The Postgres of this server does not answer: sudo systemctl status postgresql"
  there="$(admin_sql -c "select 1 from pg_roles where rolname = 'vansha' union all select 1 from pg_database where datname = 'vansha'")"
  [ -z "$there" ] || die "The Postgres of this server already has a user or database named vansha. It was left alone."
  grep -v '^DB_PORT=' .env > .env.new
  echo "DB_PORT=$(admin_sql -c 'show port')" >> .env.new
  mv .env.new .env
  made=yes
  # by standard input, so the password is never part of a command
  admin_sql <<SQL
create role vansha login password '$(setting DB_PASSWORD)';
create database vansha owner vansha template template0 encoding 'UTF8';
revoke connect on database vansha from public;
SQL
  # your own user may look inside, through 127.0.0.1:5433 on the Mac
  admin_sql <<'SQL'
select 'grant vansha to abhinav' where exists (select 1 from pg_roles where rolname = 'abhinav' and not rolsuper) \gexec
SQL
  root_as_app psql -qtAc 'select 1' >/dev/null || die "The new database does not accept the app's password."
}

backup() {
  mkdir -p backups
  local f
  f="backups/vansha-$(date -u +%Y%m%d-%H%M%S).dump"
  # written under another name first, so a broken dump never counts as a backup
  if [ -f root-db.done ]; then root_as_app pg_dump -Fc > "$f.part"; else old pg_dump -U vansha -Fc vansha > "$f.part"; fi || die "The backup did not work. Nothing else was changed."
  [ -s "$f.part" ] || die "The backup is empty. Nothing else was changed."
  mv "$f.part" "$f"
  echo "Saved ~/vansha/$f"
}

# every table: its rows, and a fingerprint of everything in them
fingerprint() {  # fingerprint <command that runs psql>
  local t
  for t in $("$@" -qtAc "select tablename from pg_tables where schemaname = 'public' order by 1"); do
    printf '%s ' "$t"
    "$@" -qtAc "select count(*) || ' ' || coalesce(md5(string_agg(h, '' order by h)), '-') from (select md5(x::text) collate \"C\" as h from public.\"$t\" x) r"
  done
  "$@" -qtAc "select 'counter ' || sequencename || ' ' || coalesce(last_value, 0) from pg_sequences where schemaname = 'public' order by 1"
}
old_psql() { old psql -U vansha -d vansha "$@" </dev/null; }
new_psql() { root_as_app psql "$@" </dev/null; }

made=no
switched=no
undo() {
  local code=$?
  trap - EXIT
  set +e
  if [ "$switched" = yes ]; then
    printf '\nPutting everything back as it was...\n'
    cp compose.before-move.yaml compose.yaml
    compose up -d app >/dev/null 2>&1
    wait_for_app && echo "The site runs on its old database again. No data was lost."
  fi
  if [ "$made" = yes ]; then printf 'drop database if exists vansha with (force);\ndrop role if exists vansha;\n' | admin_sql; fi
  exit "$code"
}
wait_for_app() {
  local i
  for i in $(seq 1 40); do
    curl -fsS --max-time 5 "http://127.0.0.1:$(setting HOST_PORT)/api/auth/me" >/dev/null 2>&1 && return 0
    sleep 1
  done
  return 1
}

move() {
  local answer="" free need
  [ ! -f root-db.done ] || die "It is already in the Postgres of the server."
  [ "$("${DOCKER[@]}" inspect -f '{{.State.Running}}' "$OLD_DB" 2>/dev/null || true)" = true ] || die "The old database container ($OLD_DB) is not running."
  grep -q 'image: postgres' compose.yaml || die "compose.yaml on the server is not the one with the old database. Nothing was changed."
  need="$(old_psql -qtAc "select pg_database_size('vansha') / 1048576 * 4 + 500")"
  free="$(df -Pm / | awk 'NR==2 {print $4}')"
  [ "$free" -ge "$need" ] || die "only $free MB of disk is free; about $need MB is needed."
  echo "This moves the live FamilyTree data from its own container into the Postgres of this server."
  echo "The site is offline for about a minute. If anything does not match, it goes back by itself."
  printf 'Type move to go on: '
  read -r answer || true
  [ "$answer" = move ] || die "Nothing was changed."

  say "1/5 Backing up"
  backup
  cp compose.yaml compose.before-move.yaml
  trap undo EXIT
  say "2/5 Making the database vansha in the Postgres of the server"
  make_db
  say "3/5 Stopping the site, so nothing changes while copying"
  switched=yes
  compose stop app >/dev/null 2>&1
  say "4/5 Copying, then comparing every row"
  # transaction_timeout is a setting that Postgres 17 writes and 16 does not know
  old pg_dump -U vansha --no-owner --no-privileges vansha </dev/null > move.sql
  grep -q 'PostgreSQL database dump complete' move.sql || die "The copy is not complete."
  sed '/^SET transaction_timeout = 0;$/d' move.sql | root_as_app psql -q -v ON_ERROR_STOP=1 --single-transaction >/dev/null || die "The copy could not be loaded."
  rm -f move.sql
  fingerprint old_psql > move.old
  fingerprint new_psql > move.new
  [ -s move.old ] || die "The old database has no tables?"
  cmp -s move.old move.new || { diff move.old move.new | cut -c1-80 >&2 || true; die "The copy is not the same as the original."; }
  awk '$1 != "counter" { printf "  %-22s %6d rows  same\n", $1, $2 }' move.new
  rm -f move.old move.new
  say "5/5 Starting the site on the new database"
  cp compose.next.yaml compose.yaml
  compose up -d --no-build app
  wait_for_app || { compose logs --tail 30 app || true; die "The site did not start on the new database."; }
  [ "$(admin_sql -c "select count(*) > 0 from pg_stat_activity where datname = 'vansha' and usename = 'vansha'")" = t ] || die "The site runs, but is not connected to the new database."
  date -u > root-db.done
  trap - EXIT
  "${DOCKER[@]}" stop "$OLD_DB" >/dev/null
  say "Done. The live data is now in the Postgres of the server, as the database vansha."
  echo "The old container is stopped, with its data still in it. Check the site for a few days,"
  echo "then remove it with: familytree remove-old-db"
}

remove_old() {
  local answer=""
  [ -f root-db.done ] || die "The data has not been moved yet: familytree move-db"
  "${DOCKER[@]}" volume inspect "$OLD_VOLUME" >/dev/null 2>&1 || { echo "The old container and its data are already gone."; exit; }
  wait_for_app || die "The site does not answer, so the old data was kept. Look at: familytree logs"
  echo "This deletes the old database container ($OLD_DB) and the old data in it. The live site does not use it."
  echo "People now: $(new_psql -qtAc 'select count(*) from people'), trees: $(new_psql -qtAc 'select count(*) from trees')"
  printf 'Type remove to go on: '
  read -r answer || true
  [ "$answer" = remove ] || die "Nothing was removed."
  backup
  "${DOCKER[@]}" rm -f "$OLD_DB" >/dev/null 2>&1 || true
  "${DOCKER[@]}" volume rm "$OLD_VOLUME" >/dev/null
  rm -f compose.before-move.yaml compose.next.yaml
  echo "The old container and its data are gone. The backups in ~/vansha/backups stay."
}

case "${1:-}" in
  make) if [ ! -f root-db.done ]; then trap undo EXIT; make_db; date -u > root-db.done; trap - EXIT; fi ;;
  open) if [ -f root-db.done ]; then root_as_app psql; else "${DOCKER[@]}" exec -it "$OLD_DB" psql -U vansha vansha; fi ;;
  backup) backup ;;
  move) move ;;
  remove-old) remove_old ;;
  *) die "unknown command: ${1:-}" ;;
esac
