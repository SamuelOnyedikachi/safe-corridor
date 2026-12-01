#!/bin/sh
# Safe Corridor container entrypoint. "web" migrates, seeds (idempotent) and serves; "worker" runs alarms, escalation and SMS.
set -e

db_target() {
  # Prints the database user, host, port and name from DATABASE_URL, never the password.
  node -e 'try{const u=new URL(process.env.DATABASE_URL||"");console.log(`${u.username}@${u.hostname}:${u.port||5432}${u.pathname}`)}catch{console.log("DATABASE_URL is missing or invalid")}'
}

wait_for_db() {
  echo "[entrypoint] database: $(db_target)"
  i=0
  until node -e 'import("postgres").then(async({default:p})=>{const s=p(process.env.DATABASE_URL,{max:1,connect_timeout:5});try{await s`select 1`;await s.end();process.exit(0)}catch(e){console.error("[entrypoint] database not ready: "+(e.code||"")+" "+e.message);process.exit(1)}})'; do
    i=$((i+1))
    if [ "$i" -ge 20 ]; then
      echo "[entrypoint] giving up on the database. Check POSTGRES_PASSWORD, remove any custom DATABASE_URL, or delete the old Postgres volume if the password changed." >&2
      exit 1
    fi
    sleep 3
  done
}

case "${1:-web}" in
  web)
    wait_for_db
    npm run db:migrate || { echo "[entrypoint] migration failed (see error above)" >&2; exit 1; }
    npm run db:seed || echo "[entrypoint] seed failed (see error above); starting the site anyway" >&2
    echo "[entrypoint] starting web server on port ${PORT:-3000}"
    exec npm start
    ;;
  worker)
    wait_for_db
    exec npm run worker
    ;;
  migrate)
    exec npm run db:migrate
    ;;
  *)
    exec "$@"
    ;;
esac
