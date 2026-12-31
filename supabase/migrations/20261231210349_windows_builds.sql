-- Programas de Windows: comparten cupo con los APK. Uno de Windows vale por dos de Android.
ALTER TABLE public.ice_apk_builds ADD COLUMN platform text NOT NULL DEFAULT 'apk' CHECK (platform IN ('apk', 'windows'));

DROP FUNCTION public.apk_reserve(uuid, uuid, text, text, jsonb);
CREATE FUNCTION public.apk_reserve(p_user uuid, p_project uuid, p_title text, p_token_hash text, p_job jsonb, p_platform text DEFAULT 'apk')
RETURNS uuid LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE made uuid;
BEGIN
    PERFORM pg_advisory_xact_lock(hashtextextended('apk:' || p_user::text, 0));
    UPDATE public.ice_apk_builds SET status = 'error', job = NULL, token_hash = NULL
        WHERE user_id = p_user AND status = 'compilando' AND created_at < now() - interval '30 minutes';
    IF EXISTS (SELECT 1 FROM public.ice_apk_builds WHERE user_id = p_user AND status = 'compilando') THEN
        RAISE EXCEPTION 'apk_en_curso';
    END IF;
    IF (SELECT coalesce(sum(CASE platform WHEN 'windows' THEN 2 ELSE 1 END) FILTER (WHERE status <> 'error'), 0)
                + CASE p_platform WHEN 'windows' THEN 2 ELSE 1 END > 2 OR count(*) >= 6
        FROM public.ice_apk_builds WHERE user_id = p_user AND created_at > now() - interval '3 days') THEN
        RAISE EXCEPTION 'apk_cupo';
    END IF;
    INSERT INTO public.ice_apk_builds (user_id, project_id, title, token_hash, job, platform)
        VALUES (p_user, p_project, p_title, p_token_hash, p_job, p_platform) RETURNING id INTO made;
    RETURN made;
END $$;
REVOKE EXECUTE ON FUNCTION public.apk_reserve(uuid, uuid, text, text, jsonb, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apk_reserve(uuid, uuid, text, text, jsonb, text) TO service_role;

UPDATE storage.buckets SET allowed_mime_types = allowed_mime_types || ARRAY['application/vnd.microsoft.portable-executable']
    WHERE id = 'apk-builds';

ALTER TABLE public.store_items DROP CONSTRAINT store_items_category_check;
ALTER TABLE public.store_items ADD CONSTRAINT store_items_category_check CHECK (category IN ('apk', 'windows', 'web', 'juego'));
