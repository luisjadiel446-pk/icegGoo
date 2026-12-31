-- Extensiones: quién publica, qué se ve y de quién es cada dato.
BEGIN;
CREATE FUNCTION pg_temp.niega(que text, orden text, espera text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN EXECUTE orden;
    EXCEPTION WHEN OTHERS THEN
        IF position(espera IN SQLERRM) = 0 THEN RAISE EXCEPTION '%: otro motivo: %', que, SQLERRM; END IF;
        RETURN;
    END;
    RAISE EXCEPTION 'Debía negarse: %', que;
END $$;
CREATE FUNCTION pg_temp.es(que text, bien boolean) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF bien IS NOT TRUE THEN RAISE EXCEPTION 'No se cumple: %', que; END IF; END $$;
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('aaaaaaaa-0000-0000-0000-000000000001', 'x1@x', '{}'), ('aaaaaaaa-0000-0000-0000-000000000002', 'x2@x', '{"username": "eva_ext"}'), ('aaaaaaaa-0000-0000-0000-000000000003', 'x3@x', '{"username": "tom_ext"}');
INSERT INTO public.ice_admins (user_id, slot) SELECT 'aaaaaaaa-0000-0000-0000-000000000001', n FROM generate_series(1, 8) n WHERE n NOT IN (SELECT slot FROM public.ice_admins) LIMIT 1;
INSERT INTO public.ice_code_projects (id, owner_id, name, files) VALUES
    ('bbbbbbbb-0000-0000-0000-000000000001', 'aaaaaaaa-0000-0000-0000-000000000001', 'Notas', '{"index.html": "<p>", "extension.json": "{\"nombre\": \"Notas\", \"seccion\": \"index.html\", \"permisos\": [\"perfil\"]}"}'),
    ('bbbbbbbb-0000-0000-0000-000000000002', 'aaaaaaaa-0000-0000-0000-000000000002', 'Ajena', '{"index.html": "<p>", "extension.json": "{\"nombre\": \"Mala\", \"seccion\": \"index.html\"}"}'),
    ('bbbbbbbb-0000-0000-0000-000000000003', 'aaaaaaaa-0000-0000-0000-000000000001', 'Rota', '{"index.html": "<p>", "extension.json": "{nombre"}'),
    ('bbbbbbbb-0000-0000-0000-000000000004', 'aaaaaaaa-0000-0000-0000-000000000001', 'De más', '{"index.html": "<p>", "extension.json": "{\"nombre\": \"X\", \"seccion\": \"index.html\", \"permisos\": [\"correo\"]}"}'),
    ('bbbbbbbb-0000-0000-0000-000000000005', 'aaaaaaaa-0000-0000-0000-000000000001', 'Vacía', '{"index.html": "<p>", "extension.json": "{\"nombre\": \"X\"}"}');
SET ROLE authenticated;

SET request.uid = 'aaaaaaaa-0000-0000-0000-000000000002';
SELECT pg_temp.niega('publicar sin ser admin', $$SELECT public.publish_extension('bbbbbbbb-0000-0000-0000-000000000002')$$, 'Solo administración');
SELECT pg_temp.niega('escribir la tabla a mano', $$INSERT INTO public.ice_extensions (owner_id, name, section, files) VALUES (auth.uid(), 'x', 'a', '{"a": ""}')$$, 'permission denied');
SELECT pg_temp.niega('leer los datos a mano', 'SELECT * FROM public.ice_extension_data', 'permission denied');

SET request.uid = 'aaaaaaaa-0000-0000-0000-000000000001';
SET request.login = '50000';
SELECT pg_temp.niega('publicar con una sesión vieja', $$SELECT public.publish_extension('bbbbbbbb-0000-0000-0000-000000000001')$$, 'vuelve a entrar');
SET request.login = '60';
SELECT pg_temp.niega('publicar lo de otra persona', $$SELECT public.publish_extension('bbbbbbbb-0000-0000-0000-000000000002')$$, 'no es tuyo');
SELECT pg_temp.niega('json roto', $$SELECT public.publish_extension('bbbbbbbb-0000-0000-0000-000000000003')$$, 'error de escritura');
SELECT pg_temp.niega('permiso que no existe', $$SELECT public.publish_extension('bbbbbbbb-0000-0000-0000-000000000004')$$, 'Revisa extension.json');
SELECT pg_temp.niega('sin sección ni tema', $$SELECT public.publish_extension('bbbbbbbb-0000-0000-0000-000000000005')$$, 'Revisa extension.json');
SELECT public.publish_extension('bbbbbbbb-0000-0000-0000-000000000001') AS ext \gset
SELECT public.publish_extension('bbbbbbbb-0000-0000-0000-000000000001') = :'ext' AS igual \gset
SELECT pg_temp.es('actualizar conserva la extensión', :'igual' AND (SELECT revision = 2 FROM public.ice_extensions WHERE id = :'ext'));

SET request.uid = 'aaaaaaaa-0000-0000-0000-000000000002';
SELECT pg_temp.es('se ve publicada', EXISTS (SELECT 1 FROM public.ice_extensions WHERE id = :'ext'));
SELECT pg_temp.niega('usarla sin agregarla', format('SELECT * FROM public.extension_read(%L, true)', :'ext'), 'No tienes agregada');
SELECT pg_temp.niega('aceptar otros permisos', format($$SELECT public.add_extension(%L, '{}')$$, :'ext'), 'permisos han cambiado');
SELECT public.add_extension(:'ext', '{perfil}');
SELECT public.extension_write(:'ext', false, 'nota', '"secreta"'), public.extension_write(:'ext', true, 'saludo', '{"t": "hola"}');
SELECT pg_temp.niega('dato enorme', format($$SELECT public.extension_write(%L, false, 'x', to_jsonb(repeat('a', 20000)))$$, :'ext'), '16 KB');

SET request.uid = 'aaaaaaaa-0000-0000-0000-000000000003';
SELECT public.add_extension(:'ext', '{perfil}');
SELECT pg_temp.es('lo privado de otra persona no se ve', NOT EXISTS (SELECT 1 FROM public.extension_read(:'ext', false)));
SELECT pg_temp.es('lo común sí, con su autor', (SELECT author = 'eva_ext' AND NOT mine AND value ->> 't' = 'hola' FROM public.extension_read(:'ext', true)));
SELECT public.extension_write(:'ext', true, 'saludo', NULL);
SELECT pg_temp.es('no se borra lo de otra persona', (SELECT count(*) = 1 FROM public.extension_read(:'ext', true)));
SELECT public.extension_write(:'ext', true, 'saludo', '"yo"');
SELECT pg_temp.es('la misma clave no pisa la de otra persona', (SELECT count(*) = 2 FROM public.extension_read(:'ext', true, 'saludo', true)));
SELECT pg_temp.es('no se ve quién más la usa', (SELECT count(*) = 1 FROM public.ice_extension_users));
DO $$ DECLARE e uuid := (SELECT extension_id FROM public.ice_extension_users); BEGIN
    FOR i IN 1..499 LOOP PERFORM public.extension_write(e, false, 'k' || i, '1'); END LOOP;
END $$;
SELECT pg_temp.niega('pasar del máximo', format($$SELECT public.extension_write(%L, false, 'otra', '1')$$, :'ext'), 'máximo de 500');
SELECT public.extension_write(:'ext', false, 'k1', '2');
DELETE FROM public.ice_extension_users;
SELECT public.add_extension(:'ext', '{perfil}');
SELECT pg_temp.es('al quitarla se borra lo suyo y solo lo suyo', NOT EXISTS (SELECT 1 FROM public.extension_read(:'ext', false)) AND (SELECT count(*) = 1 FROM public.extension_read(:'ext', true)));
SELECT pg_temp.niega('retirar sin ser admin', format('SELECT public.withdraw_extension(%L)', :'ext'), 'Solo administración');

SET request.uid = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT public.withdraw_extension(:'ext');
SELECT pg_temp.es('administración sigue viéndola', EXISTS (SELECT 1 FROM public.ice_extensions WHERE id = :'ext'));
SET request.uid = 'aaaaaaaa-0000-0000-0000-000000000003';
SELECT pg_temp.es('retirada no se ve', NOT EXISTS (SELECT 1 FROM public.ice_extensions));
SELECT pg_temp.niega('retirada no funciona', format('SELECT * FROM public.extension_read(%L, true)', :'ext'), 'No tienes agregada');
SET ROLE anon;
SELECT pg_temp.niega('sin cuenta no se lee', 'SELECT * FROM public.ice_extensions', 'permission denied');
SELECT pg_temp.niega('sin cuenta no se agrega', format($$SELECT public.add_extension(%L, '{}')$$, :'ext'), 'permission denied');
ROLLBACK;
