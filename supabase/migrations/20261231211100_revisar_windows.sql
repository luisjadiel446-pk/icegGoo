-- Los programas de Windows también esperan el visto bueno de administración, como los APK.
CREATE OR REPLACE FUNCTION private.review_apk() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.category = OLD.category AND NEW.files = OLD.files THEN RETURN NEW; END IF;
    NEW.review := CASE WHEN NEW.category IN ('apk', 'windows') THEN 'pendiente' ELSE 'aprobado' END;
    NEW.review_note := '';
    RETURN NEW;
END $$;
