using System.Globalization;

namespace Pace;

// All calls run on the UI thread. The file is the only persisted snapshot history.
sealed class DotStatus
{
    const string FileName="status.txt";
    DateTimeOffset? lastSlot,requestedAt;
    static DateTimeOffset Slot(DateTimeOffset time)=>
        new(time.Year,time.Month,time.Day,time.Hour,time.Minute/5*5,0,time.Offset);

    public bool Due(DateTimeOffset local)
    {
        var slot=Slot(local);
        if(lastSlot?.EqualsExact(slot)==true)return false;
        // Retry a dropped WebView message or a briefly locked file without a busy loop.
        if(requestedAt is {} sent && local>=sent && local-sent<TimeSpan.FromSeconds(10)
            && Slot(sent).EqualsExact(slot))return false;
        requestedAt=local;
        return true;
    }

    public void Write(DateTimeOffset local,string? key,long? synced,string text,bool fresh)
    {
        var path=Path.Combine(Store.Root,FileName);
        string[] rows=File.Exists(path)?File.ReadLines(path).Take(7).ToArray():[];
        string prior=rows.FirstOrDefault()??"";
        // Keep account changes separate without putting a Codex account ID in the file.
        string scope=key==null?"":" | profile="+Store.Key(key)[..12];
        bool same=prior.StartsWith("LIVE | ") && (key==null||prior.EndsWith(scope,StringComparison.Ordinal));
        var history=same?rows.Skip(1).Where(r=>r.StartsWith("HOURLY | ")).ToList():[];
        string reading;
        if(synced is long seconds && key!=null){
            var utc=DateTimeOffset.FromUnixTimeSeconds(seconds);
            var age=(local-utc).TotalSeconds;
            string state=fresh && age>=0 && age<360?"":"STALE | ";
            string line=text.ReplaceLineEndings(" ").Replace('|',' ');
            reading=state+"Pace reading at "+utc.UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'",CultureInfo.InvariantCulture)+". "+line+scope;
        }else{
            // A failed sync never advances the timestamp of the last good reading.
            reading=same?prior["LIVE | ".Length..]:"No successful sync. Open Pace to refresh.";
            if(!reading.StartsWith("STALE | "))reading="STALE | "+reading;
        }
        if(local.Minute==0 && reading.Contains("Pace reading at ")){
            string prefix="HOURLY | "+Slot(local).ToString("yyyy-MM-dd HH:mm zzz",CultureInfo.InvariantCulture)+" | ";
            if(!history.Any(row=>row.StartsWith(prefix,StringComparison.Ordinal)))
                history.Insert(0,prefix+reading.Split(" | profile=")[0]);
        }
        var lines=history.Take(6).Prepend("LIVE | "+reading);
        Store.Save(FileName,string.Join(Environment.NewLine,lines)+Environment.NewLine);
        requestedAt=null;
        lastSlot=Slot(local);
    }
}
