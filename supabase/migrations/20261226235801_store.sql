-- Tablas base de la Store. Recuperado del historial de la base de datos (ya aplicado):
-- sin este archivo el repositorio no podía recrear la base desde cero.
CREATE TABLE public.store_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
    title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 60),
    description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
    category text NOT NULL CHECK (category IN ('apk', 'web', 'juego')),
    images text[] NOT NULL DEFAULT '{}' CHECK (cardinality(images) <= 2),
    files jsonb NOT NULL DEFAULT '[]',
    downloads integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT store_images_validas CHECK (array_position(images, NULL) IS NULL),
    CONSTRAINT store_title_no_vacio CHECK (btrim(title) <> ''),
    CONSTRAINT store_files_validos CHECK (
        CASE WHEN jsonb_typeof(files) = 'array' THEN
            jsonb_array_length(files) = jsonb_array_length(jsonb_path_query_array(files,
                'strict $[*] ? (@.type() == "object" && @.name.type() == "string" && @.path.type() == "string")', '{}', true))
        ELSE false END)
);
CREATE TABLE public.store_ratings (
    item_id uuid REFERENCES public.store_items (id) ON DELETE CASCADE,
    user_id uuid DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
    stars integer NOT NULL CHECK (stars BETWEEN 1 AND 5),
    PRIMARY KEY (item_id, user_id)
);
ALTER TABLE public.store_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_ratings ENABLE ROW LEVEL SECURITY;

CREATE POLICY items_read ON public.store_items FOR SELECT USING (true);
CREATE POLICY items_add ON public.store_items FOR INSERT TO authenticated WITH CHECK (owner_id = auth.uid() AND downloads = 0);
CREATE POLICY items_del ON public.store_items FOR DELETE TO authenticated USING (owner_id = auth.uid());
CREATE POLICY ratings_read ON public.store_ratings FOR SELECT USING (true);
CREATE POLICY ratings_own ON public.store_ratings FOR ALL TO authenticated USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());
GRANT SELECT ON public.store_items, public.store_ratings TO anon, authenticated;
GRANT INSERT, DELETE ON public.store_items TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.store_ratings TO authenticated;

CREATE VIEW public.store_list WITH (security_invoker = true) AS
    SELECT i.*, coalesce(round(avg(r.stars), 1), 0) AS rating, count(r.stars) AS votes
    FROM public.store_items i LEFT JOIN public.store_ratings r ON r.item_id = i.id GROUP BY i.id;
GRANT SELECT ON public.store_list TO anon, authenticated;

CREATE FUNCTION public.store_download(p_id uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS
$$ UPDATE public.store_items SET downloads = downloads + 1 WHERE id = p_id $$;

INSERT INTO storage.buckets (id, name, public) VALUES ('store', 'store', true);
CREATE POLICY store_up ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id = 'store' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY store_see ON storage.objects FOR SELECT TO authenticated
    USING (bucket_id = 'store' AND (storage.foldername(name))[1] = auth.uid()::text);
CREATE POLICY store_rm ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id = 'store' AND (storage.foldername(name))[1] = auth.uid()::text);
