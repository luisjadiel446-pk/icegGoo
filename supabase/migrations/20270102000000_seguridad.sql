-- Arreglos de la auditoría del 1 de enero de 2027.

-- 1. La terminal oficial se reconoce por una marca del servidor, no por el nombre que dice tener una app.
ALTER TABLE public.mcp_clients ADD COLUMN official boolean NOT NULL DEFAULT false, ADD COLUMN origin text;
CREATE INDEX mcp_clients_created ON public.mcp_clients (created_at);
-- Las terminales que ya están conectadas siguen funcionando hasta que caduque su acceso.
UPDATE public.mcp_clients SET official = true WHERE name = 'IceGloo terminal' AND cardinality(redirect_uris) = 1
    AND redirect_uris[1] ~ '^http://127\.0\.0\.1:[0-9]{1,5}/callback$';
INSERT INTO public.mcp_clients (id, name, redirect_uris, official)
    VALUES ('1ce61000-0000-4000-8000-000000000001', 'IceGloo terminal', ARRAY['http://127.0.0.1/callback'], true);

-- 2. Archivos de la Store. Con «..» en la ruta, un APK aprobado se podía cambiar después por otro sin que nadie lo viera.
CREATE OR REPLACE FUNCTION private.own_store_paths(p_owner uuid, p_files jsonb, p_images text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS
$$ SELECT NOT EXISTS (SELECT 1 FROM (SELECT f ->> 'path' AS ruta FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_files) = 'array' THEN p_files ELSE '[]'::jsonb END) f
                                     UNION ALL SELECT unnest(p_images)) r
                      WHERE NOT coalesce(starts_with(ruta, p_owner::text || '/')
                                     AND ruta ~ '^[0-9a-f-]{36}/[0-9A-Za-z-]{1,64}/[0-9A-Za-z][0-9A-Za-z._-]{0,80}$', false)) $$;
-- Se vuelve a crear para comprobar también lo que ya estaba publicado.
ALTER TABLE public.store_items DROP CONSTRAINT store_rutas_propias;
ALTER TABLE public.store_items ADD CONSTRAINT store_rutas_propias CHECK (private.own_store_paths(owner_id, files, images));

-- Lo que se publica es público. Las políticas de lectura solo sirven para listar y borrar lo propio.
UPDATE storage.buckets SET file_size_limit = 52428800, allowed_mime_types = ARRAY['text/plain', 'image/png', 'image/jpeg', 'image/webp',
    'application/vnd.android.package-archive', 'application/vnd.microsoft.portable-executable'] WHERE id = 'store';

-- 3. Nadie puede llenar el almacenamiento.
CREATE FUNCTION private.storage_room(p_bucket text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
$$ SELECT CASE p_bucket WHEN 'store' THEN count(*) < 3000 AND coalesce(sum((o.metadata ->> 'size')::bigint), 0) < 524288000
                        WHEN 'avatars' THEN count(*) < 20 ELSE true END
   FROM storage.objects o WHERE o.bucket_id = p_bucket AND o.name LIKE auth.uid()::text || '/%' $$;
REVOKE EXECUTE ON FUNCTION private.storage_room(text) FROM public;
GRANT EXECUTE ON FUNCTION private.storage_room(text) TO authenticated;
CREATE POLICY storage_room ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (private.storage_room(bucket_id));

CREATE FUNCTION private.project_limit() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF (SELECT count(*) FROM public.ice_code_projects WHERE owner_id = NEW.owner_id) >= 200 THEN
        RAISE EXCEPTION 'ICE: Has llegado al máximo de 200 proyectos. Borra alguno para crear otro.';
    END IF;
    RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION private.project_limit() FROM public;
CREATE TRIGGER project_limit BEFORE INSERT ON public.ice_code_projects FOR EACH ROW EXECUTE FUNCTION private.project_limit();

-- 4. Solo valora quien la ha usado.
CREATE FUNCTION private.rating_needs_use() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.store_uses WHERE item_id = NEW.item_id AND user_id = NEW.user_id) THEN
        RAISE EXCEPTION 'ICE: Ábrela o descárgala antes de valorarla.';
    END IF;
    RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION private.rating_needs_use() FROM public;
CREATE TRIGGER rating_needs_use BEFORE INSERT OR UPDATE ON public.store_ratings FOR EACH ROW EXECUTE FUNCTION private.rating_needs_use();

-- 5. Las claves de las IA se cifran con su propia clave, guardada en Vault, y no con la del servidor.
SELECT vault.create_secret(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 'icegloo_agent_key');
CREATE FUNCTION public.agent_key() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
$$ SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'icegloo_agent_key' $$;
REVOKE EXECUTE ON FUNCTION public.agent_key() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.agent_key() TO service_role;

-- 6. La lista de la Store solo se lee.
REVOKE ALL ON public.store_list FROM anon, authenticated;
GRANT SELECT ON public.store_list TO anon, authenticated;
