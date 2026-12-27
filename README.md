# Pace for Codex

Pace is a local Windows desktop app for managing the five-hour and weekly limits reported by Codex. It helps you decide how much work to tackle now, when to save a larger task for later and whether an earned reset is approaching expiry.

**[Download Pace.exe for Windows x64](https://github.com/JohnathonCurrie/Pace-for-Codex/releases/latest/download/Pace.exe)** · [Releases](https://github.com/JohnathonCurrie/Pace-for-Codex/releases)

## Getting started

1. Sign in to a recent Codex desktop app or native CLI with ChatGPT. Pace uses the local Codex app server. It needs an account ID and server-reported windows. API-key billing is outside its scope.
2. Save the executable as `Pace.exe` in a writable folder and run it. Windows may warn that the executable is unsigned. Microsoft Edge WebView2 Runtime is required. The .NET runtime is bundled.
3. Open Settings to choose your weekly reserve, low-balance warning, reset threshold and tray behavior. If Codex isn't detected, set `PACE_CODEX_EXE` to the absolute path of the trusted native Codex executable.
4. On Overview, choose a task and complexity or let Auto infer the task from your latest local request. You can pin a forecast model. Select the recommended model and effort yourself in Codex.

Drag empty space in the Pace header to move the window. Double-click there to maximize or restore it. Resize from the edges or corners. The three buttons at the far right minimize, maximize or restore, and close Pace. Close follows your system tray setting.

Pace refreshes the allowance roughly every two minutes while running. Times are local. Windows without a reported duration or reset time cannot support a countdown. After a reset, wait for a fresh reading. The app does not promise a task will finish within budget. Eligible work can use purchased credits once included usage runs out.

## Forecasts

On Overview, use **Today** for the remaining work today or **This week** for the daily breakdown. The model picker at the top right of the forecast applies to both views. **Auto** follows the Next prompt recommendation. A specific model and effort stay selected until you change them or they become unavailable. This setting only affects Pace’s estimates.

The weekly goal defaults to 1% remaining. Pace spreads the remaining target across all five-hour windows through the weekly reset, including overnight. The current window is capped at the reported balance. Later targets increase if you miss a window. Future windows assume you resume as soon as possible. Today and This week group windows by their local start date. Earned resets have separate budgets before and after each planned refill.

Pace estimates weekly points per full five-hour window from up to 20 recent groups of readings sharing both reset timestamps, allowing two minutes of drift. It requires at least two groups with 20 or more five-hour points of movement and positive weekly movement. It divides total weekly movement by total five-hour movement and multiplies by 100. No fixed ratio is assumed. The capacity warning assumes back-to-back windows and full consumption even in a partial final window. It is optimistic.

## Choosing a model

Pace refreshes the account’s model and reasoning effort list daily. A failed lookup keeps the last complete list. Models left off a successful update can remain in history without being recommended. In the absence of a catalog, the app falls back to starting choices and observed combinations.

The starting suggestion is a rule of thumb based on task and complexity. Once two eligible options each have at least five measurable prompts and positive average usage for the task, Auto weighs weekly cost against requests for corrections and repeated checks. A reported failure counts twice as much as an ordinary fix, a recheck counts a quarter as much. This is a proxy for rework. A follow-up can be useful even if the original answer was good. Older data contributes at most five equivalent observations per combination. Earlier manual ratings remain available for reference.

Open **Prompt labels** on Overview or in Guide. Use [task-question] for questions about current work, [plan-app] for planning a new app, [build] for its first implementation and [release] for shipping existing source changes. Use [add] for adding a feature at either release stage. The dialog also lists the labels for research, changes, debugging, reviews and follow-ups. A leading label wins over keywords. Use [feedback] for impressions and suggestions. Pace counts feedback and its cost separately. Later fixes and rechecks still link to the original task. The normal history read picks up earlier [feedback] labels within the 35-day window. Subsequent syncs read appended entries from each open log’s saved position. Fixes, failures and rechecks are linked to the preceding task in the same chat for up to seven days. Background assistant sessions do not count as user prompts. The latest local request may come from another chat. Work requests contribute when matching local history is available.

A prompt estimate prefers measured requests with a similar text length for the selected task and model. With sparse data, it uses the broader task average. Tasks with sparse data can borrow from related tasks before falling back to the model average. Pace stores length-group totals without saving request text. Interrupted and overlapping prompts do not supply cost samples. Cached input is a historical share of input tokens. Rounding, context, speed and unrelated activity can change actual cost.

## Earned resets and reminders

Ordinary polls request no reset-credit details. The server may include the available count. Pace requests details at most once per account per rolling 24 hours, including across restarts. New offers can therefore appear with a delay. Check the official Usage screen for missing or unfamiliar offers.

Pace plans confirmed full resets in expiry order. It budgets the current balance to the chosen threshold, then another allowance to the next checkpoint or weekly goal. It also looks one week ahead when a credit expires shortly after the regular reset. The schedule reserves a short margin for redemption and assumes a full refill with the original weekly deadline. It warns about capacity shortfalls. Unknown offers need manual review. Both windows must be at or below the selected threshold, initially 10% remaining. **Enable auto-use** authorizes one specific expiring Codex reset. The threshold is locked at authorization. Disarm and re-enable to change it. An uncertain automatic attempt disarms the credit. Check Usage before retrying. A successful reset triggers a new server read. No future or unconfirmed allowance is added to the current balance.

Windows reminders require Pace to be running. **Keep running on close** leaves it in the tray. To try mobile reminders, copy the request from Settings into your dot on a connected computer. Review the schedule and phone notification permissions there. This is a user-configured handoff. The desktop app cannot guarantee mobile delivery.

## Data and trust

- Pace uses the signed-in Codex app server for reads and approved redemptions. It does not collect an API key or read the sign-in file.
- It scans matching local sessions for the last 35 UTC calendar days. Request text is classified in memory. Pace keeps no copies of prompts, code or tool results. Logging formats can change.
- Compressed learning under `%LOCALAPPDATA%\Pace\Learning` groups measurements by day, model, effort and task. Older days merge into yearly counts. Per account, the file is limited to 4,096 groups and 512 KiB. It prioritizes recent groups and models still listed by Codex. Original Codex files are never edited.
- Local snapshots, reset details, pending redemption keys and WebView2 settings live under `%LOCALAPPDATA%\Pace`. Treat this folder as private. The optional Dot workflow reads only `status.txt` in this folder. While Pace runs, its first line (LIVE) refreshes at five-minute clock boundaries. Check the UTC reading time and STALE marker for freshness, never the file modification time. Up to six HOURLY lines follow, newest first. Each carries the local hour and UTC offset plus the original sync time. Pace skips hours it missed while closed or asleep and separates accounts. The file contains no prompts or credentials. Writing the file does not schedule Dot checks or send notifications.
- Pace checks GitHub at launch and about every 15 minutes while running, including in the tray. A newer stable release shows **Update Available** in the header. Repeated checks can reuse unchanged release metadata. **Update & restart** downloads a newer stable `Pace.exe` from this repository, verifies the GitHub asset SHA-256 digest and replaces the program while leaving the data folder intact. This relies on trust in the repository and GitHub. The digest is not an independent publisher signature. The previous executable remains beside the updated one with the suffix `.previous`.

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
