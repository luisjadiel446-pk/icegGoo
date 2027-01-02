-- Créditos: se gastan solos, no se pueden tocar, se devuelven y se renuevan cada mes.
\set ON_ERROR_STOP on
RESET ROLE;
CREATE FUNCTION pg_temp.soy(quien text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.uid', '00000000-0000-0000-0000-0000000000' || quien, false) $$;
CREATE FUNCTION pg_temp.u(quien text) RETURNS uuid LANGUAGE sql AS $$ SELECT ('00000000-0000-0000-0000-0000000000' || quien)::uuid $$;
CREATE FUNCTION pg_temp.exige(bien boolean, que text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF bien IS NOT TRUE THEN RAISE EXCEPTION 'FALLA: %', que; END IF; END $$;
CREATE FUNCTION pg_temp.falla(orden text, que text, como text DEFAULT '') RETURNS void LANGUAGE plpgsql AS $$ BEGIN
    BEGIN EXECUTE orden; EXCEPTION WHEN raise_exception OR insufficient_privilege THEN IF SQLERRM LIKE '%' || como || '%' THEN RETURN; END IF; RAISE; END; RAISE EXCEPTION 'FALLA: se pudo %', que; END $$;
CREATE FUNCTION pg_temp.queda() RETURNS numeric LANGUAGE sql AS $$ SELECT (public.my_credits() ->> 'left')::numeric $$;
INSERT INTO auth.users (id, email) VALUES (pg_temp.u('e7'), 'e7@prueba.test'), (pg_temp.u('e8'), 'e8@prueba.test'), (pg_temp.u('e9'), 'e9@prueba.test');
INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('store', pg_temp.u('e7') || '/p/0', '{"size": 1000}'), ('store', pg_temp.u('e7') || '/g/0.apk', '{"size": 52428800}'), ('store', pg_temp.u('e7') || '/h/0.apk', '{"size": 1048577}');
SET ROLE authenticated; SELECT pg_temp.soy('e7');
SELECT pg_temp.exige(pg_temp.queda() = 1000 AND (public.my_credits() ->> 'pro') = 'false', 'gratis empieza con 1.000');
SELECT pg_temp.falla('SELECT public.credits_ai(pg_temp.u(''e8''))', 'gastar los de otra persona');
SELECT pg_temp.falla('SELECT private.credit_spend(pg_temp.u(''e7''), ''ia'', -500)', 'regalarse créditos');
SELECT pg_temp.falla('INSERT INTO public.ice_pros (user_id) VALUES (pg_temp.u(''e7''))', 'hacerse Pro');
SELECT pg_temp.falla('DELETE FROM public.ice_credit_use', 'borrar lo gastado');
SELECT pg_temp.falla('SELECT public.set_pro(''x'', true)', 'dar Pro sin ser admin');
SELECT pg_temp.falla('SELECT * FROM public.list_pros()', 'ver quién es Pro');
-- Store: 5 por publicar y 2 por MB.
INSERT INTO public.store_items (title, category, files) VALUES ('Web', 'web', jsonb_build_array(jsonb_build_object('name', 'index.html', 'path', pg_temp.u('e7') || '/p/0')));
SELECT pg_temp.exige(pg_temp.queda() = 993, 'una página cuesta 7');
UPDATE public.store_items SET title = 'Web 2'; UPDATE public.store_items SET files = files;
SELECT pg_temp.exige(pg_temp.queda() = 993, 'cambiar el título es gratis');
INSERT INTO public.store_items (title, category, files) VALUES ('App', 'apk', jsonb_build_array(jsonb_build_object('name', 'a.apk', 'path', pg_temp.u('e7') || '/g/0.apk')));
SELECT pg_temp.exige(pg_temp.queda() = 888, '50 MB cuestan 105');
UPDATE public.store_items SET files = jsonb_build_array(jsonb_build_object('name', 'a.apk', 'path', pg_temp.u('e7') || '/h/0.apk')) WHERE title = 'App';
SELECT pg_temp.exige(pg_temp.queda() = 879, 'una versión nueva paga su archivo');
-- R2: el precio sale del tamaño apuntado; nadie más que el servidor aparta sitio y nunca se pasa del tope.
SELECT pg_temp.falla($$SELECT public.store_reserve(pg_temp.u('e7'), 'x', 1, 9)$$, 'apartar sitio desde la app', 'permission denied');
SELECT pg_temp.falla($$SELECT * FROM public.store_files$$, 'ver los archivos de todos', 'permission denied');
SET ROLE service_role;
SELECT public.store_reserve(pg_temp.u('e9'), pg_temp.u('e9') || '/r/0.apk', 10485760, 9000000000);
SELECT pg_temp.falla($$SELECT public.store_reserve(pg_temp.u('e9'), 'y', 10, 10485765)$$, 'pasar del tope de la Store', 'La Store está llena');
SELECT pg_temp.falla($$SELECT public.store_reserve(pg_temp.u('e9'), 'y' || n, 1, 9000000000) FROM generate_series(1, 20) n$$, 'subir sin parar', 'muchos archivos');
SELECT pg_temp.exige(public.store_unused() IS NULL, 'lo recién subido no se borra');
RESET ROLE; UPDATE public.store_files SET created_at = now() - interval '2 hours';
INSERT INTO public.store_files SELECT pg_temp.u('e9') || '/lleno/' || n, pg_temp.u('e9'), 52428800, now() - interval '1 day' FROM generate_series(1, 9) n;
SET ROLE service_role; SELECT pg_temp.falla($$SELECT public.store_reserve(pg_temp.u('e9'), 'z', 52428800, 9000000000)$$, 'pasar de 500 MB', 'No te cabe');
SELECT pg_temp.exige(cardinality(public.store_unused()) = 10, 'lo que no se usa se puede borrar');
RESET ROLE; DELETE FROM public.store_files WHERE path LIKE '%/lleno/%'; SELECT pg_temp.soy('e9'); SET ROLE authenticated;
INSERT INTO public.store_items (title, category, files) VALUES ('En R2', 'apk', jsonb_build_array(jsonb_build_object('name', 'a.apk', 'path', pg_temp.u('e9') || '/r/0.apk')));
SELECT pg_temp.exige(pg_temp.queda() = 975, '10 MB en R2 cuestan 25');
SELECT pg_temp.exige(public.my_storage() = 10485760, 'lo de R2 cuenta en mi espacio');
SET ROLE service_role; SELECT pg_temp.exige(public.store_unused() IS NULL, 'lo publicado no se borra');
SET ROLE authenticated; SELECT pg_temp.soy('e7');
-- APK: se cobra al empezar y se devuelve si falla.
SET ROLE service_role;
SELECT public.apk_reserve(pg_temp.u('e7'), NULL, 'App', 'x', '{}', 'apk') AS b \gset
SET ROLE authenticated; SELECT pg_temp.exige(pg_temp.queda() = 819, 'un APK cuesta 60');
SET ROLE service_role; UPDATE public.ice_apk_builds SET status = 'error' WHERE id = :'b'; UPDATE public.ice_apk_builds SET status = 'error' WHERE id = :'b';
SET ROLE authenticated; SELECT pg_temp.exige(pg_temp.queda() = 879, 'si falla se devuelve una sola vez');
SET ROLE service_role; SELECT public.credits_ai(pg_temp.u('e7')) FROM generate_series(1, 2);
SET ROLE authenticated; SELECT pg_temp.exige(pg_temp.queda() = 878, '2 acciones de IA cuestan 1');
-- Sin créditos se para y dice cuándo vuelven. El resto de la app sigue.
RESET ROLE; UPDATE public.ice_credit_use SET credits = credits + 873 WHERE user_id = pg_temp.u('e7') AND kind = 'ia';
SET ROLE service_role; SELECT pg_temp.falla($$SELECT public.apk_reserve(pg_temp.u('e7'), NULL, 'App', 'x', '{}', 'windows')$$, 'pasarse del tope', 'esto cuesta 40 y tienes 5');
SET ROLE authenticated; SELECT pg_temp.falla($$INSERT INTO public.store_items (title, category, files) VALUES ('Otra', 'web', jsonb_build_array(jsonb_build_object('name', 'i.html', 'path', pg_temp.u('e7') || '/p/0')))$$, 'publicar sin créditos', 'esto cuesta 7 y tienes 5');
SELECT pg_temp.exige((SELECT count(*) FROM public.store_items WHERE title = 'Otra') = 0 AND pg_temp.queda() = 5, 'un intento fallido no gasta');
INSERT INTO public.ice_code_projects (owner_id, name) VALUES (pg_temp.u('e7'), 'Sigue');
SELECT pg_temp.soy('e8'); SELECT pg_temp.exige(pg_temp.queda() = 1000, 'cada persona tiene los suyos');
-- Otro mes y plan Pro.
RESET ROLE; INSERT INTO public.ice_pros VALUES (pg_temp.u('e7'));
SET ROLE authenticated; SELECT pg_temp.soy('e7'); SELECT pg_temp.exige(pg_temp.queda() = 2005 AND (public.my_credits() ->> 'pro') = 'true', 'Pro tiene 3.000');
RESET ROLE; UPDATE public.ice_credit_use SET month = (month - interval '1 month')::date;
SET ROLE authenticated; SELECT pg_temp.exige(pg_temp.queda() = 3000, 'cada mes se empieza de cero');
RESET ROLE;
