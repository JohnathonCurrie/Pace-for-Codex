using System.Text.Json.Nodes;

namespace Pace;

// Parse selected metadata in memory. Never retain prompts, file names or tool output in the UI or on disk.
sealed class History
{
    sealed class Log
    {
        public long Offset;
        public string? Account;
        public readonly List<long[]> Points=[];
        public readonly List<object[]> Turns=[];
        public string Model="", Effort="";
        public long Start, Tokens, LastTokens, LastAt;
        public long[]? First, Last;
    }
    readonly Dictionary<string,Log> cache=[];
    public object Load(string account)
    {
        var home=Environment.GetEnvironmentVariable("CODEX_HOME")??Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),".codex");
        var since=DateTime.UtcNow.AddDays(-35);
        List<long[]> points=[];
        List<object[]> turns=[];
        bool partial=false;
        try{
            var root=Path.Combine(home,"sessions");
            if(Directory.Exists(root))
            foreach(var file in new DirectoryInfo(root).EnumerateFiles("*.jsonl",new EnumerationOptions {RecurseSubdirectories=true,AttributesToSkip=FileAttributes.ReparsePoint,IgnoreInaccessible=true})){
                if(file.LastWriteTimeUtc<since)continue;
                try{
                    if(!cache.TryGetValue(file.FullName,out var log)||log.Offset>file.Length)cache[file.FullName]=log=new();
                    if(log.Offset!=file.Length)Scan(file,log,account);
                    if(log.Account!=account)continue;
                    points.AddRange(log.Points.Where(p=>p[0]>Store.Now-35*86400));
                    turns.AddRange(log.Turns.Where(t=>(long)t[0]>Store.Now-35*86400));
                }catch(Exception e) when(e is IOException or UnauthorizedAccessException){partial=true;}
            }
        }catch{partial=true;}
        return new {points,turns,partial};
    }
    static void Scan(FileInfo file,Log log,string account)
    {
        using var stream=new FileStream(file.FullName,FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete);
        stream.Position=log.Offset;
        var buffer=new byte[131072];
        var line=new byte[262144];
        int size=0,n;
        while((n=stream.Read(buffer))>0){
            int pos=0;
            while(pos<n){
                int end=Array.IndexOf(buffer,(byte)10,pos,n-pos);
                int length=(end<0?n:end)-pos;
                if(size+length<=line.Length)Array.Copy(buffer,pos,line,size,length);
                size+=length;
                if(end<0)break;
                if(size<=line.Length){
                    try{Parse(line.AsSpan(0,size),log);}
                    catch(Exception e) when(e is System.Text.Json.JsonException or InvalidOperationException or FormatException or OverflowException){}
                }
                log.Offset+=size+1;
                if(log.Account!=account)return;
                size=0;
                pos=end+1;
            }
        }
    }
    static void Parse(ReadOnlySpan<byte> line,Log log)
    {
        var head=line[..Math.Min(line.Length,220)];
        if(head.IndexOf("\"type\":\"session_meta\""u8)<0 && head.IndexOf("\"type\":\"turn_context\""u8)<0 &&
           head.IndexOf("\"type\":\"token_count\""u8)<0 && head.IndexOf("\"type\":\"task_started\""u8)<0 &&
           head.IndexOf("\"type\":\"task_complete\""u8)<0 && head.IndexOf("\"type\":\"turn_aborted\""u8)<0)return;
        var row=JsonNode.Parse(line)!;
        var p=row["payload"]!;
        var at=DateTimeOffset.Parse(row["timestamp"]!.ToString()).ToUnixTimeSeconds();
        switch(row["type"]?.ToString()){
            case "session_meta":log.Account=p["creator_account_id"]?.ToString();return;
            case "turn_context":log.Model=p["model"]?.ToString()??"";log.Effort=p["effort"]?.ToString()??"";return;
            case "event_msg":break;
            default:return;
        }
        switch(p["type"]?.ToString()){
            case "task_started":
                log.Start=at;log.Model="";log.Tokens=0;
                log.First=log.LastAt>=at-120 && log.LastAt<=at ? log.Last:null;
                return;
            case "token_count":
                if(p["info"]?["total_token_usage"]?["total_tokens"] is JsonNode total){
                    long current=(long)total;
                    if(current>log.LastTokens)log.Tokens+=current-log.LastTokens;
                    log.LastTokens=current;
                }
                var r=p["rate_limits"];
                var a=r?["primary"];var b=r?["secondary"];
                if(r?["limit_id"]?.ToString()!="codex" || (int?)a?["window_minutes"]!=300 || (int?)b?["window_minutes"]!=10080 ||
                   a?["resets_at"]==null || b?["resets_at"]==null || a["used_percent"]==null || b["used_percent"]==null)return;
                long[] point=[at,(long)a["resets_at"]!,(long)b["resets_at"]!,(long)(double)a["used_percent"]!,(long)(double)b["used_percent"]!];
                log.Points.Add(point);
                log.LastAt=at;log.First??=point;log.Last=point;
                return;
            case "turn_aborted":log.Start=0;return;
            case "task_complete":
                if(log.Start>0 && log.Model.StartsWith("gpt-") && log.Tokens>0){
                    var x=log.First;var y=log.Last;
                    long delta=-1;
                    if(x!=null&&y!=null&&y[0]>=log.Start&&Math.Abs(x[1]-y[1])<120&&Math.Abs(x[2]-y[2])<120&&y[3]>=x[3]&&y[4]>=x[4])
                        delta=y[3]-x[3];
                    log.Turns.Add([log.Start,at,log.Model,log.Effort,delta,log.Tokens]);
                }
                log.Start=0;
                return;
        }
    }
}
