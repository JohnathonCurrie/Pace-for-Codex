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

const defaults={reserve:1,threshold:10,warning:10,ratio:0,begin:1020,finish:1440,period:'today',leftModel:sol,rightModel:astra,task:'Plan',mode:'auto',ratings:[],alerts:true,tray:false,planCredits:true}
let d,s={...defaults},p,stats={},model,tab='Overview',error='',syncing=true,version='',update='',updating=false,updateText='Checking…',timeout,lastRefresh=0
const names=()=>[...new Set([sol,astra,...['gpt-6.2-sol','gpt-6.3-astra'].flatMap(m=>['low','high','xhigh','max'].map(e=>m+'|'+e)),...Object.keys(stats)])]
function nameOf(name){
  let [m,e]=name.split('|')
  return (m.replace(/^gpt-([\d.]+)-(\w+)$/,(_,v,n)=>n[0].toUpperCase()+n.slice(1)+' '+v))+' · '+(e==='xhigh'?'Extra high':(e?e[0].toUpperCase()+e.slice(1):'Unknown'))
}
const picks=()=>names().map(n=>[n,nameOf(n)])
function toast(t){$('toast').textContent=t;clearTimeout(timeout);timeout=setTimeout(()=>$('toast').textContent='',5000)}
function save(){if(d)localStorage.setItem('pace-'+d.key,JSON.stringify(s));send('tray',s.tray?'on':'off')}
function header(){
  $('nav').innerHTML=['Overview','Models','Resets','Guide'].map(t=>`<button class="${t===tab?'active':''}" data-tab="${t}">${icon(t)} ${t}${t==='Resets'?`<b class="mint count">${d?.count>0?d.count:''}</b>`:''}</button>`).join('')
  $('actions').innerHTML=`${update?`<button class="primary release" data-act="showUpdate">Update available</button>`:''}${d?`<span class="badge">${esc(d.plan?.toUpperCase()||'CODEX')}</span>`:''}<button aria-label="Refresh" title="Refresh usage" class="icon ${syncing?'spin':''}" data-act="refresh">${icon('refresh',18)}</button><button title="Settings" aria-label="Settings" class="icon ${tab==='Settings'?'active':''}" data-tab="Settings">${icon('Settings',20)}</button>`
}
function meter(w,weekly){
  const label=weekly?'Weekly limit':'5-hour limit',value=left(w)
  return `<section class="meter ${weekly?'':'second'}">
  <div class="between"><div class="flex"><span class="symbol">${icon(weekly?'calendar':'clock',19)}</span><h2>${label}</h2></div>${weekly?`<span class="small">Goal · ${s.reserve}% left</span>`:''}</div>
  ${!w?'<p class="empty">No window reported by Codex</p>':`<div class="between"><div class="flex numbers"><div class="big">${value}<span>%</span></div><span class="muted">left</span></div>
  <div class="timer"><small>Resets in</small><b data-timer="${w.resetsAt||0}"></b></div></div>
  <div class="track"><div style="width:${Math.min(100,value)}%"></div></div><div class="between small"><span>${w.usedPercent}% used</span><span>${full(w.resetsAt)}</span></div>`}</section>`
}
let calendar
const tasks=['Plan','Build','Debug','Review']
const costFor=name=>p.ratio && stats[name]?.cost ? stats[name].cost*p.ratio/100 : null
function promptCount(amount,name=model){
  if(amount<.0001)return '0'
  const cost=costFor(name)
  if(!cost)return 'Learning'
  return amount<cost?'Under 1':'≈ '+Math.round(amount/cost)
}
function advice(){
  if(!p.ready||error)return 'Waiting for a fresh reading.'
  if(p.blocked)return 'Check Codex Usage before continuing. Further work could use purchased credits.'
  if(!p.need)return 'You’ve reached your weekly goal.'
  if(p.low||p.fl!=null&&stats[model]?.large>p.fl)return 'Save your work before a big request. A large prompt could use the rest of your allowance.'
  if(calendar.unallocated>.05)return 'Your available hours may be too short to reach your weekly goal.'
  if(calendar.today.amount<.05)return 'You can stop for today. Pace will recalculate tomorrow.'
  return 'Watch the weekly percentage above. Stop when it reaches today’s target.'
}
function range(start,end){
  return time(start)+' – '+(new Date(end*1000).getHours()===0&&new Date(end*1000).getMinutes()===0?'midnight':time(end))
}
function todayView(){
  const {today,spent}=calendar
  const amount=today.amount
  const total=spent+amount
  const closed=today.end<=today.from
  const count=promptCount(amount)
  const title=!p.need?'Weekly goal reached':closed?'No hours left today':amount<.05?'Today’s goal reached':'Still to use today'
  const windows=today.slots.map((slot,i)=>`<div class="row slot"><span>${range(slot.start,slot.end)}</span><b class="purple">${slot.start<d.five.resetsAt?'Current · ':'Estimated · '}${slot.balance}% left</b></div>`).join('')
  return `<div class="grid split"><section class="stack plan">
    <div class="between"><h2>${title}</h2>${go('Settings','Edit hours')}</div>
    <div class="flex numbers"><div class="big">${percent(amount)}</div><span class="muted">of your weekly limit</span></div>
    <div class="between"><span>Weekly balance now <b>${p.wl}%</b></span><span>Aim for <b class="mint">${percent(today.goal)} left</b></span></div>
    <div class="progress"><div style="width:${total?100*spent/total:100}%"></div></div>
    <div class="between small"><span>${percent(spent)} used today</span><span>${percent(total)} planned today</span></div>
    <p>${advice()}</p>
  </section><section class="stack"><h2>${count==='Learning'?'Learning your prompt size':count==='Under 1'?'Less than one typical prompt':count+' more prompts'}</h2>
    <p>${esc(nameOf(model))} · ${costFor(model)?'About '+percent(costFor(model))+' of the week per prompt.':'Needs five measurable prompts and a visible change in usage.'}</p>
    <div class="foot"><h3>${closed?'Outside your hours':d.five?'5-hour windows today':'Available today'}</h3>
    ${closed?'See This week for your next work time.':windows||range(today.from,today.end)}
    ${windows?'<p class="small">Later windows assume you start as soon as you’re free. Times can shift.</p>':''}</div>
  </section></div>`
}
function weekView(){
  const cost=costFor(model)
  let cumulative=0
  const rows=calendar.days.map((row,i)=>{
    const prior=cumulative
    cumulative+=row.amount
    const prompts=cost?Math.round(cumulative/cost)-Math.round(prior/cost):null
    const label=i?new Date(row.day*1000).toLocaleDateString('en-US',{weekday:'short',day:'numeric',month:'short'}):'Today'
    return `<tr><td>${label}</td><td>${row.from<row.end?range(row.from,row.end):'No time left'}</td><td><span class="bar" style="width:${90*row.amount/Math.max(1,...calendar.days.map(r=>r.amount))}px"></span>${percent(row.amount)}</td><td>${prompts==null?'—':prompts}</td><td>${percent(row.goal)}</td></tr>`
  }).join('')
  return `<section class="stack"><div class="between"><h2>By ${full(d.week.resetsAt)}</h2>${go('Settings','Edit goal & hours')}</div>
  <div class="summary"><div><small>Weekly balance to spend</small><h2 class="mint">${percent(p.need)} · finish at ${s.reserve}%</h2></div><div><small>Prompts to your goal</small><h2>${promptCount(p.need)}</h2></div><div><small>Prompts to reach 0%</small><h2>${promptCount(p.wl)}</h2></div></div>
  <table><thead><tr><th>Day</th><th>Time left to work</th><th>Use from weekly limit</th><th>≈ Prompts</th><th>End day with</th></tr></thead><tbody>${rows}</tbody></table>
  <p>${esc(nameOf(model))} · ${cost?'Prompt counts are rounded. Larger tasks can use much more.':'Learning your average cost.'} Longer evenings get a larger share. Your plan updates after each sync.</p></section>`
}
function overview(){
  const view=s.period==='week'
  return `<div class="grid">${meter(d.week,true)}${meter(d.five,false)}</div>
  ${p.ready&&!error?`<div class="between"><div class="switch"><button data-view="today" aria-pressed="${!view}">Today</button><button data-view="week" aria-pressed="${view}">This week</button></div>
  <div class="flex"><span class="small">Forecast using</span>${select('mode',[['auto','Auto · '+nameOf(choose({...s,mode:'auto'},stats,p))],...picks()],s.mode)}${go('Models','Compare')}</div></div>
  ${view?weekView():todayView()}
  ${calendar.unallocated>.05?`<div class="note">Even with full use of each available window, about ${percent(calendar.unallocated)} of your week may go unused above your goal.</div>`:''}`:`<div class="note">${advice()} ${link('usage','Check Codex Usage')}</div>`}
  ${d.count>0?`<section class="between strip"><div class="flex"><span class="symbol warn">${icon('Resets',21)}</span><div><h3>${esc(p.credit?.title||'Earned reset')} <small> · ${d.count} available</small></h3><p>${creditText()} ${d.armed?' · Auto-use at '+d.armedAt+'%':' · Manual use'}</p>
  ${calendar?.milestone?`<p>${calendar.earlyTotal?'To use this reset, bring both limits down to':'No time scheduled to reach'} ${s.threshold}% by ${full(calendar.milestone.deadline)}. Weekly goal · ${s.reserve}% left.</p>`:''}</div></div>${go('Resets','Review')}</section>`:''}
  <div class="between small"><span>One prompt means one message you send. Extra tool calls count as part of that prompt.</span>${go('Guide','How it works')}</div>`
}
const grades=['Choose a score','1 · Unusable','2 · Major changes','3 · Some changes','4 · Almost right','5 · Exactly right']
function comparison(){
  const options=picks()
  const rows=[...new Set([s.leftModel,s.rightModel,...Object.keys(stats),...s.ratings.map(r=>r.name)])]
  const table=rows.map(n=>{
    const data=stats[n]
    const scores=s.ratings.filter(r=>r.name===n&&r.task===s.task)
    return `<tr><td>${esc(nameOf(n))}</td><td>${data?.n||0}</td><td>${percent(data?.cost)}</td><td>${percent(costFor(n))}</td><td>${scores.length?num(mean(scores.map(r=>r.rating)))+'/5':'—'}</td></tr>`
  }).join('')
  function card(k){
    const name=s[k],data=stats[name]
    return `<section class="stack comparisonCard"><div class="between">${select(k,options,name)}<span class="forecastFlag" ${name===model?'':'aria-hidden="true"'}>${badge('In use for estimates')}</span></div>
      <div class="row"><span>Weekly cost per prompt</span><b class="mint">${costFor(name)?'≈ '+percent(costFor(name)):'Learning'}</b></div>
      <div class="row"><span>Prompts left in today’s plan</span><b>${calendar?promptCount(calendar.today.amount,name):'—'}</b></div>
      <div class="row"><span>Prompts to weekly goal</span><b>${calendar?promptCount(p.need,name):'—'}</b></div>
      <div class="between"><small>${data?.measured||0} measured prompt${data?.measured===1?'':'s'}${!costFor(name)?' · Needs 5 and a usage change':''}</small><button data-pin="${k}">Use for forecast</button></div></section>`
  }
  const history=s.ratings.map((r,i)=>`<div class="row saved"><div><b>${esc(nameOf(r.name))} · ${esc(r.task)}</b><p>${r.rating}/5 · ${grades[r.rating].slice(4)} · ${r.fixes} follow-up corrections ${r.at?' · '+full(r.at):' · Earlier rating'}</p></div><button data-remove="${i}">Remove</button></div>`).reverse().join('')
  return `<section class="stack"><div class="between"><h2>Task and forecast model</h2><div class="flex">${select('task',tasks,s.task)}${select('mode',[['auto','Auto · '+nameOf(choose({...s,mode:'auto'},stats,p))],...options],s.mode)}</div></div>
  <p>${sparkle} marks the model Pace recommends for this task. Choose two models below. Changing the forecast updates Pace’s estimates. Select the actual model and effort in Codex.</p></section>
  <div class="grid">${card('leftModel')}${card('rightModel')}</div>
  <section class="stack"><h2>Rate an answer you received</h2>
  <p>Choose the model and effort you used in Codex. Score how well its answer matched your request. Count extra messages you sent to correct mistakes.</p>
  <div class="form"><label>Model and effort${select('trial',options,model)}</label><label>How good was the answer?${picker('rating',grades,'Answer score')}</label><label>Corrections requested${picker('fixes',Array.from({length:21},(_,i)=>String(i)),'Corrections requested')}</label><button class="primary" data-act="rate">Save rating</button></div>
  <p class="small">This rating is for ${s.task}. Auto starts using your feedback once two models each have two ratings for this task. Better answers and fewer corrections help a model rank higher.</p>
  ${history?`<h3>Saved ratings (${s.ratings.length})</h3><div class="history">${history}</div>`:''}</section>
  <section class="stack"><h2>Your last 35 days</h2><p>One completed request counts as one prompt, even when Codex runs several tools. Each cost is the average share of that limit used by one prompt.</p>
  <table><thead><tr><th>Model and effort</th><th>Prompts</th><th>5-hour cost</th><th>Weekly cost</th><th>${s.task} score</th></tr></thead><tbody>${table}</tbody></table>
  <p class="small">A dash means there’s too little data. Pace needs five measurable prompts and a change in usage. Different tasks, rounding and other activity can affect averages. ${d.logs.partial?'Some local files were unavailable.':''}</p></section>`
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
 <p>${p.bonus&&!p.redeem&&!error?`For the first expiring reset, aim to use at least ${num(p.bonus.cost)} weekly points by ${full(p.bonus.deadline)}. ${p.bonus.possible?'The five-hour window also needs to be low at redemption.':'Your estimated window capacity may be too small.'}`:'Pace keeps earned resets separate from your current allowance until Codex confirms a redemption. It recalculates your budget using the new timers.'}</p>
 ${p.bonus&&p.wl>s.threshold+p.bonus.finalWindow?`<p>For a fresh final window, start with about <b>${num(s.threshold+p.bonus.finalWindow)}% weekly left</b>. Using ${100-s.threshold}% of that window could then bring both limits near ${s.threshold}%. Leave time to verify before expiry.</p>`:''}
 <p>Expiry reminders appear within 24 hours when alerts are enabled. Pace must be running. A credit can expire unused if the thresholds aren’t met.</p></section></div>`
}
function hours(from,to){
  const values=[]
  for(let i=from;i<=to;i+=15){
    const label=i===1440?'Midnight':time(new Date(2026,0,1,0,i).getTime()/1000)
    values.push([i,label])
  }
  return values
}
function settings(){
 const row=(k,title,note,values)=>`<div class="row"><div><h3>${title}</h3><p>${note}</p></div>${values?select(k,values,s[k]):`<input type="checkbox" aria-label="${title}" id="${k}" ${s[k]?'checked':''}>`}</div>`
 return `${d?`<section class="stack"><h2>Planning</h2>
 ${row('reserve','Weekly goal','How much you want left immediately before reset.',[0,1,2,3,5,10].map(x=>[x,x+'%']))}
 ${row('begin','Free from','Daily start time in your local time zone.',hours(0,s.finish-15))}
 ${row('finish','Finish by','Choose midnight to use the whole evening.',hours(s.begin+15,1440))}
 ${row('warning','Large task warning','Show a caution when either window is at or below this level.',[5,10,15,20,25].map(x=>[x,x+'%']))}
 ${row('threshold','Earned reset threshold','Both windows must be at or below this level.',[0,1,5,10,15,20,25].map(x=>[x,x+'%']))}
 ${row('planCredits','Plan for expiring resets','Plan extra work before expiry when both balances need to reach the reset threshold. This does not enable redemption.')}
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
 ['How much should I use today?', 'Today splits your weekly balance across the work hours in Settings. A short final evening gets a smaller share. Pace subtracts usage since today’s first reading and moves missed work to later days. If you use 10% of your week starting at 52%, stop at 42%.'],
 ['How are prompts counted?', 'A prompt is a request you send. Pace counts completed requests in local Codex history. Tool calls inside one reply count together. A follow-up correction is another prompt. Pace estimates weekly cost from average five-hour use per prompt and your measured conversion.'],
 ['How do resets affect my day?', 'The weekly goal is what you want left at the regular reset. A separate checkpoint can bring both balances low enough to spend an earned reset before it expires. Pace estimates possible windows within your hours, assuming you can use even a partial window fully. Check live balances before starting a big task.'],
 ['What happens at zero or mid-task?',`OpenAI says eligible requests can use purchased credits after included usage runs out. There is no guarantee of uninterrupted completion or automatic resumption. Save a checkpoint and ask for a short handoff before a large change. Check the usage page and review unfinished work before continuing. Pace waits for fresh readings after a reset and never assumes the new balance.`],
 ['Does Astra Medium equal Sol High?',`No published equivalence. At Standard speed, the published purchased-credit rates for GPT-6.3 Astra are four times GPT-6.2 Sol’s for equal input, cached input and output. Included usage can differ. Fast mode is listed at twice Standard for both. Model, context, effort, caching, tools and task length all matter. Compare actual outcomes in Models. Ratings subtract half a point per fix, then 0.05 per observed five-hour point (0.3 when low). An unmeasured cost has no penalty.`],
 ['Does Work count?', 'The meters show the shared allowance Codex reports, including eligible Work usage. Model averages use completed requests from this account’s local history over 35 days. Cloud-only work can move your balance without adding a model sample. Tool calls and other simultaneous activity can affect the estimates.'],
 ['What does Pace access?',`The signed-in Codex app server supplies account limits and reset credits. Pace scans matching local session metadata from the last 35 days for timestamps, usage, models, effort and token totals. Gaps in session history stay unmeasured. Local settings, credit details, readings and a small status summary remain on this PC. GitHub receives normal release checks. No prompt text, account data or usage goes to the public repository.`]]
 return `${a?`<section class="between"><div><div class="label mint">Measured conversion</div><h2>${a.ratio?'≈ '+num(a.ratio)+' weekly points per full 5-hour window':'Collecting window history'}</h2><p>${a.n} qualifying windows · ${s.ratio?'Manual override is active':'Automatic estimate'}</p></div>${go('Settings','Adjust')}</section>`:''}
 <section>${topics.map(([q,r],i)=>`<details ${i===0?'open':''}><summary>${q}</summary><p>${r}</p></details>`).join('')}</section>
 <section class="stack"><h2>Official OpenAI documentation</h2><div class="flex" style="flex-wrap:wrap;gap:24px">${link('pricing','Limits and pricing')}${link('models','Choosing models')}${link('server','App server')}${link('usage','My usage')}</div></section>`
}
function render(){
 closePicker()
 header()
 $('tooltip').hidden=true
 $('alert').innerHTML=error?`<div class="between note"><span>${esc(error)} ${d?'Showing the last reading.':''}</span><button data-act="refresh">Retry</button></div>`:''
 const title=({Overview:'Usage overview',Models:'Compare models',Resets:'Reset credits',Guide:'Usage guide',Settings:'Settings'})[tab]
 if(d){
  p=plan(d,s,now());model=choose(s,stats,p);calendar=p.ready&&!error?schedule(d,s,p,now()):null
 }
 let html=tab==='Guide'?guide():tab==='Settings'?settings():!d?`<section class="empty stack"><h2>${error?'Codex unavailable':'Reading your limits…'}</h2><p>${error?'Open Codex and sign in with ChatGPT. Pace requires a recent Codex desktop installation or codex.exe on PATH.':'Connecting to your local Codex app server'}</p>${error?link('usage','Open Usage'):''}</section>`:tab==='Overview'?overview():tab==='Models'?comparison():resets()
 $('main').innerHTML=`<div class="between title"><h1>${title}</h1>${d?`<div class="flex small"><i class="dot ${error?'warn':'mint'}"></i>${error?'Last reading':'Synced'} ${time(d.now)} · Local time</div>`:''}</div>`+html
 tick()

}
function tick(){
 if(pendingReading&&!activePicker){
   const data=pendingReading
   pendingReading=null
   receive(data)
   return
 }
 let t=now()
 document.querySelectorAll('[data-timer]').forEach(el=>el.textContent=+el.dataset.timer?duration(+el.dataset.timer-t):'Unknown')
 if(d&&!syncing&&t-lastRefresh>90&&[d.week,d.five].some(w=>w?.resetsAt&&w.resetsAt<=t)){
    lastRefresh=t;send('refresh')
 }
}
function reminders(previous){
 const t=now()
 let summary=`Pace reading at ${new Date(d.now*1000).toISOString()}. Weekly ${percent(p.wl)} left, reset ${full(d.week?.resetsAt)}. Five-hour ${percent(p.fl)} left, reset ${full(d.five?.resetsAt)}. ${p.ready?'Today, use '+percent(calendar.today.amount)+' of the week to finish at '+percent(calendar.today.goal)+'. '+advice():'Waiting for new limits.'} ${d.count>0?creditText():''}`
 send('summary',summary)
 if(!s.alerts)return
 const notify=(id,text,interval=21600)=>{
   const k='notify-'+d.key+id
   if(t-Number(localStorage.getItem(k))>=interval){send('notify',text);localStorage.setItem(k,String(t))}
 }
 if(d.items.some(c=>c.expiresAt>t&&c.expiresAt-t<=DAY))notify('expiry','An earned reset expires within 24 hours. Review Resets in Pace.')
 else if(p.redeem&&p.credit)notify('redeem','Both limits are low. You have a reset to review.')
 else if(p.ready&&(p.low||p.blocked))notify('low',advice())
 else if(p.ready&&(p.risk||calendar.unallocated>.05))notify('risk',advice())
 else if(previous&&previous.key===d.key&&[d.week,d.five].some((w,i)=>w&&w.resetsAt>t&&[previous.week,previous.five][i]?.resetsAt<=t))notify('reset','Codex reports a new limit window. Check today’s updated target.',3600)
 else if(p.ready&&calendar.today.amount>0&&calendar.today.from===t&&p.gap>5)notify('pace','You have room for about '+percent(calendar.today.amount)+' of your weekly allowance today.',86400)
}
document.addEventListener('click',e=>{
 let b=e.target.closest('button')
 if(!b)return
 if(b.dataset.picker){openPicker(b);return}
 let {act,tab:next,link:to,redeem,arm}=b.dataset
 if(arm!=null&&!syncing){const id=d.items[+arm]?.id;send('arm',!id||id===d.armed?'':id,{key:d.key,threshold:s.threshold})}
 if(b.dataset.view){s.period=b.dataset.view;save();render()}
 if(b.dataset.pin){$('mode').value=s[b.dataset.pin];$('mode').dispatchEvent(new Event('change',{bubbles:true}));toast('Forecast updated')}
 if(b.dataset.remove!=null){
   const index=Number(b.dataset.remove)
   s.ratings.splice(index,1);save();render();toast('Rating removed')
 }
 if(act==='showUpdate'){
   tab='Settings'
   render()
   const install=document.querySelector('[data-act="install"]')
   install?.scrollIntoView({block:'center'})
   install?.focus({preventScroll:true})
   return
 }
 if(next){tab=next;render();window.scrollTo(0,0)}
 if(to)send('link',to)
 if(redeem!=null&&p.redeem&&!syncing&&!error)send('redeem',d.items[+redeem].id,{key:d.key,threshold:s.threshold})
 if(act==='refresh'&&!syncing){lastRefresh=now();send('refresh')}
 if(act==='rate'){
   const rating=Number($('rating').value)
   if(!rating){toast('Choose how well the answer matched your request.');$('rating').focus();return}
   s.ratings.push({name:$('trial').value,task:s.task,rating,fixes:Number($('fixes').value),at:now()})
   save();render();toast('Saved '+rating+'/5 for '+s.task)
 }
 if(act==='check'){updateText='Checking GitHub…';render();send('check')}
 if(act==='install'){updating=true;updateText='Downloading and verifying the update…';render();send('install')}
 if(act==='dot')send('copy','Please set up a daily reminder for me at 6 PM local time. On my connected Windows computer read only %LOCALAPPDATA%\\Pace\\status.txt. If it is less than 10 minutes old, notify me on mobile of my Codex usage, today’s work target, and any reset expiring soon. If missing or older, remind me to open Pace. Never redeem credits or start work for me.')
})
document.addEventListener('change',e=>{
 const el=e.target,k=el.id
 const draft=tab==='Models'&&$('trial')?['trial','rating','fixes'].map(id=>[id,$(id).value]):[]
 if(!Object.hasOwn(defaults,k))return
 s[k]=el.type==='checkbox'?el.checked:typeof defaults[k]==='number'?Number(el.value):el.value
 save();render();for(const [id,v] of draft)restoreField(id,v);toast('Saved')
})
let pendingReading=null
window.chrome.webview.addEventListener('message',event=>receive(event.data))
function receive(m){
 if(m.type==='version'){version=m.version;if(['Models','Resets','Guide','Settings'].includes(m.previewTab))tab=m.previewTab;return}
 if(m.type==='notice'){toast(m.text);return}
 if(m.type==='sync'){syncing=true;header();return}
 if(m.type==='update'){
   updating=false;update=m.tag||''
   updateText=m.error?'Could not verify the release. Check your connection or open GitHub.':update?'Version '+update+' is available.':'You’re up to date.'
   if(tab==='Settings'&&!activePicker)render();else header();return
 }
 syncing=false
 if(m.type==='offline'){pendingReading=null;error=m.text;send('summary','Offline. Open Pace to refresh your usage.');render();send('rendered');return}
 if(m.type!=='data')return
 const prev=d
 const editing=prev?.key===m.data.key&&activePicker&&!m.data.outcome
 if(editing){pendingReading=m;return}
 pendingReading=null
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
 if(prev?.key===d.key)for(let [k,v] of draft)restoreField(k,v)
 reminders(prev)
 if(d.auto)send('notify',d.outcome==='reset'||d.outcome==='alreadyRedeemed'?'Automatic reset confirmed. Usage refreshed.':'Auto-use stopped. Review the reset in Pace.')
 if(d.outcome)toast(({reset:'Reset applied. Usage refreshed.',alreadyRedeemed:'Already applied. Usage refreshed.',noCredit:'No credit available.',nothingToReset:'No window eligible.',ineligible:'Your current readings do not meet the reset conditions.'})[d.outcome]||'Review the outcome in Codex Usage.')
 send('rendered')
}
setInterval(tick,1000)
setInterval(()=>{if(tab==='Overview'&&d&&!syncing&&!activePicker)render()},60000)
render();send('ready')
