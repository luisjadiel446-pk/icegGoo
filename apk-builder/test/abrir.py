"""Abre el .exe dos veces y comprueba la página por el puerto de depuración de WebView2."""
import os, subprocess, sys, time
from playwright.sync_api import sync_playwright

exe = os.path.abspath(sys.argv[1])
env = {**os.environ, "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS": "--remote-debugging-port=9222"}
with sync_playwright() as p:
    for run in (1, 2):
        app = subprocess.Popen([exe], env=env)
        try:
            for _ in range(60):
                time.sleep(1)
                try:
                    browser = p.chromium.connect_over_cdp("http://127.0.0.1:9222")
                    page = browser.contexts[0].pages[0]
                    page.wait_for_function("document.title.startsWith('abierta')", timeout=10000)
                    break
                except Exception as error:
                    last = error
            else:
                from PIL import ImageGrab
                ImageGrab.grab().save("pantalla.png")
                print("proceso vivo:", app.poll() is None, "codigo:", app.poll())
                subprocess.run('tasklist | findstr /i "app.exe msedgewebview2"', shell=True)
                subprocess.run('dir /s /b "%LOCALAPPDATA%\\IceGloo"', shell=True)
                sys.exit(f"No abrió: {last}")
            assert page.title() == f"abierta {run}", page.title()  # localStorage se conserva
            assert page.url == "https://appassets.example/index.html", page.url
            assert page.evaluate("getComputedStyle(document.getElementById('t')).color") == "rgb(1, 2, 3)"
            page.click("#fuera")
            time.sleep(2)
            assert page.url.startswith("https://appassets.example/"), page.url  # lo de fuera no se abre dentro
            print("ok apertura", run)
            browser.close()
        finally:
            # Cerrar como el usuario (sin /F) para que WebView2 guarde localStorage.
            subprocess.run(["taskkill", "/PID", str(app.pid)], capture_output=True)
            try:
                app.wait(30)
            except subprocess.TimeoutExpired:
                subprocess.run(["taskkill", "/F", "/T", "/PID", str(app.pid)], capture_output=True)
                sys.exit("La ventana no se cerró")
            time.sleep(5)
