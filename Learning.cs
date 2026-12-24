using System.IO.Compression;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Pace;

static class Learning
{
    // A correction or a second inspection is a follow-up, not a quality score.
    static readonly Dictionary<string,string> Labels=new(StringComparer.OrdinalIgnoreCase){
        ["feedback"]="Feedback",["question"]="Question",["task-question"]="TaskQuestion",
        ["plan"]="Plan",["planning"]="Plan",["plan-app"]="PlanApp",
        ["research"]="Research",["build"]="Build",["release"]="Release",
        ["add"]="Add",["addition"]="Add",["change"]="Change",["revise"]="Change",
        ["debug"]="Debug",["review"]="Review",["fix"]="Fix",["failed"]="Fix",["recheck"]="Recheck",["rescan"]="Recheck"
    };
    static string RequestText(string text)
    {
        int start=text.LastIndexOf("# My request:",StringComparison.OrdinalIgnoreCase);
        text=(start<0?text:text[(start+13)..]).TrimStart();
        return text.StartsWith('<')||text.StartsWith("# AGENTS.md")||text.StartsWith("# Files mentioned")?"":text;
    }

    public static int RequestLength(string text)
    {
        text=RequestText(text);
        while(text.StartsWith('[')){
            int end=text.IndexOf(']');
            if(end is <1 or >19||!Labels.ContainsKey(text[1..end].Trim()))break;
            text=text[(end+1)..].TrimStart();
        }
        return text.TrimEnd().Length;
    }

    public static (string task,bool tagged) Classify(string text)
    {
        text=RequestText(text);
        if(text.Length==0)return ("Other",false);
        text=text[..Math.Min(text.Length,2000)].ToLowerInvariant();
        int end=text.IndexOf(']');
        if(text[0]=='['&&end is >1 and <20&&Labels.TryGetValue(text[1..end].Trim(),out var label))return(label,true);
        bool Has(string pattern)=>Regex.IsMatch(text,@"\b(?:"+pattern+@")\b",RegexOptions.CultureInvariant|RegexOptions.NonBacktracking);
        // Prefer a clear opening request over incidental examples later on.
        var full=text;
        text=text[..Math.Min(450,text.Length)];
        if(Has(@"(?:add|include|introduce) (?:a |an |the |some )?(?:new )?(?:feature|option|control|tab|setting|button)|i would like (?:it|you) to add"))return ("Add",false);
        if(Has(@"change how|better show|improve (?:how|the)|redesign|rework|revise|make it easier|tweak"))return ("Change",false);
        if(Has(@"that failed|the (?:build|test|fix|result) failed"))return ("Fix",false);
        if(Has(@"re-?(check|scan|verify|test)|(?:check|scan|verify|review|look over|test) (?:it |that |this )?again|another pass"))return ("Recheck",false);
        if(Has(@"still (?:broken|wrong|missing|fails|doesn['’]?t|not working)|you (?:missed|forgot|broke)|didn['’]?t (?:fix|work)|that['’]?s (?:wrong|not what)|try again|isn['’]?t fixed"))return ("Fix",false);
        if(Has(@"debug|fix|error|bug|broken|crash(?:es|ing)?|exception|fails?|doesn['’]?t work|not working"))return ("Debug",false);
        if(Has(@"(?:plan(?:ning)?|brainstorm|design) (?:a |an |the |my )?(?:brand.new |new )(?:app|application|project)|new (?:app|application|project) (?:idea|plan)"))
            return ("PlanApp",false);
        if(Has(@"plan(?:ning)?|brainstorm|discuss|design ideas|how should|before (?:we|you) (?:code|build)|don['’]?t build"))return ("Plan",false);
        if(Has(@"add|addition|new feature|include|implement a|introduce"))return ("Add",false);
        if(Has(@"(?:build and publish|publish|ship|release|package) (?:the |my |this |an? )?(?:pending |existing )?(?:update|release|changes|build)"))
            return ("Release",false);
        if(Has(@"change|adjust|revise|tweak|modify|rework|improve|replace|move|update|redesign"))return ("Change",false);
        if(Has(@"audit|review|check|test|verify|inspect|scan"))return ("Review",false);
        if(Has(@"(?:question about|explain) (?:the |my |this |our )?(?:current |existing |previous )?(?:task|build|change|implementation)"))
            return ("TaskQuestion",false);
        if(Has(@"research|search|look up|investigate|explain|compare|find out|how does|what is"))return ("Research",false);
        if(Has(@"build|create|implement|make (?:a|an)|develop|write a"))return ("Build",false);
        if(full.Length>text.Length)return Classify("More "+full[text.Length..]);
        return ("Other",false);
    }

    // One row per day/model/effort/task. Older days merge into yearly totals.
    // Replacing recent days on each scan makes restarts and rescans idempotent.
    internal sealed record Bucket(long Day,string Name,string Task,long[] Totals);
    public const int MaxBuckets=4096, MaxBytes=512*1024;
    static List<Bucket> Fold(IEnumerable<Bucket> rows)=>rows.GroupBy(x=>(x.Day,x.Name,x.Task))
        .Select(g=>new Bucket(g.Key.Day,g.Key.Name,g.Key.Task,Enumerable.Range(0,17).Select(i=>g.Sum(x=>x.Totals.ElementAtOrDefault(i))).ToArray())).ToList();
    public static object Update(string account,List<object[]> turns,long now,HashSet<string> current,bool partial)
    {
        string folder=Directory.CreateDirectory(Path.Combine(Store.Root,"Learning",Store.Key(account))).FullName;
        var path=Path.Combine(folder,"summary.json.gz");
        List<Bucket> saved=[];
        if(File.Exists(path)){
            using var file=File.OpenRead(path);
            using var zip=new GZipStream(file,CompressionMode.Decompress);
            saved=JsonSerializer.Deserialize<List<Bucket>>(zip)??[];
        }
        long cutoff=now/86400-34;
        long Period(long day)=>day>=cutoff?day:-DateTimeOffset.FromUnixTimeSeconds(day*86400).Year;
        var recent=turns.Where(t=>(long)t[0]/86400>=cutoff).Select(t=>{
            long cost=(long)t[4];
            bool done=(string)t[9]=="done",measured=done&&cost>=0;
            long[] totals=[done?1:0,(int)t[7],(int)t[8],done?0:1,measured?1:0,measured?cost:0,
                (long)t[5],(long)t[10],(long)t[11],(bool)t[12]?1:0,(int)t[13],0,0,0,0,0,0];
            if(measured&&t.Length>14&&(int)t[14]>0){
                int length=(int)t[14];
                int index=length<=300?11:length<=1500?13:15;
                totals[index]=1;
                totals[index+1]=cost;
            }
            return new Bucket((long)t[0]/86400,t[2]+"|"+t[3],(string)t[6],totals);
        });
        var fresh=Fold(recent);
        // Reclassifying an old [feedback] can empty its previous task bucket.
        // Replace the complete day/model group only when all of its prompts
        // are accounted for. Otherwise preserve buckets from missing logs.
        var keys=fresh.Select(x=>(x.Day,x.Name,x.Task)).ToHashSet();
        var groups=saved.Where(x=>x.Day>=cutoff).ToLookup(x=>(x.Day,x.Name));
        static long Count(IEnumerable<Bucket> group)=>group.Sum(x=>x.Totals[0]+x.Totals[3]);
        var reclassified=fresh.GroupBy(x=>(x.Day,x.Name))
            .Where(group=>group.Any(x=>x.Task=="Feedback")&&Count(group)>=Count(groups[group.Key]))
            .Select(group=>group.Key).ToHashSet();
        var retained=saved.Where(b=>!reclassified.Contains((b.Day,b.Name))&&!keys.Contains((b.Day,b.Name,b.Task)))
            .Select(b=>b.Day>0?b with{Day=Period(b.Day)}:b);
        var rows=Fold(retained.Concat(fresh)).OrderByDescending(x=>x.Day>0)
            .ThenByDescending(x=>current.Count==0||current.Contains(x.Name))
            .ThenByDescending(x=>Math.Abs(x.Day)).ThenBy(x=>x.Name).ThenBy(x=>x.Task).Take(MaxBuckets).ToList();
        long bytes=File.Exists(path)?new FileInfo(path).Length:0;
        if(!partial && !rows.Select(x=>(x.Day,x.Name,x.Task,string.Join(',',x.Totals))).SequenceEqual(
                        saved.Select(x=>(x.Day,x.Name,x.Task,string.Join(',',x.Totals))))){
            using var ms=new MemoryStream();
            while(true){
                ms.SetLength(0);
                using(var gzip=new GZipStream(ms,CompressionLevel.Fastest,true))JsonSerializer.Serialize(gzip,rows);
                if(ms.Length<=MaxBytes)break;
                rows.RemoveRange(rows.Count*3/4,rows.Count-rows.Count*3/4);
            }
            File.WriteAllBytes(path+".tmp",ms.ToArray());
            File.Move(path+".tmp",path,true);
            bytes=ms.Length;
        }
        object[][] Group(bool older)=>Fold(rows.Where(x=>(x.Day<0)==older).Select(x=>x with{Day=0}))
            .Select(x=>new object[]{x.Name,x.Task,x.Totals}).ToArray();
        return new {recent=Group(false),older=Group(true),bytes,limit=MaxBytes};
    }
}
