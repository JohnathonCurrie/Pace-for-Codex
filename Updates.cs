using System.Diagnostics;
using System.Net;
using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text.Json.Nodes;

namespace Pace;

static class Updates
{
    public const string Repo="JohnathonCurrie/Pace-for-Codex";
    public static string Version=>typeof(Updates).Assembly.GetName().Version!.ToString(3);
    static readonly HttpClient http=new(){Timeout=TimeSpan.FromMinutes(3),MaxResponseContentBufferSize=180_000_000};
    static Updates()=>http.DefaultRequestHeaders.UserAgent.ParseAdd("Pace/"+Version);
    internal record Release(string Tag,string Url,string Digest);
    static EntityTagHeaderValue? latestTag;
    static Release? latestRelease;
    public static async Task<Release?> Latest()
    {
        using var request=new HttpRequestMessage(HttpMethod.Get,$"https://api.github.com/repos/{Repo}/releases/latest");
        if(latestTag!=null)request.Headers.IfNoneMatch.Add(latestTag);
        using var response=await http.SendAsync(request);
        if(response.StatusCode==HttpStatusCode.NotModified)return latestRelease;
        response.EnsureSuccessStatusCode();
        var r=JsonNode.Parse(await response.Content.ReadAsStringAsync())!;
        latestRelease=ParseRelease(r);
        latestTag=response.Headers.ETag;
        return latestRelease;
    }

    static Release? ParseRelease(JsonNode r)
    {
        string tag=r["tag_name"]!.ToString();
        if(!tag.StartsWith('v') || !System.Version.TryParse(tag[1..],out var v) || v<=new System.Version(Version))return null;
        var asset=r["assets"]!.AsArray().Single(x=>x?["name"]?.ToString()=="Pace.exe")!;
        var url=asset["browser_download_url"]!.ToString();
        var digest=asset["digest"]!.ToString();
        if(url!=$"https://github.com/{Repo}/releases/download/{tag}/Pace.exe"||!digest.StartsWith("sha256:")||digest.Length!=71)throw new InvalidDataException();
        return new(tag,url,digest[7..]);
    }
    static string Staged=>Path.Combine(Store.Root,"Pace-update.exe");
    public static async Task Install(Release r)
    {
        string target=Environment.ProcessPath!;
        if(!target.EndsWith(@"\Pace.exe",StringComparison.OrdinalIgnoreCase))throw new InvalidOperationException();
        var bytes=await http.GetByteArrayAsync(r.Url);
        if(!CryptographicOperations.FixedTimeEquals(SHA256.HashData(bytes),Convert.FromHexString(r.Digest)))throw new InvalidDataException();
        await File.WriteAllBytesAsync(Staged,bytes);
        var psi=new ProcessStartInfo(Staged){UseShellExecute=false};
        foreach(var arg in new[]{"--apply",Environment.ProcessId.ToString(),target})psi.ArgumentList.Add(arg);
        Process.Start(psi);
    }
    public static void Apply(string[] args)
    {
        if(!string.Equals(Environment.ProcessPath,Staged,StringComparison.OrdinalIgnoreCase) ||
           args.Length!=3 || !int.TryParse(args[1],out int id) || !Path.IsPathFullyQualified(args[2]) ||
           !string.Equals(Path.GetFileName(args[2]),"Pace.exe",StringComparison.OrdinalIgnoreCase))return;
        string path=args[2],next=path+".new", old=path+".previous";
        try{
            try{using var parent=Process.GetProcessById(id); if(!parent.WaitForExit(30000))throw new TimeoutException();}catch(ArgumentException){}
            File.Copy(Staged,next,true);
            File.Replace(next,path,old);
            try{Process.Start(new ProcessStartInfo(path){UseShellExecute=false});}
            catch{File.Replace(old,path,null);throw;}
        }catch{MessageBox.Show("Update could not finish. Reopen Pace from a writable folder. Your local data is unchanged.","Pace");}
    }
}
