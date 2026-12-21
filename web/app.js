'use strict'
const $=id=>document.getElementById(id)
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))
const send=(type,value,extra={})=>window.chrome.webview.postMessage({type,value,...extra})
const now=()=>Math.floor(Date.now()/1000)
const num=n=>n==null?'—':Number(n.toFixed(1)).toString()
const percent=n=>n==null?'—':num(n)+'%'
const time=t=>new Date(t*1000).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'})
const date=t=>new Date(t*1000).toLocaleDateString('en-US',{month:'short',day:'numeric'})
const full=t=>t?date(t)+' · '+time(t):'No date reported'
const duration=n=>n<=0?'Refresh due':(n>=86400?Math.floor(n/86400)+'d ':'')+Math.floor(n%86400/3600)+'h '+String(Math.floor(n%3600/60)).padStart(2,'0')+'m '+String(n%60).padStart(2,'0')+'s'
const icons={
 Overview:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
 Models:'M12 2 2 7l10 5 10-5z M2 12l10 5 10-5 M2 17l10 5 10-5',
 Resets:'M3 12a9 9 0 1 1 2.6 6.4 M3 4v8h8 M12 7v5l3 2',
 Guide:'M12 6Q7 3 2 5v15q5-2 10 1 5-3 10-1V5q-5-2-10 1v15',
 Settings:'M3 6h4m4 0h10M7 3h4v6H7zM3 17h10m4 0h4m-8-3h4v6h-4z',
 clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 6v6l4 2',
 calendar:'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2z M7 3v4m10-4v4M3 10h18 M7 14h2m3 0h2m3 0h.1M7 17h2m3 0h2',
 refresh:'M20 10a8 8 0 0 0-14-4L3 9m0-6v6h6M4 14a8 8 0 0 0 14 4l3-3m0 6v-6h-6',
 arrow:'M5 12h14m-6-6 6 6-6 6',
 target:'M21 12a9 9 0 1 1-9-9 M17 12a5 5 0 1 1-5-5 M12 12 22 2m0 0v5h-5V2z',
 trend:'M2 17 9 10l4 4 9-10m-7 0h7v7',
 bolt:'M14 2 4 14h7l-1 8 10-13h-7z'
}
const icon=(id,size=17)=>`<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.75" aria-hidden="true"><path d="${icons[id]}"/></svg>`
const link=(to,text)=>`<button class="link" data-link="${to}">${text} ↗</button>`
const go=(to,text)=>`<button class="link" data-tab="${to}">${text} ${icon('arrow',15)}</button>`
const badge=(text,warn=false)=>`<span class="badge ${warn?'warn':''}"><i class="dot"></i>${text}</span>`
const select=(k,values,current)=>`<select id="${k}" aria-label="${k}">${values.map(v=>{let [key,title]=Array.isArray(v)?v:[v,v];return `<option value="${esc(key)}" ${key==current?'selected':''}>${esc(title)}</option>`}).join('')}</select>`
const defaults={reserve:1,threshold:10,warning:10,ratio:0,sessions:1,task:'Plan',mode:'auto',ratings:[],alerts:true,tray:false,planCredits:true}
let d,s={...defaults},p,stats={},model,tab='Overview',error='',syncing=true,version='',update='',updating=false,updateText='Checking…',timeout,pointsForHover=[],lastRefresh=0
const names=()=>[...new Set([sol,astra,...['gpt-6.2-sol','gpt-6.3-astra'].flatMap(m=>['low','high','xhigh','max'].map(e=>m+'|'+e)),...Object.keys(stats)])]
function nameOf(name){
  let [m,e]=name.split('|')
  return (m.replace(/^gpt-([\d.]+)-(\w+)$/,(_,v,n)=>n[0].toUpperCase()+n.slice(1)+' '+v))+' · '+(e==='xhigh'?'Extra high':(e?e[0].toUpperCase()+e.slice(1):'Unknown'))
}
const picks=()=>names().map(n=>[n,nameOf(n)])
function toast(t){$('toast').textContent=t;clearTimeout(timeout);timeout=setTimeout(()=>$('toast').textContent='',5000)}
function save(){if(d)localStorage.setItem('pace-'+d.key,JSON.stringify(s));send('tray',s.tray?'on':'off')}
function header(){
  $('nav').innerHTML=['Overview','Models','Resets','Guide'].map(t=>`<button class="${t===tab?'active':''}" data-tab="${t}">${icon(t)} ${t}${t==='Resets'&&d?.count>0?`<b class="mint">${d.count}</b>`:''}</button>`).join('')
  $('actions').innerHTML=`${update?`<button class="primary" data-tab="Settings">Update available</button>`:d?`<span class="badge">${esc(d.plan?.toUpperCase()||'CODEX')}</span>`:''}<button aria-label="Refresh" title="Refresh usage" class="icon ${syncing?'spin':''}" data-act="refresh">${icon('refresh',18)}</button><button title="Settings" aria-label="Settings" class="icon ${tab==='Settings'?'active':''}" data-tab="Settings">${icon('Settings',20)}</button>`
}
function meter(w,weekly){
  const label=weekly?'Weekly limit':'5-hour limit',value=left(w)
  return `<section class="meter ${weekly?'':'second'}">
  <div class="between"><div class="flex"><span class="symbol">${icon(weekly?'calendar':'clock',19)}</span><h2>${label}</h2></div>${weekly?`<span class="small">Goal · ${s.reserve}% left</span>`:''}</div>
  ${!w?'<p class="empty">No window reported by Codex</p>':`<div class="between"><div class="flex numbers"><div class="big">${value}<span>%</span></div><span class="muted">left</span></div>
  <div class="timer"><small>Resets in</small><b data-timer="${w.resetsAt||0}"></b></div></div>
  <div class="track"><div style="width:${Math.min(100,value)}%"></div></div><div class="between small"><span>${w.usedPercent}% used</span><span>${full(w.resetsAt)}</span></div>`}</section>`
}
function chart(){
  let end=d.week.resetsAt,start=end-WEEK
  const x=t=>40+Math.max(0,Math.min(1,(t-start)/WEEK))*528,y=v=>12+(100-v)*1.56
  let data=p.points.filter(r=>Math.abs(r[2]-end)<120&&r[0]>=start-120&&r[0]<=d.now)
  data=data.filter((r,i)=>i===0||i===data.length-1||r[4]!==data[i-1][4]||r[4]!==data[i+1][4])
  pointsForHover=data
  const coords=data.map(r=>x(r[0])+','+y(100-r[4])).join(' ')
  const last=x(d.now),pos=y(p.wl)
  const ticks=[100,75,50,25,0].map(n=>`<text x="0" y="${y(n)+4}">${n}%</text><path d="M40 ${y(n)}H568" stroke="#2b3440" stroke-dasharray="3 4"/>`).join('')
  const days=Array.from({length:8},(_,i)=>`<text x="${x(start+i*DAY)}" y="192" text-anchor="${i===0?'start':i===7?'end':'middle'}">${date(start+i*DAY)}</text>`).join('')
  return `<section class="chart"><div class="between"><h2>Weekly trajectory</h2><span class="small">${date(start)} – ${date(end)}</span></div>
  <div class="legend"><span><i class="key"></i>Remaining</span><span><i class="key ideal"></i>Even pace</span><span><i class="key fore"></i>New plan</span></div>
  <div class="chartArea" id="chart"><svg class="plot" viewBox="0 0 580 202" preserveAspectRatio="none" font-size="11.5" fill="#98a6b9" role="img" aria-label="Remaining weekly percentage compared with even pacing">
  <defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#62eab9" stop-opacity=".19"/><stop offset="1" stop-color="#62eab9" stop-opacity=".01"/></linearGradient></defs>
  ${ticks}${days}<path d="M40 12L568 ${y(s.reserve)}" fill="none" stroke="#959fae" stroke-dasharray="5 5" stroke-width="1.6"/>
  ${data.length?`<polygon points="${x(data[0][0])},168 ${coords} ${last},168" fill="url(#fade)"/><polyline points="${coords}" stroke="#69e4ba" stroke-linejoin="round" stroke-width="2.6" fill="none"/>`:''}
  <path d="M${last} ${pos} L568 ${y(Math.min(p.wl,s.reserve))}" stroke="#b1a0ff" stroke-dasharray="6 5" stroke-width="2" fill="none"/>
  <path d="M${last} 10V168" stroke="#69e4ba" stroke-opacity=".4" stroke-dasharray="3 4"/>
  <circle cx="${last}" cy="${pos}" r="9" fill="#69e4ba33"/><circle cx="${last}" cy="${pos}" r="4.5" stroke="#141a22" stroke-width="2" fill="#69e4ba"/>
  </svg></div>
  <div class="between foot"><span>${Math.abs(p.gap)<.1?'Right on target':`<b>${num(Math.abs(p.gap))} pts</b> ${p.gap>0?'less':'more'} used than even pace`}</span>${go('Guide','How it works')}</div></section>`
}
function advice(){
 if(!p.ready||error)return 'Waiting for a fresh reading before planning your next task.'
 if(p.blocked)return 'Check Codex Usage before continuing. Included work may be blocked or switch to paid credits.'
 if(!p.need)return 'You’ve hit your weekly goal. Save larger tasks for the next reset.'
 if(p.redeem&&p.credit)return 'Both limits are low. Review your earned reset before starting another large task.'
 if(p.low||stats[model]?.large>p.fl&&p.fl!=null)return 'Save a checkpoint before a large task. Start with a short, testable step.'
 if(p.risk)return 'Even full windows may leave some allowance unused. Prioritize useful work now.'
 if(p.target===0)return 'You’ve covered this session’s share. It’s a good time to stop or save a checkpoint.'
 if(p.sessionGoal>p.ratio)return 'Your planned sessions may be too few. Add another work window in Settings.'
 if(p.state==='Expiry plan')return (p.gap< -2?'You’re ahead of the weekly pace. ':p.gap>2?'You have room for more work. ':'')+'Leave time to bring both limits low before expiry.'
 if(p.gap< -2)return 'You’ve used more than an even share. A lighter session will keep room for later.'
 if(p.gap>2)return 'You have room for a longer session. Pick a task you can finish and test.'
 return 'You’re close to your target. Keep your normal working rhythm.'
}
function overview(){
 const a=stats[model],count=p.shortTarget!=null&&a?.cost?Math.floor(p.shortTarget/a.cost):null
 const canPlan=p.ready&&!error
 const pace=canPlan?`<div class="grid split">${chart()}<section class="plan">
 <div class="between"><h2>Work budget</h2>${badge(p.state,p.risk||p.blocked||p.low)}</div>
 <div class="flex numbers"><div class="big">${num(p.daily)}<span>%</span></div><span class="muted">of your week / day</span></div>
 <p>${p.state==='Expiry plan'?`Reach ${s.threshold}% weekly by ${full(p.bonus.deadline)}.`:p.remaining<DAY?'For the time left before reset.':`Aim for ${s.reserve}% left by ${full(d.week.resetsAt)}.`}</p>
 <div class="rows"><div class="row"><span class="muted">${d.five?'More this window':'Next 24 hours'}</span><b>${num(p.target)} weekly pts</b></div>
 ${p.shortTarget!=null?`<div class="row"><span class="muted">Of the 5-hour limit</span><b class="purple">${percent(p.shortTarget)}</b></div>`:''}
 <div class="row"><span class="muted">${count!=null?'Estimated prompts':'Weekly points to use'}</span><b>${count==null?num(p.need):p.target===0?'0':count<1?'Under 1 typical':'≈ '+count}</b></div></div>
 <div class="foot">${advice()}</div></section></div>`:'<div class="note">'+advice()+'</div>'
 return `<div class="grid">${meter(d.week,true)}${meter(d.five,false)}</div>${pace}
 ${d.count>0?`<section class="between strip"><div class="flex"><span class="symbol warn">${icon('Resets',21)}</span><div><h3>${esc(p.credit?.title||'Earned reset')} <small> · ${d.count} available</small></h3><p>${creditText()} ${d.armed?' · Auto-use at '+d.armedAt+'%':' · Manual use'}</p></div></div>${go('Resets','Review')}</section>`:''}
 <section class="between strip"><div class="flex"><span class="symbol purple">${icon('Models',21)}</span><div><h3>${esc(nameOf(model))} <small> · ${s.mode==='auto'?'Adaptive':'Pinned'}</small></h3><p>${a?.cost?`≈ ${num(a.cost)} five-hour points per prompt · ${a.measured} observed turns`:'Learning prompt cost · needs 5 measurable turns'}${canPlan&&p.ratio?` · ${num(p.ratio)} weekly pts per full window`:''}</p></div></div><div class="flex">${select('task',['Plan','Build','Debug','Review'],s.task)}${go('Models','Compare')}</div></section>
 ${canPlan&&p.cap!=null?`<div class="between small"><span>≈ ${num(p.need/p.ratio)} full windows of work left to reach your goal · Up to ${p.future} new windows before reset</span>${go('Guide','See estimate')}</div>`:''}`
}
function comparison(){
 const rows=[...new Set([...Object.keys(stats),sol,astra,'gpt-6.2-sol|high','gpt-6.2-sol|xhigh',model])]
 return `<section class="stack"><div class="between"><div><div class="label mint">Suggested for ${s.task}</div><h2>${esc(nameOf(model))}</h2></div><div class="flex">${select('task',['Plan','Build','Debug','Review'],s.task)}${select('mode',[['auto','Adaptive'],...picks()],s.mode)}</div></div>
 <p>Adaptive starts with Sol Medium for planning, debugging and reviews, and Astra Medium for builds. When low, it favors Sol. Rate two or more trials per candidate for the same task to personalize picks. Switch models in Codex yourself.</p></section>
 <section class="stack"><div class="between"><h2>Your model history</h2><small>Last 35 days · this computer</small></div>
 <table><thead><tr><th>Model and effort</th><th>Turns</th><th>Median tokens</th><th>Median time</th><th>Avg. 5h points</th><th>${s.task} rating</th></tr></thead>
 <tbody>${rows.map(n=>{
 const a=stats[n],ratings=s.ratings.filter(r=>r.task===s.task&&r.name===n)
 return `<tr><td class="${model===n?'mint':''}">${esc(nameOf(n))}</td><td>${a?.n||0}</td><td>${a?.median.toLocaleString()||'—'}</td><td>${a?num(a.minutes)+' min':'—'}</td><td>${a?.cost?num(a.cost)+' · n='+a.measured:'—'}</td><td>${ratings.length?num(mean(ratings.map(r=>r.rating)))+' / 5':'—'}</td></tr>`}).join('')}</tbody></table>
 <p class="small">Allowance estimates need at least five measured turns. Readings are rounded, may miss the start of a prompt and may include other activity. Token totals include cached input. Compare similar tasks at the same speed. ${d.logs.partial?'Some files were unavailable.':''}</p></section>
 <section class="stack"><h2>Rate a ${s.task.toLowerCase()} trial</h2><p>Try the same brief from the same starting point with two settings. Rate how well each result matched your intent and count the follow-up fixes.</p>
 <div class="form"><label>Model and effort${select('trial',picks(),model)}</label><label>Quality${select('rating',[1,2,3,4,5],4)}</label><label>Fixes${select('fixes',[0,1,2,3,4,5],0)}</label><button class="primary" data-act="rate">Save rating</button></div>
 ${s.ratings.length?`<div class="between foot"><span>${s.ratings.length} saved · Last trial was ${esc(nameOf(s.ratings.at(-1).name))} for ${s.ratings.at(-1).task}</span><button class="link" data-act="undo">Undo last</button></div>`:''}</section>`
}
function creditText(){
 if(!p.credit)return 'Open Usage to review any offers without details.'
 if(p.redeem&&!error)return 'Both limits are low enough. Review the earliest expiry before using a reset.'
 if(p.bonus&&!p.bonus.possible)return 'You may not reach both thresholds in time. Check the expiry before planning more work.'
 return p.credit.expiresAt?'Next expiry · '+full(p.credit.expiresAt):'No expiry reported.'
}
function resets(){
 return `<section class="stack"><div class="between"><h2>Earned resets</h2>${badge(d.count==null?'Count unavailable':d.count+' available')}</div>
 <p>${d.count==null?'Codex did not report an earned reset count.':d.count===0?'No earned resets are available right now. Your regular timers still apply.':creditText()}</p>
 ${d.items.map((c,i)=>`<div class="row"><div><h3>${esc(c.title||c.resetType)}</h3><p>${esc(c.description||'Check Codex Usage for eligibility.')} • ${c.expiresAt?'Expires '+full(c.expiresAt):'No expiry reported'}</p></div>
 ${c.resetType==='codexRateLimits'?`<div class="flex" style="flex-shrink:0">${c.expiresAt?`<button data-arm="${i}" ${error||syncing||d.armed&&d.armed!==c.id?'disabled':''}>${d.armed===c.id?'Disable auto-use':'Enable auto-use'}</button>`:''}<button class="primary" data-redeem="${i}" ${!p.redeem||error||syncing||c.expiresAt&&c.expiresAt<=now()?'disabled':''}>Use reset</button></div>`:link('usage','Review offer')}</div>`).join('')}
 ${d.armed?`<div class="between note">Auto-use is armed for one credit at ${d.armedAt}% or less on both limits. <button data-arm="-1">Disarm</button></div>`:''}
 ${d.count>d.items.length?'<p class="warn">Some details are unavailable. Check Codex Usage for the full list.</p>':''}
 <div class="between foot"><span>Details requested ${full(d.checkedAt)} · Next check after ${full(d.checkedAt+DAY)}</span>${link('usage','Open Usage')}</div></section>
 <div class="grid"><section class="stack"><h2>When to use a reset</h2><p>Both windows must have <b>${s.threshold}% or less left</b>. Pace rechecks them before redeeming. You can approve automatic use once for a specific expiring credit. The threshold is locked when you enable it. Only Codex decides which windows reset.</p>
 <div class="row"><span class="muted">Weekly remaining</span><b>${percent(p.wl)}</b></div><div class="row"><span class="muted">Five-hour remaining</span><b>${percent(p.fl)}</b></div>${go('Settings','Change threshold')}</section>
 <section class="stack"><h2>Planning around expiry</h2>
 <p>${p.bonus&&!p.redeem&&!error?`For the first expiring reset, aim to use at least ${num(p.bonus.cost)} weekly points by ${full(p.bonus.deadline)}. That averages ${num(p.bonus.daily)} points a day. ${p.bonus.possible?'The five-hour window also needs to be low at redemption.':'Your estimated window capacity may be too small.'}`:'Pace keeps earned resets separate from your current allowance until Codex confirms a redemption. It recalculates your budget using the new timers.'}</p>
 ${p.bonus&&p.wl>s.threshold+p.bonus.finalWindow?`<p>For a fresh final window, start with about <b>${num(s.threshold+p.bonus.finalWindow)}% weekly left</b>. Using ${100-s.threshold}% of that window could then bring both limits near ${s.threshold}%. Leave time to verify before expiry.</p>`:''}
 <p>Expiry reminders appear within 24 hours when alerts are enabled. Pace must be running. A credit can expire unused if the thresholds aren’t met.</p></section></div>`
}
function settings(){
 const row=(k,title,note,values)=>`<div class="row"><div><h3>${title}</h3><p>${note}</p></div>${values?select(k,values,s[k]):`<input type="checkbox" aria-label="${title}" id="${k}" ${s[k]?'checked':''}>`}</div>`
 return `${d?`<section class="stack"><h2>Planning</h2>
 ${row('reserve','Weekly goal','How much you want left immediately before reset.',[0,1,2,3,5,10].map(x=>[x,x+'%']))}
 ${row('sessions','Active 5-hour windows per day','Divide the remaining work across this many sessions. Each window counts down from its first reading.',[[1,'1 per day'],[2,'2 per day'],[3,'3 per day'],[4,'4 per day'],[0,'Continuous']])}
 ${row('warning','Large task warning','Show a caution when either window is at or below this level.',[5,10,15,20,25].map(x=>[x,x+'%']))}
 ${row('threshold','Earned reset threshold','Both windows must be at or below this level.',[0,1,5,10,15,20,25].map(x=>[x,x+'%']))}
 ${row('planCredits','Plan for expiring resets','Raise the work budget when needed to reach the threshold before expiry. This does not enable redemption.')}
 ${row('ratio','Weekly points per full 5-hour window','Leave on automatic to adapt to your recent readings.',[[0,'Auto · '+num(p.observed.ratio)],...Array.from({length:100},(_,i)=>[i+1,''+(i+1)])])}</section>
 <section class="stack"><h2>Reminders</h2>${row('alerts','Windows notifications','Low limits, capacity risks, resets, pace reminders and expiring credits while Pace runs.') }
 ${row('tray','Keep running on close','Double-click the Pace tray icon to return. Right-click it to quit.')}
 <div class="row"><div><h3>Phone reminders with your dot</h3><p>Copy a setup request to your dot. It needs a connected computer, access to the local status file and mobile notifications. No reminder is scheduled by this button.</p></div><button data-act="dot">Copy request</button></div></section>`:''}
 <section class="stack"><div class="row"><div><h2>Pace ${esc(version)}</h2><p id="updateStatus">${esc(updateText)}</p></div><div class="flex">${link('github','GitHub')}<button class="${update?'primary':''}" data-act="${update?'install':'check'}" ${updating?'disabled':''}>${update?'Update & restart':'Check for updates'}</button></div></div><p class="small">Checks GitHub at launch and every six hours. Settings, ratings and readings stay under %LOCALAPPDATA%\\Pace. No prompts are saved by Pace.</p></section>`
}
function guide(){
 const a=p?.observed
 const topics=[
 ['Is there a fixed five-hour to weekly ratio?',`OpenAI doesn’t publish a guaranteed conversion. Pace groups readings by both reset times, keeps windows with at least 20 five-hour points of movement and divides total weekly change by total five-hour change. It uses up to 20 recent qualifying windows and needs at least two. Rounding, plan changes, shared work and concurrent sessions can move the estimate. ${a?.ratio?'Your observed range is '+num(a.low)+'–'+num(a.high)+' weekly points per full window.':''}`],
 ['Can I still use my allowance?',`Pace counts the current five-hour balance plus every new five-hour window that could start before the weekly reset. It assumes immediate restarts, no downtime and full use even in a partial last window. This optimistic capacity estimate can overstate what you can do. If it falls below your target, you may finish with unused allowance. No earned resets are assumed. Tools and breaks take time.`],
 ['What does my work budget mean?',`A point is 1% of a full window. Pace divides remaining weekly points above your goal by the time left, capped at the remaining total. By default Pace assumes one active window per day and subtracts work since the first reading of this window. Adjust active windows in Settings or choose Continuous to spread work evenly over all remaining hours. If later windows may be insufficient, the current target rises. An expiry plan allows up to three hours to redeem before expiry. The daily figure is a rolling 24-hour pace, including sleep. Budget prompts are based on the selected model’s average observed five-hour change. You can overshoot with a single large request.`],
 ['What happens at zero or mid-task?',`OpenAI says eligible requests can use purchased credits after included usage runs out. There is no guarantee of uninterrupted completion or automatic resumption. Save a checkpoint and ask for a short handoff before a large change. Check the usage page and review unfinished work before continuing. Pace waits for fresh readings after a reset and never assumes the new balance.`],
 ['Does Astra Medium equal Sol High?',`No published equivalence. At Standard speed, the published purchased-credit rates for GPT-6.3 Astra are four times GPT-6.2 Sol’s for equal input, cached input and output. Included usage can differ. Fast mode is listed at twice Standard for both. Model, context, effort, caching, tools and task length all matter. Compare actual outcomes in Models. Ratings subtract half a point per fix, then 0.05 per observed five-hour point (0.3 when low). An unmeasured cost has no penalty.`],
 ['What does Pace access?',`The signed-in Codex app server supplies account limits and reset credits. Pace scans matching local session metadata from the last 35 days for timestamps, usage, models, effort and token totals. Gaps in session history stay unmeasured. Local settings, credit details, readings and a small status summary remain on this PC. GitHub receives normal release checks. No prompt text, account data or usage goes to the public repository.`]]
 return `${a?`<section class="between"><div><div class="label mint">Measured conversion</div><h2>${a.ratio?'≈ '+num(a.ratio)+' weekly points per full 5-hour window':'Collecting window history'}</h2><p>${a.n} qualifying windows · ${s.ratio?'Manual override is active':'Automatic estimate'}</p></div>${go('Settings','Adjust')}</section>`:''}
 <section>${topics.map(([q,r],i)=>`<details ${i===0?'open':''}><summary>${q}</summary><p>${r}</p></details>`).join('')}</section>
 <section class="stack"><h2>Official OpenAI documentation</h2><div class="flex" style="flex-wrap:wrap;gap:24px">${link('pricing','Limits and pricing')}${link('models','Choosing models')}${link('server','App server')}${link('usage','My usage')}</div></section>`
}
function render(){
 header()
 $('tooltip').hidden=true
 $('alert').innerHTML=error?`<div class="between note"><span>${esc(error)} ${d?'Showing the last reading.':''}</span><button data-act="refresh">Retry</button></div>`:''
 const title=({Overview:'Usage overview',Models:'Model lab',Resets:'Reset credits',Guide:'Usage guide',Settings:'Settings'})[tab]
 if(d){
  p=plan(d,s,now());model=choose(s,stats,p)
 }
 let html=tab==='Guide'?guide():tab==='Settings'?settings():!d?`<section class="empty stack"><h2>${error?'Codex unavailable':'Reading your limits…'}</h2><p>${error?'Open Codex and sign in with ChatGPT. Pace requires a recent Codex desktop installation or codex.exe on PATH.':'Connecting to your local Codex app server'}</p>${error?link('usage','Open Usage'):''}</section>`:tab==='Overview'?overview():tab==='Models'?comparison():resets()
 $('main').innerHTML=`<div class="between title"><h1>${title}</h1>${d?`<div class="flex small"><i class="dot ${error?'warn':'mint'}"></i>${error?'Last reading':'Synced'} ${time(d.now)} · Local time</div>`:''}</div>`+html
 tick()
 if($('chart')){
   $('chart').onmousemove=e=>{
    if(!pointsForHover.length)return
    const rect=$('chart').getBoundingClientRect()
    const at=d.week.resetsAt-WEEK+WEEK*((e.clientX-rect.left)*580/rect.width-40)/528
    let nearest=pointsForHover.reduce((a,b)=>Math.abs(a[0]-at)<Math.abs(b[0]-at)?a:b)
    let tip=$('tooltip');tip.hidden=false;tip.textContent=full(nearest[0])+' · '+(100-nearest[4])+'% left'
    tip.style.left=Math.min(innerWidth-220,e.clientX+10)+'px';tip.style.top=e.clientY-45+'px'
   }
   $('chart').onmouseleave=()=>$('tooltip').hidden=true
 }
}
function tick(){
 let t=now()
 document.querySelectorAll('[data-timer]').forEach(el=>el.textContent=+el.dataset.timer?duration(+el.dataset.timer-t):'Unknown')
 if(d&&!syncing&&t-lastRefresh>90&&[d.week,d.five].some(w=>w?.resetsAt&&w.resetsAt<=t)){
    lastRefresh=t;send('refresh')
 }
}
function reminders(previous){
 const t=now()
 let summary=`Pace reading at ${new Date(d.now*1000).toISOString()}. Weekly ${percent(p.wl)} left, reset ${full(d.week?.resetsAt)}. Five-hour ${percent(p.fl)} left, reset ${full(d.five?.resetsAt)}. ${p.ready?p.state+'. Daily target '+num(p.daily)+' weekly points. '+advice():'Waiting for new limits.'} ${d.count>0?creditText():''}`
 send('summary',summary)
 if(!s.alerts)return
 const notify=(id,text,interval=21600)=>{
   const k='notify-'+d.key+id
   if(t-Number(localStorage.getItem(k))>=interval){send('notify',text);localStorage.setItem(k,String(t))}
 }
 if(d.items.some(c=>c.expiresAt>t&&c.expiresAt-t<=DAY))notify('expiry','An earned reset expires within 24 hours. Review Resets in Pace.')
 else if(p.redeem&&p.credit)notify('redeem','Both limits are low. You have a reset to review.')
 else if(p.ready&&(p.low||p.blocked))notify('low',advice())
 else if(p.ready&&p.risk)notify('risk',advice())
 else if(previous&&previous.key===d.key&&[d.week,d.five].some((w,i)=>w&&w.resetsAt>t&&[previous.week,previous.five][i]?.resetsAt<=t))notify('reset','Codex reports a new limit window. Check your updated work budget.',3600)
 else if(p.ready&&p.gap>5)notify('pace','You have room for about '+num(p.daily)+' weekly points in the next day.',86400)
}
document.addEventListener('click',e=>{
 let b=e.target.closest('button')
 if(!b)return
 let {act,tab:next,link:to,redeem,arm}=b.dataset
 if(arm!=null&&!syncing){const id=d.items[+arm]?.id;send('arm',!id||id===d.armed?'':id,{key:d.key,threshold:s.threshold})}
 if(next){tab=next;render();window.scrollTo(0,0)}
 if(to)send('link',to)
 if(redeem!=null&&p.redeem&&!syncing&&!error)send('redeem',d.items[+redeem].id,{key:d.key,threshold:s.threshold})
 if(act==='refresh'&&!syncing){lastRefresh=now();send('refresh')}
 if(act==='rate'){s.ratings.push({name:$('trial').value,task:s.task,rating:+$('rating').value,fixes:+$('fixes').value});save();render();toast('Trial saved')}
 if(act==='undo'){s.ratings.pop();save();render();toast('Last trial removed')}
 if(act==='check'){updateText='Checking GitHub…';render();send('check')}
 if(act==='install'){updating=true;updateText='Downloading and verifying the update…';render();send('install')}
 if(act==='dot')send('copy','Please set up a daily reminder for me at 6 PM local time. On my connected Windows computer read only %LOCALAPPDATA%\\Pace\\status.txt. If it is less than 10 minutes old, notify me on mobile of my Codex usage, today’s work target, and any reset expiring soon. If missing or older, remind me to open Pace. Never redeem credits or start work for me.')
})
document.addEventListener('change',e=>{
 const el=e.target,k=el.id
 if(!Object.hasOwn(defaults,k))return
 s[k]=el.type==='checkbox'?el.checked:typeof defaults[k]==='number'?Number(el.value):el.value
 save();render();toast('Saved')
})
window.chrome.webview.addEventListener('message',({data:m})=>{
 if(m.type==='version'){version=m.version;if(['Models','Resets','Guide','Settings'].includes(m.previewTab))tab=m.previewTab;return}
 if(m.type==='notice'){toast(m.text);return}
 if(m.type==='sync'){syncing=true;header();return}
 if(m.type==='update'){
   updating=false;update=m.tag||''
   updateText=m.error?'Could not verify the release. Check your connection or open GitHub.':update?'Version '+update+' is available.':'You’re up to date.'
   if(tab==='Settings')render();else header();return
 }
 syncing=false
 if(m.type==='offline'){error=m.text;send('summary','Offline. Open Pace to refresh your usage.');render();send('rendered');return}
 if(m.type!=='data')return
 const prev=d
 d=m.data;error=''
 if(prev?.key!==d.key){
   s={...defaults,ratings:[],...JSON.parse(localStorage.getItem('pace-'+d.key)||'{}')}
   send('tray',s.tray?'on':'off')
 }
 stats=models(d.logs.turns)
 const open=[...document.querySelectorAll('details')].map(el=>el.open)
 const draft=tab==='Models'&&$('trial')?['trial','rating','fixes'].map(k=>[k,$(k).value]):[]
 render()
 if(open.length)document.querySelectorAll('details').forEach((el,i)=>el.open=open[i])
 if(prev?.key===d.key)for(let [k,v] of draft)$(k).value=v
 reminders(prev)
 if(d.auto)send('notify',d.outcome==='reset'||d.outcome==='alreadyRedeemed'?'Automatic reset confirmed. Usage refreshed.':'Auto-use stopped. Review the reset in Pace.')
 if(d.outcome)toast(({reset:'Reset applied. Usage refreshed.',alreadyRedeemed:'Already applied. Usage refreshed.',noCredit:'No credit available.',nothingToReset:'No window eligible.',ineligible:'Your current readings do not meet the reset conditions.'})[d.outcome]||'Review the outcome in Codex Usage.')
 send('rendered')
})
setInterval(tick,1000)
setInterval(()=>{if(tab==='Overview'&&d&&!syncing&&!document.activeElement.matches('select'))render()},60000)
render();send('ready')
