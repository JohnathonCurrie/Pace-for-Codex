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

const defaults={reserve:1,threshold:10,warning:10,ratio:0,period:'today',leftModel:sol,rightModel:astra,task:'Auto',complexity:'Standard',mode:'auto',ratings:[],alerts:true,tray:false,planCredits:true}
let d,s={...defaults},p,stats={},model,tab='Overview',error='',syncing=true,version='',update='',updating=false,updateText='Checking…',timeout,lastRefresh=0
const names=()=>d?.catalog?.length?d.catalog:[...new Set([sol,astra,'gpt-6.2-sol|high','gpt-6.3-astra|high',...Object.keys(stats)])]
function nameOf(name){
  let [m,e]=name.split('|')
  return (m.replace(/^gpt-([\d.]+)-(\w+)$/,(_,v,n)=>n[0].toUpperCase()+n.slice(1)+' '+v))+' · '+(e==='xhigh'?'Extra high':(e?e[0].toUpperCase()+e.slice(1):'Unknown'))
}
const picks=()=>orderedModels(names()).map(n=>[n,nameOf(n)])
function toast(t){$('toast').textContent=t;clearTimeout(timeout);timeout=setTimeout(()=>$('toast').textContent='',5000)}
function save(){if(d)localStorage.setItem('pace-'+d.key,JSON.stringify(s));send('tray',s.tray?'on':'off')}
function header(){
  $('nav').innerHTML=['Overview','Models','Resets','Guide'].map(t=>`<button class="${t===tab?'active':''}" data-tab="${t}">${icon(t)} ${t}${t==='Resets'?`<b class="mint count">${d?.count>0?d.count:''}</b>`:''}</button>`).join('')
  $('actions').innerHTML=`${update?`<button class="primary release" data-act="showUpdate">Update Available</button>`:''}${d?`<span class="badge">${esc(d.plan?.toUpperCase()||'CODEX')}</span>`:''}<button aria-label="Refresh" title="Refresh usage" class="icon ${syncing?'spin':''}" data-act="refresh">${icon('refresh',18)}</button><button title="Settings" aria-label="Settings" class="icon ${tab==='Settings'?'active':''}" data-tab="Settings">${icon('Settings',20)}</button>`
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
const taskChoices=[
  ['Question','Ask a general question'],
  ['TaskQuestion','Ask about current work'],
  ['Feedback','Share feedback'],
  ['PlanApp','Plan a new app'],
  ['Plan','Plan an existing project'],
  ['Research','Research'],
  ['Build','Build the first version'],
  ['Add','Add a feature'],
  ['Change','Change existing work'],
  ['Debug','Find a bug'],
  ['Fix','Correct an answer'],
  ['Review','Review work'],
  ['Recheck','Check again'],
  ['Release','Release existing changes']
]
const taskTitle=task=>taskChoices.find(x=>x[0]===task)?.[1]||'General work'
const cost5=name=>p.byTask[name]?.cost||p.related?.[name]?.cost||stats[name]?.cost
const costFor=name=>p.ratio&&cost5(name)?cost5(name)*p.ratio/100:null
function sourceFor(name){
  const row=p.byTask[name]
  if(row?.cost)return row.sizeMatched?'similar-length prompts for this task':'similar prompts'
  const related=p.related?.[name]
  if(related?.cost)return related.sizeMatched?'similar-length '+p.relatedLabel+' prompts':p.relatedLabel+' prompts while Pace learns this task'
  return stats[name]?.cost?'all tasks on this model and effort':''
}
function nextPrompt(){
  const {name,learned,count}=p.rec
  const row=p.byTask[name]
  const automatic=s.task==='Auto'
  const reason=learned?`Compared ${count} options for this task using cost, fixes and rechecks.`:
    s.complexity==='Complex'?'For work with many moving parts, start with more reasoning.':
    s.complexity==='Small'?'For a small, clear request, start with moderate effort.':
    p.low?'With little allowance left, split the job into small steps.':
    p.task==='Feedback'?'Use this for impressions and suggestions about the result.':
    ['Question','TaskQuestion'].includes(p.task)?'Start with moderate effort for a straightforward answer.':
    ['Build','Debug','Fix'].includes(p.task)?'Start here for new builds and hard-to-trace mistakes.':
    ['Add','Review','Recheck'].includes(p.task)?'Allow extra reasoning for changes that need checking.':'Start here for a focused plan or revision.'
  const tooBig=p.ready&&(cost5(name)>p.fl&&p.fl!=null||costFor(name)>p.wl)
  const caution=tooBig?'One average prompt may exceed a remaining limit. Save a checkpoint and wait for a refill.':
    p.ready&&(p.low||stats[name]?.large>p.fl&&p.fl!=null)?'Save your work first. A large prompt may use the remaining allowance.':''
  const context=d.logs.context
  const label=context?.tagged?'Label':'Detected'
  const detail=automatic?(p.task==='Other'?'Choose a task for a closer match. ':label+' from '+(context.work?'Work':'Codex')+' · '+esc(nameOf(context.name))+'. '):''
  return `<section class="coach">
    <div class="between"><div class="flex"><h2>Next prompt</h2>${badge(learned?'From your history':'Starting suggestion')}</div><div class="flex coach-actions"><button class="link" data-act="labels" aria-haspopup="dialog" aria-controls="labels">Prompt labels</button>${tab==='Models'?go('Overview','View plan'):go('Models','Compare models')}</div></div>
    <div class="selectors"><label>What are you doing?${select('task',[['Auto','Auto · '+taskTitle(p.detected)],...taskChoices],s.task)}</label>
    <label>How involved is it?${select('complexity',['Complex','Standard','Small'],s.complexity,'Task complexity')}</label>
    <div class="suggestion"><small>Recommended in Codex</small><h2>${sparkle} ${esc(nameOf(name))}</h2></div>
    <div><small>Weekly cost per prompt</small><h2 class="mint">${costFor(name)?'≈ '+percent(costFor(name)):'Learning'}</h2></div></div>
    ${caution?`<p class="warn">${caution}</p>`:''}
    <p class="small">${detail}${reason} ${costFor(name)?'Cost uses '+sourceFor(name)+'.':'Pace needs five measurable prompts.'}${row?.cached!=null?' '+percent(row.cached)+' of input was cached for this task.':''} Select the model in Codex.</p>
  </section>`
}
function resetPlan(){
  const a=calendar?.milestone
  if(!a){
    const note=p.creditWarning||(s.planCredits&&p.credit?.expiresAt<=d.week?.resetsAt&&!p.ratio?'Waiting for a five-hour to weekly estimate. Set a manual estimate in Settings if needed.':'')
    return note?`<div class="note">${note}</div>`:''
  }
  const {total,tight,phases,warning}=calendar
  return `<section class="refill stack">
    <div class="between"><h2>${a.cost?'Aim to reset by '+full(a.deadline):'Both limits are ready for a reset'}</h2>${tab==='Resets'?badge(d.armed?'Auto-use on':'Manual use',!d.armed):go('Resets','Review reset'+(phases.length>1?'s':''))}</div>
    <div class="stages">${phases.map((x,i)=>`<div><small>Before reset ${i+1} · ${full(x.deadline)}</small><h3>Use ${num(x.cost)} weekly points</h3><p>Both limits at ${x.limit}% or less</p></div>`).join('')}
    <div><small>After refill · by ${full(d.week.resetsAt)}</small><h3>Use ${100-s.reserve} weekly points</h3><p>Finish at ${s.reserve}% weekly</p></div>
    <div><small>Total if refilled</small><h3 class="mint">${num(total)} weekly points</h3><p>≈ ${num(total/p.ratio)} full 5-hour allowances</p></div></div>
    ${warning?`<p class="warn">${warning}</p>`:''}
    <p class="small">${tight?'Tight schedule. Some windows are short and may need near-full use. ':''}Assumes a full refill and the same weekly deadline. Pace checks both timers again after use. ${d.armed?'Auto-use covers one credit.':'Use the reset manually or enable auto-use in Resets.'}</p>
  </section>`
}
function promptCount(amount,name=model){
  if(amount<.0001)return '0'
  const cost=costFor(name)
  if(!cost)return 'Learning'
  return amount<cost?'Under 1':'≈ '+Math.round(amount/cost)
}
function advice(){
  if(!p.ready||error)return 'Waiting for a fresh reading.'
  if(calendar?.milestone&&calendar.milestone.cost<.01)return 'Both balances are low. Review your reset now before more work.'
  if(p.blocked)return 'Check Codex Usage before continuing. Further work could use purchased credits.'
  if(calendar?.milestone){
    const m=calendar.milestone
    if(calendar.today.resets.length)return 'First reach '+m.limit+'% or less on both meters. Reset by '+time(m.deadline)+', then check the new balances.'
    return 'Aim for '+percent(calendar.today.goal)+' weekly left today. Plan to reset by '+full(m.deadline)+'.'
  }
  if(p.creditWarning)return p.creditWarning
  if(!p.need)return 'You’ve reached your weekly goal.'
  if(p.low||p.fl!=null&&stats[model]?.large>p.fl)return 'Save your work before a big request. A large prompt could use the rest of your allowance.'
  if(calendar.unallocated>.05)return 'The remaining five-hour windows may not have enough capacity to reach your weekly goal.'
  if(calendar.today.amount<.05)return 'Check the remaining windows. Pace adjusts your targets after each sync.'
  return 'Follow the current window target. Any unused work rolls into the remaining windows.'
}
function range(start,end){
  return time(start)+' – '+(new Date(end*1000).getHours()===0&&new Date(end*1000).getMinutes()===0?'midnight':time(end))
}
function todayView(){
  const {today,spent}=calendar
  const amount=today.amount
  const total=spent+amount
  const before=today.resets?.[0]
  const count=promptCount(amount)
  const title=before?.cost===0?'Ready to reset':calendar.milestone?'Still to use today':!p.need?'Weekly goal reached':amount<.05?'Today’s goal reached':'Still to use today'
  const windows=calendar.slots.map(slot=>`<div class="window-entry"><div class="row slot"><span>${date(slot.start)} · ${range(slot.start,slot.end)}${slot.start<d.five.resetsAt?' · Now':''}</span><b class="purple">${p.ratio?'Use ≈ '+percent(slot.amount*100/p.ratio):slot.balance+'% left'}</b></div>${calendar.phases.some(phase=>phase.deadline===slot.end)?'<div class="mint small">Use reset here · check both limits</div>':''}</div>`).join('')
  return `<div class="stack plan">
    <h2>${title}</h2>
    <div class="flex numbers"><div class="big">${percent(amount)}</div><span class="muted">of your weekly limit${today.slots.some(x=>x.phase>0&&x.amount>0)?' including refill':''}</span></div>
    <div class="between"><span>Weekly balance now <b>${p.wl}%</b></span><span>${before?"Before reset":"Aim for"} <b class="mint">${percent(before?.goal??today.goal)} left</b></span></div>
    <div class="progress"><div style="width:${total?100*spent/total:100}%"></div></div>
    <div class="between small"><span>${percent(spent)} used today</span><span>${percent(total)} planned today</span></div>
    <p>${advice()}</p>
  </div><div class="stack prompt-plan"><h2>${count==='Learning'?'Learning your prompt size':count==='Under 1'?'Less than one typical prompt':count+' more prompts today'}</h2>
    <p>${esc(nameOf(model))} · ${costFor(model)?'About '+percent(costFor(model))+' of the week per prompt from '+sourceFor(model)+'.':'Needs five measurable prompts and a visible change in usage.'}</p>
    <div class="foot"><h3 id="window-heading">5-hour windows until weekly reset</h3>
    ${windows?`<div id="window-frame" class="window-frame"><div id="window-list" class="window-list" tabindex="0" role="region" aria-labelledby="window-heading">${windows}</div></div>
    <p class="small">${p.ratio?'Targets use the 5-hour allowance. ':''}Future windows are estimated.</p>`:'<p class="small">Waiting for a 5-hour window from Codex.</p>'}</div>
  </div>`
}
function weekView(){
  const cost=costFor(model)
  let cumulative=0
  const rows=calendar.days.map((row,i)=>{
    const prior=cumulative
    cumulative+=row.amount
    const prompts=cost?Math.round(cumulative/cost)-Math.round(prior/cost):null
    const label=i?new Date(row.day*1000).toLocaleDateString('en-US',{weekday:'short',day:'numeric',month:'short'}):'Today'
    return `<tr><td>${label}${row.resets?.map(r=>'<br><small class="mint">Reset by '+time(r.deadline)+'</small>').join('')||''}</td><td>${row.slots.length}</td><td><span class="bar" style="width:${90*row.amount/Math.max(1,...calendar.days.map(r=>r.amount))}px"></span>${percent(row.amount)}</td><td>${prompts==null?'—':prompts}</td><td>${row.resets?.length?percent(row.resets[0].goal)+' → ':''}${percent(row.goal)}</td></tr>`
  }).join('')
  return `<div class="stack week-plan">
  <div class="summary"><div><small>Planned weekly usage</small><h2 class="mint">${num(calendar.total)} points · finish at ${s.reserve}%</h2></div><div><small>Prompts to your goal</small><h2>${promptCount(calendar.total)}</h2></div><div><small>Prompts to reach 0%</small><h2>${promptCount(calendar.total+s.reserve)}</h2></div></div>
  <div class="scrollTable"><table><thead><tr><th>Day</th><th>Windows starting</th><th>Use from weekly limit</th><th>≈ Prompts</th><th>End day with</th></tr></thead><tbody>${rows}</tbody></table></div>
  <p>${esc(nameOf(model))} · ${cost?'Prompt counts are rounded. Larger tasks can use much more.':'Learning your average cost.'} ${calendar.milestone?"Totals include the planned refill. One point is 1% of a full week.":"Targets are grouped by the day each window starts."} Your plan updates after each sync.</p></div>`
}
function overview(){
  const view=s.period==='week'
  return `<div class="grid">${meter(d.week,true)}${meter(d.five,false)}</div>
  ${p.ready&&!error?`${nextPrompt()}
  ${resetPlan()}
  <section class="forecast-board ${view?'weekly':'daily'}" aria-label="Usage forecast">
    <div class="forecast-tools">
      <div class="switch" role="group" aria-label="Forecast period">
        <button data-view="today" aria-pressed="${!view}">Today</button>
        <button data-view="week" aria-pressed="${view}">This week</button>
      </div>
      ${go('Settings','Edit goal')}
      ${forecast()}
    </div>
    ${view?`<h2 class="deadline">By ${full(d.week.resetsAt)}</h2>${weekView()}`:todayView()}
  </section>
  ${calendar.unallocated>.05?`<div class="note">Even with full use of each available window, about ${percent(calendar.unallocated)} of your week may go unused above your goal.</div>`:''}`:`<div class="note">${advice()} ${link('usage','Check Codex Usage')}</div>`}
  ${d.count>0&&!calendar?.milestone?`<section class="between strip"><div class="flex"><span class="symbol warn">${icon('Resets',21)}</span><div><h3>${esc(p.credit?.title||'Earned reset')} <small> · ${d.count} available</small></h3><p>${creditText()} ${d.armed?' · Auto-use at '+d.armedAt+'%':' · Manual use'}</p>
</div></div>${go('Resets','Review')}</section>`:''}
  <div class="between small"><span>One prompt means one message you send. Extra tool calls count as part of that prompt.</span>${go('Guide','How it works')}</div>`
}
function comparison(){
  const options=picks(),history=d.logs.learning
  const rows=[...new Set([...Object.keys(stats),...Object.keys(p.byTask)])]
  const count=rows.reduce((a,n)=>a+(p.byTask[n]?.n||0),0)
  const grouped={}
  for(const [,task,c] of [...(history?.recent||[]),...(history?.older||[])]){
    const group=grouped[task]??=Array(11).fill(0)
    for(let i=0;i<group.length;i++)group[i]+=c[i]||0
  }
  const largest=Math.max(1,...Object.values(grouped).map(c=>c[0]))
  const breakdown=Object.entries(grouped).sort((a,b)=>b[1][0]-a[1][0]).map(([task,c])=>
    '<tr><td>'+taskTitle(task)+'</td><td><span class="bar" style="width:'+90*c[0]/largest+'px"></span>'+c[0]+'</td>'+
    '<td>'+c[1]+'</td><td>'+c[2]+'</td><td>'+c[10]+'</td><td>'+c[3]+'</td><td>'+c[9]+'</td><td>'+c[6].toLocaleString()+'</td></tr>').join('')
  const results=rows.filter(n=>p.byTask[n]).sort((a,b)=>p.byTask[b].n-p.byTask[a].n).map(n=>{
    const r=p.byTask[n]
    return `<tr><td>${esc(nameOf(n))} ${n===p.rec.name?sparkle:''}${p.catalog.length&&!p.catalog.includes(n)?' · Past':''}</td>
    <td><span class="bar" style="width:${80*r.n/Math.max(count,1)}px"></span>${r.n}</td><td>${r.fixes}</td><td>${r.checks}</td><td>${r.failed}</td><td>${r.stops}</td><td>${percent(r.cached)}</td><td>${percent(r.cost&&p.ratio?r.cost*p.ratio/100:null)}</td></tr>`
  }).join('')
  const table=Object.entries(stats).sort((a,b)=>b[1].n-a[1].n).map(([n,data])=>`<tr><td>${esc(nameOf(n))}</td><td>${data.n}</td><td>${data.measured}</td><td>${percent(data.cost)}</td><td>${percent(data.cost&&p.ratio?data.cost*p.ratio/100:null)}</td></tr>`).join('')
  function card(k){
    const name=s[k],r=p.byTask[name]
    return `<section class="stack comparisonCard"><div class="between">${select(k,options,name)}<span class="forecastFlag" ${name===model?'':'aria-hidden="true"'}>${badge('In use for estimates')}</span></div>
      <div class="row"><span>Weekly cost per prompt</span><b class="mint">${costFor(name)?'≈ '+percent(costFor(name)):'Learning'}</b></div>
      <div class="row"><span>Prompts left in today’s plan</span><b>${calendar?promptCount(calendar.today.amount,name):'—'}</b></div>
      <div class="row"><span>Prompts to weekly goal</span><b>${calendar?promptCount(calendar.total,name):'—'}</b></div>
      <div class="row"><span>Similar prompts · fixes · rechecks</span><b>${r?.n||0} · ${r?.fixes||0} · ${r?.checks||0}</b></div>
      <div class="between"><small>${sourceFor(name)?'Based on '+sourceFor(name):'Needs 5 readings and a usage change'}</small><button data-pin="${k}">Use for forecast</button></div></section>`
  }
  const saved=s.ratings.map((r,i)=>`<div class="row saved"><div><b>${esc(nameOf(r.name))} · ${esc(r.task)}</b><p>${r.rating}/5 · ${r.fixes} follow-up corrections ${r.at?' · '+full(r.at):''}</p></div><button data-remove="${i}">Remove</button></div>`).reverse().join('')
  return `${nextPrompt()}
  <div class="between"><p>${p.catalog.length?new Set(p.catalog.map(n=>n.split('|')[0])).size+' models listed by Codex · '+full(d.catalogAt):'Model list unavailable · using fallback choices'}${d.catalogAt&&now()-d.catalogAt>DAY?' · Last known list':''}</p>${forecast()}</div>
  <div class="grid">${card('leftModel')}${card('rightModel')}</div>
  <section class="stack"><div class="between"><h2>${taskTitle(p.task)} · your results</h2>${go('Guide','How labels work')}</div>
  ${results?`<div class="scrollTable"><table><thead><tr><th>Model and effort</th><th>Prompts</th><th>Fixes</th><th>Rechecks</th><th>Failed</th><th>Stopped</th><th>Cached input</th><th>Weekly / prompt</th></tr></thead><tbody>${results}</tbody></table></div>`:'<p>No matching prompts yet. Choose another task or use a label on your next request.</p>'}
  <p class="small">Fixes and rechecks count requests about an earlier answer in the same chat. Failed counts reported failures among fixes. Stopped means interrupted. These clues can miss context. Costs favor recent usage. ${history?'Saved learning · '+num(history.bytes/1024)+' of '+num(history.limit/1024)+' KB.':'Learning history unavailable.'}</p></section>
  <section class="stack"><h2>All tasks · last 35 days</h2>
  <div class="scrollTable"><table><thead><tr><th>Model and effort</th><th>Prompts</th><th>Measured</th><th>5-hour cost</th><th>Weekly cost</th></tr></thead><tbody>${table}</tbody></table></div>
  <p class="small">Each cost is an estimate per prompt. A dash means too little data. Overlapping prompts are excluded from cost estimates. ${d.logs.partial?'Some history could not be read or saved.':''}</p>
  ${breakdown?`<details><summary>Task history · all saved dates</summary><div class="scrollTable"><table><thead><tr><th>Task</th><th>Prompts</th><th>Fixes</th><th>Rechecks</th><th>Failed</th><th>Stopped</th><th>Labeled</th><th>Total tokens</th></tr></thead><tbody>${breakdown}</tbody></table></div><p class="small">Each correction also counts as its own prompt. Tokens include cached input. Text length and token counts are only part of the cost.</p></details>`:''}
  ${saved?`<details><summary>Earlier manual ratings (${s.ratings.length})</summary><p>Saved for reference. Recommendations now use observed follow-ups.</p>${saved}</details>`:''}</section>`
}
function forecast(){
  return `<div class="flex forecast-model"><span class="small">Forecast using</span>${select('mode',[['auto','Auto · '+nameOf(p.rec.name)],...picks()],s.mode)}</div>`
}

function creditText(){
 if(!p.credit)return 'Open Usage to review any offers without details.'
 if(p.redeem&&!error)return 'Both limits are low enough. Review the earliest expiry before using a reset.'
 if(calendar?.milestone)return 'Plan to reset by '+full(calendar.milestone.deadline)+'. Expires '+full(calendar.milestone.expiry)+'.'
 return p.credit.expiresAt?'Next expiry · '+full(p.credit.expiresAt):'No expiry reported.'
}
function resets(){
 return `${resetPlan()}<section class="stack"><div class="between"><h2>Earned resets</h2>${badge(d.count==null?'Count unavailable':d.count+' available')}</div>
 <p>${d.count==null?'Codex did not report an earned reset count.':d.count===0?'No earned resets are available right now. Your regular timers still apply.':creditText()}</p>
 ${d.items.map((c,i)=>`<div class="row"><div><h3>${esc(c.title||c.resetType)}</h3><p>${esc(c.description||'Check Codex Usage for eligibility.')} • ${c.expiresAt?'Expires '+full(c.expiresAt):'No expiry reported'}</p></div>
 ${c.resetType==='codexRateLimits'?`<div class="flex" style="flex-shrink:0">${c.expiresAt?`<button data-arm="${i}" ${error||syncing||d.armed&&d.armed!==c.id?'disabled':''}>${d.armed===c.id?'Disable auto-use':'Enable auto-use'}</button>`:''}<button class="primary" data-redeem="${i}" ${!p.redeem||error||syncing||c.expiresAt&&c.expiresAt<=now()?'disabled':''}>Use reset</button></div>`:link('usage','Review offer')}</div>`).join('')}
 ${d.armed?`<div class="between note">Auto-use is armed for one credit at ${d.armedAt}% or less on both limits. <button data-arm="-1">Disarm</button></div>`:''}
 ${d.count>d.items.length?'<p class="warn">Some details are unavailable. Check Codex Usage for the full list.</p>':''}
 <div class="between foot"><span>Details requested ${full(d.checkedAt)} · Next check after ${full(d.checkedAt+DAY)}</span>${link('usage','Open Usage')}</div></section>
 <div class="grid"><section class="stack"><h2>When to use a reset</h2><p>Both windows must have <b>${s.threshold}% or less left</b>. Pace rechecks them before redeeming. You can approve automatic use once for a specific expiring credit. The threshold is locked when you enable it. Only Codex decides which windows reset.</p>
 <div class="row"><span class="muted">Weekly remaining</span><b>${percent(p.wl)}</b></div><div class="row"><span class="muted">Five-hour remaining</span><b>${percent(p.fl)}</b></div>${go('Settings','Change threshold')}</section>
 <section class="stack"><h2>Why reset early?</h2><p>The expiry is the last chance to use the credit. Waiting until then may leave too few five-hour windows to spend the refill. Pace looks for the first window where both balances can reach your threshold, then reserves time for another full allowance before the weekly reset.</p>
 <p>If an offer lasts into next week, Pace checks whether enough five-hour windows remain then. Unknown offers need a manual review. Keep Pace running for alerts and auto-use.</p></section></div>`
}
function settings(){
 const row=(k,title,note,values)=>`<div class="row"><div><h3>${title}</h3><p>${note}</p></div>${values?select(k,values,s[k]):`<input type="checkbox" aria-label="${title}" id="${k}" ${s[k]?'checked':''}>`}</div>`
 return `${d?`<section class="stack"><h2>Planning</h2>
 ${row('reserve','Weekly goal','How much you want left immediately before reset.',[10,5,3,2,1,0].map(x=>[x,x+'%']))}
 ${row('warning','Large task warning','Show a caution when either window is at or below this level.',[25,20,15,10,5].map(x=>[x,x+'%']))}
 ${row('threshold','Earned reset threshold','Both windows must be at or below this level.',[25,20,15,10,5,1,0].map(x=>[x,x+'%']))}
 ${row('planCredits','Plan for expiring resets','Budget for work before and after full resets that need attention this week. Redemption stays separate.')}
 ${row('ratio','Weekly points per full 5-hour window','Leave on automatic to adapt to your recent readings.',[[0,'Auto · '+num(p.observed.ratio)],...Array.from({length:100},(_,i)=>[100-i,String(100-i)])])}</section>
 <section class="stack"><h2>Reminders</h2>${row('alerts','Windows notifications','Low limits, capacity risks, resets, pace reminders and expiring credits while Pace runs.') }
 ${row('tray','Keep running on close','Double-click the Pace tray icon to return. Right-click it to quit.')}
 <div class="row"><div><h3>Phone reminders with your dot</h3><p>Copy a setup request to your dot. It needs a connected computer, access to the local status file and mobile notifications. No reminder is scheduled by this button.</p></div><button data-act="dot">Copy request</button></div></section>`:''}
 <section class="stack"><div class="row"><div><h2>Pace ${esc(version)}</h2><p id="updateStatus">${esc(updateText)}</p></div><div class="flex">${link('github','GitHub')}<button class="${update?'primary':''}" data-act="${update?'install':'check'}" ${updating?'disabled':''}>${update?'Update & restart':'Check for updates'}</button></div></div><p class="small">Checks GitHub at launch and about every 15 minutes while Pace is running. Settings, ratings and readings stay under %LOCALAPPDATA%\\Pace. No prompts are saved by Pace.</p></section>`
}
function guide(){
 const a=p?.observed
 const topics=[
 ['What does Dot read?', 'While running, Pace updates status.txt every five minutes. LIVE shows the last successful sync in UTC. HOURLY rows record up to six local clock hours with their original sync times. STALE means the reading could not be refreshed or the limits need updating. Missing hours are never filled in. This file does not schedule checks or send messages.'],
 ['What task should I choose?', 'Use [plan-app] to plan a new app, [build] for the first implementation and [add] for a new feature in an existing app. Use [change] to revise an existing feature. Use [release] when the changes are already in source and you only want to ship them. For an addition you also want to ship, use [add] and say whether to publish. Use [task-question] for a question about the work already underway. Auto uses the latest local request from the past day, which may come from a different chat. You can always override it. Selecting a model here only changes the forecast.'],
 ['How does request length affect the estimate?', 'Pace uses the length of the latest matching local request when it has at least five measured prompts of similar length for that task and model. Otherwise it falls back to broader history. New task types can borrow cost estimates from related history while Pace collects enough data. The estimate tells you which history it used. A short request can still need substantial context or tool use.'],
 ['How does Pace learn?', 'A leading label takes priority. Use [feedback] to share impressions. Pace tracks its cost separately and keeps the previous task available for later fixes and rechecks. Without a label, Pace uses keywords. A fix or recheck counts against the preceding task in the same local chat, within seven days. Further checks stay with that task. A new feature or a normal change starts fresh. A stopped prompt does not prove a failure. Background reviews and subagent sessions are excluded. Missing or ambiguous history can affect results.'],
 ['Why this recommendation?', 'Pace starts with a rule of thumb, then compares available options with at least five measurable prompts and some usage for this task. It favors fewer fixes, counts reported failures twice and rechecks a quarter as much as fixes and favors lower cost, especially when low. Older measurements count less. Complex tasks require high effort or above for learned suggestions. Pace cannot judge the actual quality of an answer.'],
 ['Is there a fixed five-hour to weekly ratio?',`OpenAI doesn’t publish a guaranteed conversion. Pace groups readings by both reset times, keeps windows with at least 20 five-hour points of movement and divides total weekly change by total five-hour change. It uses up to 20 recent qualifying windows and needs at least two. Rounding, plan changes, shared work and concurrent sessions can move the estimate. ${a?.ratio?'Your observed range is '+num(a.low)+'–'+num(a.high)+' weekly points per full window.':''}`],
 ['How do I read the forecast?', 'On Overview, choose Today for the weekly percentage still to use today and your remaining five-hour windows. Choose This week for daily targets up to the reset date shown in the center. Forecast using sets the model and effort for prompt estimates in both views. Auto follows the Next prompt recommendation. Picking a model here leaves your Codex settings unchanged.'],
 ['How much should I use today?', 'Pace spreads the remaining weekly target across all five-hour windows through the reset, including overnight. A partly used window gets capped at its remaining allowance. Missed work moves into the windows still available after the next sync.'],
 ['How are prompts counted?', 'A prompt is a request you send. Pace counts completed requests in local Codex history. Tool calls inside one reply count together. A follow-up correction is another prompt. Pace estimates weekly cost from average five-hour use per prompt and your measured conversion.'],
 ["How do resets affect my day?","Pace looks for the first time both balances can be low enough. It works through known full resets in expiry order and looks one week ahead for tight deadlines. Each refill adds a separate stretch of work toward your regular weekly goal. Short windows can count as full allowances, so this is an optimistic estimate. You may need to start earlier. After redemption Pace checks the real timers again. Auto-use requires your approval for each credit."],
 ['What happens at zero or mid-task?',`OpenAI says eligible requests can use purchased credits after included usage runs out. There is no guarantee of uninterrupted completion or automatic resumption. Save a checkpoint and ask for a short handoff before a large change. Check the usage page and review unfinished work before continuing. Pace waits for fresh readings after a reset and never assumes the new balance.`],
 ["Does Astra Medium equal Sol High?","There is no guaranteed equivalence. The starting suggestion uses the task and complexity you choose. For a small revision, try a moderate effort first. A large change across several systems may benefit from higher effort. The cached percentage is the share of past input tokens reused for this task. Pace cannot know which parts of your next prompt will be cached or guarantee a discount."],
 ['Does Work count?', 'The meters show the shared allowance Codex reports, including eligible Work usage. Model averages use completed requests from this account’s local history over 35 days. Cloud-only work can move your balance without adding a model sample. Tool calls and other simultaneous activity can affect the estimates.'],
 ["What does Pace access?","Pace reads usage, model availability and reset details from the signed-in Codex app server. It checks the model list daily. It reads local request text in memory for task clues and keeps only numerical summaries and categories. Recent history covers 35 calendar days. Older counts merge by year, model, effort and task. The compressed file is capped at 512 KB per account and favors recent and available models. Pace never trims your Codex chats. GitHub receives ordinary update checks."]]
 return `<section class="between"><div><h2>Prompt labels</h2><p>Give Pace a hint about your next request. Labels are optional.</p></div><button class="primary" data-act="labels">View & copy labels</button></section>${a?`<section class="between"><div><div class="label mint">Measured conversion</div><h2>${a.ratio?'≈ '+num(a.ratio)+' weekly points per full 5-hour window':'Collecting window history'}</h2><p>${a.n} qualifying windows · ${s.ratio?'Manual override is active':'Automatic estimate'}</p></div>${go('Settings','Adjust')}</section>`:''}
 <section>${topics.map(([q,r],i)=>`<details ${i===0?'open':''}><summary>${q}</summary><p>${r}</p></details>`).join('')}</section>
 <section class="stack"><h2>Official OpenAI documentation</h2><div class="flex" style="flex-wrap:wrap;gap:24px">${link('pricing','Limits and pricing')}${link('models','Choosing models')}${link('server','App server')}${link('usage','My usage')}</div></section>`
}
function updateWindowEdges(){
 const list=$("window-list"),frame=$("window-frame")
 if(!list)return
 frame.classList.toggle("more-above",list.scrollTop>1)
 frame.classList.toggle("more-below",list.scrollTop+list.clientHeight<list.scrollHeight-1)
}
window.addEventListener("resize",updateWindowEdges)

// Leave only enough room below a shorter forecast to keep its controls stationary.
function keepForecastPosition(){
 const main=$('main')
 main.style.minHeight=Math.max(0,scrollY+innerHeight-main.offsetTop)+'px'
}
window.addEventListener('scroll',()=>{
 const main=$('main')
 if(main.style.minHeight && scrollY+innerHeight<main.offsetTop+parseFloat(main.style.minHeight)){
   keepForecastPosition()
 }
},{passive:true})
window.addEventListener('resize',()=>{$('main').style.minHeight=''})
function render(){
 if(tab!=='Overview')$('main').style.minHeight=''
 const oldList=$('window-list')
 const scrollTop=oldList?.scrollTop??0
 const refocus=oldList&&document.activeElement===oldList
 closePicker()
 header()
 $('tooltip').hidden=true
 $('alert').innerHTML=error?`<div class="between note"><span>${esc(error)} ${d?'Showing the last reading.':''}</span><button data-act="refresh">Retry</button></div>`:''
 const title=({Overview:'Usage overview',Models:'Compare models',Resets:'Reset credits',Guide:'Usage guide',Settings:'Settings'})[tab]
 if(d){
  const at=now()
  p=plan(d,s,at)
  p.catalog=d.catalog||[]
  const ctx=d.logs.context
  p.detected=ctx&&at-ctx.at<DAY&&taskChoices.some(([k])=>k===ctx.task)?ctx.task:'Other'
  p.task=s.task==='Auto'?p.detected:s.task
  const requestLength=p.detected!=='Other'&&p.task===p.detected?ctx?.length:0
  p.byTask=taskStats(d.logs.learning,p.task,requestLength)
  const relatedTask=({Question:'Plan',TaskQuestion:'Question',PlanApp:'Plan',Release:'Build'})[p.task]
  p.related=relatedTask?taskStats(d.logs.learning,relatedTask,requestLength):null
  p.relatedLabel=relatedTask==='Plan'?'planning':relatedTask==='Question'?'general question':'first build'
  p.rec=recommend(s,stats,p)
  model=choose(s,stats,p)
  calendar=p.ready&&!error?schedule(d,s,p,at):null
 }
 let html=tab==='Guide'?guide():tab==='Settings'?settings():!d?`<section class="empty stack"><h2>${error?'Codex unavailable':'Reading your limits…'}</h2><p>${error?'Open Codex and sign in with ChatGPT. Pace requires a recent Codex desktop installation or codex.exe on PATH.':'Connecting to your local Codex app server'}</p>${error?link('usage','Open Usage'):''}</section>`:tab==='Overview'?overview():tab==='Models'?comparison():resets()
 $('main').innerHTML=`<div class="between title"><h1>${title}</h1>${d?`<div class="flex small"><i class="dot ${error?'warn':'mint'}"></i>${error?'Last reading':'Synced'} ${time(d.now)} · Local time</div>`:''}</div>`+html
 const main=$('main')
 if(main.style.minHeight && main.offsetHeight>parseFloat(main.style.minHeight)+1)main.style.minHeight=''
 const list=$('window-list')
 if(list){
   list.scrollTop=scrollTop
   list.addEventListener('scroll',updateWindowEdges,{passive:true})
   updateWindowEdges()
   if(refocus)list.focus({preventScroll:true})
 }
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
 if(!s.alerts)return
 const notify=(id,text,interval=21600)=>{
   const k='notify-'+d.key+id
   if(t-Number(localStorage.getItem(k))>=interval){send('notify',text);localStorage.setItem(k,String(t))}
 }
 if(p.redeem&&p.credit)notify('redeem','Both limits are low. You have a reset to review.')
 else if(calendar?.milestone&&calendar.milestone.deadline-t<DAY)notify('milestone',advice(),10800)
 else if(d.items.some(c=>c.expiresAt>t&&c.expiresAt-t<=DAY))notify('expiry','An earned reset expires within 24 hours. Review Resets in Pace.')
 else if(p.ready&&(p.low||p.blocked))notify('low',advice())
 else if(p.ready&&(p.risk||calendar.unallocated>.05))notify('risk',advice())
 else if(previous&&previous.key===d.key&&[d.week,d.five].some((w,i)=>w&&w.resetsAt>t&&[previous.week,previous.five][i]?.resetsAt<=t))notify('reset','Codex reports a new limit window. Check today’s updated target.',3600)
 else if(p.ready&&calendar.today.amount>0&&calendar.today.from===t&&p.gap>5)notify('pace','You have room for about '+percent(calendar.today.amount)+' of your weekly allowance today.',86400)
}
document.addEventListener('click',e=>{
 let b=e.target.closest('button')
 if(!b)return
 if(b.dataset.window){send('window',b.dataset.window);return}
 if(b.dataset.picker){openPicker(b);return}
 let {act,tab:next,link:to,redeem,arm}=b.dataset
 if(arm!=null&&!syncing){const id=d.items[+arm]?.id;send('arm',!id||id===d.armed?'':id,{key:d.key,threshold:s.threshold})}
 if(b.dataset.view){
   if(s.period===b.dataset.view)return
   keepForecastPosition()
   s.period=b.dataset.view
   save();render()
   document.querySelector('[data-view="'+s.period+'"]').focus({preventScroll:true})
   return
 }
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
 if(act==='labels')$('labels').showModal()
 if(act==='closeLabels')$('labels').close()
 if(b.dataset.copy)send('copy',b.dataset.copy)
 if(act==='check'){updateText='Checking GitHub…';render();send('check')}
 if(act==='install'){updating=true;updateText='Downloading and verifying the update…';render();send('install')}
 if(act==='dot')send('copy','Please set up a daily reminder for me at 6 PM local time. On my connected Windows computer read only %LOCALAPPDATA%\\Pace\\status.txt. Use only the first LIVE row for current usage. HOURLY rows are history. Check the UTC reading time, never the file modification time. If the LIVE reading is under 10 minutes old and not marked STALE, notify me on mobile of my Codex usage, today’s work target, and any reset expiring soon. If missing, STALE or older, remind me to open Pace. Never redeem credits or start work for me.')
})
document.addEventListener('change',e=>{
 const el=e.target,k=el.id

 if(!Object.hasOwn(defaults,k))return
 s[k]=el.type==='checkbox'?el.checked:typeof defaults[k]==='number'?Number(el.value):el.value
 if(k==='mode'&&tab==='Overview')keepForecastPosition()
 save();render();toast('Saved')
})
let pendingReading=null
window.chrome.webview.addEventListener('message',event=>receive(event.data))
function reportDot(){
 const data=pendingReading?.data??d
 if(!data){send('summary','');return}
 const {value,...info}=dotReading(data,s,now(),!!error)
 send('summary',value,info)
}
function receive(m){
 if(m.type==='dotReading'){reportDot();return}
 if(m.type==='windowState'){
  const button=$('maximize')
  button.classList.toggle('restore',m.maximized)
  button.title=m.maximized?'Restore Down':'Maximize'
  button.setAttribute('aria-label',button.title)
  return
 }
 if(m.type==='version'){version=m.version;if(['Models','Resets','Guide','Settings'].includes(m.previewTab))tab=m.previewTab;return}
 if(m.type==='notice'){if($('labels')?.open)$('copyStatus').textContent=m.text;else toast(m.text);return}
 if(m.type==='sync'){syncing=true;header();return}
 if(m.type==='update'){
   if(updating&&m.kind!=='install')return
   updating=false;update=m.tag||''
   updateText=m.kind==='install'?'Could not install the update. Try again or open GitHub.':m.error&&!update?'Could not verify the release. Check your connection or open GitHub.':update?'Version '+update+' is available.':'You’re up to date.'
   if(tab==='Settings'&&!activePicker)render();else header();return
 }
 syncing=false
 if(m.type==='offline'){
   const firstFailure=!error
   error=m.text
   if(firstFailure)reportDot()
   if(pendingReading)d=pendingReading.data
   pendingReading=null
   render();send('rendered');return
 }
 if(m.type!=='data')return
 const prev=d
 const publish=!prev||prev.key!==m.data.key||!!error||!!m.data.outcome
 const editing=prev?.key===m.data.key&&activePicker&&!m.data.outcome
 if(editing){pendingReading=m;return}
 pendingReading=null
 d=m.data;error=''
 if(prev?.key!==d.key){
   const saved=JSON.parse(localStorage.getItem('pace-'+d.key)||'{}')
   s={...defaults,ratings:[],...saved,task:saved.complexity?saved.task:'Auto'}
   send('tray',s.tray?'on':'off')
 }
 if(d.catalog?.length){
   if(s.mode!=='auto'&&!d.catalog.includes(s.mode)){s.mode='auto';toast('Your previous model is unavailable. Using Auto.')}
   if(!d.catalog.includes(s.leftModel))s.leftModel=d.catalog[0]
   if(!d.catalog.includes(s.rightModel))s.rightModel=d.catalog.find(n=>n!==s.leftModel)||d.catalog[0]
 }
 stats=models(d.logs.turns)
 const open=[...document.querySelectorAll('details')].map(el=>el.open)

 render()
 if(open.length)document.querySelectorAll('details').forEach((el,i)=>el.open=open[i])

 if(publish)reportDot()
 reminders(prev)
 if(d.auto)send('notify',d.outcome==='reset'||d.outcome==='alreadyRedeemed'?'Automatic reset confirmed. Usage refreshed.':'Auto-use stopped. Review the reset in Pace.')
 if(d.outcome)toast(({reset:'Reset applied. Usage refreshed.',alreadyRedeemed:'Already applied. Usage refreshed.',noCredit:'No credit available.',nothingToReset:'No window eligible.',ineligible:'Your current readings do not meet the reset conditions.'})[d.outcome]||'Review the outcome in Codex Usage.')
 send('rendered')
}
setInterval(tick,1000)
setInterval(()=>{if(tab==='Overview'&&d&&!syncing&&!activePicker)render()},60000)
const labels=[
 ['question','Ask a general question.'],
 ['task-question','Ask about the work already underway.'],
 ['feedback','Share what worked or how the result felt.'],
 ['plan-app','Plan a new app before its first build.'],
 ['plan','Plan work on an existing project.'],
 ['research','Investigate a question or compare options.'],
 ['build','Implement the first version, with or without a plan.'],
 ['add','Add a feature to an existing project.'],
 ['change','Revise how something looks or works.'],
 ['debug','Find and solve a bug.'],
 ['review','Inspect or test existing work.'],
 ['fix','Correct a mistake in the last answer.'],
 ['recheck','Scan or test that same work again.'],
 ['failed','Report that the previous attempt failed.'],
 ['release','Build and publish changes already in source.']
]
$('labelList').innerHTML=labels.map(([tag,hint])=>`<button data-copy="[${tag}]" title="Copy [${tag}]"><b class="mint">[${tag}]</b><span>${hint}</span><small>Copy</small></button>`).join('')
render();send('ready')
