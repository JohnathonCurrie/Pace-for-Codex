# Pace for Codex

Pace is a local Windows desktop app for managing the five-hour and weekly limits reported by Codex. It helps you decide how much work to tackle now, when to save a larger task for later and whether an earned reset is approaching expiry.

**[Download Pace.exe for Windows x64](https://github.com/JohnathonCurrie/Pace-for-Codex/releases/latest/download/Pace.exe)** · [Releases](https://github.com/JohnathonCurrie/Pace-for-Codex/releases)

## Getting started

1. Sign in to a recent Codex desktop app or native CLI with ChatGPT. Pace uses the local Codex app server. It needs an account ID and server-reported windows. API-key billing is outside its scope.
2. Save the executable as `Pace.exe` in a writable folder and run it. Windows may warn that the executable is unsigned. Microsoft Edge WebView2 Runtime is required. The .NET runtime is bundled.
3. Open Settings to choose your weekly reserve, planned work windows per day, low-balance warning, reset threshold and tray behavior. If Codex isn't detected, set `PACE_CODEX_EXE` to the absolute path of the trusted native Codex executable.
4. Choose a task on Overview. In Models, pin an effort or try Adaptive. The recommendation only changes the forecast. Select the model yourself in Codex.

Pace refreshes the allowance roughly every two minutes while running. Times are local. Windows without a reported duration or reset time cannot support a countdown. After a reset, wait for a fresh reading. The app does not promise a task will finish within budget. Eligible work can use purchased credits once included usage runs out.

## Forecasts

The weekly goal defaults to 1% remaining. Today counts work since the first reading of the local day and shows the weekly balance to aim for by the end of the evening. This week spreads work across available hours through reset, with an extra checkpoint for an expiring credit. Set daily start and finish times under Settings. The default is 5 PM to midnight. Hours replace the old active-window count. Future five-hour windows assume you resume as soon as possible.

Pace estimates weekly points per full five-hour window from up to 20 recent groups of readings sharing both reset timestamps, allowing two minutes of drift. It requires at least two groups with 20 or more five-hour points of movement and positive weekly movement. It divides total weekly movement by total five-hour movement and multiplies by 100. No fixed ratio is assumed. The capacity warning assumes back-to-back windows and full consumption even in a partial final window. It is optimistic.

The model table groups completed local turns by model and reasoning effort. Tokens include cached input. A rough prompt estimate requires five measurable non-overlapping turns with a positive average. Rounded readings, concurrent activity, missing early samples, tool use, speed and task selection can distort the results. Rate comparable trials for the same task. Adaptive uses ratings once at least two candidates each have two scores. It subtracts half a point per follow-up fix and a cost penalty detailed in Guide. This is a personal preference heuristic.

## Earned resets and reminders

Ordinary polls request no reset-credit details. The server may include the available count. Pace requests details at most once per account per rolling 24 hours, including across restarts. New offers can therefore appear with a delay. Check the official Usage screen for missing or unfamiliar offers.

By default, Pace plans for an earlier expiry with up to three hours of headroom and requires confirmation before spending anything. Both windows must be at or below the selected threshold, initially 10% remaining. **Enable auto-use** authorizes one specific expiring Codex reset. The threshold is locked at authorization. Disarm and re-enable to change it. An uncertain automatic attempt disarms the credit. Check Usage before retrying. A successful reset triggers a new server read. No future or unconfirmed allowance is added to the current balance.

Windows reminders require Pace to be running. **Keep running on close** leaves it in the tray. To try mobile reminders, copy the request from Settings into your dot on a connected computer. Review the schedule and phone notification permissions there. This is a user-configured handoff. The desktop app cannot guarantee mobile delivery.

## Data and trust

- Pace uses the signed-in Codex app server for reads and approved redemptions. It does not collect an API key or read the sign-in file.
- It scans matching local session logs for usage metadata from the last 35 days. It keeps no copies of prompts, code or tool results. Logging formats can change.
- Local snapshots, reset details, pending redemption keys and WebView2 settings live under `%LOCALAPPDATA%\Pace`. Treat this folder as private. The optional dot workflow reads a plain-text summary from `status.txt` in this folder.
- GitHub receives release checks at launch and every six hours. **Update & restart** downloads a newer stable `Pace.exe` from this repository, verifies the GitHub asset SHA-256 digest and replaces the program while leaving the data folder intact. This relies on trust in the repository and GitHub. The digest is not an independent publisher signature. The previous executable remains beside the updated one with the suffix `.previous`.

## Build and test

Use Windows, .NET 10 SDK and Node.js for the tests. Run from the repository root.

```powershell
node --test tests/engine.test.js
dotnet run --project tests/Smoke.csproj
dotnet publish -c Release -o dist
```

The smoke tests run an isolated synthetic app server. They never redeem real credits. To publish a new version, change the project version, commit and push, then run `tools/release.ps1` with an authenticated GitHub CLI.

## References

[OpenAI usage and pricing](https://developers.openai.com/codex/pricing) · [Codex app server](https://developers.openai.com/codex/app-server) · [Model selection](https://developers.openai.com/api/docs/guides/model-selection) · [Connecting a computer to your dot](https://learn.chatgpt.com/docs/dots/getting-started)

Pace is an independent project and is not affiliated with OpenAI.
