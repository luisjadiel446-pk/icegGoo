-- Aprobar desde la app los comandos que piden las IA. Solo lo atiende una terminal abierta con --web.
-- La decisión la toma la sesión del usuario: el servidor de las IA no puede escribirla.
ALTER TABLE public.terminal_commands ADD COLUMN decision text CHECK (decision IN ('aprobado', 'rechazado'));
CREATE FUNCTION public.terminal_decide(p_id bigint, p_ok boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    UPDATE public.terminal_commands SET decision = CASE WHEN p_ok THEN 'aprobado' ELSE 'rechazado' END
    WHERE id = p_id AND user_id = auth.uid() AND status = 'pendiente' AND decision IS NULL
      AND created_at > now() - interval '10 minutes';
    RETURN FOUND;
END $$;
REVOKE EXECUTE ON FUNCTION public.terminal_decide(bigint, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.terminal_decide(bigint, boolean) TO authenticated;

-- Usos por día de las publicaciones propias (Analíticas). No muestra quién las usó.
CREATE FUNCTION public.store_daily() RETURNS TABLE (item_id uuid, day date, uses bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
    SELECT u.item_id, u.day, count(*) FROM public.store_uses u JOIN public.store_items i ON i.id = u.item_id
    WHERE i.owner_id = auth.uid() AND u.day > current_date - 30 GROUP BY u.item_id, u.day $$;
REVOKE EXECUTE ON FUNCTION public.store_daily() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.store_daily() TO authenticated;
