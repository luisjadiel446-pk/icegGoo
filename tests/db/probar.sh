#!/bin/sh
# Aplica todas las migraciones en una base vacía y comprueba los permisos.
# Usa la conexión de PGHOST/PGUSER… y una base temporal.
set -e
cd "$(dirname "$0")/../.."
BASE="icegloo_prueba_$$"
createdb "$BASE"
trap 'dropdb --if-exists "$BASE"; dropdb --if-exists "${BASE}_b"' EXIT
export PGDATABASE="$BASE" PGOPTIONS="--client-min-messages=warning"
psql -qX -v ON_ERROR_STOP=1 -f tests/db/supabase.sql
for file in supabase/migrations/*.sql; do
  psql -qX -v ON_ERROR_STOP=1 -1 -f "$file" || { echo "Falló $file"; exit 1; }
done
# Otra base igual, para que los datos de una prueba no estorben a la otra.
createdb -T "$BASE" "${BASE}_b"
psql -qX -v ON_ERROR_STOP=1 -o /dev/null -f tests/db/permisos.sql
export PGDATABASE="${BASE}_b"
# Lo de «pendiente» se prueba pero todavía no está en producción.
for prueba in tests/db/perfil.sql tests/db/roles_revision.sql tests/db/extensiones.sql tests/db/seguridad.sql tests/db/creditos.sql tests/db/terminal_turno.sql supabase/pendiente/exigir_dos_pasos.sql tests/db/dos_pasos.sql; do
  psql -qX -v ON_ERROR_STOP=1 -o /dev/null -f "$prueba"
done
echo "Base de datos: bien"
