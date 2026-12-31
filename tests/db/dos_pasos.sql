\set ON_ERROR_STOP on
RESET ROLE;
INSERT INTO auth.mfa_factors VALUES ('00000000-0000-0000-0000-0000000000a1', 'verified');
SET ROLE authenticated; SET request.uid = '00000000-0000-0000-0000-0000000000a1'; SET request.aal = 'aal1';
DO $$ BEGIN IF (SELECT count(*) FROM public.ice_code_projects) <> 0 THEN RAISE EXCEPTION 'Sin el código no debía ver nada'; END IF; END $$;
SET request.aal = 'aal2';
DO $$ BEGIN IF (SELECT count(*) FROM public.ice_code_projects) <> 1 THEN RAISE EXCEPTION 'Con el código debía ver lo suyo'; END IF; END $$;
SET request.uid = '00000000-0000-0000-0000-0000000000b1'; SET request.aal = 'aal1';
DO $$ BEGIN IF (SELECT count(*) FROM public.ice_profiles) = 0 THEN RAISE EXCEPTION 'Quien no usa dos pasos debía seguir igual'; END IF; END $$;
