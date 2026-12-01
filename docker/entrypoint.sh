#!/bin/sh
# Safe Corridor container entrypoint. "web" migrates, seeds (idempotent) and serves; "worker" runs alarms, escalation and SMS.
set -e
case "${1:-web}" in
  web)
    npm run db:migrate
    npm run db:seed
    exec npm start
    ;;
  worker)
    exec npm run worker
    ;;
  migrate)
    exec npm run db:migrate
    ;;
  *)
    exec "$@"
    ;;
esac
