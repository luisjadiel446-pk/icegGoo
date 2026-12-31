-- Comprueba los permisos de la Store. Cualquier fallo detiene la prueba.
\set ON_ERROR_STOP on
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-00000000000a', 'a@prueba.test'), ('00000000-0000-0000-0000-00000000000b', 'b@prueba.test');
CREATE FUNCTION pg_temp.falla(sentencia text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
    BEGIN EXECUTE sentencia; EXCEPTION WHEN OTHERS THEN RETURN; END;
    RAISE EXCEPTION 'Debía fallar: %', sentencia;
END $$;
SET ROLE authenticated;
SET request.uid = '00000000-0000-0000-0000-00000000000a';
INSERT INTO public.store_items (title, category, files) VALUES ('Propia', 'web', '[{"name":"index.html","path":"00000000-0000-0000-0000-00000000000a/x/0"}]');
SELECT pg_temp.falla($$INSERT INTO public.store_items (title, category, files) VALUES ('Ajena', 'web', '[{"name":"x","path":"00000000-0000-0000-0000-00000000000b/x/0"}]')$$);
SELECT pg_temp.falla($$UPDATE public.store_items SET images = '{00000000-0000-0000-0000-00000000000b/x/icon}'$$);
SELECT pg_temp.falla($$INSERT INTO public.store_items (title, category, created_at) VALUES ('Futura', 'web', '2099-01-01')$$);
SELECT pg_temp.falla($$UPDATE public.store_items SET downloads = 999$$);
SELECT pg_temp.falla($$SELECT * FROM public.store_uses$$);
SELECT public.store_download(id) FROM public.store_items;
SELECT public.store_download(id) FROM public.store_items;
DO $$ BEGIN IF (SELECT downloads FROM public.store_items) <> 1 THEN RAISE EXCEPTION 'El contador no es 1'; END IF; END $$;
INSERT INTO public.store_ratings (item_id, stars) SELECT id, 5 FROM public.store_items;
INSERT INTO public.store_ratings (item_id, stars) SELECT id, 4 FROM public.store_items ON CONFLICT (item_id, user_id) DO UPDATE SET stars = excluded.stars;
SET request.uid = '00000000-0000-0000-0000-00000000000b';
DO $$ DECLARE n int; BEGIN
    UPDATE public.store_ratings SET stars = 1; GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'Cambió la nota de otra persona'; END IF;
    DELETE FROM public.store_items; GET DIAGNOSTICS n = ROW_COUNT;
    IF n <> 0 THEN RAISE EXCEPTION 'Borró la publicación de otra persona'; END IF;
END $$;
SET ROLE anon;
SET request.uid = '';
SELECT title FROM public.store_list;
SELECT pg_temp.falla($$SELECT public.store_download(id) FROM public.store_items$$);
SELECT pg_temp.falla($$SELECT * FROM public.ice_code_projects$$);
SET ROLE service_role;
INSERT INTO public.store_items (owner_id, title, category, files) VALUES ('00000000-0000-0000-0000-00000000000b', 'Servidor', 'apk', '[{"name":"a.apk","path":"00000000-0000-0000-0000-00000000000b/x/0.apk"}]');
RESET ROLE;
\echo Permisos correctos
