using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Pipes;
using System.Net;
using System.Net.Http;
using System.Net.NetworkInformation;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: System.Reflection.AssemblyTitle("Talio Watchdog")]
[assembly: System.Reflection.AssemblyProduct("Talio Watchdog")]
[assembly: System.Reflection.AssemblyVersion("1.1.0.0")]

// A Watchdog grant cannot log into Talio. Never store the setup code or
// desktop auth token. Windows protects this grant for the current user.
internal static class Pairing {
    internal static readonly string FileName = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Talio Watchdog", "pairing.bin");
    internal static void Save(string grant) {
        var data = ProtectedData.Protect(Encoding.UTF8.GetBytes(grant), null, DataProtectionScope.CurrentUser);
        Directory.CreateDirectory(Path.GetDirectoryName(FileName));
        var temp = FileName + ".tmp";
        File.WriteAllBytes(temp, data);
        if (File.Exists(FileName)) File.Replace(temp, FileName, null);
        else File.Move(temp, FileName);
    }
    internal static string Load() {
        try {
            if (!File.Exists(FileName) || new FileInfo(FileName).Length > 8192) return null;
            var data = ProtectedData.Unprotect(File.ReadAllBytes(FileName), null, DataProtectionScope.CurrentUser);
            var grant = Encoding.UTF8.GetString(data);
            return grant.Length >= 40 && grant.Length <= 1024 ? grant : null;
        } catch (CryptographicException) { return null; }
          catch (IOException) { return null; }
          catch (UnauthorizedAccessException) { return null; }
    }
    internal static void Forget() {
        File.Delete(FileName);
        File.Delete(FileName + ".tmp");
    }
}

// Talio's private line to the bundled helper: a named pipe (or stdio for
// older launches). Reads and writes may overlap, so the pipe is asynchronous.
internal static class Link {
    internal static TextReader In = Console.In;
    internal static TextWriter Out = Console.Out;
    internal static bool Open(string[] args) {
        int at = Array.IndexOf(args, "--pipe"), hi = Array.IndexOf(args, "--hello");
        if (at < 0 && hi < 0) return true;
        if (at < 0 || hi < 0 || at + 1 >= args.Length || hi + 1 >= args.Length) return false;
        string name = args[at + 1], hello = args[hi + 1];
        if (!System.Text.RegularExpressions.Regex.IsMatch(name, @"^talio-watchdog-[0-9a-f]{24}$") ||
            !System.Text.RegularExpressions.Regex.IsMatch(hello, @"^[0-9a-f]{48}$")) return false;
        try {
            var pipe = new NamedPipeClientStream(".", name, PipeDirection.InOut, PipeOptions.Asynchronous);
            pipe.Connect(5000);
            In = new StreamReader(pipe, new UTF8Encoding(false));
            Out = new StreamWriter(pipe, new UTF8Encoding(false)) { AutoFlush = true, NewLine = "\n" };
            Out.WriteLine("HELLO " + hello);
            return true;
        } catch { return false; }
    }
    internal static void Send(string line) {
        try { lock (Out) { Out.WriteLine(line); Out.Flush(); } } catch { }
    }
}

internal sealed class Watchdog : Form {
    const string Endpoint = "https://app.talio.in/api/attendance/watchdog/pulse";
    readonly TextBox code = new TextBox { UseSystemPasswordChar = true, MaxLength = 1024 };
    readonly Button link = new Button { Text = "Connect", Width = 118, Height = 36 };
    readonly Button stop = new Button { Text = "Stop and exit", Width = 135, Height = 36 };
    readonly Label status = new Label { AutoSize = false, Text = "Not connected.", ForeColor = Color.DimGray };
    readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 500 };
    // Bundled only: reopens Talio locally, with or without network or pairing.
    readonly System.Windows.Forms.Timer guard = new System.Windows.Forms.Timer { Interval = 500 };
    readonly System.Collections.Generic.Queue<DateTime> reopened = new System.Collections.Generic.Queue<DateTime>();
    DateTime? downSince;
    readonly HttpClient api = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(8) };
    readonly NotifyIcon tray = new NotifyIcon { Text = "Talio Watchdog" };
    readonly Recovery recovery = new Recovery();
    readonly string app = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "Talio", "Talio.exe");
    string token;
    DateTime lastContact, lastTick;
    bool busy, locked, asleep, ending, announced, leaving, stopping, seen;
    int epoch;

    readonly bool bundled;
    public Watchdog(bool signIn, string ticket = null) {
        bundled = ticket != null;
        if (bundled) app = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", "Talio.exe"));
        Text = "Talio Watchdog";
        Font = new Font("Segoe UI", 10);
        BackColor = Color.White;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedSingle;
        MaximizeBox = false;
        ClientSize = new Size(484, 336);
        AutoScaleMode = AutoScaleMode.Dpi;
        var heading = new Label { Text = "Talio Watchdog", Font = new Font("Segoe UI", 16, FontStyle.Bold) };
        var info = new Label { Text = "Paste the code from Talio to enable automatic recovery. Watchdog remembers this pairing, starts at Windows sign-in, reports Talio status and can reopen Talio after an unexpected exit." };
        heading.SetBounds(22, 16, 440, 40);
        info.SetBounds(23, 66, 440, 82);
        code.SetBounds(24, 154, 436, 31);
        status.SetBounds(23, 196, 440, 60);
        link.Location = new Point(24, 272);
        stop.Location = new Point(324, 272);
        Controls.AddRange(new Control[] { heading, info, code, status, link, stop });
        tray.Icon = Icon;
        tray.ContextMenu = new ContextMenu(new[] { new MenuItem("Open Watchdog", (s,e) => Restore()),
            new MenuItem("Forget pairing", (s,e) => Disconnect("Pairing removed. Paste a new code to connect.")),
            new MenuItem("Stop and exit", (s,e) => Close()) });
        tray.DoubleClick += (s,e) => Restore();
        tray.Visible = true;
        Resize += (s,e) => { if (WindowState == FormWindowState.Minimized) Hide(); };
        stop.Click += (s,e) => Close();
        link.Click += async (s,e) => await Connect();
        if (bundled) {
            info.Text = "Included with Talio Desktop. Reports Talio’s running status and reopens Talio whenever it is closed. Talio and Watchdog keep each other running.";
            code.Visible = link.Visible = stop.Visible = false;
            // Only Talio may end the bundled helper: no Forget, no Stop and exit.
            tray.ContextMenu.MenuItems.RemoveAt(2);
            tray.ContextMenu.MenuItems.RemoveAt(1);
            FormClosing += (s,e) => {
                if (leaving || e.CloseReason != CloseReason.UserClosing) return;
                e.Cancel = true;
                Hide();
            };
            status.Text = "Connecting to Talio…";
        } else AcceptButton = link;
        timer.Tick += async (s,e) => await Check();
        guard.Tick += (s,e) => Guard();
        SystemEvents.SessionSwitch += Session;
        SystemEvents.PowerModeChanged += Power;
        NetworkChange.NetworkAvailabilityChanged += Network;
        SystemEvents.SessionEnding += Shutdown;
        Shown += async (s,e) => {
            if (bundled) {
                WindowState = FormWindowState.Minimized;
                WatchParent();
                guard.Start();
                await Connect(ticket);
                ticket = null;
                if (ending) return;
                if (token == null) { Environment.ExitCode = 2; Link.Send("FAILED"); leaving = true; Close(); return; }
                await Check();
                return;
            }
            var saved = Pairing.Load();
            if (saved == null) return;
            ResumePairing(saved);
            if (signIn) WindowState = FormWindowState.Minimized;
            await Check();
        };
        FormClosed += (s,e) => {
            ending = true;
            SystemEvents.SessionSwitch -= Session;
            SystemEvents.PowerModeChanged -= Power;
            NetworkChange.NetworkAvailabilityChanged -= Network;
            SystemEvents.SessionEnding -= Shutdown;
            timer.Dispose(); guard.Dispose(); tray.Dispose(); api.Dispose();
        };
    }

    // Only Talio's own STOP (sign-out, update, Windows shutdown) ends the helper
    // at once. If Talio disappears without it, keep reopening Talio until the new
    // Talio has run for 20 seconds with its own helper, then step aside.
    async void WatchParent() {
        string command = null;
        try { command = await Task.Run(() => Link.In.ReadLine()); }
        catch (IOException) { }
        if (command == "STOP") {
            stopping = true;
            if (!ending) { leaving = true; Close(); }
            return;
        }
        DateTime? back = null;
        while (!ending) {
            await Task.Delay(1000);
            bool running;
            try { running = Running(app); } catch { continue; }
            if (!running) { back = null; continue; }
            if (!back.HasValue) back = DateTime.UtcNow;
            else if ((DateTime.UtcNow - back.Value).TotalSeconds >= 20) break;
        }
        if (!ending) { leaving = true; Close(); }
    }

    // Reopen Talio one second after it disappears, however it was closed.
    // At most five reopens in two minutes, so a crashing install cannot loop.
    void Guard() {
        if (ending || stopping) return;
        bool running;
        try { running = Running(app); } catch { return; }
        var now = DateTime.UtcNow;
        if (running) { seen = true; downSince = null; return; }
        // Reopen only a Talio this helper has seen running, never start one fresh.
        if (!seen) return;
        // Setup is installing an update. Wait: the updater opens the new Talio,
        // and this check reopens it afterwards only if the updater could not.
        if (Updating()) { downSince = null; return; }
        if (!downSince.HasValue) { downSince = now; return; }
        if (now < downSince.Value.AddSeconds(1) || locked || asleep || !File.Exists(app)) return;
        while (reopened.Count > 0 && (now - reopened.Peek()).TotalMinutes >= 2) reopened.Dequeue();
        if (reopened.Count >= 5) return;
        reopened.Enqueue(now);
        downSince = now.AddSeconds(4);
        try { Process.Start(new ProcessStartInfo(app) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(app) }); }
        catch { return; }
        status.ForeColor = Color.Firebrick;
        status.Text = "Talio was closed and has been reopened. Check your attendance.";
        tray.ShowBalloonTip(8000, "Talio Watchdog", "Talio must stay open. It has been reopened.", ToolTipIcon.Warning);
    }
    static bool Updating() {
        var updaters = Process.GetProcessesByName("TalioUpdate");
        foreach (var p in updaters) p.Dispose();
        return updaters.Length > 0;
    }
    void Restore() { Show(); WindowState = FormWindowState.Normal; Activate(); }
    void Shutdown(object sender, SessionEndingEventArgs e) { ending = true; }
    void ResumePairing(string grant) {
        token = grant;
        code.Clear(); code.Enabled = false;
        link.Text = "Paired"; link.Enabled = false;
        status.ForeColor = Color.DimGray;
        status.Text = "Waiting for Talio Desktop to reconnect.";
        timer.Start();
    }
    void Disconnect(string message) {
        if (bundled) { Environment.ExitCode = 2; Link.Send("FAILED"); leaving = true; Close(); return; }
        timer.Stop(); token = null; Pause();
        code.Enabled = true; link.Enabled = true; link.Text = "Connect";
        try { Pairing.Forget(); status.Text = message; }
        catch { status.Text = "Could not remove the saved pairing. Contact IT."; }
        Restore();
    }
    void Pause() {
        epoch++;
        recovery.Reset();
        lastContact = DateTime.MinValue;
        if (token != null) status.Text = "Paused. Checking again when Windows is active and online.";
    }
    void Session(object sender, SessionSwitchEventArgs e) {
        if (IsHandleCreated) BeginInvoke((Action)(() => {
            locked = e.Reason != SessionSwitchReason.SessionUnlock && e.Reason != SessionSwitchReason.ConsoleConnect &&
                e.Reason != SessionSwitchReason.RemoteConnect && e.Reason != SessionSwitchReason.SessionLogon;
            Pause();
        }));
    }
    void Power(object sender, PowerModeChangedEventArgs e) {
        if (e.Mode != PowerModes.StatusChange && IsHandleCreated)
            BeginInvoke((Action)(() => { asleep = e.Mode == PowerModes.Suspend; Pause(); }));
    }
    void Network(object sender, NetworkAvailabilityEventArgs e) {
        if (IsHandleCreated) BeginInvoke((Action)Pause);
    }

    // Observe only the machine-installed Talio in this Windows session.
    // A failed lookup is not evidence that a process ended.
    internal static bool Running(string path) {
        int session = Process.GetCurrentProcess().SessionId;
        bool uncertain = false;
        foreach (var p in Process.GetProcessesByName("Talio")) {
            using (p) {
                try {
                    if (p.SessionId == session && !p.HasExited &&
                        String.Equals(p.MainModule.FileName, path, StringComparison.OrdinalIgnoreCase)) return true;
                } catch { uncertain = true; }
            }
        }
        if (uncertain) throw new IOException();
        return false;
    }

    async Task<string> Report(string state, string secret) {
        using (var request = new HttpRequestMessage(HttpMethod.Post, Endpoint)) {
            request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Watchdog", secret);
            request.Headers.Add("X-Talio-Watchdog", "1.1.0");
            request.Content = new StringContent(state);
            using (var response = await api.SendAsync(request)) {
                if (response.StatusCode == HttpStatusCode.Unauthorized) return "expired";
                response.EnsureSuccessStatusCode();
                return await response.Content.ReadAsStringAsync();
            }
        }
    }

    async Task Connect(string setup = null) {
        if (busy || token != null) return;
        busy = true; link.Enabled = false;
        try {
            if (!File.Exists(app) || !Running(app)) {
                status.Text = "Open Talio in Program Files, sign in, then try again.";
                return;
            }
            string ticket = setup ?? code.Text.Trim();
            if (ticket.Length < 40) { status.Text = "Paste a fresh code from Talio first."; return; }
            status.Text = "Connecting to your Talio session...";
            string result = await Report("pair", ticket);
            if (ending) return;
            if (!result.StartsWith("paired:")) { status.Text = "Copy a new setup code from Talio and try again."; return; }
            var grant = result.Substring(7);
            try { if (!bundled) Pairing.Save(grant); }
            catch { status.Text = "Could not save your Windows pairing. Check storage and use a new code."; return; }
            ResumePairing(grant);
        } catch {
            if (!ending) status.Text = "Cannot connect. Check Talio and the network, then retry.";
        } finally { busy = false; if (!ending) link.Enabled = token == null; }
    }

    async Task Check() {
        if (busy || ending || token == null) return;
        busy = true;
        try {
            var now = DateTime.UtcNow;
            if (lastTick != DateTime.MinValue && (now < lastTick || (now - lastTick).TotalSeconds > 15)) Pause();
            lastTick = now;
            if (asleep || locked || !NetworkInterface.GetIsNetworkAvailable()) { Pause(); return; }
            var running = Running(app);
            var state = recovery.Sample(running, now);
            if (state == null && !running) status.Text = "Waiting for Talio Desktop to open.";
            if (state == null || (state == "running" && (now - lastContact).TotalSeconds < 25)) return;
            int started = epoch;
            var answer = await Report(state, token);
            if (ending || epoch != started) return;
            if (answer == "expired") {
                Disconnect("Session ended. Sign in to Talio and connect with a fresh code.");
                return;
            }
            lastContact = DateTime.UtcNow;
            if (state == "running") {
                if (bundled && !announced && answer == "ok") {
                    Link.Send("READY");
                    announced = true;
                }
                status.Text = "Connected. You can minimise this window to the tray.";
                return;
            }
            status.Text = "Talio is closed. Waiting for it to open.";
            // A normal Quit, maintenance, or expired pairing never authorises recovery.
            // The bundled helper reopens Talio itself (Guard). Standalone waits for the server.
            if (bundled || answer != "reopen" || locked || asleep || !NetworkInterface.GetIsNetworkAvailable() ||
                !File.Exists(app) || Running(app) || !recovery.AllowRestart(lastContact)) return;
            Process.Start(new ProcessStartInfo(app) { UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(app) });
            status.ForeColor = Color.Firebrick;
            status.Text = "Talio closed unexpectedly and was reopened. Check your attendance.";
            tray.ShowBalloonTip(8000, "Talio Watchdog", status.Text, ToolTipIcon.Warning);
        } catch {
            if (!ending) Pause();
        } finally { busy = false; }
    }

    [STAThread]
    static void Main(string[] args) {
        // csc builds carry no target framework, so .NET falls back to TLS 1.0.
        // app.talio.in accepts TLS 1.2 and newer only.
        ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
#if BUNDLED
        // Only the desktop main process supplies the short-lived ticket, over
        // its private pipe. Never put it in a command line, a file, or the clipboard.
        if (!Link.Open(args)) { Environment.ExitCode = 2; return; }
        string ticket;
        try { ticket = Link.In.ReadLine(); } catch { ticket = null; }
        if (ticket == null || ticket.Length > 1024 ||
            !System.Text.RegularExpressions.Regex.IsMatch(ticket, @"^[\w-]+\.[\w-]{43}$")) {
            // Kept as INVALID: the packaged installer test checks this exact reply.
            Link.Send("INVALID");
            return;
        }
        Application.EnableVisualStyles();
        Application.Run(new Watchdog(true, ticket));
#else
        bool signIn = args.Length == 1 && args[0] == "--sign-in";
        bool first;
        using (var instance = new Mutex(true, @"Local\TalioWatchdogV1", out first)) {
            if (!first) { if (!signIn) MessageBox.Show("Talio Watchdog is already in your system tray."); return; }
            Application.EnableVisualStyles();
            Application.Run(new Watchdog(signIn));
        }
#endif
    }
}

// Never infer intent from an exit. Two samples give the built-in helper a
// chance to recover first. After a pause require a new positive observation.
internal sealed class Recovery {
    bool armed;
    DateTime? missing, previous;
    internal void Reset() { armed = false; missing = null; }
    internal string Sample(bool running, DateTime now) {
        if (running) { armed = true; missing = null; return "running"; }
        if (!armed) return null;
        if (!missing.HasValue) missing = now;
        if ((now - missing.Value).TotalSeconds < 1) return null;
        Reset();
        return "closed";
    }
    internal bool AllowRestart(DateTime now) {
        if (previous.HasValue && (now - previous.Value).TotalSeconds < 120) return false;
        previous = now;
        return true;
    }
}
