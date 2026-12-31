-- Extensiones: agregados que solo publica administración. Leen con permiso de cada persona y guardan en su propio sitio.
CREATE FUNCTION private.is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
$$ SELECT EXISTS (SELECT 1 FROM public.ice_admins WHERE user_id = auth.uid()) $$;
REVOKE EXECUTE ON FUNCTION private.is_admin() FROM public;
GRANT EXECUTE ON FUNCTION private.is_admin() TO authenticated;

CREATE TABLE public.ice_extensions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    project_id uuid UNIQUE REFERENCES public.ice_code_projects (id) ON DELETE SET NULL,
    name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 40),
    description text NOT NULL DEFAULT '' CHECK (char_length(description) <= 300),
    version text NOT NULL DEFAULT '' CHECK (char_length(version) <= 20),
    permissions text[] NOT NULL DEFAULT '{}' CHECK (permissions <@ ARRAY['perfil', 'proyectos', 'grupos']),
    section text,
    theme jsonb CHECK (theme IS NULL OR (jsonb_typeof(theme) = 'object' AND octet_length(theme::text) <= 4096)),
    files jsonb NOT NULL CHECK (jsonb_typeof(files) = 'object' AND octet_length(files::text) <= 2097152),
    revision integer NOT NULL DEFAULT 1,
    published boolean NOT NULL DEFAULT true,
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT ice_extensions_does_something CHECK (section IS NOT NULL OR theme IS NOT NULL),
    CONSTRAINT ice_extensions_section_exists CHECK (section IS NULL OR files ? section)
);
CREATE INDEX ice_extensions_owner ON public.ice_extensions (owner_id);

-- Quién ha agregado cada una y qué le dejó ver.
CREATE TABLE public.ice_extension_users (
    extension_id uuid NOT NULL REFERENCES public.ice_extensions (id) ON DELETE CASCADE,
    user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users (id) ON DELETE CASCADE,
    granted text[] NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (extension_id, user_id)
);
CREATE INDEX ice_extension_users_user ON public.ice_extension_users (user_id);

-- La base de datos propia de cada extensión. Al quitarla se borra lo que esa persona guardó.
CREATE TABLE public.ice_extension_data (
    extension_id uuid NOT NULL,
    user_id uuid NOT NULL,
    shared boolean NOT NULL,
    key text NOT NULL CHECK (char_length(key) BETWEEN 1 AND 100),
    value jsonb NOT NULL CHECK (octet_length(value::text) <= 16384),
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (extension_id, user_id, shared, key),
    FOREIGN KEY (extension_id, user_id) REFERENCES public.ice_extension_users (extension_id, user_id) ON DELETE CASCADE
);
CREATE INDEX ice_extension_data_shared ON public.ice_extension_data (extension_id, updated_at DESC) WHERE shared;

ALTER TABLE public.ice_extensions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ice_extension_users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ice_extension_data ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.ice_extensions, public.ice_extension_users, public.ice_extension_data FROM anon, authenticated;
GRANT SELECT ON public.ice_extensions TO authenticated;
GRANT SELECT, DELETE ON public.ice_extension_users TO authenticated;
CREATE POLICY extensions_read ON public.ice_extensions FOR SELECT TO authenticated USING (published OR (SELECT private.is_admin()));
CREATE POLICY extension_users_own ON public.ice_extension_users FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
CREATE POLICY extension_users_remove ON public.ice_extension_users FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));

-- Publicar llega a todo el mundo: como en el panel, exige haber escrito la clave hace menos de 12 horas.
CREATE FUNCTION private.require_admin() RETURNS smallint LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE mine smallint; login numeric;
BEGIN
    SELECT slot INTO mine FROM public.ice_admins WHERE user_id = auth.uid();
    IF mine IS NULL THEN RAISE EXCEPTION 'ICE: Solo administración puede hacer eso.'; END IF;
    SELECT max((m ->> 'timestamp')::numeric) INTO login
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(auth.jwt() -> 'amr') = 'array' THEN auth.jwt() -> 'amr' ELSE '[]'::jsonb END) m
        WHERE m ->> 'method' = 'password';
    IF login IS NULL OR login < extract(epoch FROM now()) - 43200 THEN
        RAISE EXCEPTION 'ICE: Por seguridad, cierra sesión y vuelve a entrar con tu clave.';
    END IF;
    RETURN mine;
END $$;
REVOKE EXECUTE ON FUNCTION private.require_admin() FROM public;

-- Los datos salen del extension.json guardado en el proyecto, no de lo que diga la app.
CREATE FUNCTION public.publish_extension(p_project uuid) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE mine smallint := private.require_admin(); code jsonb; info jsonb; made uuid;
BEGIN
    SELECT files INTO code FROM public.ice_code_projects WHERE id = p_project AND owner_id = auth.uid();
    IF code IS NULL THEN RAISE EXCEPTION 'ICE: Ese proyecto no es tuyo.'; END IF;
    BEGIN info := (code ->> 'extension.json')::jsonb;
    EXCEPTION WHEN OTHERS THEN RAISE EXCEPTION 'ICE: El archivo extension.json tiene un error de escritura.';
    END;
    IF info IS NULL OR jsonb_typeof(info) <> 'object' THEN RAISE EXCEPTION 'ICE: Falta el archivo extension.json.'; END IF;
    IF jsonb_typeof(coalesce(info -> 'permisos', '[]')) <> 'array' THEN RAISE EXCEPTION 'ICE: «permisos» tiene que ser una lista.'; END IF;
    BEGIN
        INSERT INTO public.ice_extensions AS e (owner_id, project_id, name, description, version, permissions, section, theme, files)
        VALUES (auth.uid(), p_project, btrim(info ->> 'nombre'), coalesce(info ->> 'descripcion', ''), coalesce(info ->> 'version', ''),
                ARRAY(SELECT DISTINCT p FROM jsonb_array_elements_text(coalesce(info -> 'permisos', '[]')) p ORDER BY p),
                info ->> 'seccion', nullif(info -> 'tema', 'null'::jsonb), code)
        ON CONFLICT (project_id) DO UPDATE SET name = excluded.name, description = excluded.description, version = excluded.version,
            permissions = excluded.permissions, section = excluded.section, theme = excluded.theme, files = excluded.files,
            revision = e.revision + 1, published = true, updated_at = now()
        RETURNING id INTO made;
    EXCEPTION WHEN check_violation OR not_null_violation THEN RAISE EXCEPTION 'ICE: Revisa extension.json: hay un dato que falta o no es válido.';
    END;
    INSERT INTO public.ice_admin_log (admin_id, slot, action, target) VALUES (auth.uid(), mine, 'publicar extensión', left(info ->> 'nombre', 300));
    RETURN made;
END $$;

CREATE FUNCTION public.withdraw_extension(p_id uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE mine smallint := private.require_admin(); called text;
BEGIN
    UPDATE public.ice_extensions SET published = false WHERE id = p_id RETURNING name INTO called;
    IF called IS NULL THEN RAISE EXCEPTION 'ICE: Esa extensión ya no existe.'; END IF;
    INSERT INTO public.ice_admin_log (admin_id, slot, action, target) VALUES (auth.uid(), mine, 'retirar extensión', called);
END $$;

-- Se acepta justo lo que la extensión pide ahora: si cambió mientras se leía, hay que volver a mirarlo.
CREATE FUNCTION public.add_extension(p_id uuid, p_granted text[]) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE wants text[];
BEGIN
    IF auth.uid() IS NULL THEN RAISE EXCEPTION 'ICE: Inicia sesión.'; END IF;
    SELECT permissions INTO wants FROM public.ice_extensions WHERE id = p_id AND published;
    IF wants IS NULL THEN RAISE EXCEPTION 'ICE: Esa extensión ya no está disponible.'; END IF;
    IF p_granted IS NULL OR NOT (wants <@ p_granted AND p_granted <@ wants) THEN RAISE EXCEPTION 'ICE: Los permisos han cambiado. Actualiza y vuelve a mirarlos.'; END IF;
    INSERT INTO public.ice_extension_users (extension_id, user_id, granted) VALUES (p_id, auth.uid(), wants)
        ON CONFLICT (extension_id, user_id) DO UPDATE SET granted = excluded.granted;
END $$;

CREATE FUNCTION private.require_extension(p_id uuid) RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM public.ice_extension_users u JOIN public.ice_extensions e ON e.id = u.extension_id
                   WHERE u.extension_id = p_id AND u.user_id = auth.uid() AND e.published) THEN
        RAISE EXCEPTION 'ICE: No tienes agregada esa extensión.';
    END IF;
END $$;
REVOKE EXECUTE ON FUNCTION private.require_extension(uuid) FROM public;

-- Lo privado solo lo ve su dueño. Lo común lo ve quien tenga la extensión, con el nombre de usuario de su autor.
CREATE FUNCTION public.extension_read(p_id uuid, p_shared boolean, p_key text DEFAULT '', p_exact boolean DEFAULT false)
RETURNS TABLE (key text, value jsonb, author text, mine boolean, updated_at timestamptz) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM private.require_extension(p_id);
    RETURN QUERY SELECT d.key, d.value, p.username, d.user_id = auth.uid(), d.updated_at
        FROM public.ice_extension_data d LEFT JOIN public.ice_profiles p ON p.user_id = d.user_id
        WHERE d.extension_id = p_id AND d.shared = p_shared AND (p_shared OR d.user_id = auth.uid())
          AND CASE WHEN p_exact THEN d.key = p_key ELSE starts_with(d.key, p_key) END
        ORDER BY d.updated_at DESC LIMIT 500;
END $$;

-- Cada persona solo cambia lo suyo. Guardar NULL lo borra.
CREATE FUNCTION public.extension_write(p_id uuid, p_shared boolean, p_key text, p_value jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    PERFORM private.require_extension(p_id);
    IF p_value IS NULL OR p_value = 'null'::jsonb THEN
        DELETE FROM public.ice_extension_data WHERE extension_id = p_id AND user_id = auth.uid() AND shared = p_shared AND key = p_key;
        RETURN;
    END IF;
    IF octet_length(p_value::text) > 16384 THEN RAISE EXCEPTION 'ICE: Cada dato puede ocupar 16 KB como máximo.'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('extension:' || p_id::text || auth.uid()::text, 0));
    IF NOT EXISTS (SELECT 1 FROM public.ice_extension_data WHERE extension_id = p_id AND user_id = auth.uid() AND shared = p_shared AND key = p_key)
       AND (SELECT count(*) FROM public.ice_extension_data WHERE extension_id = p_id AND user_id = auth.uid()) >= 500 THEN
        RAISE EXCEPTION 'ICE: Has llegado al máximo de 500 datos en esta extensión.';
    END IF;
    INSERT INTO public.ice_extension_data (extension_id, user_id, shared, key, value) VALUES (p_id, auth.uid(), p_shared, p_key, p_value)
        ON CONFLICT (extension_id, user_id, shared, key) DO UPDATE SET value = excluded.value, updated_at = now();
END $$;

REVOKE EXECUTE ON FUNCTION public.publish_extension(uuid), public.withdraw_extension(uuid), public.add_extension(uuid, text[]),
    public.extension_read(uuid, boolean, text, boolean), public.extension_write(uuid, boolean, text, jsonb) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.publish_extension(uuid), public.withdraw_extension(uuid), public.add_extension(uuid, text[]),
    public.extension_read(uuid, boolean, text, boolean), public.extension_write(uuid, boolean, text, jsonb) TO authenticated;
