-- «icegloo servir»: la persona autoriza a una IA una vez y esa IA trabaja libremente mientras el servidor siga abierto.

ALTER TABLE public.terminal_sessions
    -- Cada vez que se abre el servidor es una sesión nueva. NULL: la terminal de siempre, que pregunta por cada comando.
    ADD COLUMN session uuid,
    ADD COLUMN code_hash text CHECK (code_hash ~ '^[0-9a-f]{64}$'),
    ADD COLUMN info text NOT NULL DEFAULT '' CHECK (char_length(info) <= 300);
ALTER TABLE public.terminal_commands
    ADD COLUMN client_id uuid REFERENCES public.mcp_clients (id) ON DELETE SET NULL,
    ADD COLUMN folder text NOT NULL DEFAULT '' CHECK (char_length(folder) <= 500),
    -- Si su IA ya ha leído el resultado. A las IA por API se las avisa de lo que no han leído.
    ADD COLUMN seen boolean NOT NULL DEFAULT false,
    DROP CONSTRAINT terminal_commands_command_check,
    DROP CONSTRAINT terminal_commands_output_check,
    ADD CONSTRAINT terminal_commands_command_check CHECK (char_length(command) BETWEEN 1 AND 20000),
    ADD CONSTRAINT terminal_commands_output_check CHECK (char_length(output) <= 40000);
UPDATE public.terminal_commands SET seen = true;
CREATE INDEX terminal_commands_client ON public.terminal_commands (client_id) WHERE NOT seen;

-- Quién tiene vía libre. Vale solo para la sesión en la que se dio.
CREATE TABLE public.terminal_grants (
    user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE,
    client_id uuid NOT NULL REFERENCES public.mcp_clients (id) ON DELETE CASCADE,
    session uuid NOT NULL,
    name text NOT NULL CHECK (char_length(name) <= 60),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, client_id)
);
CREATE INDEX terminal_grants_client ON public.terminal_grants (client_id);
ALTER TABLE public.terminal_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.terminal_grants FROM anon, authenticated;
GRANT SELECT ON public.terminal_grants TO authenticated;
GRANT SELECT, DELETE ON public.terminal_grants TO service_role;
CREATE POLICY terminal_grants_own ON public.terminal_grants FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
-- La huella del código no le hace falta a la app.
REVOKE SELECT ON public.terminal_sessions FROM authenticated;
GRANT SELECT (user_id, project_id, isolated, seen_at, session, info) ON public.terminal_sessions TO authenticated;

CREATE FUNCTION private.terminal_free(p_user uuid, p_client uuid, p_project uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS
$$ SELECT EXISTS (SELECT 1 FROM public.terminal_grants g JOIN public.terminal_sessions s ON s.user_id = g.user_id AND s.session = g.session
                  WHERE g.user_id = p_user AND g.client_id = p_client AND s.project_id = p_project AND s.seen_at > now() - interval '45 seconds') $$;
CREATE OR REPLACE FUNCTION private.terminal_auto() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF NEW.decision IS NULL AND (private.terminal_free(NEW.user_id, NEW.client_id, NEW.project_id)
       OR NEW.command IN ('pwd', 'ls', 'ls -l', 'ls -la', 'date', 'uptime', 'uname -a', 'df -h')
          AND EXISTS (SELECT 1 FROM public.terminal_settings WHERE user_id = NEW.user_id AND auto)) THEN
        NEW.decision := 'aprobado';
    END IF;
    RETURN NEW;
END $$;

-- Da vía libre y aprueba lo que esa IA tuviera esperando.
CREATE FUNCTION private.terminal_grant(p_user uuid, p_client uuid, p_project uuid, p_session uuid, p_name text) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
    INSERT INTO public.terminal_grants (user_id, client_id, session, name) VALUES (p_user, p_client, p_session, left(p_name, 60))
        ON CONFLICT (user_id, client_id) DO UPDATE SET session = excluded.session, name = excluded.name, created_at = now();
    UPDATE public.terminal_commands SET decision = 'aprobado' WHERE user_id = p_user AND client_id = p_client AND project_id = p_project
        AND status = 'pendiente' AND decision IS NULL AND created_at > now() - interval '10 minutes' $$;

-- Desde la app: «Permitir todo» en el aviso de un comando.
CREATE FUNCTION public.terminal_allow(p_id bigint) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE c public.terminal_commands; live uuid;
BEGIN
    SELECT * INTO c FROM public.terminal_commands WHERE id = p_id AND user_id = auth.uid() AND status = 'pendiente' AND decision IS NULL AND client_id IS NOT NULL
        AND created_at > now() - interval '10 minutes';
    SELECT session INTO live FROM public.terminal_sessions WHERE user_id = c.user_id AND project_id = c.project_id AND seen_at > now() - interval '45 seconds';
    IF live IS NULL THEN RETURN false; END IF;
    PERFORM private.terminal_grant(c.user_id, c.client_id, c.project_id, live, c.author_name);
    RETURN true;
END $$;
CREATE FUNCTION public.terminal_revoke(p_client uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    DELETE FROM public.terminal_grants WHERE user_id = auth.uid() AND client_id = p_client;
    IF NOT FOUND THEN RETURN false; END IF;
    UPDATE public.terminal_commands SET decision = 'rechazado' WHERE user_id = auth.uid() AND client_id = p_client AND status = 'pendiente';
    RETURN true;
END $$;
-- Desde el chat de la IA: el código que solo ve la persona en su terminal. Sirve una vez.
CREATE FUNCTION public.terminal_use_code(p_user uuid, p_client uuid, p_project uuid, p_name text, p_hash text) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE live uuid;
BEGIN
    UPDATE public.terminal_sessions SET code_hash = NULL WHERE user_id = p_user AND project_id = p_project AND code_hash = p_hash AND session IS NOT NULL
        AND seen_at > now() - interval '45 seconds' RETURNING session INTO live;
    IF live IS NULL THEN RETURN false; END IF;
    PERFORM private.terminal_grant(p_user, p_client, p_project, live, p_name);
    RETURN true;
END $$;
REVOKE EXECUTE ON FUNCTION private.terminal_free(uuid, uuid, uuid), private.terminal_grant(uuid, uuid, uuid, uuid, text) FROM public;
REVOKE EXECUTE ON FUNCTION public.terminal_allow(bigint), public.terminal_revoke(uuid), public.terminal_use_code(uuid, uuid, uuid, text, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.terminal_allow(bigint), public.terminal_revoke(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.terminal_use_code(uuid, uuid, uuid, text, text) TO service_role;
