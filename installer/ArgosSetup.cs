using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class ArgosSetup
{
    private const string PayloadResource = "ArgosPayload.zip";
    private const uint WM_SETTINGCHANGE = 0x001A;
    private static readonly IntPtr HWND_BROADCAST = new IntPtr(0xffff);

    [DllImport("user32.dll", CharSet = CharSet.Auto, SetLastError = true)]
    private static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint flags, uint timeout, out UIntPtr result);

    [STAThread]
    private static int Main(string[] args)
    {
        bool silent = Has(args, "--silent");
        bool noPath = Has(args, "--no-path");
        string installRoot = null;
        string logPath = null;
        try
        {
            installRoot = ResolveInstallRoot();
            Directory.CreateDirectory(installRoot);
            logPath = Path.Combine(installRoot, "install.log");
            Log(logPath, "Argos setup: " + installRoot);

            string temp = Path.Combine(Path.GetTempPath(), "argos-setup-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(temp);
            try
            {
                ExtractPayload(temp);
                string sourceApp = Path.Combine(temp, "app");
                string version = ReadVersion(Path.Combine(sourceApp, "package.json"));
                RequireFile(Path.Combine(sourceApp, "runtime", "node.exe"));
                RequireFile(Path.Combine(sourceApp, "cli", "argos.mjs"));
                RequireFile(Path.Combine(sourceApp, "server", "index.mjs"));

                string destination = Path.Combine(installRoot, "app");
                string previous = Path.Combine(installRoot, "app.old");
                DeleteDirectory(previous);
                if (Directory.Exists(destination)) Directory.Move(destination, previous);
                try
                {
                    MoveDirectory(sourceApp, destination);
                }
                catch
                {
                    if (Directory.Exists(previous) && !Directory.Exists(destination)) Directory.Move(previous, destination);
                    throw;
                }
                DeleteDirectory(previous);
                Directory.CreateDirectory(Path.Combine(installRoot, "data"));

                string bin = Path.Combine(installRoot, "bin");
                Directory.CreateDirectory(bin);
                WriteWrapper(Path.Combine(bin, "argos.cmd"), "cli\\argos.mjs");
                WriteWrapper(Path.Combine(bin, "argos-server.cmd"), "server\\index.mjs");
                InstallUninstaller(installRoot, temp);

                bool pathChanged = false;
                string pathWarning = "";
                bool testPathFile = !String.IsNullOrEmpty(Environment.GetEnvironmentVariable("ARGOS_SETUP_PATH_FILE"));
                if (!noPath && (testPathFile || Environment.GetEnvironmentVariable("ARGOS_SETUP_TEST") != "1"))
                {
                    try { pathChanged = RegisterPath(bin); }
                    catch (Exception ex)
                    {
                        pathWarning = "Não consegui atualizar o Path automaticamente: " + ex.Message;
                        Log(logPath, pathWarning);
                    }
                }

                string message = "Argos " + version + " instalado em " + installRoot + Environment.NewLine + Environment.NewLine +
                    "Abra um novo terminal e rode:" + Environment.NewLine +
                    "  argos setup" + Environment.NewLine +
                    "  argos serve" + Environment.NewLine + Environment.NewLine +
                    "Depois, em outro terminal: argos open" + Environment.NewLine + Environment.NewLine +
                    "Seus dados ficam em " + Path.Combine(installRoot, "data") + ".";
                if (pathWarning.Length > 0) message += Environment.NewLine + Environment.NewLine + pathWarning;

                if (!silent) MessageBox.Show(message, "Argos", MessageBoxButtons.OK, MessageBoxIcon.Information);
                else Console.WriteLine(message);
                Log(logPath, "OK " + version + " pathChanged=" + pathChanged);
                return 0;
            }
            finally
            {
                DeleteDirectory(temp);
            }
        }
        catch (Exception ex)
        {
            if (logPath != null) Log(logPath, "ERROR " + ex);
            string hint = ex is IOException ? Environment.NewLine + Environment.NewLine + "Feche o Argos (argos serve) antes de atualizar." : "";
            if (!silent)
            {
                MessageBox.Show("Não foi possível instalar o Argos." + Environment.NewLine + Environment.NewLine + ex.Message + hint +
                    (logPath == null ? "" : Environment.NewLine + Environment.NewLine + "Log: " + logPath),
                    "Argos", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
            else
            {
                Console.Error.WriteLine(ex.ToString() + hint);
            }
            return 1;
        }
    }

    private static string ResolveInstallRoot()
    {
        string root = Environment.GetEnvironmentVariable("ARGOS_INSTALL_DIR");
        if (String.IsNullOrWhiteSpace(root))
            root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Argos");
        return Path.GetFullPath(root);
    }

    private static bool Has(string[] args, string value)
    {
        if (args == null) return false;
        foreach (string arg in args)
        {
            if (String.Equals(arg, value, StringComparison.OrdinalIgnoreCase)) return true;
        }
        return false;
    }

    private static void ExtractPayload(string destination)
    {
        using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream(PayloadResource))
        {
            if (stream == null) throw new InvalidOperationException("Payload da instalação não encontrado no executável.");
            using (ZipArchive archive = new ZipArchive(stream, ZipArchiveMode.Read))
            {
                string root = Path.GetFullPath(destination).TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    string relative = entry.FullName.Replace('/', Path.DirectorySeparatorChar).Replace('\\', Path.DirectorySeparatorChar);
                    string target = Path.GetFullPath(Path.Combine(destination, relative));
                    if (!target.StartsWith(root, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidOperationException("Payload contém um caminho inválido.");
                    if (entry.FullName.EndsWith("/") || entry.FullName.EndsWith("\\"))
                    {
                        Directory.CreateDirectory(target);
                        continue;
                    }
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    entry.ExtractToFile(target, true);
                }
            }
        }
    }

    private static string ReadVersion(string packageJson)
    {
        RequireFile(packageJson);
        string text = File.ReadAllText(packageJson, Encoding.UTF8);
        Match match = Regex.Match(text, "\"version\"\\s*:\\s*\"([0-9]+\\.[0-9]+\\.[0-9]+)\"");
        if (!match.Success) throw new InvalidOperationException("Versão do Argos não encontrada no pacote.");
        return match.Groups[1].Value;
    }

    private static void RequireFile(string file)
    {
        if (!File.Exists(file)) throw new FileNotFoundException("Arquivo obrigatório do pacote não encontrado.", file);
    }

    private static void WriteWrapper(string file, string entry)
    {
        string text = String.Join("\r\n", new string[] {
            "@echo off",
            "setlocal",
            "set \"ARGOS_HOME=%~dp0..\"",
            "if not defined ARGOS_DATA_DIR set \"ARGOS_DATA_DIR=%ARGOS_HOME%\\data\"",
            "if not exist \"%ARGOS_HOME%\\app\\runtime\\node.exe\" (",
            "  echo Pacote do Argos incompleto. Execute o instalador novamente. 1>&2",
            "  exit /b 6",
            ")",
            "\"%ARGOS_HOME%\\app\\runtime\\node.exe\" \"%ARGOS_HOME%\\app\\" + entry + "\" %*",
            "exit /b %ERRORLEVEL%",
            ""
        });
        File.WriteAllText(file, text, new UTF8Encoding(false));
    }

    private static void InstallUninstaller(string installRoot, string payloadTemp)
    {
        string source = Path.Combine(payloadTemp, "uninstall.ps1");
        if (File.Exists(source)) File.Copy(source, Path.Combine(installRoot, "uninstall.ps1"), true);
    }

    private static void MoveDirectory(string source, string destination)
    {
        try
        {
            Directory.Move(source, destination);
            return;
        }
        catch (IOException)
        {
            Directory.CreateDirectory(destination);
        }
        CopyDirectory(source, destination);
        DeleteDirectory(source);
    }

    private static void CopyDirectory(string source, string destination)
    {
        Directory.CreateDirectory(destination);
        foreach (string file in Directory.GetFiles(source))
            File.Copy(file, Path.Combine(destination, Path.GetFileName(file)), true);
        foreach (string directory in Directory.GetDirectories(source))
            CopyDirectory(directory, Path.Combine(destination, Path.GetFileName(directory)));
    }

    private static void DeleteDirectory(string directory)
    {
        if (String.IsNullOrEmpty(directory) || !Directory.Exists(directory)) return;
        try { Directory.Delete(directory, true); }
        catch { /* best effort */ }
    }

    private static bool RegisterPath(string bin)
    {
        string testFile = Environment.GetEnvironmentVariable("ARGOS_SETUP_PATH_FILE");
        if (!String.IsNullOrEmpty(testFile))
        {
            string previous = File.Exists(testFile) ? File.ReadAllText(testFile, Encoding.UTF8) : "";
            string next = AppendPath(previous, bin);
            if (String.Equals(previous, next, StringComparison.Ordinal)) return false;
            File.WriteAllText(testFile, next, new UTF8Encoding(false));
            return true;
        }
        using (RegistryKey key = Registry.CurrentUser.CreateSubKey("Environment"))
        {
            if (key == null) throw new InvalidOperationException("HKCU\\Environment não está disponível para gravação.");
            object raw = key.GetValue("Path", null, RegistryValueOptions.DoNotExpandEnvironmentNames);
            string existing = Convert.ToString(raw) ?? "";
            string updated = AppendPath(existing, bin);
            if (String.Equals(updated, existing, StringComparison.Ordinal)) return false;
            key.SetValue("Path", updated, raw == null ? RegistryValueKind.ExpandString : key.GetValueKind("Path"));
        }
        NotifyEnvironment();
        return true;
    }

    private static string AppendPath(string value, string entry)
    {
        foreach (string part in value.Split(new char[] { ';' }, StringSplitOptions.RemoveEmptyEntries))
        {
            if (String.Equals(part.Trim().TrimEnd('\\'), entry.TrimEnd('\\'), StringComparison.OrdinalIgnoreCase)) return value;
        }
        return String.IsNullOrEmpty(value) ? entry : value.TrimEnd(';') + ";" + entry;
    }

    private static void NotifyEnvironment()
    {
        UIntPtr result;
        SendMessageTimeout(HWND_BROADCAST, WM_SETTINGCHANGE, UIntPtr.Zero, "Environment", 2, 5000, out result);
    }

    private static void Log(string file, string message)
    {
        try
        {
            File.AppendAllText(file, DateTime.UtcNow.ToString("o") + " " + message + Environment.NewLine, Encoding.UTF8);
        }
        catch { /* installation must not fail because logging failed */ }
    }
}
