using System;
using System.Diagnostics;
using System.IO;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Windows.Forms;

// A one-shot, unelevated GUI executable. Only NSIS requests Windows approval.
// Run from the staging directory so replacing Talio cannot lock this helper.
internal static class WindowsUpdate
{
    private static void Report(string status)
    {
        try
        {
            File.AppendAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "setup.log"),
                DateTime.UtcNow.ToString("o") + " " + status + Environment.NewLine);
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        bool accepted = false;
        try
        {
            if (args.Length != 3 || !Regex.IsMatch(args[1], @"^[0-9]{1,9}\.[0-9]{1,9}\.[0-9]{1,9}\z"))
                return 1;
            string setup = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Talio.Setup." + args[1] + ".exe");
            using (var parent = Process.GetProcessById(int.Parse(args[0])))
            using (var file = File.Open(setup, FileMode.Open, FileAccess.Read, FileShare.Read))
            {
                // Pin the process handle while Electron is alive. Never re-query a recycled PID.
                if (parent.Handle == IntPtr.Zero || parent.HasExited) return 1;
                string app = parent.MainModule.FileName;
                if (!String.Equals(Path.GetFileName(app), "Talio.exe", StringComparison.OrdinalIgnoreCase))
                    return 1;
                using (var sha = SHA256.Create())
                {
                    string digest = BitConverter.ToString(sha.ComputeHash(file)).Replace("-", "");
                    if (!String.Equals(digest, args[2], StringComparison.OrdinalIgnoreCase)) return 1;
                }

                Console.WriteLine("READY");
                Console.Out.Flush();
                if (Console.ReadLine() != "INSTALL") { Report("Handoff cancelled"); return 1; }
                accepted = true;
                Report("Waiting for Talio to close");
                if (!parent.WaitForExit(30000))
                    throw new TimeoutException("Talio did not close. Setup has not started.");
                Report("Starting NSIS");

                // ShellExecute honors the installer's requested execution level. Keep
                // the verified file read-locked through launch and installation.
                using (var installer = Process.Start(new ProcessStartInfo(setup, "/S --updated") {
                    UseShellExecute = true, WorkingDirectory = Path.GetDirectoryName(setup)
                }))
                {
                    if (installer == null) throw new IOException("Windows did not start setup.");
                    Report("Setup started");
                    if (!installer.WaitForExit(300000))
                        throw new TimeoutException("Setup is taking longer than expected. Check Windows for an open installer.");
                    Report("Setup exited: " + installer.ExitCode);
                    if (installer.ExitCode != 0)
                        throw new IOException("Setup returned exit code " + installer.ExitCode + ".");
                }

                var installed = FileVersionInfo.GetVersionInfo(app);
                Report("Installed: " + installed.ProductVersion);
                var target = new Version(args[1]);
                if (installed.ProductMajorPart != target.Major || installed.ProductMinorPart != target.Minor ||
                    installed.ProductBuildPart != target.Build)
                    throw new IOException("The installed Talio version did not change to " + args[1] + ".");
                var launched = Process.Start(new ProcessStartInfo(app) {
                    UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(app)
                });
                Report("Started Talio: " + launched.Id);
            }
            try { File.Delete(setup); } catch (IOException) { }
            return 0;
        }
        catch (Exception error)
        {
            Report(error.GetType().Name + ": " + error.Message);
            if (accepted)
                MessageBox.Show(error.Message + "\n\nReopen Talio to check your version or download the installer.",
                    "Talio update needs attention", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 1;
        }
    }
}
