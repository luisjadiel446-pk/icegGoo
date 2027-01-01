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
    ('bbbbbbbb-0000-0000-0000-000000000005', 'aaaaaaaa-0000-0000-0000-000000000001', 'Vacía', '{"index.html": "<p>", "extension.json": "{\"nombre\": \"X\"}"}'),
    ('bbbbbbbb-0000-0000-0000-000000000006', 'aaaaaaaa-0000-0000-0000-000000000002', 'Dev', '{"index.html": "<p>", "extension.json": "{\"nombre\": \"Radio\", \"seccion\": \"index.html\", \"permisos\": [\"proyectos\"], \"internet\": [\"api.radio.com\", \"*.cdn.com\"]}"}'),
    ('bbbbbbbb-0000-0000-0000-000000000007', 'aaaaaaaa-0000-0000-0000-000000000001', 'Panel', '{"p.html": "<p>", "extension.json": "{\"nombre\": \"Panel\", \"panel\": \"p.html\", \"alto\": 200}"}'),
    ('bbbbbbbb-0000-0000-0000-000000000008', 'aaaaaaaa-0000-0000-0000-000000000001', 'Mal', '{"p.html": "<p>", "extension.json": "{\"nombre\": \"Mal\", \"tipo\": \"ligera\", \"seccion\": \"p.html\"}"}'),
    ('bbbbbbbb-0000-0000-0000-000000000009', 'aaaaaaaa-0000-0000-0000-000000000001', 'Sitio', '{"p.html": "<p>", "extension.json": "{\"nombre\": \"Mal\", \"panel\": \"p.html\", \"internet\": [\"https://a.com/x\"]}"}');
SET ROLE authenticated;

SET request.uid = 'aaaaaaaa-0000-0000-0000-000000000002';
SELECT pg_temp.niega('publicar sin ser admin', $$SELECT public.publish_extension('bbbbbbbb-0000-0000-0000-000000000002')$$, 'Solo los desarrolladores');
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
SELECT pg_temp.niega('aceptar otros permisos', format($$SELECT public.add_extension(%L, '{grupos}')$$, :'ext'), 'permisos han cambiado');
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
-- Ligeras: una página pequeña, sin sección. Se aceptan enteras.
SET request.uid = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT pg_temp.niega('ligera con sección', $$SELECT public.publish_extension('bbbbbbbb-0000-0000-0000-000000000008')$$, 'Revisa extension.json');
SELECT pg_temp.niega('sitio mal escrito', $$SELECT public.publish_extension('bbbbbbbb-0000-0000-0000-000000000009')$$, 'Revisa extension.json');
SELECT public.publish_extension('bbbbbbbb-0000-0000-0000-000000000007') AS panel \gset
SELECT pg_temp.es('se reconoce como ligera', (SELECT kind = 'ligera' AND panel_height = 200 FROM public.ice_extensions WHERE id = :'panel'));

-- Desarrolladores: los nombra administración y lo suyo pasa por revisión.
SELECT pg_temp.niega('nombrar a nadie', $$SELECT public.set_dev('no_existe', true)$$, 'No existe nadie');
SELECT public.set_dev(' Eva_Ext ', true);
SELECT pg_temp.es('sale en la lista', (SELECT username = 'eva_ext' FROM public.list_devs()));
SET request.uid = 'aaaaaaaa-0000-0000-0000-000000000003';
SELECT pg_temp.niega('nombrarse a uno mismo', $$SELECT public.set_dev('tom_ext', true)$$, 'Solo administración');
SELECT pg_temp.niega('ver la lista', 'SELECT * FROM public.list_devs()', 'Solo administración');
SET request.uid = 'aaaaaaaa-0000-0000-0000-000000000002';
SELECT public.publish_extension('bbbbbbbb-0000-0000-0000-000000000006') IS NULL AS espera \gset
SELECT pg_temp.es('lo del desarrollador queda en revisión', :'espera' AND (SELECT status = 'pendiente' FROM public.ice_extension_reviews) AND NOT EXISTS (SELECT 1 FROM public.ice_extensions WHERE name = 'Radio'));
SELECT id AS viejo FROM public.ice_extension_reviews \gset
SELECT pg_temp.niega('aprobarse a uno mismo', format('SELECT public.review_extension(%L, true)', :'viejo'), 'Solo administración');
SELECT public.publish_extension('bbbbbbbb-0000-0000-0000-000000000006');
SET request.uid = 'aaaaaaaa-0000-0000-0000-000000000003';
SELECT pg_temp.es('los demás no ven los envíos', NOT EXISTS (SELECT 1 FROM public.ice_extension_reviews));
SET request.uid = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT pg_temp.niega('aprobar un envío que ya cambió', format('SELECT public.review_extension(%L, true)', :'viejo'), 'ha cambiado');
SELECT public.review_extension((SELECT id FROM public.ice_extension_reviews), false, 'Falta la versión');
SET request.uid = 'aaaaaaaa-0000-0000-0000-000000000002';
SELECT pg_temp.es('su autor ve el motivo', (SELECT note = 'Falta la versión' AND status = 'rechazado' FROM public.ice_extension_reviews));
SELECT public.publish_extension('bbbbbbbb-0000-0000-0000-000000000006');
SET request.uid = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT public.review_extension((SELECT id FROM public.ice_extension_reviews), true);
SELECT id AS radio FROM public.ice_extensions WHERE name = 'Radio' \gset
SELECT pg_temp.es('aprobada es suya', (SELECT owner_id = 'aaaaaaaa-0000-0000-0000-000000000002' AND kind = 'pesada' AND permissions @> '{internet:*.cdn.com,internet:api.radio.com,proyectos}' AND cardinality(permissions) = 3 FROM public.ice_extensions WHERE id = :'radio') AND NOT EXISTS (SELECT 1 FROM public.ice_extension_reviews));

-- Pesadas: internet se acepta al agregarla; lo demás, cuando lo pide.
SET request.uid = 'aaaaaaaa-0000-0000-0000-000000000003';
SELECT pg_temp.niega('sin aceptar internet', format($$SELECT public.add_extension(%L, '{proyectos}')$$, :'radio'), 'permisos han cambiado');
SELECT public.add_extension(:'radio', '{internet:*.cdn.com,internet:api.radio.com}');
SELECT public.add_extension(:'radio', '{internet:*.cdn.com,internet:api.radio.com,proyectos}');

-- Registro: pregunta antes, un identificador por extensión y un código que sirve una vez.
SELECT pg_temp.es('sin aceptar no hay registro', public.extension_login(:'radio') IS NULL);
SELECT public.extension_login(:'radio', true) AS uno \gset
SELECT public.extension_login(:'radio') AS dos \gset
SELECT pg_temp.es('mismo identificador, que no es el de la cuenta', :'uno'::jsonb ->> 'id' = :'dos'::jsonb ->> 'id' AND :'uno'::jsonb ->> 'id' <> 'aaaaaaaa-0000-0000-0000-000000000003');
SELECT pg_temp.niega('leer los registros a mano', 'SELECT * FROM public.ice_extension_accounts', 'permission denied');
SELECT pg_temp.niega('leer los códigos a mano', 'SELECT * FROM public.ice_extension_codes', 'permission denied');
SET ROLE anon;
SELECT pg_temp.es('un código anterior ya no vale', public.extension_verify(:'uno'::jsonb ->> 'codigo') IS NULL);
SELECT public.extension_verify(:'dos'::jsonb ->> 'codigo') AS ve \gset
SELECT pg_temp.es('el servidor de la extensión sabe quién es', :'ve'::jsonb ->> 'usuario' = 'tom_ext' AND :'ve'::jsonb ->> 'extension' = :'radio' AND :'ve'::jsonb ->> 'id' = :'dos'::jsonb ->> 'id' AND position('@' IN :'ve') = 0);
SELECT pg_temp.es('y solo una vez', public.extension_verify(:'dos'::jsonb ->> 'codigo') IS NULL);
SELECT pg_temp.niega('sin cuenta no se registra', format('SELECT public.extension_login(%L, true)', :'radio'), 'permission denied');
SET ROLE authenticated;
SET request.uid = 'aaaaaaaa-0000-0000-0000-000000000002';
SELECT pg_temp.niega('registrarse sin agregarla', format('SELECT public.extension_login(%L, true)', :'radio'), 'No tienes agregada');
SELECT pg_temp.niega('retirar la de otra persona', format('SELECT public.withdraw_extension(%L)', :'panel'), 'Solo administración');
SELECT public.withdraw_extension(:'radio');
SELECT pg_temp.es('su autor la retira y la sigue viendo', (SELECT NOT published FROM public.ice_extensions WHERE id = :'radio'));
SET request.uid = 'aaaaaaaa-0000-0000-0000-000000000001';
SELECT public.set_dev('eva_ext', false);
SET request.uid = 'aaaaaaaa-0000-0000-0000-000000000002';
SELECT pg_temp.niega('sin el rol ya no publica', $$SELECT public.publish_extension('bbbbbbbb-0000-0000-0000-000000000006')$$, 'Solo los desarrolladores');
SET ROLE anon;
SELECT pg_temp.niega('sin cuenta no se lee', 'SELECT * FROM public.ice_extensions', 'permission denied');
SELECT pg_temp.niega('sin cuenta no se agrega', format($$SELECT public.add_extension(%L, '{}')$$, :'ext'), 'permission denied');
ROLLBACK;
