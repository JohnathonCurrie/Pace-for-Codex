using System.Text.Json;
using System.Text.Json.Nodes;
using Pace;

if(args.Contains("app-server")){
    while(Console.ReadLine() is { } line){
        var msg=JsonNode.Parse(line)!;
        if(msg["id"]==null)continue;
        var arg=msg["params"]!;
        var mode=Environment.GetEnvironmentVariable("TEST_MODE");
        var at=DateTimeOffset.UtcNow.ToUnixTimeSeconds();
        string account=mode=="other"?"other":"test";
        object result=new {};
        switch(msg["method"]!.ToString()){
            case "account/rateLimits/read":
                bool detail=!(bool)arg["excludeResetCreditDetails"]!;
                if(detail)File.AppendAllText("details","d");
                int used=File.Exists("redeemed")?0:mode=="high"?89:90;
                object?[]? credits=detail?[new {id="fake",title="Synthetic credit",resetType="codexRateLimits",
                    status="available",expiresAt=at+3600,grantedAt=at-500}]:null;
                result=new {accountId=account,ordinaryUsageAllowed=true,
                    rateLimits=new {primary=new {windowDurationMins=300,usedPercent=used,resetsAt=at+(mode=="stale"?-1:600)},
                    secondary=new {windowDurationMins=10080,usedPercent=90,resetsAt=at+10000}},
                    rateLimitResetCredits=new {availableCount=used==0?0:1,credits}};
                break;
            case "account/rateLimitResetCredit/consume":
                File.AppendAllText("attempts",arg["idempotencyKey"]!.ToString()+"\n");
                if(mode=="lost")return;
                if(arg["creditId"]?.ToString()!="fake")throw new Exception();
                File.WriteAllText("redeemed","yes");
                result=new {outcome="reset"};
                break;
        }
        Console.WriteLine(JsonSerializer.Serialize(new {id=(int)msg["id"]!,result}));
    }
    return;
}
Environment.SetEnvironmentVariable("PACE_CODEX_EXE",Environment.ProcessPath);
Environment.SetEnvironmentVariable("CODEX_HOME",Store.Root);
var service=new MonitorService();
static void Check(bool value,string label){
    if(!value)throw new Exception(label);
    Console.WriteLine("PASS "+label);
}
string file(string name)=>Path.Combine(Store.Root,name);
var key=Store.Key("test");
async Task<JsonNode> Fetch(string mode,string? id=null){
    Environment.SetEnvironmentVariable("TEST_MODE",mode);
    return JsonSerializer.SerializeToNode(await service.Fetch(id,key))!;
}
await Fetch("high");
var data=await Fetch("high","fake");
Check(File.ReadAllText(file("details"))=="d","one detailed read across repeated polls");
Check(data["outcome"]!.ToString()=="ineligible","one window too high");
Check((await Fetch("stale","fake"))["outcome"]!.ToString()=="ineligible","timer expired");
Check((await Fetch("other","fake"))["outcome"]!.ToString()=="ineligible","account changed");
await Fetch("high");
service.Arm(key,"fake",10);
await Fetch("high");
Check(!File.Exists(file("attempts")),"auto-use waits for both windows");
try{await Fetch("lost");throw new Exception("Missing failure");}catch(EndOfStreamException){}
await Fetch("normal");
Check(File.ReadAllLines(file("attempts")).Length==1,"no automatic retry after ambiguous response");
data=await Fetch("normal","fake");
var keys=File.ReadAllLines(file("attempts"));
Check(keys.Length==2&&keys[0]==keys[1],"manual retry reuses idempotency key");
Check((int)data["count"]! == 0 && (int)data["five"]!["usedPercent"]! == 0,"re-read after successful reset");
File.Delete(file("redeemed"));
var state=Store.Read(key+".json");
state["checked"]=0;
Store.Save(key+".json",state.ToJsonString());
await Fetch("high");
service.Arm(key,"fake",10);
data=await Fetch("normal");
Check((bool)data["auto"]! && data["outcome"]!.ToString()=="reset" && data["armed"]==null,"armed reset fires only once at threshold");
Console.WriteLine("Synthetic server checks complete.");
namespace Pace {static class Updates {public const string Version="0.0.0";}}
