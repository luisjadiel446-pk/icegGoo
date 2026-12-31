// La ventana de IceGloo: muestra la web que va dentro de la app con WebView2.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace IceGlooApp
{
    class Ventana : Form
    {
        // El servidor solo acepta peticiones de este origen y del de la web.
        const string Origin = "https://localhost";
        static readonly Color Dark = Color.FromArgb(11, 13, 16);

        readonly WebView2 web = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = Dark };
        readonly string data;
        readonly TaskCompletionSource<bool> loaded = new TaskCompletionSource<bool>();
        bool ready;
        string pending = "";
        bool fullscreen;
        FormWindowState before;

        public Ventana(string data)
        {
            this.data = data;
            Text = "IceGloo";
            BackColor = Dark;
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            MinimumSize = new Size(420, 520);
            Size = new Size(1280, 820);
            StartPosition = FormStartPosition.CenterScreen;
            RestorePlace();
            Controls.Add(web);
        }

        public WebView2 Web { get { return web; } }
        public Task Loaded { get { return loaded.Task; } }
        // En la prueba automática no puede salir un mensaje que espere a una persona.
        public bool Silent { get; set; }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            var on = 1;
            DwmSetWindowAttribute(Handle, 20, ref on, sizeof(int)); // barra de título oscura
        }

        protected override async void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            try
            {
                await web.EnsureCoreWebView2Async(await CoreWebView2Environment.CreateAsync(null, data));
                Prepare(web.CoreWebView2);
                web.CoreWebView2.Navigate(Origin + "/index.html");
            }
            catch (WebView2RuntimeNotFoundException error)
            {
                loaded.TrySetException(error);
                if (Silent) return;
                if (MessageBox.Show("Falta un componente de Windows: Microsoft Edge WebView2.\n\n¿Abrir la página para instalarlo?", "IceGloo", MessageBoxButtons.YesNo, MessageBoxIcon.Warning) == DialogResult.Yes)
                    Browse("https://go.microsoft.com/fwlink/p/?LinkId=2124703");
                Close();
            }
            catch (Exception error)
            {
                loaded.TrySetException(error);
                if (Silent) return;
                MessageBox.Show("No se pudo abrir IceGloo.\n\n" + error.Message, "IceGloo", MessageBoxButtons.OK, MessageBoxIcon.Error);
                Close();
            }
        }

        void Prepare(CoreWebView2 core)
        {
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.SetVirtualHostNameToFolderMapping("localhost", Path.Combine(Application.StartupPath, "web"), CoreWebView2HostResourceAccessKind.DenyCors);

            // La ventana solo muestra IceGloo; lo demás se abre en el navegador.
            core.NavigationStarting += (s, a) =>
            {
                if (Inside(a.Uri)) { ready = false; return; }
                a.Cancel = true;
                Browse(a.Uri);
            };
            core.NewWindowRequested += (s, a) => { a.Handled = true; if (a.IsUserInitiated) Browse(a.Uri); };
            core.NavigationCompleted += (s, a) =>
            {
                if (a.IsSuccess) loaded.TrySetResult(true);
                else loaded.TrySetException(new IOException("No cargó la página: " + a.WebErrorStatus));
            };
            core.WebMessageReceived += OnMessage;
            core.ContainsFullScreenElementChanged += (s, a) => Fullscreen(core.ContainsFullScreenElement);
            core.ProcessFailed += (s, a) =>
            {
                if (a.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited) core.Reload();
                else if (a.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited && !Silent)
                {
                    MessageBox.Show("IceGloo se ha detenido. Vuelve a abrirlo.", "IceGloo", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    Close();
                }
            };
        }

        // Mensajes de js/plataforma.js. Solo se atiende a la propia app, nunca a las páginas publicadas.
        void OnMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            if (!Inside(e.Source)) return;
            Dictionary<string, object> message;
            try { message = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(e.WebMessageAsJson); }
            catch (Exception) { return; }
            object method, url;
            if (message == null || !message.TryGetValue("method", out method)) return;
            if ("ready".Equals(method)) { ready = true; Deliver(); }
            else if ("open".Equals(method) && message.TryGetValue("url", out url)) Browse(url as string);
        }

        // Enlace icegloo://login?code=… que llega del navegador (vacío: solo traer la ventana al frente).
        public void Receive(string link)
        {
            if (link.StartsWith(Programa.Scheme, StringComparison.OrdinalIgnoreCase)) pending = link;
            if (!IsHandleCreated) return;
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate();
            Deliver();
        }

        void Deliver()
        {
            if (!ready || pending == "") return;
            var link = new JavaScriptSerializer().Serialize(pending);
            pending = "";
            _ = web.CoreWebView2.ExecuteScriptAsync("window.IcePlataforma?.receive(" + link + ")");
        }

        void Fullscreen(bool on)
        {
            if (on == fullscreen) return;
            fullscreen = on;
            if (on)
            {
                before = WindowState;
                WindowState = FormWindowState.Normal; // si estaba maximizada, sin esto no tapa la barra de tareas
                FormBorderStyle = FormBorderStyle.None;
                WindowState = FormWindowState.Maximized;
            }
            else
            {
                FormBorderStyle = FormBorderStyle.Sizable;
                WindowState = before;
            }
        }

        static bool Inside(string address)
        {
            Uri url;
            return Uri.TryCreate(address, UriKind.Absolute, out url) && url.GetLeftPart(UriPartial.Authority) == Origin;
        }

        static void Browse(string address)
        {
            Uri url;
            if (!Uri.TryCreate(address, UriKind.Absolute, out url)) return;
            if (url.Scheme != "https" && url.Scheme != "http" && url.Scheme != "mailto") return;
            try { Process.Start(new ProcessStartInfo(url.AbsoluteUri) { UseShellExecute = true }); }
            catch (Exception) { MessageBox.Show("No se pudo abrir el navegador.", "IceGloo"); }
        }

        // ---- Recordar tamaño y posición ----
        string PlaceFile { get { return Path.Combine(data, "..", "ventana.txt"); } }

        void RestorePlace()
        {
            try
            {
                var parts = File.ReadAllText(PlaceFile).Split(' ');
                var place = new Rectangle(int.Parse(parts[0]), int.Parse(parts[1]), int.Parse(parts[2]), int.Parse(parts[3]));
                // Puede haberse quitado el monitor donde estaba.
                if (!Array.Exists(Screen.AllScreens, (screen) => screen.WorkingArea.IntersectsWith(Rectangle.Inflate(place, -80, -80)))) return;
                StartPosition = FormStartPosition.Manual;
                Bounds = place;
                if (parts[4] == "1") WindowState = FormWindowState.Maximized;
            }
            catch (Exception) { } // primera vez o archivo dañado: queda centrada
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            base.OnFormClosing(e);
            if (Silent) return;
            var place = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            var maximized = (fullscreen ? before : WindowState) == FormWindowState.Maximized;
            try { File.WriteAllText(PlaceFile, string.Join(" ", place.X, place.Y, place.Width, place.Height, maximized ? 1 : 0)); }
            catch (Exception) { }
        }

        [DllImport("dwmapi.dll")]
        static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);
    }
}
