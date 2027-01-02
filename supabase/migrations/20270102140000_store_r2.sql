-- Los APK y EXE de la Store pasan a Cloudflare R2. Aquí se apunta cada archivo y su tamaño, para no pasar nunca de lo gratuito.
CREATE TABLE public.store_files (
    path text PRIMARY KEY,
    owner_id uuid NOT NULL, -- sin clave ajena: si se borra la cuenta, el archivo sigue contando hasta que se borra de verdad
    size bigint NOT NULL CHECK (size BETWEEN 1 AND 52428800),
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX store_files_owner ON public.store_files (owner_id);
ALTER TABLE public.store_files ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.store_files FROM anon, authenticated;
GRANT SELECT, DELETE ON public.store_files TO service_role;

-- Lo que ocupa una persona en la Store, esté donde esté.
CREATE FUNCTION private.store_bytes(p_user uuid) RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
$$ SELECT coalesce((SELECT sum((metadata ->> 'size')::bigint) FROM storage.objects WHERE bucket_id = 'store' AND name LIKE p_user::text || '/%'), 0)::bigint
        + coalesce((SELECT sum(size) FROM public.store_files WHERE owner_id = p_user), 0)::bigint $$;
REVOKE EXECUTE ON FUNCTION private.store_bytes(uuid) FROM public;

CREATE FUNCTION public.store_reserve(p_user uuid, p_path text, p_size bigint, p_cap bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM pg_advisory_xact_lock(hashtext('store_files'));
    IF private.store_bytes(p_user) + p_size > 524288000 THEN
        RAISE EXCEPTION 'ICE: No te cabe: cada cuenta tiene 500 MB en la Store. Retira algo que ya no uses. Lo retirado deja sitio en una hora.';
    END IF;
    IF (SELECT count(*) FROM public.store_files WHERE owner_id = p_user AND created_at > now() - interval '1 hour') >= 20 THEN
        RAISE EXCEPTION 'ICE: Has subido muchos archivos seguidos. Espera una hora.';
    END IF;
    IF (SELECT coalesce(sum(size), 0) FROM public.store_files) + p_size > p_cap THEN
        RAISE EXCEPTION 'ICE: La Store está llena ahora mismo. Inténtalo más adelante.';
    END IF;
    INSERT INTO public.store_files (path, owner_id, size) VALUES (p_path, p_user, p_size);
END $$;

-- Lo subido hace más de una hora que no usa ninguna publicación: versiones viejas, retiradas o a medias.
CREATE FUNCTION public.store_unused() RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
$$ SELECT array_agg(path) FROM (
       SELECT f.path FROM public.store_files f WHERE f.created_at < now() - interval '1 hour'
           AND NOT EXISTS (SELECT 1 FROM public.store_items i WHERE i.owner_id = f.owner_id AND i.files @> jsonb_build_array(jsonb_build_object('path', f.path)))
       ORDER BY f.created_at LIMIT 20) v $$;
REVOKE EXECUTE ON FUNCTION public.store_reserve(uuid, text, bigint, bigint), public.store_unused() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.store_reserve(uuid, text, bigint, bigint), public.store_unused() TO service_role;

-- El límite por cuenta cuenta las dos partes.
CREATE OR REPLACE FUNCTION private.storage_room(p_bucket text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
$$ SELECT CASE p_bucket WHEN 'store' THEN count(*) < 3000 AND private.store_bytes(auth.uid()) < 524288000
                        WHEN 'avatars' THEN count(*) < 20 ELSE true END
   FROM storage.objects o WHERE o.bucket_id = p_bucket AND o.name LIKE auth.uid()::text || '/%' $$;

CREATE OR REPLACE FUNCTION public.my_storage() RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT coalesce((SELECT sum(octet_length(p.files::text)) FROM public.ice_code_projects p WHERE p.owner_id = auth.uid()), 0)::bigint
         + coalesce((SELECT sum((o.metadata ->> 'size')::bigint) FROM storage.objects o
                     WHERE o.bucket_id = 'avatars' AND (storage.foldername(o.name))[1] = auth.uid()::text), 0)::bigint
         + private.store_bytes(auth.uid())
$$;

-- El precio por MB sale del tamaño apuntado, que es el único que R2 acepta al subir.
CREATE OR REPLACE FUNCTION private.credit_store() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE nuevos text[]; peso bigint; precio jsonb := private.credit_prices();
BEGIN
    SELECT array_agg(f ->> 'path') INTO nuevos FROM jsonb_array_elements(NEW.files) f
        WHERE TG_OP = 'INSERT' OR NOT OLD.files @> jsonb_build_array(jsonb_build_object('path', f ->> 'path'));
    IF nuevos IS NULL THEN RETURN NULL; END IF;
    SELECT coalesce((SELECT sum((metadata ->> 'size')::bigint) FROM storage.objects WHERE bucket_id = 'store' AND name = ANY (nuevos)), 0)
         + coalesce((SELECT sum(size) FROM public.store_files WHERE path = ANY (nuevos)), 0) INTO peso;
    PERFORM private.credit_spend(NEW.owner_id, 'store', (precio ->> 'store')::numeric + (precio ->> 'store_mb')::numeric * ceil(peso / 1048576.0));
    RETURN NULL;
END $$;
