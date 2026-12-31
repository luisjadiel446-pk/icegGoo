// Prueba automática: abre la app de verdad, comprueba lo esencial y guarda una captura.
using System;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace IceGlooApp
{
    static class Prueba
    {
        const string Check = @"JSON.stringify({
            origin: location.origin,
            platform: window.IcePlataforma?.kind,
            version: window.IcePlataforma?.version,
            ready: Boolean(window.iceClient),
            google: !document.getElementById('googleOAuthButton').disabled,
            status: document.getElementById('authStatus').textContent,
            server: window.__server ?? null, runner: window.__runner ?? null })";
        // Pide algo al servidor (comprueba el origen permitido) y abre una página de prueba en el ejecutor aislado.
        const string Start = @"
            fetch(ICEGLOO_CONFIG.supabaseUrl + '/functions/v1/admin', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer x' }, body: '{}' })
              .then((r) => { window.__server = r.status; }, (e) => { window.__server = String(e); });
            window.addEventListener('message', (e) => { if (e.data?.type === 'storage') window.__runner = e.data.data.hola; });
            IceStore.runPreview({ id: 'prueba', files: { 'index.html': '<script src=""a.js""></' + 'script>', 'a.js': 'localStorage.setItem(""hola"", ""funciona"")' }, entry: 'index.html' });";

        public static int Run(string folder)
        {
            Directory.CreateDirectory(folder);
            var result = 1;
            var window = new Ventana(Path.Combine(folder, "datos")) { Silent = true };
            window.Shown += async (sender, e) =>
            {
                try
                {
                    if (await Task.WhenAny(window.Loaded, Task.Delay(60000)) != window.Loaded) throw new TimeoutException("La página no cargó en 60 segundos.");
                    await window.Loaded;
                    await Task.Delay(4000);
                    using (var image = File.Create(Path.Combine(folder, "entrada.png")))
                        await window.Web.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, image);
                    await window.Web.CoreWebView2.ExecuteScriptAsync(Start);
                    await Task.Delay(8000);
                    File.WriteAllText(Path.Combine(folder, "resultado.json"), await window.Web.CoreWebView2.ExecuteScriptAsync(Check));
                    window.Receive("icegloo://login?code=prueba-1234567890");
                    await Task.Delay(4000);
                    File.WriteAllText(Path.Combine(folder, "enlace.json"), await window.Web.CoreWebView2.ExecuteScriptAsync(Check));
                    result = 0;
                }
                catch (Exception error) { File.WriteAllText(Path.Combine(folder, "error.txt"), error.ToString()); }
                window.Close();
            };
            Application.Run(window);
            return result;
        }
    }
}
