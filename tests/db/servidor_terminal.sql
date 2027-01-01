-- «icegloo servir»: vía libre por sesión, desde la app o con el código.
RESET ROLE;
CREATE TEMP TABLE t AS SELECT (SELECT id FROM public.ice_code_projects LIMIT 1) AS p, NULL::uuid AS u, gen_random_uuid() AS ia, gen_random_uuid() AS otra, gen_random_uuid() AS s1, gen_random_uuid() AS s2;
UPDATE t SET u = (SELECT owner_id FROM public.ice_code_projects WHERE id = t.p); GRANT SELECT ON t TO authenticated;
INSERT INTO public.mcp_clients (id, name, redirect_uris) SELECT ia, 'Claude', '{}'::text[] FROM t UNION ALL SELECT otra, 'Otra', '{}'::text[] FROM t;
DELETE FROM public.terminal_sessions; DELETE FROM public.terminal_commands; DELETE FROM public.terminal_settings;
INSERT INTO public.terminal_sessions (user_id, project_id, isolated, session, code_hash) SELECT u, p, false, s1, repeat('a', 64) FROM t;
CREATE FUNCTION pg_temp.pide(cual uuid, que text) RETURNS bigint LANGUAGE sql AS $$ INSERT INTO public.terminal_commands (user_id, project_id, author_name, command, client_id) SELECT u, p, 'Claude', que, cual FROM t RETURNING id $$;
CREATE FUNCTION pg_temp.libre(n bigint) RETURNS boolean LANGUAGE sql SECURITY DEFINER AS $$ SELECT coalesce(decision = 'aprobado', false) FROM public.terminal_commands WHERE id = n $$;
CREATE TEMP TABLE c AS SELECT pg_temp.pide(ia, 'uno') AS a, pg_temp.pide(ia, 'dos') AS b, pg_temp.pide(otra, 'tres') AS d FROM t; GRANT SELECT ON c TO authenticated;
SELECT pg_temp.exige(NOT pg_temp.libre(a) AND NOT pg_temp.libre(d), 'sin permiso espera') FROM c;
SELECT pg_temp.exige(NOT public.terminal_use_code(u, ia, p, 'Claude', repeat('b', 64)), 'un código falso no vale') FROM t;
-- Otra persona no puede dar ni quitar permisos ajenos.
SELECT set_config('request.uid', gen_random_uuid()::text, false); SET ROLE authenticated;
SELECT pg_temp.exige(NOT public.terminal_allow(a), 'permiso ajeno') FROM c;
SELECT pg_temp.exige(NOT public.terminal_revoke(ia), 'quitar ajeno') FROM t;
SELECT pg_temp.niega($$INSERT INTO public.terminal_grants SELECT u, ia, s1, 'x' FROM t$$, 'darse permiso a mano');
SELECT pg_temp.niega($$SELECT public.terminal_use_code(u, ia, p, 'x', repeat('a', 64)) FROM t$$, 'usar el código desde la app');
SELECT pg_temp.niega($$SELECT code_hash FROM public.terminal_sessions$$, 'ver la huella del código');
RESET ROLE; SELECT set_config('request.uid', u::text, false) FROM t; SET ROLE authenticated;
SELECT pg_temp.exige(public.terminal_allow(a), 'permitir todo') FROM c;
SELECT pg_temp.exige((SELECT count(*) = 1 FROM public.terminal_grants), 'la persona ve a quién ha dado permiso');
RESET ROLE;
SELECT pg_temp.exige(pg_temp.libre(a) AND pg_temp.libre(b) AND NOT pg_temp.libre(d), 'aprueba lo suyo y nada de otra IA') FROM c;
CREATE TEMP TABLE c2 AS SELECT pg_temp.pide(ia, 'rm -rf x') AS a, pg_temp.pide(otra, 'ls') AS b FROM t;
SELECT pg_temp.exige(pg_temp.libre(a) AND NOT pg_temp.libre(b), 'después ya no pregunta') FROM c2;
-- El código vale una vez.
SELECT pg_temp.exige(public.terminal_use_code(u, otra, p, 'Otra', repeat('a', 64)) AND NOT public.terminal_use_code(u, otra, p, 'Otra', repeat('a', 64)), 'código de un solo uso') FROM t;
SELECT pg_temp.exige(pg_temp.libre(b), 'el código aprueba lo que esperaba') FROM c2;
SET ROLE authenticated; SELECT pg_temp.exige(public.terminal_revoke(otra), 'quitar el permiso') FROM t; RESET ROLE;
SELECT pg_temp.exige((SELECT decision = 'rechazado' FROM public.terminal_commands WHERE id = c2.b), 'al quitarlo no se ejecuta lo que esperaba') FROM c2;
-- Otra sesión del servidor empieza sin permisos.
UPDATE public.terminal_sessions SET session = (SELECT s2 FROM t);
SELECT pg_temp.exige(NOT pg_temp.libre(pg_temp.pide(ia, 'otra vez')), 'al reabrir hay que volver a autorizar') FROM t;
-- La terminal de siempre no admite vía libre.
UPDATE public.terminal_sessions SET session = NULL; CREATE TEMP TABLE c3 AS SELECT pg_temp.pide(ia, 'x') AS a FROM t; GRANT SELECT ON c3 TO authenticated;
SET ROLE authenticated; SELECT pg_temp.exige(NOT public.terminal_allow(a), 'sin servidor no hay vía libre') FROM c3; RESET ROLE;
