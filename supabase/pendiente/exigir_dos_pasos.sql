-- TODAVÍA NO SE APLICA. La página de enlaces ya pide el código; quien siga en una app 2.0.0 con los dos pasos activos dejaría de ver sus datos.
-- Para aplicarlo, pasa a «migrations» con fecha nueva. Además, las funciones admin, apk-build, team-ai y mcp-oauth deben comprobarlo.
CREATE FUNCTION private.second_step_ok() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
$$ SELECT coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
       OR NOT EXISTS (SELECT 1 FROM auth.mfa_factors WHERE user_id = auth.uid() AND status = 'verified') $$;
GRANT EXECUTE ON FUNCTION private.second_step_ok() TO authenticated;
DO $$ DECLARE t text; BEGIN
    FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND rowsecurity LOOP
        EXECUTE format('CREATE POLICY second_step ON public.%I AS RESTRICTIVE TO authenticated USING ((SELECT private.second_step_ok())) WITH CHECK ((SELECT private.second_step_ok()))', t);
    END LOOP;
END $$;
CREATE POLICY second_step ON storage.objects AS RESTRICTIVE TO authenticated USING ((SELECT private.second_step_ok())) WITH CHECK ((SELECT private.second_step_ok()));
