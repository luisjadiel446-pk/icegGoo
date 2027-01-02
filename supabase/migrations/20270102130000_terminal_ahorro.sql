-- La terminal abierta pregunta todo de una vez: antes eran hasta cinco consultas cada vuelta.
-- Da señal de vida, caduca lo viejo y devuelve lo que hay. NULL: esa sesión ya no está abierta.
CREATE FUNCTION public.terminal_turn(p_user uuid, p_project uuid, p_session uuid) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE s public.terminal_sessions;
BEGIN
    SELECT * INTO s FROM public.terminal_sessions WHERE user_id = p_user AND project_id = p_project AND session = p_session;
    IF NOT FOUND THEN RETURN NULL; END IF;
    -- Las apps la dan por cerrada a los 30 segundos sin señal.
    IF s.seen_at < now() - interval '12 seconds' THEN
        UPDATE public.terminal_sessions SET seen_at = now() WHERE user_id = p_user AND project_id = p_project AND session = p_session;
    END IF;
    UPDATE public.terminal_commands SET status = 'caducado' WHERE user_id = p_user AND project_id = p_project AND status = 'pendiente' AND created_at < now() - interval '10 minutes';
    RETURN jsonb_build_object(
        'commands', (SELECT coalesce(jsonb_agg(to_jsonb(c) ORDER BY c.id), '[]'::jsonb) FROM (SELECT id, author_name, command, folder, decision FROM public.terminal_commands
            WHERE user_id = p_user AND project_id = p_project AND status = 'pendiente' ORDER BY id LIMIT 20) c),
        'granted', (SELECT coalesce(jsonb_agg(g.name ORDER BY g.created_at), '[]'::jsonb) FROM public.terminal_grants g WHERE g.user_id = p_user AND g.session = p_session),
        'needs_code', s.code_hash IS NULL,
        'focus', (SELECT f.project_id FROM public.team_focus f WHERE f.user_id = p_user),
        -- Con trabajo reciente se mira más a menudo.
        'busy', EXISTS (SELECT 1 FROM public.terminal_commands WHERE user_id = p_user AND project_id = p_project AND created_at > now() - interval '2 minutes'));
END $$;
REVOKE EXECUTE ON FUNCTION public.terminal_turn(uuid, uuid, uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.terminal_turn(uuid, uuid, uuid) TO service_role;
CREATE INDEX terminal_commands_recent ON public.terminal_commands (user_id, project_id, created_at);

-- Un crédito cada 2 acciones de IA: a 10 por crédito, 16 personas gastaban ellas solas todas las llamadas del plan gratis.
CREATE OR REPLACE FUNCTION private.credit_prices() RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS
$$ SELECT '{"apk": 60, "windows": 40, "ia": 0.5, "store": 5, "store_mb": 2}'::jsonb $$;
