using System.Diagnostics;
using System.Text.Json.Nodes;
using System.Security.Cryptography;
using System.Text;

namespace Pace;

static class Store
{
#if PACE_TEST
    public static readonly string Root = Directory.CreateTempSubdirectory("Pace-Tests-").FullName;
#else
    public static readonly string Root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Pace");
#endif
    public static long Now => DateTimeOffset.UtcNow.ToUnixTimeSeconds();
    public static string Key(string id) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(id)))[..24];
    public static void Save(string name,string content)
    {
        var file = Path.Combine(Root,name);
        File.WriteAllText(file+".tmp",content);
        File.Move(file+".tmp",file,true);
    }
    public static JsonObject Read(string name)
    {
        var file=Path.Combine(Root,name);
        return File.Exists(file) ? JsonNode.Parse(File.ReadAllText(file))!.AsObject() : new();
    }
}

sealed class Codex : IDisposable
{
    Process? process;
    int sequence;
    static string? desktop;
    static string Locate()
    {
        if (desktop != null && File.Exists(desktop)) return desktop;
        var configured = Environment.GetEnvironmentVariable("PACE_CODEX_EXE");
        if (Path.IsPathFullyQualified(configured ?? "") && File.Exists(configured)) return configured;
        var ps = Path.Combine(Environment.SystemDirectory,@"WindowsPowerShell\v1.0\powershell.exe");
        var info = new ProcessStartInfo(ps) {UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true};
        info.ArgumentList.Add("-NoProfile");
        info.ArgumentList.Add("-Command");
        info.ArgumentList.Add("(Get-AppxPackage OpenAI.Codex | Select-Object -First 1).InstallLocation");
        using var find = Process.Start(info)!;
        if(find.WaitForExit(8000)){
            var dir=find.StandardOutput.ReadToEnd().Trim();
            if (Path.IsPathFullyQualified(dir)) {
                desktop=Path.Combine(dir,@"app\resources\codex.exe");
                if(File.Exists(desktop)) return desktop;
            }
        } else find.Kill();
        foreach (var dir in (Environment.GetEnvironmentVariable("PATH")??"").Split(';'))
            if (Path.IsPathFullyQualified(dir) && File.Exists(Path.Combine(dir,"codex.exe"))) return Path.Combine(dir,"codex.exe");
        throw new FileNotFoundException();
    }

    public async Task<JsonNode> Call(string method, object args)
    {
        using var timeout=new CancellationTokenSource(TimeSpan.FromSeconds(25));
        var ct=timeout.Token;
        if(process==null){
            var info=new ProcessStartInfo(await Task.Run(Locate),"app-server") {
                WorkingDirectory=Store.Root, UseShellExecute=false,CreateNoWindow=true,
                RedirectStandardInput=true,RedirectStandardOutput=true,RedirectStandardError=true,
                StandardOutputEncoding=Encoding.UTF8, StandardInputEncoding=new UTF8Encoding(false)
            };
            process=Process.Start(info)!;
            process.BeginErrorReadLine();
            await Call("initialize",new {clientInfo=new {name="pace",title="Pace",version=Updates.Version},capabilities=new {experimentalApi=true}});
            await process.StandardInput.WriteLineAsync("""{"method":"initialized"}""");
        }
        var id=++sequence;
        await process.StandardInput.WriteLineAsync(System.Text.Json.JsonSerializer.Serialize(new {id,method,@params=args}));
        while(await process.StandardOutput.ReadLineAsync(ct) is { } line){
            var reply=JsonNode.Parse(line)!;
            if(reply["id"]?.ToString()!=id.ToString())continue;
            return reply["result"]??throw new InvalidOperationException("Unavailable Codex response");
        }
        throw new EndOfStreamException();
    }
    public void Dispose()
    {
        if(process is null) return;
        try {process.StandardInput.Close(); if(!process.HasExited)process.Kill(true);}catch(InvalidOperationException){}
        process.Dispose();
    }
}

sealed class MonitorService
{
    readonly History history=new();
    string? activeKey;
    public void Arm(string key,string id,int limit)
    {
        if(key!=activeKey)return;
        var cache=Store.Read(key+".json");
        if(id!="" && cache["items"]?.AsArray().Any(c=>c?["id"]?.ToString()==id &&
            c["resetType"]?.ToString()=="codexRateLimits" && (long?)c["expiresAt"]>Store.Now)!=true)return;
        cache["armed"]=id;
        cache["threshold"]=limit;
        Store.Save(key+".json",cache.ToJsonString());
    }
    public async Task<object> Fetch(string? redeem=null,string? expected=null, int threshold=10, bool preview=false)
    {
        using var server=new Codex();
        async Task<JsonNode> Read(bool detail=false)=>await server.Call("account/rateLimits/read",new {excludeResetCreditDetails=!detail});
        var data=await Read();
        long synced=Store.Now;
        string account=data["accountId"]?.ToString()??throw new InvalidOperationException();
        if(string.IsNullOrWhiteSpace(account))throw new InvalidOperationException();
        string key=Store.Key(account), file=key+".json";
        var cache=Store.Read(file);
        activeKey=key;
        if(Store.Now - ((long?)cache["checked"]??0)>=86400){
            // Reserve the daily lookup before sending it, even if the network drops.
            cache["checked"]=Store.Now;
            cache["detailOk"]=false;
            Store.Save(file,cache.ToJsonString());
            try{
                var detail=await Read(true);
                if(detail["accountId"]?.ToString()!=account)throw new InvalidOperationException();
                data=detail;
                synced=Store.Now;
                cache["items"]=detail["rateLimitResetCredits"]?["credits"]?.DeepClone();
                cache["detailOk"]=cache["items"]!=null;
            }catch{ /* Show only confirmed usage. */ }
        }
        JsonNode Bucket()=>data["rateLimitsByLimitId"]?["codex"]??data["rateLimits"]!;
        JsonNode? Window(int mins)=>new[]{Bucket()["primary"], Bucket()["secondary"]}.FirstOrDefault(x=>(int?)x?["windowDurationMins"]==mins);
        int? Count()=>(int?)data["rateLimitResetCredits"]?["availableCount"];
        var items=cache["items"] as JsonArray??new();
        bool Valid(JsonNode? x)=>x?["status"]?.ToString()=="available" && ((long?)x["expiresAt"]??long.MaxValue)>Store.Now;
        bool Low(JsonNode? w)=>w!=null && (long?)w["resetsAt"]>Store.Now && (int?)w["usedPercent"]>=100-Math.Clamp(threshold,0,25);
        string? outcome=null;
        string? armed=cache["armed"]?.ToString();
        bool auto=false;
        if(redeem==null && !preview && !string.IsNullOrEmpty(armed)){
            var selected=items.FirstOrDefault(x=>Valid(x)&&x!["id"]?.ToString()==armed);
            if(Count()==0 || selected==null && (bool?)cache["detailOk"]==true)cache.Remove("armed");
            else if(selected!=null && (long?)selected["expiresAt"]>Store.Now && Count()>0 && (bool?)cache["detailOk"]==true){
                threshold=(int?)cache["threshold"]??0;
                if(Low(Window(300)) && Low(Window(10080))){
                    auto=true;
                    expected=key;
                    redeem=armed;
                    // A failed or uncertain attempt must never start another unattended redemption.
                    cache.Remove("armed");
                    Store.Save(file,cache.ToJsonString());
                }
            }
        }
        if(redeem!=null){
            var item=items.FirstOrDefault(x=>Valid(x)&&x!["id"]?.ToString()==redeem);
            if(expected!=key || Count() is not >0 || item?["resetType"]?.ToString()!="codexRateLimits" ||
               !Low(Window(300)) || !Low(Window(10080)) || cache["detailOk"]?.GetValue<bool>()!=true)
                outcome="ineligible";
            else {
                string token="request-"+Store.Key(redeem);
                cache.Remove("armed");
                cache[token]??=Guid.NewGuid().ToString();
                Store.Save(file,cache.ToJsonString());
                var result=await server.Call("account/rateLimitResetCredit/consume",new {creditId=redeem,idempotencyKey=cache[token]!.ToString()});
                outcome=result["outcome"]?.ToString();
                if(outcome is "reset" or "alreadyRedeemed")items.Remove(item);
                if(outcome is "nothingToReset" or "noCredit")cache.Remove(token);
                Store.Save(file,cache.ToJsonString());
                data=await Read();
                synced=Store.Now;
                if(data["accountId"]?.ToString()!=account)throw new InvalidOperationException();
            }
        }
        var five=Window(300);
        var week=Window(10080);
        var points=cache["points"] as JsonArray??new();
        if(cache["points"]==null)cache["points"]=points;
        var now=synced;
        if(week?["resetsAt"]!=null && week["usedPercent"]!=null){
            var point=new JsonArray(now,(long?)five?["resetsAt"]??0,(long)week["resetsAt"]!, (int?)five?["usedPercent"]??-1,(int)week["usedPercent"]!);
            if(points.Count==0 || (long)points[^1]![0]!<now-1800 || !Enumerable.Range(1,4).All(i=>JsonNode.DeepEquals(point[i],points[^1]![i])))points.Add(point);
        }
        while(points.Count>8192||points.Count>0&&(long)points[0]![0]!<now-35*86400)points.RemoveAt(0);
        Store.Save(file,cache.ToJsonString());
        var catalog=(cache["catalog"] as JsonArray)?.Select(x=>x!.ToString()).ToHashSet()??[];
        if(now-((long?)cache["catalogChecked"]??0)>=86400){
            cache["catalogChecked"]=now;
            try{
                var options=new HashSet<string>();
                string? cursor=null;
                var cursors=new HashSet<string>();
                do{
                    var page=await server.Call("model/list",new {cursor,limit=100,includeHidden=false});
                    foreach(var item in page["data"]!.AsArray()){
                        string? slug=item?["model"]?.ToString();
                        if(string.IsNullOrEmpty(slug)||slug.Contains('|')||(bool?)item?["hidden"]==true)continue;
                        foreach(var choice in item!["supportedReasoningEfforts"]?.AsArray()??new JsonArray()){
                            var effort=choice?["reasoningEffort"]?.ToString();
                            if(!string.IsNullOrEmpty(effort))options.Add(slug+"|"+effort);
                        }
                    }
                    cursor=page["nextCursor"]?.ToString();
                }while(!string.IsNullOrEmpty(cursor)&&cursors.Add(cursor)&&cursors.Count<20&&options.Count<1000);
                if(options.Count>0&&string.IsNullOrEmpty(cursor)){
                    catalog=options;
                    cache["catalog"]=System.Text.Json.JsonSerializer.SerializeToNode(options);
                    cache["catalogAt"]=now;
                }
            }catch{ /* Keep the last complete list when the server is unavailable. */ }
            Store.Save(file,cache.ToJsonString());
        }
        var logs=await Task.Run(()=>history.Load(account,catalog));
        var payload=new {key,now,catalog,catalogAt=cache["catalogAt"],five,week,plan=Bucket()["planType"],allowed=data["ordinaryUsageAllowed"],outcome,
            count=Count(), checkedAt=cache["checked"], detailOk=cache["detailOk"],auto,armed=cache["armed"],armedAt=cache["threshold"],
            items=Count()>0 && cache["detailOk"]?.GetValue<bool>()==true ? items.Where(Valid).OrderBy(x=>(long?)x!["expiresAt"]??long.MaxValue).Take(Count()!.Value).ToArray():[],
            points,logs};
        return payload;
    }
}
