// Arranque: una sola ventana abierta y el enlace icegloo:// que devuelve la sesión desde el navegador.
using System;
using System.IO;
using System.IO.Pipes;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

namespace IceGlooApp
{
    static class Programa
    {
        public const string Scheme = "icegloo:";
        public static readonly string Data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IceGloo");
        // Cada cuenta de Windows tiene su propia ventana.
        static readonly string Id = "IceGloo-" + WindowsIdentity.GetCurrent().User.Value;

        [STAThread]
        static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            // Prueba automática (GitHub Actions): IceGloo.exe --prueba <carpeta>
            if (args.Length == 2 && args[0] == "--prueba") return Prueba.Run(args[1]);

            var link = args.Length > 0 && args[0].StartsWith(Scheme, StringComparison.OrdinalIgnoreCase) ? args[0] : "";
            bool first;
            using (new Mutex(true, Id, out first))
            {
                if (!first) { Send(link); return 0; }
                try
                {
                    RegisterScheme();
                    Directory.CreateDirectory(Data);
                    var window = new Ventana(Path.Combine(Data, "datos"));
                    if (link != "") window.Receive(link);
                    Listen(window);
                    Application.Run(window);
                    return 0;
                }
                catch (Exception error)
                {
                    MessageBox.Show("No se pudo abrir IceGloo.\n\n" + error.Message, "IceGloo", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return 1;
                }
            }
        }

        // La app ya está abierta: se le pasa el enlace y se trae al frente.
        static void Send(string link)
        {
            try
            {
                using (var pipe = new NamedPipeClientStream(".", Id, PipeDirection.Out))
                {
                    pipe.Connect(5000);
                    var bytes = Encoding.UTF8.GetBytes(link + "\n");
                    pipe.Write(bytes, 0, bytes.Length);
                }
            }
            catch (Exception error) when (error is IOException || error is TimeoutException || error is UnauthorizedAccessException) { }
        }

        static void Listen(Ventana window)
        {
            new Thread(() =>
            {
                while (true)
                {
                    try
                    {
                        using (var pipe = new NamedPipeServerStream(Id, PipeDirection.In, 1))
                        {
                            pipe.WaitForConnection();
                            var buffer = new byte[2048]; // un enlace de entrada nunca es más largo
                            var length = 0;
                            int read;
                            while (length < buffer.Length && (read = pipe.Read(buffer, length, buffer.Length - length)) > 0) length += read;
                            var link = Encoding.UTF8.GetString(buffer, 0, length).Trim();
                            window.BeginInvoke(new Action(() => window.Receive(link)));
                        }
                    }
                    catch (IOException) { Thread.Sleep(200); }
                    catch (InvalidOperationException) { if (window.IsDisposed) return; Thread.Sleep(200); }
                }
            }) { IsBackground = true }.Start();
        }

        // Se registra en la cuenta actual, sin permisos de administrador. El desinstalador lo quita.
        static void RegisterScheme()
        {
            var command = "\"" + Application.ExecutablePath + "\" \"%1\"";
            try
            {
                using (var key = Registry.CurrentUser.CreateSubKey(@"Software\Classes\icegloo"))
                using (var open = key.CreateSubKey(@"shell\open\command"))
                {
                    if ((string)open.GetValue("") == command) return;
                    key.SetValue("", "URL:IceGloo");
                    key.SetValue("URL Protocol", "");
                    open.SetValue("", command);
                }
            }
            catch (Exception error) when (error is UnauthorizedAccessException || error is IOException || error is System.Security.SecurityException) { }
        }
    }
}
