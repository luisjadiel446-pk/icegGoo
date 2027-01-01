-- Auditoría: rutas de la Store, límites, valoraciones y la clave de las IA.
\set ON_ERROR_STOP on
RESET ROLE;
CREATE FUNCTION pg_temp.soy(quien text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.uid', '00000000-0000-0000-0000-0000000000' || quien, false) $$;
CREATE FUNCTION pg_temp.u(quien text) RETURNS uuid LANGUAGE sql AS $$ SELECT ('00000000-0000-0000-0000-0000000000' || quien)::uuid $$;
CREATE FUNCTION pg_temp.exige(bien boolean, que text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF bien IS NOT TRUE THEN RAISE EXCEPTION 'FALLA: %', que; END IF; END $$;
CREATE FUNCTION pg_temp.falla(orden text, que text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
    BEGIN EXECUTE orden; EXCEPTION WHEN raise_exception OR insufficient_privilege OR check_violation THEN RETURN; END; RAISE EXCEPTION 'FALLA: se pudo %', que; END $$;
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000f1', 'f1@prueba.test'), ('00000000-0000-0000-0000-0000000000f2', 'f2@prueba.test');
SELECT pg_temp.exige((SELECT count(*) FROM public.mcp_clients WHERE official) = 1, 'hay una terminal oficial');
SELECT pg_temp.exige(length(public.agent_key()) = 64, 'hay clave para las IA');
SET ROLE authenticated;
SELECT pg_temp.soy('f1');
SELECT pg_temp.falla($$SELECT public.agent_key()$$, 'leer la clave de las IA');
SELECT pg_temp.falla(format($$INSERT INTO public.store_items (title, category, files) VALUES ('X', 'apk', '[{"name":"a.apk","path":"%s"}]')$$, ruta), 'publicar ' || ruta)
FROM unnest(ARRAY['00000000-0000-0000-0000-0000000000f1/k/../z/0.apk', '00000000-0000-0000-0000-0000000000f1/../otro/0.apk', '00000000-0000-0000-0000-0000000000f1//0.apk',
    '00000000-0000-0000-0000-0000000000f1/k/.', '00000000-0000-0000-0000-0000000000f1/k/%2e%2e', '00000000-0000-0000-0000-0000000000f2/k/0.apk', '00000000-0000-0000-0000-0000000000f1/k/0?a']) ruta;
SELECT pg_temp.falla($$INSERT INTO public.store_items (title, category, files, images) VALUES ('X', 'web', '[]', ARRAY['00000000-0000-0000-0000-0000000000f1/../x/icon'])$$, 'usar una imagen ajena');
INSERT INTO public.store_items (title, category, files, images) VALUES ('Valorable', 'web', '[{"name":"index.html","path":"00000000-0000-0000-0000-0000000000f1/w/0"}]', ARRAY['00000000-0000-0000-0000-0000000000f1/w/icon']);
SELECT pg_temp.soy('f2');
SELECT pg_temp.falla($$INSERT INTO public.store_ratings (item_id, user_id, stars) SELECT id, pg_temp.u('f2'), 1 FROM public.store_items WHERE title = 'Valorable'$$, 'valorar sin usarla');
SELECT public.store_download(id) FROM public.store_items WHERE title = 'Valorable';
INSERT INTO public.store_ratings (item_id, user_id, stars) SELECT id, pg_temp.u('f2'), 4 FROM public.store_items WHERE title = 'Valorable';
SELECT pg_temp.exige((SELECT votes FROM public.store_list WHERE title = 'Valorable') = 1, 'quien la usa la valora');
-- Límites.
INSERT INTO storage.objects (bucket_id, name) SELECT 'avatars', '00000000-0000-0000-0000-0000000000f2/' || n || '.jpg' FROM generate_series(1, 20) n;
SELECT pg_temp.falla($$INSERT INTO storage.objects (bucket_id, name) VALUES ('avatars', '00000000-0000-0000-0000-0000000000f2/mas.jpg')$$, 'guardar fotos sin fin');
INSERT INTO public.ice_code_projects (owner_id, name) SELECT pg_temp.u('f2'), 'P' || n FROM generate_series(1, 200) n;
SELECT pg_temp.falla($$INSERT INTO public.ice_code_projects (owner_id, name) VALUES (pg_temp.u('f2'), 'uno más')$$, 'crear proyectos sin fin');
RESET ROLE;
INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('store', '00000000-0000-0000-0000-0000000000f2/a/0', '{"size": 524288000}');
SET ROLE authenticated;
SELECT pg_temp.falla($$INSERT INTO storage.objects (bucket_id, name) VALUES ('store', '00000000-0000-0000-0000-0000000000f2/b/0')$$, 'llenar la Store');
