#!/bin/bash
# Instala el APK en el emulador, lo abre y comprueba lo esencial. Uso: tests/android.sh app.apk carpeta
set -euo pipefail
APK="$1"; OUT="$2"; APP=com.icegloo.app
mkdir -p "$OUT"
trap 'adb logcat -d > "$OUT/registro.txt" || true' EXIT
shot() { adb exec-out screencap -p > "$OUT/$1.png"; }
# El árbol de accesibilidad muestra el texto real de la página.
espera() {
  for _ in $(seq 30); do
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 || true
    if adb shell cat /sdcard/ui.xml 2>/dev/null | grep -q "$1"; then echo "OK  $2"; return; fi
    sleep 2
  done
  shot fallo; echo "FALLA  $2"
  echo "En pantalla:"; adb shell cat /sdcard/ui.xml 2>/dev/null | grep -oE '(text|package)="[^"]+"' | sort -u | head -40 || true
  adb logcat -d | grep -E "chromium|Capacitor|ANR in|FATAL" | tail -20 || true
  exit 1
}
adb install -r "$APK"
adb shell am start -W -n $APP/.MainActivity
espera "Continuar con Google" "se abre la pantalla de entrada"
shot entrada
adb shell am start -W -a android.intent.action.VIEW -d "icegloo://login?code=prueba-1234567890"
espera "ya no es válido" "procesa el enlace de entrada"
shot enlace
adb shell input keyevent KEYCODE_BACK
sleep 3
adb shell pidof $APP >/dev/null && echo "OK  atrás no cierra el proceso"
if adb logcat -d | grep -q "FATAL EXCEPTION"; then echo "FALLA  la app se cerró con un error"; exit 1; fi
