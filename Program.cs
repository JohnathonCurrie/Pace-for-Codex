using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace Pace;

static class Program
{
    [STAThread]
    static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        Directory.CreateDirectory(Store.Root);
        if(args.FirstOrDefault()=="--apply"){Updates.Apply(args);return;}
        using var mutex=new Mutex(true,@"Local\PaceCodexDesktop",out bool first);
        if(!first){MessageBox.Show("Pace is already running. Find it in the taskbar or notification area.","Pace");return;}
        Application.Run(new Dashboard(args.Contains("--preview")));
    }
}

sealed class Dashboard:Form
{
    readonly WebView2 view=new(){Dock=DockStyle.Fill, DefaultBackgroundColor=Color.FromArgb(13,17,23)};
    readonly MonitorService monitor=new();
    readonly NotifyIcon tray=new(){Visible=true, Text="Pace • Codex usage"};
    readonly DotStatus dot=new();
    readonly System.Windows.Forms.Timer dotClock=new(){Interval=1000};
    readonly System.Windows.Forms.Timer poll=new(){Interval=120000};
    readonly System.Windows.Forms.Timer check=new(){Interval=(int)UpdateInterval.TotalMilliseconds};
    static readonly TimeSpan UpdateInterval=TimeSpan.FromMinutes(15);
    DateTimeOffset lastUpdateCheck=DateTimeOffset.MinValue;
    bool checkingUpdate,lastUpdateCheckFailed;
    bool busy,updating,closeToTray;
    Updates.Release? available;
    readonly bool preview;
    const string Origin="https://pace.invalid/";
    // Keep the system menu and native sizing frame. The web header supplies the caption.
    protected override CreateParams CreateParams
    {
        get{
            const int WS_CAPTION=0x00C00000;
            var parameters=base.CreateParams;
            parameters.Style&=~WS_CAPTION;
            return parameters;
        }
    }
    [DllImport("user32.dll")]
    static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd,int attribute,ref int value,int size);
    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        if(OperatingSystem.IsWindowsVersionAtLeast(10,0,22000)){
            const int DWMWA_BORDER_COLOR=34;
            int none=unchecked((int)0xFFFFFFFE);
            DwmSetWindowAttribute(Handle,DWMWA_BORDER_COLOR,ref none,sizeof(int));
        }
    }
    // Windows leaves a light sizing strip above a captionless window. Extend
    // the dark client area over it, keeping the top few pixels for resizing.
    int ResizeStrip=>WindowState==FormWindowState.Maximized?0:LogicalToDeviceUnits(6);
    protected override void OnResize(EventArgs e)
    {
        base.OnResize(e);
        if(WindowState!=FormWindowState.Minimized)Padding=new Padding(0,ResizeStrip,0,0);
    }
    protected override void WndProc(ref Message m)
    {
        const int WM_NCCALCSIZE=0x83, WM_NCHITTEST=0x84, HTCLIENT=1, HTTOP=12, HTTOPLEFT=13, HTTOPRIGHT=14;
        if(m.Msg==WM_NCCALCSIZE && m.WParam!=0){
            var top=Marshal.ReadInt32(m.LParam,sizeof(int));
            base.WndProc(ref m);
            // The managed WindowState still describes the previous size at this point.
            if(!IsZoomed(m.HWnd))
                Marshal.WriteInt32(m.LParam,sizeof(int),top);
            return;
        }
        base.WndProc(ref m);
        if(m.Msg==WM_NCHITTEST && m.Result==HTCLIENT && ResizeStrip>0){
            var point=PointToClient(new Point(unchecked((int)m.LParam)));
            if(point.Y<ResizeStrip)
                m.Result=point.X<ResizeStrip?HTTOPLEFT:point.X>=ClientSize.Width-ResizeStrip?HTTOPRIGHT:HTTOP;
        }
    }
    public Dashboard(bool preview)
    {
        this.preview=preview;
        Text="Pace   /   Codex usage";
        Icon=Icon.ExtractAssociatedIcon(Environment.ProcessPath!);
        tray.Icon=Icon;
        StartPosition=FormStartPosition.CenterScreen;
        ClientSize=new Size(1160,Math.Min(960,Screen.FromPoint(Cursor.Position).WorkingArea.Height-65));
        MinimumSize=new Size(760,600);
        BackColor=Color.FromArgb(16,21,28);
        Controls.Add(view);
        var menu=new ContextMenuStrip();
        menu.Items.Add("Show Pace",null,(_,_)=>Restore());
        menu.Items.Add("Quit",null,(_,_)=>{closeToTray=false;Close();});
        tray.ContextMenuStrip=menu;
        tray.DoubleClick+=(_,_)=>Restore();
        tray.BalloonTipClicked+=(_,_)=>Restore();
        FormClosing+=(_,e)=>{if(closeToTray&&e.CloseReason==CloseReason.UserClosing){e.Cancel=true;Hide();}};
        FormClosed+=(_,_)=>{tray.Dispose();dotClock.Dispose();poll.Dispose();check.Dispose();};
        Shown+=async (_,_)=>{try{await Start();}catch{MessageBox.Show("Pace needs the Microsoft Edge WebView2 runtime. Check that it’s installed, then reopen Pace.","Pace");Close();}};
    }
    void Restore(){Show();if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;Activate();}
    void SendWindowState()=>Send(new{type="windowState",maximized=WindowState==FormWindowState.Maximized});
    async Task Start()
    {
        var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Store.Root,"Browser"));
        await view.EnsureCoreWebView2Async(env);
        var core=view.CoreWebView2;
        core.Settings.AreDefaultContextMenusEnabled=false;
        core.Settings.AreDevToolsEnabled=false;
        core.Settings.IsStatusBarEnabled=false;
        core.Settings.IsNonClientRegionSupportEnabled=true;
        var lastState=WindowState;
        Resize+=(_,_)=>{
            if(lastState==WindowState)return;
            lastState=WindowState;
            SendWindowState();
        };
        core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
        core.WebResourceRequested+=(_,e)=>{
            var uri=new Uri(e.Request.Uri);
            string file=uri.AbsolutePath.TrimStart('/');
            if(file=="")file="index.html";
            var data=e.Request.Uri.StartsWith(Origin) ? typeof(Program).Assembly.GetManifestResourceStream("Pace.web."+file):null;
            var type=file.EndsWith(".css")?"text/css":file.EndsWith(".js")?"text/javascript":"text/html";
            e.Response=env.CreateWebResourceResponse(data,data==null?404:200,data==null?"Not found":"OK","Content-Type: "+type+"; charset=utf-8\r\nCache-Control: no-store\r\nContent-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:");
        };
        core.NavigationStarting+=(_,e)=>{if(e.Uri!=Origin)e.Cancel=true;};
        core.NewWindowRequested+=(_,e)=>e.Handled=true;
        core.WebMessageReceived+=async (_,e)=>{
            if(e.Source!=Origin)return;
            try{await Message(JsonNode.Parse(e.WebMessageAsJson)!);}catch{Send(new{type="notice",text="This action could not be completed. Please try again."});}
        };
        dotClock.Tick+=(_,_)=>{
            if(dot.Due(DateTimeOffset.Now))Send(new{type="dotReading"});
        };
        poll.Tick+=async (_,_)=>await RefreshUsage();
        check.Tick+=async (_,_)=>await Check();
        Activated+=async (_,_)=>{if(check.Enabled)await Check();};
        core.Navigate(Origin);
    }
    void Send(object msg){if(!IsDisposed && view.CoreWebView2!=null)view.CoreWebView2.PostWebMessageAsJson(JsonSerializer.Serialize(msg));}
    async Task RefreshUsage(string? id=null,string? key=null,int threshold=10)
    {
        if(busy){if(id!=null)Send(new{type="notice",text="A sync is in progress. Try again in a moment."});return;}
        busy=true;
        Send(new{type="sync"});
        try{
            var data=await monitor.Fetch(id,key,threshold,preview);
            Send(new{type="data",data});
        }catch{
            Send(new{type="offline",text=id!=null?"Reset result unknown. Refresh and check Usage before retrying.":"Couldn’t read Codex. Check your ChatGPT sign-in, connection and Codex version."});
        }finally{busy=false;}
    }
    async Task Check(bool manual=false)
    {
        if(checkingUpdate||updating)return;
        var now=DateTimeOffset.UtcNow;
        var minimumGap=manual?TimeSpan.FromSeconds(15):UpdateInterval;
        if(now-lastUpdateCheck<minimumGap){
            if(manual)Send(new{type="update",tag=available?.Tag,error=lastUpdateCheckFailed});
            return;
        }

        lastUpdateCheck=now;
        checkingUpdate=true;
        check.Stop();
        try{
            available=await Updates.Latest();
            lastUpdateCheckFailed=false;
            Send(new{type="update",tag=available?.Tag});
        }catch{
            lastUpdateCheckFailed=true;
            Send(new{type="update",error=true,tag=available?.Tag});
        }finally{
            checkingUpdate=false;
            if(!IsDisposed)check.Start();
        }
    }
    async Task Message(JsonNode msg)
    {
        string value=msg["value"]?.ToString()??"";
        switch(msg["type"]?.ToString()){
            case "window":
                switch(value){
                    case "minimize":WindowState=FormWindowState.Minimized;break;
                    case "maximize":WindowState=WindowState==FormWindowState.Maximized?FormWindowState.Normal:FormWindowState.Maximized;break;
                    case "close":BeginInvoke(Close);break;
                }
                break;
            case "ready":
                SendWindowState();
                Send(new{type="version",version=Updates.Version,previewTab=preview?Environment.GetEnvironmentVariable("PACE_PREVIEW_TAB"):null});
                poll.Start();check.Start();_=Check();await RefreshUsage();break;
            case "arm" when !preview && !busy:
                int limit=Math.Clamp((int)msg["threshold"]!,0,25);
                if(value=="" || MessageBox.Show(this,$"Allow Pace to spend this reset once, without another prompt, when both windows have {limit}% or less left? This can happen at any time while Pace is running and cannot be undone.","Enable automatic reset",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)==DialogResult.Yes){
                    monitor.Arm(msg["key"]!.ToString(),value,limit);
                    await RefreshUsage();
                }
                break;
            case "refresh":await RefreshUsage();break;
            case "redeem":
                if(!preview && MessageBox.Show(this,"Spend one earned reset on your active Codex account now? This cannot be undone. Pace will recheck both limits first.","Use reset",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)==DialogResult.Yes)
                    await RefreshUsage(value,msg["key"]?.ToString(),(int)msg["threshold"]!);
                break;
            case "tray":closeToTray=value=="on";break;
            case "notify":if(!preview)tray.ShowBalloonTip(7000,"Pace",value,ToolTipIcon.Info);break;
            case "copy":Clipboard.SetText(value);Send(new{type="notice",text="Copied to clipboard"});break;
            case "summary" when !preview:
                dotClock.Start();
                dot.Write(DateTimeOffset.Now,msg["key"]?.ToString(),(long?)msg["synced"],value,(bool?)msg["fresh"]==true);
                break;
            case "check":await Check(manual:true);break;
            case "install":
                if(available==null||updating||preview)return;
                updating=true;
                try{await Updates.Install(available);closeToTray=false;Close();}
                catch{updating=false;Send(new{type="update",kind="install",error=true,tag=available.Tag});}
                break;
            case "link":
                var url=value switch {
                    "pricing"=>"https://developers.openai.com/codex/pricing",
                    "models"=>"https://developers.openai.com/api/docs/guides/model-selection",
                    "server"=>"https://developers.openai.com/codex/app-server",
                    "usage"=>"https://chatgpt.com/codex/settings/usage",
                    "github"=>"https://github.com/"+Updates.Repo,
                    _=>null};
                if(url!=null)Process.Start(new ProcessStartInfo(url){UseShellExecute=true});break;
            case "rendered" when preview:
                await Task.Delay(500);
                using(var output=File.Create(Path.Combine(Store.Root,"preview.png")))await view.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,output);
                closeToTray=false;Close();break;
        }
    }
}
