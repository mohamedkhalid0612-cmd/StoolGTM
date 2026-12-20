using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class Setup
{
    private const string Title = "StoolGTM Companion Setup";

    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        if (MessageBox.Show("Install StoolGTM Companion for this Windows user? Keep Chrome installed for LinkedIn sign-in.", Title, MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return;
        try
        {
            string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "StoolGTM", "Companion");
            Directory.CreateDirectory(root);
            string destination = Path.Combine(root, "app-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(destination);
            string fullRoot = Path.GetFullPath(destination) + Path.DirectorySeparatorChar;
            using (Stream stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("CompanionPayload"))
            using (var archive = new ZipArchive(stream, ZipArchiveMode.Read))
            {
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    string target = Path.GetFullPath(Path.Combine(destination, entry.FullName));
                    if (!target.StartsWith(fullRoot, StringComparison.OrdinalIgnoreCase)) throw new IOException("Invalid installer contents.");
                    if (String.IsNullOrEmpty(entry.Name)) Directory.CreateDirectory(target);
                    else
                    {
                        Directory.CreateDirectory(Path.GetDirectoryName(target));
                        entry.ExtractToFile(target);
                    }
                }
            }
            string companion = Path.Combine(destination, "StoolGTM Companion.exe");
            CreateShortcut(companion);
            using (var protocol = Registry.CurrentUser.CreateSubKey(@"Software\Classes\stoolgtm-companion"))
            {
                protocol.SetValue("", "URL:StoolGTM Companion");
                protocol.SetValue("URL Protocol", "");
                using (var command = protocol.CreateSubKey(@"shell\open\command"))
                    command.SetValue("", "\"" + companion + "\" \"%1\"");
            }
            Process.Start(new ProcessStartInfo(companion) { UseShellExecute = true });
        }
        catch (Exception error)
        {
            MessageBox.Show("Setup could not finish. " + error.Message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
            Environment.ExitCode = 1;
        }
    }

    private static void CreateShortcut(string companion)
    {
        Type shellType = Type.GetTypeFromProgID("WScript.Shell", true);
        dynamic shell = Activator.CreateInstance(shellType);
        try
        {
            string path = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "StoolGTM Companion.lnk");
            dynamic shortcut = shell.CreateShortcut(path);
            try
            {
                shortcut.TargetPath = companion;
                shortcut.WorkingDirectory = Path.GetDirectoryName(companion);
                shortcut.Description = "Connect StoolGTM to LinkedIn";
                shortcut.Save();
            }
            finally { Marshal.FinalReleaseComObject(shortcut); }
        }
        finally { Marshal.FinalReleaseComObject(shell); }
    }
}
