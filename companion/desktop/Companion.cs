using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Threading;
using System.Threading.Tasks;
using System.Web;
using System.Web.Script.Serialization;
using System.Windows.Forms;

internal sealed class CompanionWindow : Form
{
    private static readonly string UserId = WindowsIdentity.GetCurrent().User.Value;
    private static readonly string Channel = "StoolGTM.Companion." + UserId;
    private readonly CancellationTokenSource shutdown = new CancellationTokenSource();
    private readonly TextBox address = new TextBox();
    private readonly TextBox code = new TextBox();
    private readonly TextBox activity = new TextBox();
    private readonly Button pair = new Button();
    private readonly Button start = new Button();
    private readonly Button stop = new Button();
    private readonly Button forget = new Button();
    private Process child;
    private string currentAction;
    private bool closing;
    private bool openingAccount;

    [STAThread]
    private static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        string link = args.Length == 1 ? args[0] : null;
        bool owner;
        using (var mutex = new Mutex(true, @"Local\" + Channel, out owner))
        {
            if (!owner)
            {
                try
                {
                    using (var pipe = new NamedPipeClientStream(".", Channel, PipeDirection.Out))
                    {
                        pipe.Connect(3500);
                        using (var writer = new StreamWriter(pipe)) writer.WriteLine(link ?? "");
                    }
                }
                catch (IOException) { MessageBox.Show("Open the running StoolGTM Companion from the taskbar.", "StoolGTM Companion"); }
                catch (TimeoutException) { MessageBox.Show("Open the running StoolGTM Companion from the taskbar.", "StoolGTM Companion"); }
                return;
            }

            using (var window = new CompanionWindow())
            {
                window.Shown += async (sender, e) =>
                {
                    var receiver = window.Listen();
                    await window.OpenLink(link);
                    await receiver;
                };
                Application.Run(window);
            }
        }
    }

    private CompanionWindow()
    {
        Text = "StoolGTM Companion";
        ClientSize = new Size(570, 388);
        MinimumSize = new Size(530, 390);
        StartPosition = FormStartPosition.CenterScreen;
        Font = new Font("Segoe UI", 10);
        AutoScaleMode = AutoScaleMode.Dpi;

        var layout = new TableLayoutPanel { Dock = DockStyle.Fill, ColumnCount = 1, Padding = new Padding(20), AutoScroll = true };
        Controls.Add(layout);
        layout.Controls.Add(new Label { Text = "LinkedIn companion", Font = new Font(Font.FontFamily, 17, FontStyle.Bold), AutoSize = true });
        layout.Controls.Add(new Label { Text = "Use Connections in StoolGTM to pair or switch accounts.", AutoSize = true, Margin = new Padding(3, 4, 3, 17) });
        layout.Controls.Add(new Label { Text = "Dashboard address", AutoSize = true });
        address.Dock = DockStyle.Top;
        layout.Controls.Add(address);
        layout.Controls.Add(new Label { Text = "Pairing code", AutoSize = true });
        code.Dock = DockStyle.Top;
        code.MaxLength = 8;
        code.CharacterCasing = CharacterCasing.Upper;
        layout.Controls.Add(code);

        var actions = new FlowLayoutPanel { Dock = DockStyle.Top, AutoSize = true, Margin = new Padding(0, 8, 0, 8) };
        layout.Controls.Add(actions);
        AddButton(actions, pair, "Connect LinkedIn", async () => await Pair(address.Text, code.Text));
        AddButton(actions, start, "Start companion", async () =>
        {
            if (MessageBox.Show(this, "Is the intended LinkedIn account already signed in on this computer?", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
            await Execute("run", null, null, null);
        });
        AddButton(actions, stop, "Stop", async () => await StopWorker());
        AddButton(actions, forget, "Forget pairing", async () =>
        {
            if (MessageBox.Show(this, "Remove the local pairing? The browser profile stays on this computer.", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
            if (await StopWorker()) await Execute("unpair", null, null, null);
        });

        activity.Multiline = true;
        activity.ReadOnly = true;
        activity.ScrollBars = ScrollBars.Vertical;
        activity.Dock = DockStyle.Fill;
        activity.Height = 116;
        layout.Controls.Add(activity);
        FormClosing += CloseWindow;
        RefreshButtons();
    }

    private static void AddButton(FlowLayoutPanel panel, Button button, string label, Func<Task> action)
    {
        button.Text = label;
        button.AutoSize = true;
        button.Height = 35;
        button.Click += async (sender, e) => await action();
        panel.Controls.Add(button);
    }

    private void RefreshButtons()
    {
        bool idle = child == null && !openingAccount && !closing;
        pair.Enabled = start.Enabled = forget.Enabled = idle;
        stop.Enabled = child != null && currentAction == "run" && !closing;
    }

    private async Task Listen()
    {
        var security = new PipeSecurity();
        security.SetAccessRuleProtection(true, false);
        security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(UserId), PipeAccessRights.FullControl, AccessControlType.Allow));
        while (!shutdown.IsCancellationRequested)
        {
            using (var pipe = new NamedPipeServerStream(Channel, PipeDirection.In, 1, PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 0, 0, security))
            {
                using (shutdown.Token.Register(pipe.Dispose))
                {
                    try
                    {
                        await pipe.WaitForConnectionAsync(shutdown.Token);
                        string incoming;
                        using (var reader = new StreamReader(pipe)) incoming = await reader.ReadLineAsync();
                        if (!shutdown.IsCancellationRequested) BeginInvoke(new Action(async () => await OpenLink(incoming)));
                    }
                    catch (OperationCanceledException) { return; }
                    catch (ObjectDisposedException) { return; }
                    catch (IOException) { if (shutdown.IsCancellationRequested) return; }
                }
            }
        }
    }

    private async Task OpenLink(string link)
    {
        if (closing) return;
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        Activate();
        if (String.IsNullOrEmpty(link)) return;
        Uri uri;
        if (link.Length > 12000 || !Uri.TryCreate(link.Trim(), UriKind.Absolute, out uri) || uri.Scheme != "stoolgtm-companion" || (uri.Host != "pair" && uri.Host != "account"))
        {
            Report("This link could not be opened. Try again from Connections.");
            return;
        }
        var options = HttpUtility.ParseQueryString(uri.Query);
        if (uri.Host == "pair")
        {
            address.Text = options["api"];
            code.Text = options["code"];
            await Pair(address.Text, code.Text);
            return;
        }

        if (openingAccount) return;
        Uri dashboard;
        if (!Uri.TryCreate(options["api"], UriKind.Absolute, out dashboard) ||
            (dashboard.Scheme != "https" && !(dashboard.Scheme == "http" && dashboard.IsLoopback)))
        {
            Report("Open the account switch from your workspace Connections page.");
            return;
        }
        if (MessageBox.Show(this, "Open the LinkedIn account switch for " + dashboard.GetLeftPart(UriPartial.Authority) + "? This stops the local companion.", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
        openingAccount = true;
        RefreshButtons();
        try
        {
            if (!await StopWorker()) return;
            int result = await Execute("account", options["api"], null, (options["devices"] ?? "").Split(','));
            if (result == 0) Report("LinkedIn window closed. Start the companion when the intended account is signed in.");
        }
        finally
        {
            openingAccount = false;
            RefreshButtons();
        }
    }

    private async Task Pair(string dashboard, string pairingCode)
    {
        Uri origin;
        if (child != null || openingAccount) { Report("Finish the current companion action first."); return; }
        if (!Uri.TryCreate(dashboard.Trim(), UriKind.Absolute, out origin) ||
            (origin.Scheme != "https" && !(origin.Scheme == "http" && origin.IsLoopback)) ||
            origin.UserInfo.Length != 0 || origin.AbsolutePath != "/" || origin.Query.Length != 0 || origin.Fragment.Length != 0 ||
            !System.Text.RegularExpressions.Regex.IsMatch(pairingCode ?? "", @"^[A-Z0-9]{8}$"))
        {
            Report("Enter the dashboard address and eight-character code from Connections.");
            return;
        }
        if (MessageBox.Show(this, "Pair this computer with " + origin.GetLeftPart(UriPartial.Authority) + "?", Text, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return;
        code.Clear();
        if (await Execute("pair", origin.GetLeftPart(UriPartial.Authority), pairingCode, null) == 0)
            Report("LinkedIn window closed. Start the companion when the intended account is signed in.");
    }

    private async Task<int> Execute(string action, string api, string pairingCode, string[] devices)
    {
        if (child != null || closing) return 1;
        var root = AppDomain.CurrentDomain.BaseDirectory;
        using (var proc = new Process())
        {
            proc.StartInfo = new ProcessStartInfo {
                FileName = Path.Combine(root, "node.exe"),
                Arguments = "--use-system-ca desktop/bridge.mjs",
                WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true
            };
            proc.OutputDataReceived += (sender, e) =>
            {
                if (e.Data != null && !IsDisposed) BeginInvoke(new Action(() => Report(e.Data)));
            };
            try
            {
                proc.Start();
                child = proc;
                currentAction = action;
                RefreshButtons();
                proc.BeginOutputReadLine();
                proc.BeginErrorReadLine();
                proc.StandardInput.WriteLine(new JavaScriptSerializer().Serialize(new { action = action, api = api, code = pairingCode, devices = devices }));
                proc.StandardInput.Flush();
                await Task.Run(() => proc.WaitForExit());
                return proc.ExitCode;
            }
            catch (Exception error)
            {
                if (!(error is IOException) && !(error is System.ComponentModel.Win32Exception) && !(error is InvalidOperationException)) throw;
                Report("The companion could not complete this action. Open it again or reinstall it from Connections.");
                return 1;
            }
            finally
            {
                child = null;
                currentAction = null;
                RefreshButtons();
            }
        }
    }

    private async Task<bool> StopWorker()
    {
        var running = child;
        if (running == null) return true;
        if (currentAction != "run") { Report("Finish the current companion action first."); return false; }
        Report("Stopping after the current task…");
        try
        {
            running.StandardInput.WriteLine("stop");
            running.StandardInput.Flush();
        }
        catch (IOException) { }
        catch (InvalidOperationException) { }
        for (int i = 0; i < 320 && child == running; i++) await Task.Delay(1000);
        if (child == null) return true;
        Report("The companion is still finishing its current task. Try again when it stops.");
        return false;
    }

    private async void CloseWindow(object sender, FormClosingEventArgs e)
    {
        if (child == null) { shutdown.Cancel(); return; }
        e.Cancel = true;
        if (closing) return;
        if (currentAction != "run") { Report("Close the LinkedIn browser window first."); return; }
        closing = true;
        if (await StopWorker()) Close();
        else { closing = false; RefreshButtons(); }
    }

    private void Report(string text)
    {
        if (activity.TextLength > 20000) activity.Clear();
        activity.AppendText(text + Environment.NewLine);
    }
}
