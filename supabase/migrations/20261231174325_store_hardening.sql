-- Una publicación solo puede apuntar a archivos de la carpeta de su dueño.
-- Antes, al borrarla desde administración se podían borrar archivos de otra persona.
CREATE FUNCTION private.own_store_paths(p_owner uuid, p_files jsonb, p_images text[]) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = '' AS
$$ SELECT NOT EXISTS (SELECT 1 FROM jsonb_array_elements(CASE WHEN jsonb_typeof(p_files) = 'array' THEN p_files ELSE '[]'::jsonb END) f
                      WHERE NOT coalesce(starts_with(f ->> 'path', p_owner::text || '/'), false))
      AND NOT EXISTS (SELECT 1 FROM unnest(p_images) image WHERE NOT coalesce(starts_with(image, p_owner::text || '/'), false)) $$;
GRANT EXECUTE ON FUNCTION private.own_store_paths(uuid, jsonb, text[]) TO authenticated, service_role;
ALTER TABLE public.store_items ADD CONSTRAINT store_rutas_propias CHECK (private.own_store_paths(owner_id, files, images));

-- Un uso por persona, publicación y día: el contador ya no se puede inflar.
CREATE TABLE public.store_uses (
    item_id uuid NOT NULL REFERENCES public.store_items (id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    day date NOT NULL DEFAULT current_date,
    PRIMARY KEY (item_id, user_id, day)
);
CREATE INDEX store_uses_user ON public.store_uses (user_id);
ALTER TABLE public.store_uses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.store_uses FROM anon, authenticated;
CREATE OR REPLACE FUNCTION public.store_download(p_id uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS
$$ WITH used AS (
       INSERT INTO public.store_uses (item_id, user_id)
       SELECT i.id, auth.uid() FROM public.store_items i WHERE i.id = p_id AND auth.uid() IS NOT NULL
       ON CONFLICT DO NOTHING RETURNING item_id)
   UPDATE public.store_items SET downloads = downloads + 1 WHERE id IN (SELECT item_id FROM used) $$;
REVOKE EXECUTE ON FUNCTION public.store_download(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.store_download(uuid) TO authenticated;

-- Permisos mínimos: quien publica no elige la fecha, los usos ni si está retirada.
REVOKE ALL ON public.store_items, public.store_ratings, public.ice_code_projects FROM anon;
GRANT SELECT ON public.store_items, public.store_ratings TO anon;
REVOKE INSERT, TRUNCATE, REFERENCES, TRIGGER ON public.store_items FROM authenticated;
GRANT INSERT (title, description, category, images, files, main_file, project_id, version, orientation, fullscreen) ON public.store_items TO authenticated;
REVOKE TRUNCATE, REFERENCES, TRIGGER ON public.store_ratings, public.ice_code_projects FROM authenticated;

-- Políticas que se calculan una vez por consulta y no por fila.
DROP POLICY items_add ON public.store_items;
CREATE POLICY items_add ON public.store_items FOR INSERT TO authenticated WITH CHECK (owner_id = (SELECT auth.uid()) AND downloads = 0);
DROP POLICY items_del ON public.store_items;
CREATE POLICY items_del ON public.store_items FOR DELETE TO authenticated USING (owner_id = (SELECT auth.uid()));
DROP POLICY ratings_own ON public.store_ratings;
CREATE POLICY ratings_add ON public.store_ratings FOR INSERT TO authenticated WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY ratings_change ON public.store_ratings FOR UPDATE TO authenticated
    USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
CREATE POLICY ratings_remove ON public.store_ratings FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));

-- Índices de claves foráneas que faltaban.
CREATE INDEX store_items_owner ON public.store_items (owner_id);
CREATE INDEX store_ratings_user ON public.store_ratings (user_id);
CREATE INDEX ice_groups_owner ON public.ice_groups (owner_id);
CREATE INDEX ice_group_messages_user ON public.ice_group_messages (user_id);
