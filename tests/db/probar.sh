#!/bin/sh
# Aplica todas las migraciones en una base vacía y comprueba los permisos.
# Usa la conexión de PGHOST/PGUSER… y una base temporal.
set -e
cd "$(dirname "$0")/../.."
BASE="icegloo_prueba_$$"
createdb "$BASE"
trap 'dropdb --if-exists "$BASE"' EXIT
export PGDATABASE="$BASE" PGOPTIONS="--client-min-messages=warning"
psql -qX -v ON_ERROR_STOP=1 -f tests/db/supabase.sql
for file in supabase/migrations/*.sql; do
  psql -qX -v ON_ERROR_STOP=1 -1 -f "$file" || { echo "Falló $file"; exit 1; }
done
psql -qX -v ON_ERROR_STOP=1 -o /dev/null -f tests/db/permisos.sql
