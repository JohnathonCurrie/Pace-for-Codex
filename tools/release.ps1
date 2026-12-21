param([string]$GitHubCli = 'gh')
$ErrorActionPreference='Stop'
Set-Location (Join-Path $PSScriptRoot '..')
if (git status --porcelain) {throw 'Commit changes before publishing.'}
$version=([xml](Get-Content Pace.csproj -Raw)).Project.PropertyGroup.Version
$sha=git rev-parse HEAD
git fetch origin main
if ($LASTEXITCODE -ne 0 -or (git rev-parse origin/main) -ne $sha) {throw 'Push the release commit to main first.'}
node --test tests/engine.test.js
if ($LASTEXITCODE -ne 0) {throw 'Forecast tests failed'}
dotnet run --project tests/Smoke.csproj
if ($LASTEXITCODE -ne 0) {throw 'Server tests failed'}
dotnet publish -c Release -o dist
if ($LASTEXITCODE -ne 0) {throw 'Publish failed'}
& $GitHubCli release create "v$version" ./dist/Pace.exe --repo JohnathonCurrie/Pace-for-Codex --target $sha --title "Pace $version" --generate-notes --latest
if ($LASTEXITCODE -ne 0) {throw 'GitHub release failed'}
