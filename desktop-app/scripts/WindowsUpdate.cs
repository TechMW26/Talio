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
                if (Console.ReadLine() != "INSTALL") return 1;
                accepted = true;
                if (!parent.WaitForExit(30000))
                    throw new TimeoutException("Talio did not close. Setup has not started.");

                // ShellExecute honors the installer's requested execution level. Keep
                // the verified file read-locked through launch and installation.
                using (var installer = Process.Start(new ProcessStartInfo(setup, "/S --updated") {
                    UseShellExecute = true, WorkingDirectory = Path.GetDirectoryName(setup)
                }))
                {
                    if (installer == null) throw new IOException("Windows did not start setup.");
                    if (!installer.WaitForExit(300000))
                        throw new TimeoutException("Setup is taking longer than expected. Check Windows for an open installer.");
                    if (installer.ExitCode != 0)
                        throw new IOException("Setup returned exit code " + installer.ExitCode + ".");
                }

                var installed = FileVersionInfo.GetVersionInfo(app);
                var target = new Version(args[1]);
                if (installed.ProductMajorPart != target.Major || installed.ProductMinorPart != target.Minor ||
                    installed.ProductBuildPart != target.Build)
                    throw new IOException("The installed Talio version did not change to " + args[1] + ".");
                Process.Start(new ProcessStartInfo(app) {
                    UseShellExecute = false, WorkingDirectory = Path.GetDirectoryName(app)
                });
            }
            File.Delete(setup);
            return 0;
        }
        catch (Exception error)
        {
            if (accepted)
                MessageBox.Show(error.Message + "\n\nReopen Talio to check your version or download the installer.",
                    "Talio update needs attention", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 1;
        }
    }
}
