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
        Check(model.AllowRestart(t) && !model.AllowRestart(t.AddSeconds(90)) && model.AllowRestart(t.AddSeconds(121)));
        Check(!Watchdog.Running(@"C:\NotATalioInstallation\Talio.exe"));
        using (var installed = Process.Start(args[0])) {
            Check(installed.WaitForInputIdle(15000));
            for (int i=0; i<50 && installed.MainWindowTitle != "Talio Watchdog"; i++) {
                Thread.Sleep(100);
                installed.Refresh();
            }
            Check(installed.MainWindowTitle == "Talio Watchdog");
            Check(installed.CloseMainWindow() && installed.WaitForExit(10000) && installed.ExitCode == 0);
        }
        Console.WriteLine("Window, clean stop, signal loss, recovery budget and duplicate closure checks passed.");
    }
}
