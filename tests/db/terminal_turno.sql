-- La consulta única de la terminal abierta.
\set ON_ERROR_STOP on
RESET ROLE;
CREATE FUNCTION pg_temp.exige(bien boolean, que text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF bien IS NOT TRUE THEN RAISE EXCEPTION 'FALLA: %', que; END IF; END $$;
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000f7', 'f7@prueba.test'), ('00000000-0000-0000-0000-0000000000f8', 'f8@prueba.test');
\set yo '\'00000000-0000-0000-0000-0000000000f7\''
\set otro '\'00000000-0000-0000-0000-0000000000f8\''
\set ses '\'00000000-0000-0000-0000-00000000aaaa\''
INSERT INTO public.ice_code_projects (owner_id, name) VALUES (:yo, 'Terminal') RETURNING id AS p \gset
INSERT INTO public.terminal_sessions (user_id, project_id, isolated, session, seen_at) VALUES (:yo, :'p', false, :ses, now() - interval '20 seconds');
SET ROLE service_role;
SELECT public.terminal_turn(:yo, :'p', :ses) AS t \gset
SELECT pg_temp.exige((:'t'::jsonb ->> 'needs_code')::boolean AND NOT (:'t'::jsonb ->> 'busy')::boolean AND :'t'::jsonb -> 'commands' = '[]' AND :'t'::jsonb -> 'granted' = '[]', 'sin nada pendiente');
SELECT pg_temp.exige(public.terminal_turn(:yo, :'p', gen_random_uuid()) IS NULL AND public.terminal_turn(:otro, :'p', :ses) IS NULL, 'otra sesión u otra persona no ven nada');
RESET ROLE;
SELECT pg_temp.exige((SELECT seen_at > now() - interval '5 seconds' FROM public.terminal_sessions WHERE session = :ses), 'da señal de vida');
INSERT INTO public.terminal_commands (user_id, project_id, author_name, command, created_at) VALUES (:yo, :'p', 'IA', 'viejo', now() - interval '11 minutes'), (:yo, :'p', 'IA', 'nuevo', now());
SELECT public.terminal_turn(:yo, :'p', :ses) AS t \gset
SELECT pg_temp.exige(jsonb_array_length(:'t'::jsonb -> 'commands') = 1 AND :'t'::jsonb #>> '{commands,0,command}' = 'nuevo' AND (:'t'::jsonb ->> 'busy')::boolean, 'solo lo reciente');
SELECT pg_temp.exige((SELECT status FROM public.terminal_commands WHERE command = 'viejo' AND user_id = :yo) = 'caducado', 'lo viejo caduca');
SELECT pg_temp.exige(NOT has_function_privilege('authenticated', 'public.terminal_turn(uuid, uuid, uuid)', 'execute') AND NOT has_function_privilege('anon', 'public.terminal_turn(uuid, uuid, uuid)', 'execute'), 'solo la llama el servidor');
