-- Créditos: cada mes (UTC) se empieza de cero. Miden solo lo que le cuesta dinero a IceGloo.
-- Un crédito son unos 0,0003 $: el precio de cada cosa sale de lo que cuesta de verdad (docs/costos.md).
CREATE TABLE public.ice_pros (
    user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.ice_credit_use (
    user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    month date NOT NULL,
    kind text NOT NULL CHECK (kind IN ('apk', 'windows', 'ia', 'store')),
    uses integer NOT NULL DEFAULT 0 CHECK (uses >= 0),
    credits numeric(10, 1) NOT NULL DEFAULT 0 CHECK (credits >= 0),
    PRIMARY KEY (user_id, month, kind)
);
ALTER TABLE public.ice_pros ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ice_credit_use ENABLE ROW LEVEL SECURITY;
-- Nadie los toca directamente: se leen y se gastan con las funciones de abajo.
REVOKE ALL ON public.ice_pros, public.ice_credit_use FROM anon, authenticated;

CREATE FUNCTION private.credit_month(p_at timestamptz DEFAULT now()) RETURNS date LANGUAGE sql STABLE SET search_path = '' AS
$$ SELECT date_trunc('month', p_at AT TIME ZONE 'UTC')::date $$;
CREATE FUNCTION private.credit_limit(p_user uuid) RETURNS integer LANGUAGE sql STABLE SET search_path = '' AS
$$ SELECT CASE WHEN EXISTS (SELECT 1 FROM public.ice_pros WHERE user_id = p_user) THEN 3000 ELSE 1000 END $$;
-- Store: lo que vale publicar y, aparte, lo que vale cada MB.
CREATE FUNCTION private.credit_prices() RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS
$$ SELECT '{"apk": 60, "windows": 40, "ia": 0.1, "store": 5, "store_mb": 2}'::jsonb $$;

CREATE FUNCTION private.credit_spend(p_user uuid, p_kind text, p_credits numeric) RETURNS void LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE mes date := private.credit_month(); gastado numeric; tope integer := private.credit_limit(p_user);
BEGIN
    -- De uno en uno por persona: dos usos a la vez no pueden pasarse del tope.
    PERFORM pg_advisory_xact_lock(hashtextextended('credits:' || p_user::text, 0));
    SELECT coalesce(sum(credits), 0) INTO gastado FROM public.ice_credit_use WHERE user_id = p_user AND month = mes;
    IF gastado + p_credits > tope THEN
        RAISE EXCEPTION 'ICE: No te quedan créditos suficientes: esto cuesta % y tienes %. Se renuevan el % (hora UTC).',
            replace(trim_scale(p_credits)::text, '.', ','), replace(trim_scale(greatest(tope - gastado, 0))::text, '.', ','), to_char(mes + interval '1 month', 'DD/MM/YYYY');
    END IF;
    INSERT INTO public.ice_credit_use AS u (user_id, month, kind, uses, credits) VALUES (p_user, mes, p_kind, 1, p_credits)
        ON CONFLICT (user_id, month, kind) DO UPDATE SET uses = u.uses + 1, credits = u.credits + excluded.credits;
END $$;

-- Lo que enseña la app. Solo lo propio.
CREATE FUNCTION public.my_credits() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    WITH uso AS (SELECT kind, uses, credits FROM public.ice_credit_use WHERE user_id = auth.uid() AND month = private.credit_month()),
         tope AS (SELECT private.credit_limit(auth.uid()) AS n)
    SELECT jsonb_build_object('pro', n > 1000, 'limit', n,
        'left', greatest(n - (SELECT coalesce(sum(credits), 0) FROM uso), 0),
        'renews', (private.credit_month() + interval '1 month')::date,
        'prices', private.credit_prices(),
        'use', (SELECT coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'uses', uses, 'credits', credits) ORDER BY credits DESC), '[]'::jsonb) FROM uso))
    FROM tope WHERE auth.uid() IS NOT NULL $$;

-- ---- Una acción de una IA por MCP o un comando ----
CREATE FUNCTION public.credits_ai(p_user uuid) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS
$$ SELECT private.credit_spend(p_user, 'ia', (private.credit_prices() ->> 'ia')::numeric) $$;

-- ---- Crear APK y EXE ----
ALTER TABLE public.ice_apk_builds ADD COLUMN credits numeric(10, 1) NOT NULL DEFAULT 0;
CREATE FUNCTION private.credit_build() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        NEW.credits := (private.credit_prices() ->> NEW.platform)::numeric;
        PERFORM private.credit_spend(NEW.user_id, NEW.platform, NEW.credits);
    ELSIF NEW.status = 'error' AND OLD.status <> 'error' AND OLD.credits > 0 THEN
        -- Si no sale la app, se devuelven al mes en que se gastaron.
        UPDATE public.ice_credit_use SET uses = greatest(uses - 1, 0), credits = greatest(credits - OLD.credits, 0)
            WHERE user_id = OLD.user_id AND month = private.credit_month(OLD.created_at) AND kind = OLD.platform;
        NEW.credits := 0;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER ice_credit_build BEFORE INSERT OR UPDATE OF status ON public.ice_apk_builds FOR EACH ROW EXECUTE FUNCTION private.credit_build();

-- ---- Publicar en la Store ----
-- Se paga por los archivos nuevos. Cambiar el título, la descripción o las imágenes no gasta.
CREATE FUNCTION private.credit_store() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE nuevos text[]; peso bigint; precio jsonb := private.credit_prices();
BEGIN
    SELECT array_agg(f ->> 'path') INTO nuevos FROM jsonb_array_elements(NEW.files) f
        WHERE TG_OP = 'INSERT' OR NOT OLD.files @> jsonb_build_array(jsonb_build_object('path', f ->> 'path'));
    IF nuevos IS NULL THEN RETURN NULL; END IF;
    SELECT coalesce(sum((metadata ->> 'size')::bigint), 0) INTO peso FROM storage.objects WHERE bucket_id = 'store' AND name = ANY (nuevos);
    PERFORM private.credit_spend(NEW.owner_id, 'store', (precio ->> 'store')::numeric + (precio ->> 'store_mb')::numeric * ceil(peso / 1048576.0));
    RETURN NULL;
END $$;
CREATE TRIGGER ice_credit_store AFTER INSERT OR UPDATE OF files ON public.store_items FOR EACH ROW EXECUTE FUNCTION private.credit_store();

-- ---- Plan Pro, que da administración ----
CREATE FUNCTION public.set_pro(p_username text, p_on boolean) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE mine smallint := private.require_admin(); who uuid;
BEGIN
    SELECT user_id INTO who FROM public.ice_profiles WHERE username = lower(btrim(p_username));
    IF who IS NULL THEN RAISE EXCEPTION 'ICE: No existe nadie con ese nombre de usuario.'; END IF;
    IF p_on THEN INSERT INTO public.ice_pros (user_id) VALUES (who) ON CONFLICT DO NOTHING; ELSE DELETE FROM public.ice_pros WHERE user_id = who; END IF;
    INSERT INTO public.ice_admin_log (admin_id, slot, action, target) VALUES (auth.uid(), mine, CASE WHEN p_on THEN 'dar Pro' ELSE 'quitar Pro' END, lower(btrim(p_username)));
END $$;
CREATE FUNCTION public.list_pros() RETURNS TABLE (username text, created_at timestamptz) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NOT private.is_admin() THEN RAISE EXCEPTION 'ICE: Solo administración puede hacer eso.'; END IF;
    RETURN QUERY SELECT p.username::text, d.created_at FROM public.ice_pros d JOIN public.ice_profiles p ON p.user_id = d.user_id ORDER BY p.username;
END $$;

REVOKE EXECUTE ON FUNCTION private.credit_month(timestamptz), private.credit_limit(uuid), private.credit_prices(), private.credit_spend(uuid, text, numeric), private.credit_build(), private.credit_store(),
    public.my_credits(), public.credits_ai(uuid), public.set_pro(text, boolean), public.list_pros() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.my_credits(), public.set_pro(text, boolean), public.list_pros() TO authenticated;
GRANT EXECUTE ON FUNCTION public.credits_ai(uuid) TO service_role;
