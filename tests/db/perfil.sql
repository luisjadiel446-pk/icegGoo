-- Nadie ve sesiones, espacio ni perfiles ajenos.
\set ON_ERROR_STOP on
INSERT INTO auth.users (id, email) VALUES ('00000000-0000-0000-0000-0000000000a1', 'a1@prueba.test'), ('00000000-0000-0000-0000-0000000000b1', 'b1@prueba.test');
INSERT INTO auth.sessions (id, user_id, created_at, user_agent, not_after) VALUES
    ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000a1', now(), 'A', NULL),
    ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000a1', now(), 'A2', NULL),
    ('00000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-0000000000a1', now(), 'vieja', now() - interval '1 day'),
    ('00000000-0000-0000-0000-0000000000f4', '00000000-0000-0000-0000-0000000000b1', now(), 'B', NULL);
INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('store', '00000000-0000-0000-0000-0000000000a1/x/0', '{"size": 1000}'),
    ('store', '00000000-0000-0000-0000-0000000000b1/x/0', '{"size": 7000}');
INSERT INTO public.ice_code_projects (owner_id, name, files) VALUES ('00000000-0000-0000-0000-0000000000a1', 'P', '{}');
SET ROLE authenticated;
SET request.uid = '00000000-0000-0000-0000-0000000000a1';
SET request.sid = '00000000-0000-0000-0000-0000000000f2';
DO $$ DECLARE n int; BEGIN
    IF (SELECT array_agg(device ORDER BY device) FROM public.my_sessions()) <> '{A,A2}' THEN RAISE EXCEPTION 'Sesiones incorrectas'; END IF;
    IF (SELECT device FROM public.my_sessions() WHERE is_current) <> 'A2' THEN RAISE EXCEPTION 'Sesión actual incorrecta'; END IF;
    IF public.my_storage() <> 1002 THEN RAISE EXCEPTION 'Espacio incorrecto: %', public.my_storage(); END IF;
    UPDATE public.ice_profiles SET display_name = 'Ana', bio = 'Hola' WHERE user_id = '00000000-0000-0000-0000-0000000000a1';
    GET DIAGNOSTICS n = ROW_COUNT; IF n <> 1 THEN RAISE EXCEPTION 'No guardó su perfil'; END IF;
    UPDATE public.ice_profiles SET bio = 'x' WHERE user_id = '00000000-0000-0000-0000-0000000000b1';
    GET DIAGNOSTICS n = ROW_COUNT; IF n <> 0 THEN RAISE EXCEPTION 'Cambió un perfil ajeno'; END IF;
END $$;
SET ROLE anon;
DO $$ BEGIN
    BEGIN PERFORM public.my_storage(); EXCEPTION WHEN insufficient_privilege THEN RETURN; END;
    RAISE EXCEPTION 'anon no debía poder';
END $$;
