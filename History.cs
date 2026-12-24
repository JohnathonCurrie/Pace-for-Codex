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
        public string Model="", Effort="", Task="Other";
        public bool Tagged,Failed,Helper,Work;
        public int RequestLength;
        public object[]? Origin;
        public long Input,Cached,LastInput,LastCached;
        public long Start, Tokens, LastTokens, LastAt;
        public long[]? First, Last;
    }
    readonly Dictionary<string,Log> cache=[];
    public object Load(string account,HashSet<string> catalog)
    {
        var home=Environment.GetEnvironmentVariable("CODEX_HOME")??Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),".codex");
        var since=DateTime.UtcNow.Date.AddDays(-34);
        var visited=new HashSet<string>();
        long latest=0;
        object? context=null;
        List<long[]> points=[];
        List<object[]> turns=[];
        bool partial=false;
        try{
            var root=Path.Combine(home,"sessions");
            if(Directory.Exists(root))
            foreach(var file in new DirectoryInfo(root).EnumerateFiles("*.jsonl",new EnumerationOptions {RecurseSubdirectories=true,AttributesToSkip=FileAttributes.ReparsePoint,IgnoreInaccessible=true})){
                if(file.LastWriteTimeUtc<since)continue;
                try{
                    visited.Add(file.FullName);
                    if(!cache.TryGetValue(file.FullName,out var log)||log.Offset>file.Length||log.Account!=account)cache[file.FullName]=log=new();
                    if(log.Offset!=file.Length)Scan(file,log,account);
                    if(log.Account!=account||log.Helper)continue;
                    long cutoff=Store.Now/86400*86400-34*86400;
                    log.Points.RemoveAll(p=>p[0]<cutoff);
                    log.Turns.RemoveAll(t=>(long)t[0]<cutoff);
                    if(log.Points.Count>8192)log.Points.RemoveRange(0,log.Points.Count-8192);
                    if(log.Turns.Count>8192)log.Turns.RemoveRange(0,log.Turns.Count-8192);
                    points.AddRange(log.Points);
                    turns.AddRange(log.Turns);
                    var last=log.Turns.LastOrDefault();
                    long start=log.Start>0?log.Start:(long)(last?[0]??0L);
                    if(start>latest){
                        latest=start;
                        context=log.Start>0?new {task=log.Task,tagged=log.Tagged,name=log.Model+"|"+log.Effort,at=start,work=log.Work,length=log.RequestLength}
                            :new {task=(string)last![6],tagged=(bool)last[12],name=last[2]+"|"+last[3],at=start,work=log.Work,length=(int)last[14]};
                    }
                }catch(Exception e) when(e is IOException or UnauthorizedAccessException){partial=true;}
            }
        }catch{partial=true;}
        foreach(var path in cache.Keys.Where(k=>!visited.Contains(k)).ToList())cache.Remove(path);
        turns.Sort((a,b)=>((long)a[0]).CompareTo((long)b[0]));
        // Do not assign shared changes to either concurrent prompt.
        long latestEnd=0;
        for(int i=0;i<turns.Count;i++){
            var row=turns[i];
            long end=(long)row[1];
            if((long)row[0]<latestEnd||i+1<turns.Count&&(long)turns[i+1][0]<end)row[4]=-1L;
            latestEnd=Math.Max(latestEnd,end);
        }
        object? learning=null;
        try{learning=Learning.Update(account,turns,Store.Now,catalog,partial);}
        catch(Exception e) when(e is IOException or InvalidDataException or UnauthorizedAccessException or System.Text.Json.JsonException){partial=true;}
        return new {points=points.OrderBy(p=>p[0]).TakeLast(8192),turns=turns.TakeLast(8192),partial,learning,context};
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
                if(size<line.Length)Array.Copy(buffer,pos,line,size,Math.Min(length,line.Length-size));
                size+=length;
                if(end<0)break;
                try{
                    if(size<=line.Length)Parse(line.AsSpan(0,size),log);
                    else ReadCaption(line,log);
                }
                catch(Exception e) when(e is System.Text.Json.JsonException or InvalidOperationException or FormatException or OverflowException){}
                log.Offset+=size+1;
                if(log.Account!=account||log.Helper){log.Offset=stream.Length;return;}
                size=0;
                pos=end+1;
            }
        }
    }
    static void Identify(Log log,string text){
        if(log.Start==0)return;
        log.RequestLength=Math.Max(log.RequestLength,Learning.RequestLength(text));
        if(log.Tagged)return;
        var (task,tagged)=Learning.Classify(text);
        if(task!="Other"&&(log.Task=="Other"||tagged)){log.Task=task;log.Tagged=tagged;
            log.Failed=task=="Fix"&&System.Text.RegularExpressions.Regex.IsMatch(text,@"(?i)(^|# My request:\s*)\s*\[failed\]|\b(that|the build|the test|the fix|the result) failed\b");}
    }

    // A screenshot can make a single line several megabytes. Read only
    // complete text fields in the bounded prefix, skipping image data.
    static void ReadCaption(ReadOnlySpan<byte> prefix,Log log)
    {
        if(log.Start==0||prefix[..220].IndexOf("\"role\":\"user\""u8)<0)return;
        var reader=new System.Text.Json.Utf8JsonReader(prefix,false,default);
        while(reader.Read()){
            if(reader.TokenType==System.Text.Json.JsonTokenType.PropertyName&&reader.ValueTextEquals("text"u8)
                &&reader.Read()&&reader.TokenType==System.Text.Json.JsonTokenType.String)
                Identify(log,reader.GetString()??"");
        }
    }

    static void Parse(ReadOnlySpan<byte> line,Log log)
    {
        var head=line[..Math.Min(line.Length,220)];
        if(head.IndexOf("\"type\":\"session_meta\""u8)<0 && head.IndexOf("\"type\":\"turn_context\""u8)<0 &&
           head.IndexOf("\"type\":\"token_count\""u8)<0 && head.IndexOf("\"type\":\"task_started\""u8)<0 &&
           head.IndexOf("\"type\":\"user_message\""u8)<0 && head.IndexOf("\"role\":\"user\""u8)<0 &&
           head.IndexOf("\"type\":\"task_complete\""u8)<0 && head.IndexOf("\"type\":\"turn_aborted\""u8)<0)return;
        var row=JsonNode.Parse(line)!;
        var p=row["payload"]!;
        var at=DateTimeOffset.Parse(row["timestamp"]!.ToString()).ToUnixTimeSeconds();
        switch(row["type"]?.ToString()){
            case "session_meta":
                log.Account=p["creator_account_id"]?.ToString();
                log.Helper=p["source"] is JsonObject src&&src.ContainsKey("subagent");
                log.Work=p["originator"]?.ToString()=="codex_work_desktop";
                return;
            case "turn_context":log.Model=p["model"]?.ToString()??"";log.Effort=p["effort"]?.ToString()??"";return;
            case "response_item":
                if(log.Start>0&&p["role"]?.ToString()=="user"&&p["content"] is JsonArray content)
                    foreach(var c in content)if(c?["type"]?.ToString()=="input_text")Identify(log,c["text"]?.ToString()??"");
                return;
            case "event_msg":break;
            default:return;
        }
        switch(p["type"]?.ToString()){
            case "user_message":Identify(log,p["message"]?.ToString()??"");return;
            case "task_started":
                log.Start=at;log.Model=log.Effort="";log.Tokens=log.Input=log.Cached=0;
                log.Task="Other";log.Tagged=log.Failed=false;log.RequestLength=0;
                log.First=log.LastAt>=at-120 && log.LastAt<=at ? log.Last:null;
                return;
            case "token_count":
                if(p["info"]?["total_token_usage"]?["total_tokens"] is JsonNode total){
                    long current=(long)total;
                    if(current>log.LastTokens)log.Tokens+=current-log.LastTokens;
                    log.LastTokens=current;
                    var usage=p["info"]!["total_token_usage"]!;
                    long input=(long?)usage["input_tokens"]??0, cached=(long?)usage["cached_input_tokens"]??0;
                    log.Input+=Math.Max(0,input-log.LastInput);log.LastInput=input;
                    log.Cached+=Math.Max(0,cached-log.LastCached);log.LastCached=cached;
                }
                var r=p["rate_limits"];
                var a=r?["primary"];var b=r?["secondary"];
                if(r?["limit_id"]?.ToString()!="codex" || (int?)a?["window_minutes"]!=300 || (int?)b?["window_minutes"]!=10080 ||
                   a?["resets_at"]==null || b?["resets_at"]==null || a["used_percent"]==null || b["used_percent"]==null)return;
                long[] point=[at,(long)a["resets_at"]!,(long)b["resets_at"]!,(long)(double)a["used_percent"]!,(long)(double)b["used_percent"]!];
                if(log.Last==null||at-log.Last[0]>1800||!log.Last.AsSpan(1).SequenceEqual(point.AsSpan(1)))log.Points.Add(point);
                log.LastAt=at;log.First??=point;log.Last=point;
                return;
            case "turn_aborted":
            case "task_complete":
                bool stopped=p["type"]!.ToString()=="turn_aborted";
                if(log.Start>0 && log.Model!="codex-auto-review" && log.Model.Length is >0 and <100 && log.Effort.Length<32 && (log.Tokens>0||stopped)){
                    var x=log.First;var y=log.Last;
                    long delta=-1;
                    if(x!=null&&y!=null&&y[0]>=log.Start&&Math.Abs(x[1]-y[1])<120&&Math.Abs(x[2]-y[2])<120&&y[3]>=x[3]&&y[4]>=x[4])
                        delta=y[3]-x[3];
                    object[] prompt=[log.Start,at,log.Model,log.Effort,stopped?-1L:delta,log.Tokens,log.Task,0,0,
                        stopped?"stopped":"done",log.Input,log.Cached,log.Tagged,0,log.RequestLength];
                    if(log.Task is "Fix" or "Recheck"){
                        if(log.Origin is { } origin && log.Start-(long)origin[1]<=7*86400){
                            int index=log.Task=="Fix"?7:8;
                            origin[index]=(int)origin[index]+1;
                            if(log.Failed)origin[13]=(int)origin[13]+1;
                        }
                    }else if(log.Task!="Feedback"){
                        // A later fix still refers to the work discussed before the feedback.
                        log.Origin=stopped?null:prompt;
                    }
                    log.Turns.Add(prompt);
                }
                log.Start=0;
                return;
        }
    }
}
