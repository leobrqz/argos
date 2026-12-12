using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Pipes;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

internal static class ArgosLauncher
{
    private const string Host = "127.0.0.1";
    private const int DefaultPort = 8787;
    private const string ControlFrame = "ARGOS_CONTROL/1";
    private static readonly string InstanceId = ComputeInstanceKey();
    private static readonly string MutexName = "Local\\Argos.Portable." + InstanceId;
    private static readonly string ActivateName = "Local\\Argos.Portable.Activate." + InstanceId;
    private static readonly string ExitName = "Local\\Argos.Portable.Exit." + InstanceId;
    private static readonly string RetryName = "Local\\Argos.Portable.Retry." + InstanceId;

    [STAThread]
    private static int Main(string[] args)
    {
        if (Has(args, "--argos-exit"))
        {
            Signal(ExitName);
            return 0;
        }
        if (Has(args, "--argos-retry"))
        {
            Signal(RetryName);
            return 0;
        }

        bool ownsMutex;
        using (var mutex = new Mutex(true, MutexName, out ownsMutex))
        using (var activate = new EventWaitHandle(false, EventResetMode.AutoReset, ActivateName))
        using (var exit = new EventWaitHandle(false, EventResetMode.AutoReset, ExitName))
        using (var retry = new EventWaitHandle(false, EventResetMode.AutoReset, RetryName))
        {
            if (!ownsMutex)
            {
                activate.Set();
                return 0;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            try
            {
                Application.Run(new TrayContext(args, activate, exit, retry));
                return 0;
            }
            catch (Exception ex)
            {
                MessageBox.Show("O Argos não conseguiu iniciar.\n\n" + ex.Message,
                    "Argos", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
            finally
            {
                try { mutex.ReleaseMutex(); }
                catch (ApplicationException) { }
            }
        }
    }

    private static bool Has(string[] args, string value)
    {
        foreach (var arg in args)
            if (String.Equals(arg, value, StringComparison.OrdinalIgnoreCase)) return true;
        return false;
    }

    private static void Signal(string name)
    {
        try { EventWaitHandle.OpenExisting(name).Set(); }
        catch (WaitHandleCannotBeOpenedException) { }
        catch (UnauthorizedAccessException) { }
    }

    private static string ComputeInstanceKey()
    {
        string root = NormalizeRoot(AppDomain.CurrentDomain.BaseDirectory);
        using (var sha = SHA256.Create())
        {
            var bytes = sha.ComputeHash(Encoding.UTF8.GetBytes(
                Environment.UserDomainName + "\\" + Environment.UserName + "\0" + root.ToLowerInvariant()));
            return BitConverter.ToString(bytes, 0, 16).Replace("-", "");
        }
    }

    private static string NormalizeRoot(string value)
    {
        string full = Path.GetFullPath(value);
        if (full.Length > 3) full = full.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
        return full;
    }

    private sealed class TrayContext : ApplicationContext
    {
        private readonly string _root;
        private readonly string _node;
        private readonly string _entry;
        private readonly string _cli;
        private readonly string _dataDir;
        private readonly string _logPath;
        private readonly bool _openOnReady;
        private readonly EventWaitHandle _activate;
        private readonly EventWaitHandle _exit;
        private readonly EventWaitHandle _retry;
        private readonly NotifyIcon _icon;
        private readonly Icon _appIcon;
        private readonly ContextMenuStrip _menu;
        private readonly ToolStripMenuItem _openItem;
        private readonly ToolStripMenuItem _restartItem;
        private readonly ToolStripMenuItem _browserSetupItem;
        private readonly System.Windows.Forms.Timer _timer;
        private readonly System.Windows.Forms.Timer _externalTimer;
        private readonly System.Windows.Forms.Timer _recoverTimer;
        private readonly Control _invoker;
        private readonly object _logLock = new object();
        private RegisteredWaitHandle _activateWait;
        private RegisteredWaitHandle _exitWait;
        private RegisteredWaitHandle _retryWait;
        private Process _server;
        private int _port;
        private bool _ready;
        private bool _external;
        private int _externalFailures;
        private bool _recovering;
        private int _recoverAttempts;
        private bool _exiting;
        private bool _stopping;
        private DateTime _deadline;

        public TrayContext(string[] args, EventWaitHandle activate, EventWaitHandle exit, EventWaitHandle retry)
        {
            _activate = activate;
            _exit = exit;
            _retry = retry;
            _openOnReady = !Has(args, "--no-open") && Environment.GetEnvironmentVariable("ARGOS_NO_OPEN") != "1";
            _root = NormalizeRoot(AppDomain.CurrentDomain.BaseDirectory);
            _node = Path.Combine(_root, "app", "runtime", "node.exe");
            _entry = Path.Combine(_root, "app", "server", "index.mjs");
            _cli = Path.Combine(_root, "app", "cli", "argos.mjs");
            if (!File.Exists(_node) || !File.Exists(_entry))
                throw new FileNotFoundException("Pacote do Argos incompleto: app\\runtime\\node.exe ou app\\server\\index.mjs não encontrado. Extraia o ZIP novamente.");

            string configuredData = Environment.GetEnvironmentVariable("ARGOS_DATA_DIR");
            if (String.IsNullOrWhiteSpace(configuredData))
                _dataDir = NormalizeDir(Path.Combine(_root, "data"));
            else if (Path.IsPathRooted(configuredData))
                _dataDir = NormalizeDir(configuredData);
            else
                _dataDir = NormalizeDir(Path.Combine(_root, configuredData));
            Directory.CreateDirectory(_dataDir);
            _logPath = Path.Combine(_dataDir, "launcher.log");

            _appIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            if (_appIcon == null) _appIcon = SystemIcons.Application;
            _icon = new NotifyIcon();
            _icon.Icon = _appIcon;
            _icon.Text = "Argos — iniciando...";
            _icon.Visible = true;
            _icon.DoubleClick += delegate { OpenDashboard(); };

            _menu = new ContextMenuStrip();
            _openItem = new ToolStripMenuItem("Abrir painel");
            _openItem.Font = new Font(_openItem.Font, FontStyle.Bold);
            _openItem.Enabled = false;
            _openItem.Click += delegate { OpenDashboard(); };
            var dataItem = new ToolStripMenuItem("Abrir pasta de dados");
            dataItem.Click += delegate { OpenFolder(_dataDir); };
            var logItem = new ToolStripMenuItem("Abrir log");
            logItem.Click += delegate { OpenFile(_logPath); };
            _browserSetupItem = new ToolStripMenuItem("Instalar navegadores (Playwright)");
            _browserSetupItem.Click += delegate { RunBrowserSetup(); };
            _restartItem = new ToolStripMenuItem("Reiniciar servidor");
            _restartItem.Enabled = false;
            _restartItem.Click += delegate { RestartServer(); };
            var exitItem = new ToolStripMenuItem("Sair");
            exitItem.Click += delegate { ExitApplication(); };
            _menu.Items.Add(_openItem);
            _menu.Items.Add(new ToolStripSeparator());
            _menu.Items.Add(dataItem);
            _menu.Items.Add(logItem);
            _menu.Items.Add(_browserSetupItem);
            _menu.Items.Add(new ToolStripSeparator());
            _menu.Items.Add(_restartItem);
            _menu.Items.Add(new ToolStripSeparator());
            _menu.Items.Add(exitItem);
            _icon.ContextMenuStrip = _menu;

            _invoker = new Control();
            IntPtr unused = _invoker.Handle; // força a criação do handle para receber sinais de outras instâncias

            _timer = new System.Windows.Forms.Timer();
            _timer.Interval = 400;
            _timer.Tick += delegate { PollServer(); };
            _externalTimer = new System.Windows.Forms.Timer();
            _externalTimer.Interval = 2000;
            _externalTimer.Tick += delegate { MonitorExternal(); };
            _recoverTimer = new System.Windows.Forms.Timer();
            _recoverTimer.Interval = 500;
            _recoverTimer.Tick += delegate { RecoverTick(); };

            _activateWait = ThreadPool.RegisterWaitForSingleObject(_activate,
                delegate { Post(OpenDashboard); }, null, Timeout.Infinite, false);
            _exitWait = ThreadPool.RegisterWaitForSingleObject(_exit,
                delegate { Post(ExitApplication); }, null, Timeout.Infinite, false);
            _retryWait = ThreadPool.RegisterWaitForSingleObject(_retry,
                delegate { Post(RestartServer); }, null, Timeout.Infinite, false);

            WriteLog("Launcher iniciado. Raiz: " + _root + " Dados: " + _dataDir);
            Start();
        }

        private void Start()
        {
            if (TryAttachDiscovered(true))
            {
                AttachExisting("Servidor Argos descoberto pelo server.json");
                return;
            }
            if (IsInstanceLockAlive())
            {
                if (WaitAttachExisting(8000))
                {
                    AttachExisting("Servidor Argos em inicialização descoberto");
                    return;
                }
                _icon.Text = "Argos — servidor já em execução";
                ShowStopped(
                    "Já existe um servidor Argos usando esta pasta de dados, mas ele não respondeu. Encerre-o e use 'Reiniciar servidor'.",
                    "Lock de instância ativo sem health correspondente; Reiniciar servidor habilitado para nova tentativa.");
                return;
            }
            if (!ResolvePort())
            {
                _icon.Text = "Argos — sem porta livre";
                ShowBalloon("Nenhuma porta livre para o Argos. Feche o outro processo ou defina PORT.", ToolTipIcon.Error);
                WriteLog("Nenhuma porta livre encontrada.");
                return;
            }
            if (_external)
            {
                AttachExisting("Servidor Argos já usa esta pasta de dados");
                return;
            }
            StartServer();
        }

        private void AttachExisting(string reason)
        {
            _ready = true;
            _external = true;
            StartExternalMonitor();
            Ready();
            WriteLog(reason + " na porta " + _port + "; usando a instância existente.");
        }

        private bool WaitAttachExisting(int timeoutMs)
        {
            var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            while (DateTime.UtcNow < deadline)
            {
                if (TryAttachDiscovered(false)) return true;
                if (!IsInstanceLockAlive() && !File.Exists(Path.Combine(_dataDir, "server.json"))) return false;
                Thread.Sleep(400);
            }
            return false;
        }

        private bool TryAttachDiscovered(bool allowWait)
        {
            string file = Path.Combine(_dataDir, "server.json");
            if (!File.Exists(file)) return false;
            try
            {
                string text = File.ReadAllText(file);
                var portMatch = Regex.Match(text, "\"port\"\\s*:\\s*(\\d+)");
                var dataMatch = Regex.Match(text, "\"dataDir\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");
                if (!portMatch.Success || !dataMatch.Success) return false;
                int port;
                if (!Int32.TryParse(portMatch.Groups[1].Value, out port) || port <= 0 || port > 65535) return false;
                string dataDir = JsonUnescape(dataMatch.Groups[1].Value);
                if (!SameDataDir(dataDir))
                {
                    WriteLog("server.json pertence a outra pasta de dados; ignorando.");
                    return false;
                }
                var health = ReadHealth(port);
                if (health != null && SameDataDir(health.DataDir))
                {
                    if (String.Equals(health.Instance, InstanceId, StringComparison.Ordinal))
                    {
                        TerminateOrphan(health.Pid);
                        WaitPortReleased(port, 6000);
                        return false;
                    }
                    _port = port;
                    _external = true;
                    return true;
                }
                if (allowWait && IsInstanceLockAlive())
                {
                    for (int attempt = 0; attempt < 10; attempt++)
                    {
                        Thread.Sleep(500);
                        health = ReadHealth(port);
                        if (health != null && SameDataDir(health.DataDir))
                        {
                            _port = port;
                            _external = true;
                            return true;
                        }
                    }
                    WriteLog("Lock de instância ativo, mas o health de server.json não respondeu.");
                    return false;
                }
                if (!IsInstanceLockAlive())
                {
                    try { File.Delete(file); }
                    catch (IOException) { }
                }
                return false;
            }
            catch (Exception ex)
            {
                WriteLog("Falha ao ler server.json: " + ex.Message);
                return false;
            }
        }

        private static string InstanceLockName(string dataDir)
        {
            using (var sha = SHA256.Create())
            {
                var bytes = sha.ComputeHash(Encoding.UTF8.GetBytes(dataDir.ToLowerInvariant()));
                return "argos-" + BitConverter.ToString(bytes).Replace("-", "").Substring(0, 24).ToLowerInvariant();
            }
        }

        private bool IsInstanceLockAlive()
        {
            try
            {
                using (var client = new NamedPipeClientStream(".", InstanceLockName(_dataDir), PipeDirection.InOut))
                {
                    client.Connect(250);
                    return true;
                }
            }
            catch (Exception) { return false; }
        }

        private void StartExternalMonitor()
        {
            _externalFailures = 0;
            _externalTimer.Start();
        }

        private void MonitorExternal()
        {
            if (!_external)
            {
                _externalTimer.Stop();
                return;
            }
            var health = ReadHealth(_port);
            if (health != null && SameDataDir(health.DataDir))
            {
                _externalFailures = 0;
                if (!_ready)
                {
                    _ready = true;
                    _openItem.Enabled = true;
                    _restartItem.Enabled = false;
                    _icon.Text = "Argos — servidor externo";
                    WriteLog("Servidor externo voltou a responder.");
                }
                return;
            }
            _externalFailures++;
            if (_externalFailures < 2) return;
            _externalTimer.Stop();
            _external = false;
            _ready = false;
            _openItem.Enabled = false;
            _restartItem.Enabled = true;
            _icon.Text = "Argos — servidor externo parou";
            ShowBalloon("O servidor Argos externo parou. Use 'Reiniciar servidor' no ícone.", ToolTipIcon.Warning);
            WriteLog("Servidor externo parou.");
        }

        private bool ResolvePort()
        {
            int preferred;
            if (!Int32.TryParse(Environment.GetEnvironmentVariable("PORT"), out preferred) || preferred <= 0 || preferred > 65535)
                preferred = DefaultPort;
            for (int offset = 0; offset < 20; offset++)
            {
                int candidate = preferred + offset;
                if (candidate > 65535) break;
                var health = ReadHealth(candidate);
                if (health != null)
                {
                    if (!SameDataDir(health.DataDir)) continue;
                    if (String.Equals(health.Instance, InstanceId, StringComparison.Ordinal))
                    {
                        TerminateOrphan(health.Pid);
                        if (WaitPortReleased(candidate, 6000))
                        {
                            _port = candidate;
                            return true;
                        }
                        WriteLog("Servidor da própria instância não liberou a porta; evitando banco duplicado.");
                        return false;
                    }
                    _port = candidate;
                    _external = true;
                    return true;
                }
                if (IsPortFree(candidate))
                {
                    _port = candidate;
                    return true;
                }
            }
            return false;
        }

        private bool SameDataDir(string candidate)
        {
            if (String.IsNullOrWhiteSpace(candidate)) return false;
            try
            {
                return String.Equals(NormalizeDir(candidate), _dataDir, StringComparison.OrdinalIgnoreCase);
            }
            catch (Exception) { return false; }
        }

        private static string NormalizeDir(string value)
        {
            string full = Path.GetFullPath(value);
            if (full.Length > 3) full = full.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            return full;
        }

        private void TerminateOrphan(int pid)
        {
            if (pid <= 0 || pid == Process.GetCurrentProcess().Id) return;
            try
            {
                var process = Process.GetProcessById(pid);
                string path = null;
                try { path = process.MainModule.FileName; }
                catch (Exception) { path = null; }
                var expected = Path.Combine(_root, "app", "runtime", "node.exe");
                if (path == null || !String.Equals(Path.GetFullPath(path), Path.GetFullPath(expected), StringComparison.OrdinalIgnoreCase))
                {
                    WriteLog("Servidor da mesma instância não pôde ser validado; usando outra porta.");
                    return;
                }
                WriteLog("Encerrando servidor órfão da mesma instalação (PID " + pid + ").");
                process.Kill();
                process.WaitForExit(5000);
                process.Dispose();
            }
            catch (Exception ex) { WriteLog("Falha ao encerrar servidor órfão: " + ex.Message); }
        }

        private bool WaitPortReleased(int port, int timeoutMs)
        {
            var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            while (DateTime.UtcNow < deadline)
            {
                if (ReadHealth(port) == null && IsPortFree(port)) return true;
                Thread.Sleep(200);
            }
            return false;
        }

        private void StartServer()
        {
            _timer.Stop();
            _recoverTimer.Stop();
            _recovering = false;
            _externalTimer.Stop();
            _stopping = false;
            _external = false;
            _ready = false;
            _openItem.Enabled = false;
            _restartItem.Enabled = false;
            _icon.Text = "Argos — iniciando...";
            var info = new ProcessStartInfo
            {
                FileName = _node,
                Arguments = Quote(_entry),
                WorkingDirectory = Path.Combine(_root, "app"),
                UseShellExecute = false,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden,
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true
            };
            info.EnvironmentVariables["HOST"] = Host;
            info.EnvironmentVariables["PORT"] = _port.ToString();
            info.EnvironmentVariables["ARGOS_DATA_DIR"] = _dataDir;
            info.EnvironmentVariables["ARGOS_INSTANCE_ID"] = InstanceId;
            info.EnvironmentVariables["ARGOS_LAUNCHER_CONTROL"] = "1";
            info.EnvironmentVariables["ARGOS_LAUNCHER_PID"] = Process.GetCurrentProcess().Id.ToString();
            _server = new Process { StartInfo = info, EnableRaisingEvents = true };
            _server.OutputDataReceived += delegate(object sender, DataReceivedEventArgs e)
            {
                if (e.Data != null) WriteLog("server: " + e.Data);
            };
            _server.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e)
            {
                if (e.Data != null) WriteLog("server erro: " + e.Data);
            };
            _server.Exited += delegate { Post(delegate { ServerExited(); }); };
            if (!_server.Start()) throw new InvalidOperationException("Não foi possível iniciar o servidor Node incluído.");
            _server.BeginOutputReadLine();
            _server.BeginErrorReadLine();
            _deadline = DateTime.UtcNow.AddSeconds(30);
            _timer.Start();
            WriteLog("Servidor Node iniciado (pid " + _server.Id + ", porta " + _port + ").");
        }

        private void PollServer()
        {
            if (_exiting || _ready) return;
            if (_server == null || _server.HasExited)
            {
                int code = -1;
                try { code = _server == null ? -1 : _server.ExitCode; }
                catch (InvalidOperationException) { }
                HandleServerExit(code);
                return;
            }
            if (IsOurHealthy(_port))
            {
                _ready = true;
                _timer.Stop();
                Ready();
                return;
            }
            if (DateTime.UtcNow > _deadline)
            {
                _timer.Stop();
                ShowBalloon("O servidor local não respondeu em 30 segundos. Veja o log.", ToolTipIcon.Error);
                _icon.Text = "Argos — sem resposta";
                _restartItem.Enabled = true;
            }
        }

        private bool IsOurHealthy(int port)
        {
            var health = ReadHealth(port);
            return health != null
                && String.Equals(health.Instance, InstanceId, StringComparison.Ordinal)
                && SameDataDir(health.DataDir);
        }

        private void Ready()
        {
            _openItem.Enabled = true;
            _restartItem.Enabled = !_external;
            _icon.Text = _external ? "Argos — servidor externo" : "Argos — painel local";
            WriteLog("Servidor pronto em http://" + Host + ":" + _port + "/");
            if (_openOnReady) OpenDashboard();
        }

        private void ServerExited()
        {
            if (_exiting || _stopping) return;
            int code = -1;
            try { code = _server == null ? -1 : _server.ExitCode; }
            catch (InvalidOperationException) { }
            HandleServerExit(code);
        }

        private void HandleServerExit(int code)
        {
            if (_exiting || _stopping || _recovering) return;
            if (_server == null) return;
            _timer.Stop();
            if (IsInstanceLockAlive() || File.Exists(Path.Combine(_dataDir, "server.json")))
            {
                BeginRecovery(code);
                return;
            }
            ShowStopped("O servidor local encerrou (código " + code + "). Veja o log.", "Servidor Node encerrou (código " + code + ").");
        }

        private void BeginRecovery(int code)
        {
            _recovering = true;
            _recoverAttempts = 0;
            _ready = false;
            _openItem.Enabled = false;
            _restartItem.Enabled = false;
            _icon.Text = "Argos — verificando servidor...";
            WriteLog("Servidor filho encerrou (código " + code + "); outro servidor detém o lock. Aguardando server.json para anexar.");
            _recoverTimer.Start();
        }

        private void RecoverTick()
        {
            if (!_recovering)
            {
                _recoverTimer.Stop();
                return;
            }
            _recoverAttempts++;
            if (TryAttachDiscovered(false))
            {
                _recoverTimer.Stop();
                _recovering = false;
                CleanupExitedChild();
                AttachExisting("Servidor vencedor descoberto após a corrida");
                return;
            }
            if (!IsInstanceLockAlive() && !File.Exists(Path.Combine(_dataDir, "server.json")) && _recoverAttempts >= 4)
            {
                _recoverTimer.Stop();
                _recovering = false;
                CleanupExitedChild();
                ShowStopped("O servidor local encerrou e nenhum outro assumiu o banco. Use 'Reiniciar servidor'.", "Nenhum servidor vencedor apareceu após a corrida.");
                return;
            }
            if (_recoverAttempts >= 20)
            {
                _recoverTimer.Stop();
                _recovering = false;
                CleanupExitedChild();
                ShowStopped("Outro servidor detém esta pasta de dados, mas não respondeu. Use 'Reiniciar servidor' para tentar de novo.", "Servidor vencedor não respondeu em 10s; retry disponível.");
            }
        }

        private void CleanupExitedChild()
        {
            var process = _server;
            _server = null;
            if (process != null)
            {
                try { process.Dispose(); }
                catch (InvalidOperationException) { }
            }
        }

        private void ShowStopped(string balloon, string log)
        {
            CleanupExitedChild();
            _ready = false;
            _openItem.Enabled = false;
            _restartItem.Enabled = true;
            _icon.Text = "Argos — servidor parado";
            ShowBalloon(balloon, ToolTipIcon.Warning);
            WriteLog(log);
        }

        private void RestartServer()
        {
            if (_exiting) return;
            WriteLog("Reinício solicitado pelo menu.");
            StopServer();
            _external = false;
            Start();
        }

        private void StopServer()
        {
            _timer.Stop();
            _recoverTimer.Stop();
            _recovering = false;
            if (_external)
            {
                _ready = false;
                WriteLog("Servidor externo preservado ao sair.");
                return;
            }
            _stopping = true;
            var process = _server;
            _server = null;
            if (process != null)
            {
                try
                {
                    if (!process.HasExited)
                    {
                        try
                        {
                            process.StandardInput.WriteLine(ControlFrame + " STOP");
                            process.StandardInput.Flush();
                            process.StandardInput.Close();
                        }
                        catch (InvalidOperationException) { }
                        catch (IOException) { }
                        if (!process.WaitForExit(12000))
                        {
                            WriteLog("Parada graciosa excedeu 12s; encerrando o Node.");
                            process.Kill();
                            process.WaitForExit(5000);
                        }
                        WriteLog("Servidor Node encerrado (código " + process.ExitCode + ").");
                    }
                }
                catch (InvalidOperationException) { }
                catch (Exception ex) { WriteLog("Falha ao encerrar o servidor: " + ex.Message); }
                finally
                {
                    try { process.Dispose(); } catch (InvalidOperationException) { }
                }
            }
            _ready = false;
            _stopping = false;
        }

        private void OpenDashboard()
        {
            if (!_ready)
            {
                if (_server != null && !_server.HasExited) ShowBalloon("O painel ainda está iniciando.", ToolTipIcon.Info);
                return;
            }
            OpenUrl("http://" + Host + ":" + _port + "/");
        }

        private void RunBrowserSetup()
        {
            if (!File.Exists(_cli))
            {
                ShowBalloon("CLI do Argos não encontrada no pacote.", ToolTipIcon.Error);
                return;
            }
            try
            {
                var info = new ProcessStartInfo
                {
                    FileName = _node,
                    Arguments = Quote(_cli) + " setup",
                    WorkingDirectory = Path.Combine(_root, "app"),
                    UseShellExecute = true
                };
                Process.Start(info);
                WriteLog("Setup do Playwright iniciado pelo menu.");
            }
            catch (Exception ex)
            {
                ShowBalloon("Não foi possível iniciar o setup: " + ex.Message, ToolTipIcon.Error);
            }
        }

        private void OpenUrl(string url)
        {
            try { Process.Start(new ProcessStartInfo { FileName = url, UseShellExecute = true }); }
            catch (Exception ex) { WriteLog("Falha ao abrir o navegador: " + ex.Message); }
        }

        private void OpenFolder(string path)
        {
            try { Process.Start(new ProcessStartInfo { FileName = "explorer.exe", Arguments = Quote(path), UseShellExecute = true }); }
            catch (Exception ex) { WriteLog("Falha ao abrir a pasta: " + ex.Message); }
        }

        private void OpenFile(string path)
        {
            try
            {
                if (!File.Exists(path)) File.AppendAllText(path, "", Encoding.UTF8);
                Process.Start(new ProcessStartInfo { FileName = path, UseShellExecute = true });
            }
            catch (Exception ex) { WriteLog("Falha ao abrir o log: " + ex.Message); }
        }

        private void ExitApplication()
        {
            if (_exiting) return;
            _exiting = true;
            WriteLog("Encerrando o Argos.");
            try { _icon.Visible = false; } catch (ObjectDisposedException) { }
            StopServer();
            ExitThread();
        }

        protected override void ExitThreadCore()
        {
            try
            {
                if (_activateWait != null) _activateWait.Unregister(null);
                if (_exitWait != null) _exitWait.Unregister(null);
                if (_retryWait != null) _retryWait.Unregister(null);
                _timer.Stop();
                _timer.Dispose();
                _externalTimer.Stop();
                _externalTimer.Dispose();
                _recoverTimer.Stop();
                _recoverTimer.Dispose();
                _icon.Visible = false;
                _icon.Dispose();
                _menu.Dispose();
                if (_appIcon != null && _appIcon != SystemIcons.Application) _appIcon.Dispose();
                _invoker.Dispose();
            }
            catch (Exception ex) { WriteLog("Falha ao liberar recursos: " + ex.Message); }
            base.ExitThreadCore();
        }

        private void Post(Action action)
        {
            try
            {
                if (_invoker.IsDisposed) return;
                _invoker.BeginInvoke(action);
            }
            catch (InvalidOperationException) { }
        }

        private void ShowBalloon(string message, ToolTipIcon icon)
        {
            try { _icon.ShowBalloonTip(4000, "Argos", message, icon); }
            catch (ObjectDisposedException) { }
        }

        private void WriteLog(string message)
        {
            lock (_logLock)
            {
                try
                {
                    var info = new FileInfo(_logPath);
                    if (info.Exists && info.Length > 2 * 1024 * 1024)
                    {
                        try { File.Delete(_logPath + ".1"); } catch (IOException) { }
                        try { File.Move(_logPath, _logPath + ".1"); } catch (IOException) { }
                    }
                    File.AppendAllText(_logPath, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + " " + message + Environment.NewLine, Encoding.UTF8);
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            }
        }

        private static string Quote(string value)
        {
            return "\"" + value.Replace("\"", "\\\"") + "\"";
        }

        private static bool IsPortFree(int port)
        {
            var listener = new TcpListener(IPAddress.Loopback, port);
            try
            {
                listener.Start();
                return true;
            }
            catch (SocketException) { return false; }
            finally { try { listener.Stop(); } catch (SocketException) { } }
        }

        private sealed class HealthInfo
        {
            public string Instance;
            public int Pid;
            public string DataDir;
        }

        private static HealthInfo ReadHealth(int port)
        {
            try
            {
                var request = (HttpWebRequest)WebRequest.Create("http://" + Host + ":" + port + "/api/health");
                request.Proxy = null;
                request.Method = "GET";
                request.Timeout = 800;
                request.ReadWriteTimeout = 800;
                using (var response = (HttpWebResponse)request.GetResponse())
                using (var reader = new StreamReader(response.GetResponseStream()))
                {
                    if (response.StatusCode != HttpStatusCode.OK) return null;
                    string body = reader.ReadToEnd();
                    if (body.IndexOf("\"app\":\"argos\"", StringComparison.Ordinal) < 0) return null;
                    var info = new HealthInfo();
                    var match = Regex.Match(body, "\"instance\"\\s*:\\s*\"([^\"]*)\"");
                    info.Instance = match.Success ? match.Groups[1].Value : null;
                    match = Regex.Match(body, "\"pid\"\\s*:\\s*(\\d+)");
                    if (match.Success) Int32.TryParse(match.Groups[1].Value, out info.Pid);
                    match = Regex.Match(body, "\"dataDir\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"");
                    info.DataDir = match.Success ? JsonUnescape(match.Groups[1].Value) : null;
                    return info;
                }
            }
            catch (Exception) { return null; }
        }

        private static string JsonUnescape(string value)
        {
            return value.Replace("\\\\", "\\").Replace("\\\"", "\"").Replace("\\/", "/");
        }
    }
}
