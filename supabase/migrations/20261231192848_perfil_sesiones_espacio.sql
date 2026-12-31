-- Para las apps nativas: nombre y biografía, sesiones abiertas y espacio usado. No cambia nada de la web.
ALTER TABLE public.ice_profiles
    ADD COLUMN display_name text NOT NULL DEFAULT '' CHECK (char_length(display_name) <= 60),
    ADD COLUMN bio text NOT NULL DEFAULT '' CHECK (char_length(bio) <= 200);
GRANT UPDATE (display_name, bio) ON public.ice_profiles TO authenticated;

-- Sesiones abiertas de quien pregunta. Sin IP ni ubicación.
CREATE FUNCTION public.my_sessions() RETURNS TABLE (id uuid, device text, created_at timestamptz, seen_at timestamptz, is_current boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT s.id, coalesce(s.user_agent, ''), s.created_at,
           greatest(s.created_at, s.refreshed_at AT TIME ZONE 'UTC'),
           s.id::text = coalesce(auth.jwt() ->> 'session_id', '')
    FROM auth.sessions s
    WHERE s.user_id = auth.uid() AND (s.not_after IS NULL OR s.not_after > now())
    ORDER BY 5 DESC, 4 DESC LIMIT 50
$$;

-- Bytes que ocupan los proyectos propios y los archivos subidos.
CREATE FUNCTION public.my_storage() RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT coalesce((SELECT sum(octet_length(p.files::text)) FROM public.ice_code_projects p WHERE p.owner_id = auth.uid()), 0)::bigint
         + coalesce((SELECT sum((o.metadata ->> 'size')::bigint) FROM storage.objects o
                     WHERE o.bucket_id IN ('store', 'avatars') AND (storage.foldername(o.name))[1] = auth.uid()::text), 0)::bigint
$$;
REVOKE EXECUTE ON FUNCTION public.my_sessions(), public.my_storage() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.my_sessions(), public.my_storage() TO authenticated;
