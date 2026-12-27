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
            case "model/list":
                File.AppendAllText("model-reads","m");
                result=new {data=new[]{new {model="gpt-test",hidden=false,supportedReasoningEfforts=new[]{new {reasoningEffort="medium"}}}}};
                break;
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
Check(data["catalog"]![0]!.ToString()=="gpt-test|medium"&&File.ReadAllText(file("model-reads"))=="m","daily account model catalog");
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
Check(Learning.Classify(" # My request:\n[Planning] Debug this flow")==("Plan",true),"label overrides keywords");
Check(Learning.Classify("[task-question] How was this built?")==("TaskQuestion",true),"current task question");
Check(Learning.Classify("Help me plan a brand new app")==("PlanApp",false),"new app planning");
Check(Learning.Classify("Build and publish the pending update")==("Release",false),"release existing changes");
Check(Learning.Classify("[add] Add a new tab and publish")==("Add",true),"addition with publication stays an addition");
Check(Learning.Classify("[Question] How do global instructions work?")==("Question",true),"question label");
Check(Learning.RequestLength("# My request:\n[Question]  Hello?  ")==6,"length ignores request wrapper and labels");
Check(Learning.Classify("[addition] Fix a bug")==("Add",true),"addition label");
Check(Learning.Classify("Please scan it again")==("Recheck",false),"inferred repeated scan");
Check(Learning.Classify("Better show my next step with plan, build, debug and review options")==("Change",false),"opening intent beats a quoted task");
var session=Directory.CreateDirectory(file("sessions")).FullName;
var log=Path.Combine(session,"local.jsonl");
long clock=Store.Now-600;
void Write(string type,object payload){
    File.AppendAllText(log,JsonSerializer.Serialize(new {timestamp=DateTimeOffset.FromUnixTimeSeconds(clock++),type,payload})+"\n");
}
Write("session_meta",new {creator_account_id="test"});
int steps=0;
void Prompt(string message,bool abort=false){
    Write("event_msg",new {type="task_started"});
    Write("turn_context",new {model="gpt-test",effort="medium"});
    Write("response_item",new {role="user",type="message",content=new object[]{new {type="input_text",text=message},new {type="input_image",image_url=steps==0?new string('x',300000):""}}});
    for(int j=0;j<2;j++){
        steps++;
        Write("event_msg",new {type="token_count",info=new {total_token_usage=new {total_tokens=100*steps,input_tokens=80*steps,cached_input_tokens=50*steps}},
            rate_limits=new {limit_id="codex",primary=new {window_minutes=300,resets_at=1234567890,used_percent=steps},
                secondary=new {window_minutes=10080,resets_at=1234567899,used_percent=1}}});
    }
    Write("event_msg",new {type=abort?"turn_aborted":"task_complete"});
}
Prompt("[build] PRIVATE_SENTINEL");
Prompt("[Feedback] The earlier fix worked well, thank you!");
Prompt("[failed] please try again");
Prompt("please scan it again");
Prompt("[change] change the color");
Prompt("[debug] stopped",true);
var helper=Path.Combine(session,"assistant.jsonl");
File.WriteAllText(helper,File.ReadAllText(log).Replace("\"creator_account_id\":\"test\"","\"creator_account_id\":\"test\",\"source\":{\"subagent\":{}}"));
// Simulate the prior version classifying a feedback-only prompt as general work.
Learning.Update("test",[[clock-1,clock,"gpt-test","medium",1L,100L,"Other",0,0,"done",80L,50L,false,0]],Store.Now,[],false);
var history=new History();
JsonNode Inspect()=>JsonSerializer.SerializeToNode(history.Load("test",["gpt-test|medium"]))!;
var scan=Inspect();
Check(scan["turns"]!.AsArray().Count==6&&scan["turns"]![0]![6]!.ToString()=="Build","task metadata, interruption and background exclusion");
Check((int)scan["turns"]![0]![7]! == 1&&(int)scan["turns"]![0]![8]! == 1&&(int)scan["turns"]![0]![13]! == 1,"fix, failure and recheck linked to original answer");
Check((long)scan["turns"]![0]![11]! == 100&&scan["turns"]![5]![9]!.ToString()=="stopped","cached inputs and interruption separated");
Check(!scan["learning"]!["recent"]!.AsArray().Any(row=>row![1]!.ToString()=="Other"),"reclassified feedback removes its old bucket");
var feedback=scan["learning"]!["recent"]!.AsArray().Single(row=>row![1]!.ToString()=="Feedback")![2]!;
Check((int)feedback[0]! == 1 && (int)feedback[4]! == 1 && (int)feedback[9]! == 1,"feedback has its own measured prompt");
Check((int)feedback[1]! == 0 && (int)feedback[2]! == 0 && (int)feedback[10]! == 0,"feedback leaves subsequent corrections linked to the original work");
Check(JsonNode.DeepEquals(scan["learning"],Inspect()["learning"]),"rescans never double-count learning");
Check(!scan.ToJsonString().Contains("PRIVATE_SENTINEL")&&!Inspect().ToJsonString().Contains("PRIVATE_SENTINEL"),"prompt text does not reach the dashboard");
var archive=file(Path.Combine("Learning",key,"summary.json.gz"));
using(var zip=new System.IO.Compression.GZipStream(File.OpenRead(archive),System.IO.Compression.CompressionMode.Decompress))
using(var reader=new StreamReader(zip))Check(!reader.ReadToEnd().Contains("PRIVATE_SENTINEL"),"no prompt text in compressed history");
var aged=JsonSerializer.SerializeToNode(Learning.Update("test",[],Store.Now+40*86400,[],false))!;
Check(aged["recent"]!.AsArray().Count==0&&aged["older"]!.AsArray().Count==6,"old days compact to annual totals");
Check(JsonNode.DeepEquals(aged,JsonSerializer.SerializeToNode(Learning.Update("test",[],Store.Now+41*86400,[],false))),"annual compaction is idempotent");
var heavy=Enumerable.Range(0,Learning.MaxBuckets+100).Select(i=>new object[]{Store.Now-1,Store.Now,"test-"+i,"high",1L,25L,"Plan",0,0,"done",10L,5L,false,0}).ToList();
var limited=JsonSerializer.SerializeToNode(Learning.Update("stress",heavy,Store.Now,["test-4195|high"],false))!;
Check(limited["recent"]!.AsArray().Count<=Learning.MaxBuckets&&(long)limited["bytes"]!<=Learning.MaxBytes&&limited.ToJsonString().Contains("test-4195|high"),"bounded archive favors available models");
Check(JsonSerializer.SerializeToNode(history.Load("other",[]))!["turns"]!.AsArray().Count==0,"local history isolated by account");
{
    var dot=new DotStatus();
    var start=new DateTimeOffset(2026,12,27,13,0,0,TimeSpan.FromHours(-4));
    string[] Rows()=>File.ReadAllLines(file("status.txt"));
    dot.Write(start.AddMinutes(-5),null,null,"",false);
    Check(Rows().Single().StartsWith("LIVE | STALE | No successful sync"),"Dot offline startup");
    for(int hour=0;hour<=6;hour++){
        var at=start.AddHours(hour);
        if(hour==0)Check(dot.Due(at)&&!dot.Due(at.AddSeconds(1))&&dot.Due(at.AddSeconds(10)),"Dot retry after missed delivery");
        dot.Write(at,key,at.AddMinutes(-1).ToUnixTimeSeconds(),"Weekly "+hour+"% left.\nFive-hour 50% left.",true);
        if(hour==0)Check(!dot.Due(at.AddMinutes(4))&&dot.Due(at.AddMinutes(5)),"Dot local five-minute clock");
    }
    var saved=Rows();
    Check(saved.Length==7&&saved[0].StartsWith("LIVE | Pace reading at 2026-12-27T22:59:00Z.")&&
        saved[1].StartsWith("HOURLY | 2026-12-27 19:00 -04:00")&&saved[6].Contains("14:00 -04:00"),"Dot 7 PM replaces 1 PM with original sync timestamp");
    dot=new DotStatus();
    dot.Write(start.AddHours(6).AddSeconds(30),key,start.AddHours(6).ToUnixTimeSeconds(),"New live",true);
    Check(Rows().Skip(1).SequenceEqual(saved.Skip(1))&&Rows()[0].Contains("New live"),"Dot restart preserves history and avoids duplicates");
    dot.Write(start.AddHours(6.5),null,null,"",false);
    Check(Rows()[0].StartsWith("LIVE | STALE | Pace reading at 2026-12-27T23:00:00Z.")&&Rows().Skip(1).SequenceEqual(saved.Skip(1)),"Dot offline retains timestamp and history");
    dot.Write(start.AddHours(10.5),"other",start.ToUnixTimeSeconds(),"Last",true);
    Check(Rows().Single().StartsWith("LIVE | STALE")&&!File.Exists(file("status.txt.tmp")),"Dot account change, stale guard and atomic replacement");
    var fall=new DateTimeOffset(2026,11,1,1,0,0,TimeSpan.FromHours(-3));
    foreach(var repeatedHour in new[]{fall,fall.AddHours(1).ToOffset(TimeSpan.FromHours(-4))})
        dot.Write(repeatedHour,key,repeatedHour.ToUnixTimeSeconds(),"Reading",true);
    Check(Rows().Length==3&&Rows()[1].Contains("01:00 -04:00")&&Rows()[2].Contains("01:00 -03:00"),"Dot repeated local hours have different offsets");
}
Console.WriteLine("Synthetic server checks complete.");
namespace Pace {static class Updates {public const string Version="0.0.0";}}
