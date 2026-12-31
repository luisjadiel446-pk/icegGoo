-- Roles en los grupos, revisión de los APK y comandos de consulta automáticos.

-- ---- Roles: owner (creador), admin, member (editor) y viewer (solo lee los proyectos) ----
ALTER TABLE public.ice_group_members DROP CONSTRAINT ice_group_members_role_check;
ALTER TABLE public.ice_group_members ADD CONSTRAINT ice_group_members_role_check CHECK (role IN ('owner', 'admin', 'member', 'viewer'));
CREATE FUNCTION private.manages_group(g uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
$$ SELECT EXISTS (SELECT 1 FROM public.ice_group_members WHERE group_id = g AND user_id = auth.uid() AND status = 'active' AND role IN ('owner', 'admin')) $$;
CREATE FUNCTION private.edits_group_project(p uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
$$ SELECT EXISTS (SELECT 1 FROM public.ice_group_projects gp JOIN public.ice_group_members m ON m.group_id = gp.group_id
                  WHERE gp.project_id = p AND m.user_id = auth.uid() AND m.status = 'active' AND m.role <> 'viewer') $$;
DROP POLICY ice_code_projects_update_group ON public.ice_code_projects;
CREATE POLICY ice_code_projects_update_group ON public.ice_code_projects FOR UPDATE TO authenticated
    USING (private.edits_group_project(id)) WITH CHECK (private.edits_group_project(id));
DROP POLICY group_members_invite ON public.ice_group_members;
CREATE POLICY group_members_invite ON public.ice_group_members FOR INSERT TO authenticated
    WITH CHECK (private.manages_group(group_id) AND role IN ('member', 'viewer') AND status = 'invited');
DROP POLICY group_members_remove ON public.ice_group_members;
CREATE POLICY group_members_remove ON public.ice_group_members FOR DELETE TO authenticated
    USING (role <> 'owner' AND (user_id = (SELECT auth.uid()) OR private.owns_group(group_id)
        OR (role IN ('member', 'viewer') AND private.manages_group(group_id))));
-- Solo el creador reparte los roles, y el suyo no cambia.
CREATE FUNCTION public.set_group_role(p_group uuid, p_user uuid, p_role text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF p_role NOT IN ('admin', 'member', 'viewer') OR NOT private.owns_group(p_group) THEN RETURN false; END IF;
    UPDATE public.ice_group_members SET role = p_role WHERE group_id = p_group AND user_id = p_user AND role <> 'owner';
    RETURN FOUND;
END $$;
REVOKE EXECUTE ON FUNCTION public.set_group_role(uuid, uuid, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_group_role(uuid, uuid, text) TO authenticated;

-- ---- Los APK esperan el visto bueno de administración. Páginas y juegos salen al momento ----
ALTER TABLE public.store_items ADD COLUMN review text NOT NULL DEFAULT 'aprobado' CHECK (review IN ('pendiente', 'aprobado', 'rechazado')),
    ADD COLUMN review_note text NOT NULL DEFAULT '' CHECK (char_length(review_note) <= 300);
CREATE FUNCTION private.review_apk() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.category = OLD.category AND NEW.files = OLD.files THEN RETURN NEW; END IF;
    NEW.review := CASE WHEN NEW.category = 'apk' THEN 'pendiente' ELSE 'aprobado' END;
    NEW.review_note := '';
    RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION private.review_apk() FROM public;
CREATE TRIGGER ice_review_apk BEFORE INSERT OR UPDATE OF category, files ON public.store_items FOR EACH ROW EXECUTE FUNCTION private.review_apk();
CREATE POLICY items_reviewed ON public.store_items AS RESTRICTIVE FOR SELECT TO public
    USING (review = 'aprobado' OR owner_id = (SELECT auth.uid()));
CREATE INDEX store_items_pending ON public.store_items (created_at) WHERE review = 'pendiente';
CREATE OR REPLACE VIEW public.store_list WITH (security_invoker = true) AS
 SELECT i.id, i.owner_id, i.title, i.description, i.category, i.images, i.files, i.downloads, i.created_at,
        coalesce(round(avg(r.stars), 1), 0::numeric) AS rating, count(r.stars) AS votes,
        i.main_file, i.version, i.orientation, i.fullscreen, i.review, i.review_note
   FROM public.store_items i LEFT JOIN public.store_ratings r ON r.item_id = i.id
  GROUP BY i.id;
-- Un archivo publicado no se puede cambiar por otro en el mismo sitio después de aprobarlo.
CREATE FUNCTION private.store_path_used(p_name text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
$$ SELECT EXISTS (SELECT 1 FROM public.store_items WHERE owner_id = auth.uid()
                  AND (files @> jsonb_build_array(jsonb_build_object('path', p_name)) OR p_name = ANY (images))) $$;
CREATE POLICY store_no_swap_up ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
    WITH CHECK (bucket_id <> 'store' OR NOT private.store_path_used(name));
CREATE POLICY store_no_swap_rm ON storage.objects AS RESTRICTIVE FOR DELETE TO authenticated
    USING (bucket_id <> 'store' OR NOT private.store_path_used(name));

-- ---- Comandos de consulta sin preguntar. Apagado mientras cada persona no lo encienda ----
CREATE TABLE public.terminal_settings (
    user_id uuid PRIMARY KEY DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
    auto boolean NOT NULL DEFAULT false
);
ALTER TABLE public.terminal_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.terminal_settings FROM anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE (auto) ON public.terminal_settings TO authenticated;
CREATE POLICY terminal_settings_own ON public.terminal_settings TO authenticated
    USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));
-- La lista es cerrada y el texto tiene que coincidir entero: nada con rutas, tuberías ni programas que lean archivos del proyecto.
CREATE FUNCTION private.terminal_auto() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NEW.decision IS NULL AND NEW.command IN ('pwd', 'ls', 'ls -l', 'ls -la', 'date', 'uptime', 'uname -a', 'df -h')
       AND EXISTS (SELECT 1 FROM public.terminal_settings WHERE user_id = NEW.user_id AND auto) THEN
        NEW.decision := 'aprobado';
    END IF;
    RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION private.terminal_auto() FROM public;
CREATE TRIGGER ice_terminal_auto BEFORE INSERT ON public.terminal_commands FOR EACH ROW EXECUTE FUNCTION private.terminal_auto();
