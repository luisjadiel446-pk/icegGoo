# Compilador de APK y Windows de IceGloo

`windows/` y `.github/workflows/windows.yml` crean un `.exe` (WebView2); no necesitan secretos.

Copia de este contenido en el repositorio privado `icegGloo-apk`. Lo lanza la función `apk-build` de Supabase.

Secretos del repositorio (Settings → Secrets and variables → Actions):
- `APK_KEYSTORE_BASE64`: la clave de firma en base64.
- `APK_KEYSTORE_PASSWORD`: su contraseña (alias `icegloo`).
