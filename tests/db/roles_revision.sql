-- Roles de grupo, revisión de APK, comandos automáticos y dos pasos.
\set ON_ERROR_STOP on
RESET ROLE;
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000c1', 'c1@prueba.test'), ('00000000-0000-0000-0000-0000000000d1', 'd1@prueba.test');
-- Sus identificadores empiezan igual y el nombre automático chocaría.
INSERT INTO public.ice_profiles (user_id, username) SELECT id, split_part(email, '@', 1) || '_x' FROM auth.users ON CONFLICT (user_id) DO NOTHING;
CREATE FUNCTION pg_temp.soy(quien text) RETURNS void LANGUAGE sql AS $$ SELECT set_config('request.uid', '00000000-0000-0000-0000-0000000000' || quien, false) $$;
CREATE FUNCTION pg_temp.u(quien text) RETURNS uuid LANGUAGE sql AS $$ SELECT ('00000000-0000-0000-0000-0000000000' || quien)::uuid $$;
CREATE FUNCTION pg_temp.exige(bien boolean, que text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF bien IS NOT TRUE THEN RAISE EXCEPTION 'FALLA: %', que; END IF; END $$;
CREATE FUNCTION pg_temp.niega(orden text, que text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
    BEGIN EXECUTE orden; EXCEPTION WHEN insufficient_privilege OR check_violation THEN RETURN; END; RAISE EXCEPTION 'FALLA: se pudo %', que; END $$;
CREATE FUNCTION pg_temp.filas(orden text) RETURNS int LANGUAGE plpgsql AS $$ DECLARE n int; BEGIN EXECUTE orden; GET DIAGNOSTICS n = ROW_COUNT; RETURN n; END $$;
SET ROLE authenticated;

-- a1 crea el grupo; b1 será administradora, c1 editora y d1 lectora.
SELECT pg_temp.soy('a1');
INSERT INTO public.ice_groups (id, name) VALUES ('00000000-0000-0000-0000-00000000aaaa', 'G');
INSERT INTO public.ice_group_members (group_id, user_id) VALUES ('00000000-0000-0000-0000-00000000aaaa', pg_temp.u('b1')), ('00000000-0000-0000-0000-00000000aaaa', pg_temp.u('c1'));
INSERT INTO public.ice_group_projects (group_id, project_id) SELECT '00000000-0000-0000-0000-00000000aaaa', id FROM public.ice_code_projects WHERE owner_id = pg_temp.u('a1');
SELECT pg_temp.soy('b1'); UPDATE public.ice_group_members SET status = 'active' WHERE user_id = pg_temp.u('b1');
SELECT pg_temp.niega($$INSERT INTO public.ice_group_members (group_id, user_id) VALUES ('00000000-0000-0000-0000-00000000aaaa', pg_temp.u('d1'))$$, 'invitar siendo editora');
SELECT pg_temp.exige(NOT public.set_group_role('00000000-0000-0000-0000-00000000aaaa', pg_temp.u('b1'), 'admin'), 'nadie se da un rol');
SELECT pg_temp.niega($$UPDATE public.ice_group_members SET role = 'admin' WHERE user_id = pg_temp.u('b1')$$, 'cambiar su rol a mano');
SELECT pg_temp.soy('a1');
SELECT pg_temp.exige(public.set_group_role('00000000-0000-0000-0000-00000000aaaa', pg_temp.u('b1'), 'admin'), 'el creador da roles');
SELECT pg_temp.exige(NOT public.set_group_role('00000000-0000-0000-0000-00000000aaaa', pg_temp.u('b1'), 'owner'), 'no se regala la propiedad');
SELECT pg_temp.exige(NOT public.set_group_role('00000000-0000-0000-0000-00000000aaaa', pg_temp.u('a1'), 'viewer'), 'el creador no cambia');
SELECT pg_temp.soy('b1');
SELECT pg_temp.niega($$INSERT INTO public.ice_group_members (group_id, user_id, role) VALUES ('00000000-0000-0000-0000-00000000aaaa', pg_temp.u('d1'), 'admin')$$, 'invitar como administradora');
INSERT INTO public.ice_group_members (group_id, user_id, role) VALUES ('00000000-0000-0000-0000-00000000aaaa', pg_temp.u('d1'), 'viewer');
SELECT pg_temp.soy('c1'); UPDATE public.ice_group_members SET status = 'active' WHERE user_id = pg_temp.u('c1');
SELECT pg_temp.exige(pg_temp.filas($$UPDATE public.ice_code_projects SET name = 'P2'$$) = 1, 'la editora edita');
SELECT pg_temp.soy('d1'); UPDATE public.ice_group_members SET status = 'active' WHERE user_id = pg_temp.u('d1');
SELECT pg_temp.exige((SELECT count(*) FROM public.ice_code_projects) = 1, 'la lectora ve el proyecto');
SELECT pg_temp.exige(pg_temp.filas($$UPDATE public.ice_code_projects SET name = 'P3'$$) = 0, 'la lectora no edita');
SELECT pg_temp.exige((SELECT count(*) FROM public.ice_code_projects p, LATERAL public.save_ice_project(p.id, '{"a":"b"}', '{}', NULL, NULL)) = 0, 'la lectora no guarda archivos');
SELECT pg_temp.soy('c1');
SELECT pg_temp.exige(pg_temp.filas($$DELETE FROM public.ice_group_members WHERE user_id = pg_temp.u('d1')$$) = 0, 'la editora no echa a nadie');
SELECT pg_temp.soy('b1');
SELECT pg_temp.exige(pg_temp.filas($$DELETE FROM public.ice_group_members WHERE user_id = pg_temp.u('a1')$$) = 0, 'la administradora no echa al creador');
SELECT pg_temp.exige(pg_temp.filas($$DELETE FROM public.ice_group_members WHERE user_id = pg_temp.u('d1')$$) = 1, 'la administradora quita a la lectora');

-- APK: espera revisión; páginas no.
SELECT pg_temp.soy('a1');
INSERT INTO public.store_items (title, category, files) VALUES ('App', 'apk', '[{"name":"a.apk","path":"00000000-0000-0000-0000-0000000000a1/k/0.apk"}]'), ('Web', 'web', '[{"name":"index.html","path":"00000000-0000-0000-0000-0000000000a1/w/0"}]');
SELECT pg_temp.exige((SELECT count(*) FROM public.store_list) = 2, 'quien publica ve lo suyo');
SELECT pg_temp.niega($$UPDATE public.store_items SET review = 'aprobado'$$, 'aprobarse un APK');
SELECT pg_temp.niega($$INSERT INTO storage.objects (bucket_id, name) VALUES ('store', '00000000-0000-0000-0000-0000000000a1/k/0.apk')$$, 'cambiar un archivo publicado');
INSERT INTO storage.objects (bucket_id, name) VALUES ('store', '00000000-0000-0000-0000-0000000000a1/nuevo/0');
SELECT pg_temp.soy('b1');
SELECT pg_temp.exige((SELECT string_agg(title, ',') FROM public.store_list) = 'Web', 'los demás no ven el APK pendiente');
SET ROLE anon; SELECT set_config('request.uid', '', false);
SELECT pg_temp.exige((SELECT count(*) FROM public.store_items) = 1, 'sin cuenta tampoco');
SET ROLE service_role; UPDATE public.store_items SET review = 'aprobado' WHERE category = 'apk';
SET ROLE authenticated; SELECT pg_temp.soy('b1');
SELECT pg_temp.exige((SELECT count(*) FROM public.store_list) = 2, 'aprobado, se ve');
SELECT pg_temp.soy('a1');
UPDATE public.store_items SET title = 'App 2' WHERE category = 'apk';
SELECT pg_temp.exige((SELECT review FROM public.store_items WHERE category = 'apk') = 'aprobado', 'cambiar el título no pide revisión');
UPDATE public.store_items SET files = '[{"name":"b.apk","path":"00000000-0000-0000-0000-0000000000a1/z/0.apk"}]' WHERE category = 'apk';
SELECT pg_temp.exige((SELECT review FROM public.store_items WHERE category = 'apk') = 'pendiente', 'un APK nuevo vuelve a revisión');

-- Un programa de Windows tampoco se ve sin revisar, ni colándolo como página que luego cambia de tipo.
INSERT INTO public.store_items (title, category, files) VALUES ('Exe', 'windows', '[{"name":"a.exe","path":"00000000-0000-0000-0000-0000000000a1/e/0.exe"}]');
UPDATE public.store_items SET category = 'windows' WHERE title = 'Web';
SELECT pg_temp.soy('b1');
SELECT pg_temp.exige((SELECT count(*) FROM public.store_list WHERE category = 'windows') = 0, 'nadie ve un .exe pendiente');
SELECT pg_temp.soy('a1'); DELETE FROM public.store_items WHERE title = 'Exe'; UPDATE public.store_items SET category = 'web' WHERE title = 'Web';

-- Comandos automáticos.
RESET ROLE;
INSERT INTO public.terminal_commands (user_id, project_id, author_name, command) SELECT owner_id, id, 'IA', 'ls' FROM public.ice_code_projects LIMIT 1;
SELECT pg_temp.exige((SELECT decision IS NULL FROM public.terminal_commands ORDER BY id DESC LIMIT 1), 'apagado por defecto');
SET ROLE authenticated; INSERT INTO public.terminal_settings (auto) VALUES (true);
SELECT pg_temp.niega($$INSERT INTO public.terminal_settings (user_id, auto) VALUES (pg_temp.u('b1'), true)$$, 'encenderlo a otra persona');
RESET ROLE;
INSERT INTO public.terminal_commands (user_id, project_id, author_name, command) SELECT p.owner_id, p.id, 'IA', c FROM (SELECT * FROM public.ice_code_projects LIMIT 1) p, unnest(ARRAY['pwd', 'ls; rm -rf .', 'ls -la /', 'git status', E'ls\nrm x', 'LS']) c;
SELECT pg_temp.exige((SELECT string_agg(command, ',') FROM public.terminal_commands WHERE decision = 'aprobado') = 'pwd', 'solo la lista exacta');
\ir servidor_terminal.sql
