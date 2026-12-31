// Muestra el proyecto empaquetado. Sin puentes con Windows: la página no tiene más permisos que una web.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

static class Program
{
    const string Host = "appassets.example";
    static string root;

    [STAThread]
    static void Main()
    {
        // Hay que registrarlo antes de que se use cualquier tipo de WebView2.
        AppDomain.CurrentDomain.AssemblyResolve += (sender, e) =>
        {
            using (var stream = Resource(new AssemblyName(e.Name).Name + ".dll"))
            {
                if (stream == null) return null;
                var bytes = new MemoryStream();
                stream.CopyTo(bytes);
                return Assembly.Load(bytes.ToArray());
            }
        };
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try { Start(); }
        catch (Exception error)
        {
            MessageBox.Show("No se pudo abrir la app.\n\n" + error.Message, AppInfo.Title);
        }
    }

    static Stream Resource(string name)
    {
        return Assembly.GetExecutingAssembly().GetManifestResourceStream(name);
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    static void Start()
    {
        // Cada app guarda lo suyo (incluido localStorage) en su propia carpeta.
        root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IceGloo", AppInfo.Id);
        var bin = Path.Combine(root, "bin-" + AppInfo.Version);
        var site = Path.Combine(root, "site-" + AppInfo.Version);
        Directory.CreateDirectory(bin);
        var loader = Path.Combine(bin, "WebView2Loader.dll");
        if (!File.Exists(loader))
            using (var input = Resource("WebView2Loader.dll"))
            using (var output = File.Create(loader)) input.CopyTo(output);
        Unpack(site);
        CoreWebView2Environment.SetLoaderDllFolderPath(bin);
        Application.Run(Window(site));
    }

    static void Unpack(string site)
    {
        var done = Path.Combine(site, ".listo");
        if (File.Exists(done)) return;
        if (Directory.Exists(site)) Directory.Delete(site, true);
        var full = Path.GetFullPath(site) + Path.DirectorySeparatorChar;
        using (var zip = new ZipArchive(Resource("site.zip"), ZipArchiveMode.Read))
            foreach (var entry in zip.Entries)
            {
                var target = Path.GetFullPath(Path.Combine(site, entry.FullName));
                if (!target.StartsWith(full, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException(entry.FullName);
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                entry.ExtractToFile(target, true);
            }
        File.WriteAllText(done, "");
    }

    [MethodImpl(MethodImplOptions.NoInlining)]
    static Form Window(string site)
    {
        var form = new Form { Text = AppInfo.Title, ClientSize = new Size(1000, 700), StartPosition = FormStartPosition.CenterScreen, BackColor = Color.White };
        form.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        var web = new WebView2 { Dock = DockStyle.Fill };
        form.Controls.Add(web);
        form.Load += async (sender, e) =>
        {
            try
            {
                CoreWebView2EnvironmentOptions options = null;
#if PRUEBA // Solo en la prueba automática; los .exe de usuarios no llevan puerto de depuración.
                options = new CoreWebView2EnvironmentOptions("--remote-debugging-port=9222");
#endif
                var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(root, "data"), options);
                await web.EnsureCoreWebView2Async(environment);
                var core = web.CoreWebView2;
                core.Settings.AreHostObjectsAllowed = false;
                core.Settings.IsWebMessageEnabled = false;
                core.Settings.AreDevToolsEnabled = false;
                core.SetVirtualHostNameToFolderMapping(Host, site, CoreWebView2HostResourceAccessKind.DenyCors);
                // Los enlaces de fuera se abren en el navegador.
                core.NavigationStarting += (s, a) => { if (Outside(a.Uri)) { a.Cancel = true; Browse(a.Uri); } };
                core.NewWindowRequested += (s, a) => { if (Outside(a.Uri)) { a.Handled = true; Browse(a.Uri); } };
                core.Navigate("https://" + Host + "/" + string.Join("/", Array.ConvertAll(AppInfo.Main.Split('/'), Uri.EscapeDataString)));
            }
            catch (WebView2RuntimeNotFoundException)
            {
                MessageBox.Show("Falta Microsoft Edge WebView2.\nInstálalo desde https://developer.microsoft.com/microsoft-edge/webview2/", AppInfo.Title);
                form.Close();
            }
            catch (Exception error)
            {
                MessageBox.Show("No se pudo abrir la app.\n\n" + error.Message, AppInfo.Title);
                form.Close();
            }
        };
        return form;
    }

    static bool Outside(string address)
    {
        Uri url;
        if (!Uri.TryCreate(address, UriKind.Absolute, out url)) return false;
        return url.Host != Host && (url.Scheme == "http" || url.Scheme == "https" || url.Scheme == "mailto");
    }

    // Solo se llega aquí con http, https o mailto.
    static void Browse(string address)
    {
        try { Process.Start(new ProcessStartInfo(new Uri(address).AbsoluteUri) { UseShellExecute = true }); }
        catch (Exception) { }
    }
}
