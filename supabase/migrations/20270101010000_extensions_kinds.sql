-- Extensiones ligeras y pesadas, rol de desarrollador con revisión, internet por sitios y registro con la cuenta de IceGloo.

-- «internet:sitio» deja conectarse a ese sitio; «internet:*», a cualquiera.
CREATE FUNCTION private.extension_permissions_ok(p text[]) RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = '' AS
$$ SELECT cardinality(p) <= 30 AND NOT EXISTS (SELECT 1 FROM unnest(p) x WHERE x IS NULL OR x NOT IN ('perfil', 'proyectos', 'grupos', 'internet:*')
    AND (length(x) > 200 OR x !~ '^internet:(\*\.)?([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$')) $$;

ALTER TABLE public.ice_extensions
    ADD COLUMN kind text NOT NULL DEFAULT 'ligera' CHECK (kind IN ('ligera', 'pesada')),
    ADD COLUMN panel text,
    ADD COLUMN panel_height smallint NOT NULL DEFAULT 180 CHECK (panel_height BETWEEN 80 AND 480),
    ADD COLUMN tool text,
    ADD COLUMN icon text CHECK (length(icon) <= 40000 AND icon ~ '^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$'),
    ADD COLUMN fullscreen boolean NOT NULL DEFAULT false;
UPDATE public.ice_extensions SET kind = 'pesada' WHERE section IS NOT NULL;
ALTER TABLE public.ice_extensions
    DROP CONSTRAINT ice_extensions_permissions_check,
    DROP CONSTRAINT ice_extensions_does_something,
    ADD CONSTRAINT ice_extensions_permissions_ok CHECK (private.extension_permissions_ok(permissions)),
    -- Una sección completa es lo que distingue a las pesadas.
    ADD CONSTRAINT ice_extensions_kind_fits CHECK ((kind = 'pesada') = (section IS NOT NULL)),
    ADD CONSTRAINT ice_extensions_does_something CHECK (section IS NOT NULL OR theme IS NOT NULL OR panel IS NOT NULL OR tool IS NOT NULL),
    ADD CONSTRAINT ice_extensions_pages_exist CHECK ((panel IS NULL OR files ? panel) AND (tool IS NULL OR files ? tool));

CREATE TABLE public.ice_devs (
    user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Lo que manda un desarrollador espera aquí. La versión publicada sigue funcionando hasta que se apruebe la nueva.
CREATE TABLE public.ice_extension_reviews (LIKE public.ice_extensions INCLUDING DEFAULTS INCLUDING CONSTRAINTS,
    status text NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente', 'rechazado')),
    note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
    PRIMARY KEY (project_id),
    FOREIGN KEY (project_id) REFERENCES public.ice_code_projects (id) ON DELETE CASCADE,
    FOREIGN KEY (owner_id) REFERENCES auth.users (id) ON DELETE CASCADE
);
CREATE INDEX ice_extension_reviews_owner ON public.ice_extension_reviews (owner_id);

-- El registro de una persona en una extensión. Cada extensión recibe un identificador distinto: no pueden cruzar datos entre ellas.
CREATE TABLE public.ice_extension_accounts (
    extension_id uuid NOT NULL REFERENCES public.ice_extensions (id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    account_id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (extension_id, user_id)
);
CREATE INDEX ice_extension_accounts_user ON public.ice_extension_accounts (user_id);
-- Códigos de un solo uso para que el servidor de una extensión compruebe quién es. Solo se guarda su huella.
CREATE TABLE public.ice_extension_codes (
    code_hash bytea PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES public.ice_extension_accounts (account_id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL
);
CREATE INDEX ice_extension_codes_account ON public.ice_extension_codes (account_id);

ALTER TABLE public.ice_devs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ice_extension_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ice_extension_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ice_extension_codes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ice_devs, public.ice_extension_reviews, public.ice_extension_accounts, public.ice_extension_codes FROM anon, authenticated;
GRANT SELECT ON public.ice_devs, public.ice_extension_reviews TO authenticated;
CREATE POLICY devs_own ON public.ice_devs FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY extension_reviews_read ON public.ice_extension_reviews FOR SELECT TO authenticated USING (owner_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));

-- ---- Desarrolladores ----
CREATE FUNCTION public.set_dev(p_username text, p_on boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE mine smallint := private.require_admin(); who uuid;
BEGIN
    SELECT user_id INTO who FROM public.ice_profiles WHERE username = lower(btrim(p_username));
    IF who IS NULL THEN RAISE EXCEPTION 'ICE: No existe nadie con ese nombre de usuario.'; END IF;
    IF p_on THEN INSERT INTO public.ice_devs (user_id) VALUES (who) ON CONFLICT DO NOTHING; ELSE DELETE FROM public.ice_devs WHERE user_id = who; END IF;
    INSERT INTO public.ice_admin_log (admin_id, slot, action, target) VALUES (auth.uid(), mine, CASE WHEN p_on THEN 'nombrar desarrollador' ELSE 'quitar desarrollador' END, lower(btrim(p_username)));
END $$;
CREATE FUNCTION public.list_devs() RETURNS TABLE (username text, created_at timestamptz) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NOT private.is_admin() THEN RAISE EXCEPTION 'ICE: Solo administración puede hacer eso.'; END IF;
    RETURN QUERY SELECT p.username::text, d.created_at FROM public.ice_devs d JOIN public.ice_profiles p ON p.user_id = d.user_id ORDER BY p.username;
END $$;

-- ---- Publicar ----
-- Lee el extension.json guardado en el proyecto. Las reglas de la tabla hacen el resto.
CREATE FUNCTION private.extension_from_project(p_project uuid) RETURNS public.ice_extensions LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE r public.ice_extensions; code jsonb; info jsonb;
BEGIN
    SELECT files INTO code FROM public.ice_code_projects WHERE id = p_project AND owner_id = auth.uid();
    IF code IS NULL THEN RAISE EXCEPTION 'ICE: Ese proyecto no es tuyo.'; END IF;
    BEGIN info := (code ->> 'extension.json')::jsonb;
    EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'ICE: El archivo extension.json tiene un error de escritura.';
    END;
    IF info IS NULL OR jsonb_typeof(info) <> 'object' THEN RAISE EXCEPTION 'ICE: Falta el archivo extension.json.'; END IF;
    IF jsonb_typeof(coalesce(info -> 'permisos', '[]')) <> 'array' THEN RAISE EXCEPTION 'ICE: «permisos» tiene que ser una lista.'; END IF;
    IF jsonb_typeof(coalesce(info -> 'internet', '[]')) <> 'array' THEN RAISE EXCEPTION 'ICE: «internet» tiene que ser una lista.'; END IF;
    IF info ? 'icono' AND NOT code ? (info ->> 'icono') THEN RAISE EXCEPTION 'ICE: «icono» apunta a un archivo que no existe.'; END IF;
    r.owner_id := auth.uid(); r.project_id := p_project; r.files := code; r.revision := 1; r.published := true; r.updated_at := now();
    r.name := btrim(info ->> 'nombre'); r.description := coalesce(info ->> 'descripcion', ''); r.version := coalesce(info ->> 'version', '');
    r.section := info ->> 'seccion'; r.panel := info ->> 'panel'; r.tool := info ->> 'herramienta'; r.theme := nullif(info -> 'tema', 'null'::jsonb);
    r.kind := coalesce(info ->> 'tipo', CASE WHEN r.section IS NULL THEN 'ligera' ELSE 'pesada' END);
    r.icon := code ->> (info ->> 'icono');
    BEGIN r.panel_height := coalesce((info ->> 'alto')::smallint, 180); r.fullscreen := coalesce((info ->> 'completa')::boolean, false);
    EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'ICE: Revisa extension.json: «alto» es un número y «completa» es true o false.';
    END;
    r.permissions := ARRAY(SELECT p FROM jsonb_array_elements_text(coalesce(info -> 'permisos', '[]')) p WHERE p NOT LIKE 'internet:%'
        UNION SELECT 'internet:' || lower(p) FROM jsonb_array_elements_text(coalesce(info -> 'internet', '[]')) p ORDER BY 1);
    RETURN r;
END $$;
CREATE FUNCTION private.release_extension(r public.ice_extensions) RETURNS uuid LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
    INSERT INTO public.ice_extensions AS e (owner_id, project_id, name, description, version, permissions, section, theme, files, kind, panel, panel_height, tool, icon, fullscreen)
    VALUES (r.owner_id, r.project_id, r.name, r.description, r.version, r.permissions, r.section, r.theme, r.files, r.kind, r.panel, r.panel_height, r.tool, r.icon, r.fullscreen)
    ON CONFLICT (project_id) DO UPDATE SET name = excluded.name, description = excluded.description, version = excluded.version, permissions = excluded.permissions,
        section = excluded.section, theme = excluded.theme, files = excluded.files, kind = excluded.kind, panel = excluded.panel, panel_height = excluded.panel_height,
        tool = excluded.tool, icon = excluded.icon, fullscreen = excluded.fullscreen, revision = e.revision + 1, published = true, updated_at = now()
    RETURNING id $$;

-- Administración publica directamente. Lo de un desarrollador queda en revisión y devuelve NULL.
CREATE OR REPLACE FUNCTION public.publish_extension(p_project uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE mine smallint; r public.ice_extensions; made uuid;
BEGIN
    IF private.is_admin() THEN mine := private.require_admin();
    ELSIF NOT EXISTS (SELECT 1 FROM public.ice_devs WHERE user_id = auth.uid()) THEN RAISE EXCEPTION 'ICE: Solo los desarrolladores pueden publicar extensiones.';
    END IF;
    r := private.extension_from_project(p_project);
    BEGIN
        IF mine IS NULL THEN
            DELETE FROM public.ice_extension_reviews WHERE project_id = p_project;
            INSERT INTO public.ice_extension_reviews (owner_id, project_id, name, description, version, permissions, section, theme, files, kind, panel, panel_height, tool, icon, fullscreen)
            VALUES (r.owner_id, r.project_id, r.name, r.description, r.version, r.permissions, r.section, r.theme, r.files, r.kind, r.panel, r.panel_height, r.tool, r.icon, r.fullscreen);
            RETURN NULL;
        END IF;
        made := private.release_extension(r);
    EXCEPTION WHEN check_violation OR not_null_violation THEN RAISE EXCEPTION 'ICE: Revisa extension.json: hay un dato que falta o no es válido.';
    END;
    DELETE FROM public.ice_extension_reviews WHERE project_id = p_project;
    INSERT INTO public.ice_admin_log (admin_id, slot, action, target) VALUES (auth.uid(), mine, 'publicar extensión', r.name);
    RETURN made;
END $$;

-- Se aprueba justo el envío que se ha mirado: «p_id» cambia cada vez que su autor manda otro.
CREATE FUNCTION public.review_extension(p_id uuid, p_ok boolean, p_note text DEFAULT '') RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE mine smallint := private.require_admin(); v public.ice_extension_reviews; r public.ice_extensions;
BEGIN
    SELECT * INTO v FROM public.ice_extension_reviews WHERE id = p_id AND status = 'pendiente' FOR UPDATE;
    IF v.id IS NULL THEN RAISE EXCEPTION 'ICE: Ese envío ha cambiado o ya se revisó. Actualiza la lista.'; END IF;
    IF p_ok THEN
        IF NOT EXISTS (SELECT 1 FROM public.ice_devs WHERE user_id = v.owner_id) THEN RAISE EXCEPTION 'ICE: Su autor ya no es desarrollador.'; END IF;
        r.owner_id := v.owner_id; r.project_id := v.project_id; r.name := v.name; r.description := v.description; r.version := v.version; r.permissions := v.permissions; r.section := v.section; r.theme := v.theme;
        r.files := v.files; r.kind := v.kind; r.panel := v.panel; r.panel_height := v.panel_height; r.tool := v.tool; r.icon := v.icon; r.fullscreen := v.fullscreen;
        PERFORM private.release_extension(r);
        DELETE FROM public.ice_extension_reviews WHERE id = p_id;
    ELSE UPDATE public.ice_extension_reviews SET status = 'rechazado', note = left(btrim(coalesce(p_note, '')), 300) WHERE id = p_id;
    END IF;
    INSERT INTO public.ice_admin_log (admin_id, slot, action, target) VALUES (auth.uid(), mine, CASE WHEN p_ok THEN 'aprobar extensión' ELSE 'rechazar extensión' END, v.name);
END $$;

-- También la puede retirar su autor.
CREATE OR REPLACE FUNCTION public.withdraw_extension(p_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE mine smallint; called text;
BEGIN
    UPDATE public.ice_extensions SET published = false WHERE id = p_id AND owner_id = auth.uid() AND NOT private.is_admin() RETURNING name INTO called;
    IF called IS NOT NULL THEN RETURN; END IF;
    mine := private.require_admin();
    UPDATE public.ice_extensions SET published = false WHERE id = p_id RETURNING name INTO called;
    IF called IS NULL THEN RAISE EXCEPTION 'ICE: Esa extensión ya no existe.'; END IF;
    INSERT INTO public.ice_admin_log (admin_id, slot, action, target) VALUES (auth.uid(), mine, 'retirar extensión', called);
END $$;
DROP POLICY extensions_read ON public.ice_extensions;
CREATE POLICY extensions_read ON public.ice_extensions FOR SELECT TO authenticated USING (published OR owner_id = (SELECT auth.uid()) OR (SELECT private.is_admin()));

-- Las ligeras se aceptan enteras. Las pesadas aceptan al agregarse los sitios de internet y piden lo demás cuando lo necesitan.
CREATE OR REPLACE FUNCTION public.add_extension(p_id uuid, p_granted text[]) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE wants text[]; heavy boolean;
BEGIN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'ICE: Inicia sesión.'; END IF;
    SELECT permissions, kind = 'pesada' INTO wants, heavy FROM public.ice_extensions WHERE id = p_id AND published;
    IF wants IS NULL THEN RAISE EXCEPTION 'ICE: Esa extensión ya no está disponible.'; END IF;
    IF p_granted IS NULL OR NOT p_granted <@ wants
       OR NOT ARRAY(SELECT w FROM unnest(wants) w WHERE NOT heavy OR w LIKE 'internet:%') <@ p_granted THEN RAISE EXCEPTION 'ICE: Los permisos han cambiado. Actualiza y vuelve a mirarlos.'; END IF;
    INSERT INTO public.ice_extension_users (extension_id, user_id, granted) VALUES (p_id, auth.uid(), ARRAY(SELECT DISTINCT g FROM unnest(p_granted) g ORDER BY g))
        ON CONFLICT (extension_id, user_id) DO UPDATE SET granted = excluded.granted;
END $$;

-- ---- Registrarse en una extensión ----
-- Sin «p_accept» devuelve NULL si aún no se ha registrado: así la app pregunta antes.
CREATE FUNCTION public.extension_login(p_id uuid, p_accept boolean DEFAULT false) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE acc uuid; code text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
BEGIN
    PERFORM private.require_extension(p_id);
    IF p_accept THEN INSERT INTO public.ice_extension_accounts (extension_id, user_id) VALUES (p_id, auth.uid()) ON CONFLICT DO NOTHING; END IF;
    SELECT account_id INTO acc FROM public.ice_extension_accounts WHERE extension_id = p_id AND user_id = auth.uid();
    IF acc IS NULL THEN RETURN NULL; END IF;
    DELETE FROM public.ice_extension_codes WHERE account_id = acc;
    INSERT INTO public.ice_extension_codes (code_hash, account_id, expires_at) VALUES (sha256(convert_to(code, 'UTF8')), acc, now() + interval '5 minutes');
    RETURN jsonb_build_object('id', acc, 'codigo', code);
END $$;
-- La llama el servidor de la extensión. El código sirve una vez; «extension» dice para cuál se dio.
CREATE FUNCTION public.extension_verify(p_code text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE acc uuid; until timestamptz;
BEGIN
    IF p_code IS NULL OR length(p_code) <> 64 THEN RETURN NULL; END IF;
    DELETE FROM public.ice_extension_codes WHERE code_hash = sha256(convert_to(p_code, 'UTF8')) RETURNING account_id, expires_at INTO acc, until;
    IF acc IS NULL OR until < now() THEN RETURN NULL; END IF;
    RETURN (SELECT jsonb_build_object('extension', a.extension_id, 'id', a.account_id, 'usuario', p.username, 'nombre', coalesce(nullif(p.display_name, ''), p.username))
        FROM public.ice_extension_accounts a JOIN public.ice_profiles p ON p.user_id = a.user_id WHERE a.account_id = acc);
END $$;

REVOKE EXECUTE ON FUNCTION private.extension_from_project(uuid), private.release_extension(public.ice_extensions), private.extension_permissions_ok(text[]) FROM public;
REVOKE EXECUTE ON FUNCTION public.set_dev(text, boolean), public.list_devs(), public.review_extension(uuid, boolean, text), public.extension_login(uuid, boolean), public.extension_verify(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_dev(text, boolean), public.list_devs(), public.review_extension(uuid, boolean, text), public.extension_login(uuid, boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.extension_verify(text) TO anon, authenticated;
