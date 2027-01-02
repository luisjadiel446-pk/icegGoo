-- Las descargas ya son gratis: cada MB en la Store pasa de 2 créditos a 1.
CREATE OR REPLACE FUNCTION private.credit_prices() RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS
$$ SELECT '{"apk": 60, "windows": 40, "ia": 0.5, "store": 5, "store_mb": 1}'::jsonb $$;
