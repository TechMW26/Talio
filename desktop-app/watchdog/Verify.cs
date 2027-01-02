using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Windows.Forms;

class Verify {
    static void Check(bool ok) { if (!ok) throw new Exception("Watchdog validation failed"); }
    [STAThread]
    static void Main(string[] args) {
        var model = new Recovery();
        var t = DateTime.UtcNow;
        Check(model.Sample(false, t) == null);
        Check(model.Sample(true, t) == "running");
        Check(model.Sample(false, t) == null);
        model.Reset();
        Check(model.Sample(false, t.AddSeconds(30)) == null);
        model.Sample(true, t);
        Check(model.Sample(false, t) == null);
        Check(model.Sample(true, t.AddSeconds(1)) == "running");
        Check(model.Sample(false, t.AddSeconds(2)) == null);
        Check(model.Sample(false, t.AddSeconds(4)) == "closed");
        Check(model.Sample(false, t.AddSeconds(10)) == null);
        // A closed Talio is reported after one second of absence.
        model.Reset();
        Check(model.Sample(true, t.AddSeconds(20)) == "running");
        Check(model.Sample(false, t.AddSeconds(20.5)) == null);
        Check(model.Sample(false, t.AddSeconds(21)) == null);
        Check(model.Sample(false, t.AddSeconds(21.5)) == "closed");
        Check(model.AllowRestart(t) && !model.AllowRestart(t.AddSeconds(90)) && model.AllowRestart(t.AddSeconds(121)));
        Check(!Watchdog.Running(@"C:\NotATalioInstallation\Talio.exe"));
        Check(!File.Exists(Pairing.FileName));
        Check(Pairing.Load() == null);
        var grant = "test-only." + Guid.NewGuid().ToString();
        Pairing.Save(grant);
        Check(Pairing.Load() == grant && !System.Text.Encoding.UTF8.GetString(File.ReadAllBytes(Pairing.FileName)).Contains(grant));
        File.WriteAllBytes(Pairing.FileName, new byte[] { 1, 2, 3 });
        Check(Pairing.Load() == null);
        Pairing.Save(grant);
        Check(Pairing.Load() == grant);
        Pairing.Forget();
        Check(!File.Exists(Pairing.FileName));
        using (var installed = Process.Start(args[0])) {
            Check(installed.WaitForInputIdle(15000));
            for (int i=0; i<50 && installed.MainWindowTitle != "Talio Watchdog"; i++) {
                Thread.Sleep(100);
                installed.Refresh();
            }
            Check(installed.MainWindowTitle == "Talio Watchdog");
            Check(installed.CloseMainWindow() && installed.WaitForExit(10000) && installed.ExitCode == 0);
        }
        // Simulate a new sign-in with a saved local grant and no Talio process.
        // The form must restore to the tray, wait, and never POST a closure.
        Pairing.Save(grant);
        using (var resumed = new Watchdog(true)) {
            resumed.Show();
            Application.DoEvents();
            Check(!resumed.Visible && !resumed.Controls[2].Enabled);
            resumed.Close();
        }
        Check(Pairing.Load() == grant);
        Console.WriteLine("Encrypted pairing, sign-in restore, clean stop, signal loss and recovery checks passed.");
    }
}
