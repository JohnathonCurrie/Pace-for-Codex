'use strict'
const DAY=86400, WEEK=7*DAY, FIVE=18000
const mean=a=>a.reduce((s,x)=>s+x,0)/a.length
const quantile=(a,p)=>[...a].sort((x,y)=>x-y)[Math.floor((a.length-1)*p)]
const left=w=>w?Math.max(0,100-w.usedPercent):null
const valid=(w,now)=>w&&Number.isFinite(w.usedPercent)&&w.resetsAt>now
// Reset timestamps may drift by a few seconds in session logs.
function estimate(points){
  let groups=[]
  for(const p of [...points].sort((a,b)=>a[0]-b[0])){
    if(p[3]<0||p[1]<p[0]-120||p[2]<p[0]-120)continue
    let g=groups.at(-1)
    if(!g||Math.abs(g.a[1]-p[1])>120||Math.abs(g.a[2]-p[2])>120||p[3]<g.b[3]-3||p[4]<g.b[4]-2){
      g={a:p,b:p};groups.push(g)
    }
    if(p[3]>=g.b[3] && p[4]>=g.b[4])g.b=p
  }
  let samples=groups.map(({a,b})=>[b[3]-a[3],b[4]-a[4]]).filter(([x,y])=>x>=20&&y>0&&y<=x).slice(-20)
  const ratios=samples.map(([x,y])=>100*y/x)
  return {ratio:samples.length>=2?100*mean(samples.map(p=>p[1]))/mean(samples.map(p=>p[0])):null,
    n:samples.length,low:Math.min(...ratios),high:Math.max(...ratios)}
}
function plan(d,s,now){
  let points=d.logs.points.concat(d.points).sort((a,b)=>a[0]-b[0])
  const observed=estimate(points),ratio=s.ratio||observed.ratio
  const w=d.week,f=d.five,wl=left(w),fl=left(f)
  const ready=!!(valid(w,now)&&(!f||valid(f,now))&&now-d.now<360&&now>=d.now-5)
  const redeem=!!(ready&&f&&fl<=s.threshold&&wl<=s.threshold&&d.count>0&&d.detailOk)
  const credits=d.detailOk&&d.count>0?d.items.filter(c=>c.resetType==='codexRateLimits'&&(!c.expiresAt||c.expiresAt>now))
    .sort((a,b)=>(a.expiresAt||Infinity)-(b.expiresAt||Infinity)).slice(0,d.count):[]
  const credit=credits[0]
  const base={observed,ratio,wl,fl,ready,redeem,credit,credits,points}
  if(!ready)return base
  const remaining=w.resetsAt-now,need=Math.max(0,wl-s.reserve)
  const gap=wl-(s.reserve+(100-s.reserve)*Math.min(1,remaining/WEEK))
  const daily=need*Math.min(1,DAY/remaining)
  const future=f?Math.max(0,Math.ceil((w.resetsAt-f.resetsAt)/FIVE)):null
  const cap=f&&ratio?(future+fl/100)*ratio:null
  const horizon=f?Math.min(remaining,f.resetsAt-now):Math.min(remaining,DAY)
  let target=Math.max(0,need*horizon/remaining)
  if(cap!=null)target=Math.min(fl*ratio/100,Math.max(target,need-future*ratio))
  const risk=cap!=null&&cap+0.01<need
  const blocked=d.allowed===false||wl===0||fl===0
  const low=wl<=s.warning||fl!=null&&fl<=s.warning
  let state=blocked?'Pause work':!need?'Goal reached':risk?'Capacity risk':gap>2?'Pick up pace':gap< -2?'Room to slow down':'On pace'
  // Anchor a work session to the first reading in this pair of windows. Otherwise
  // a rolling forecast keeps suggesting more prompts even after reaching its goal.
  let spent=0,sessionGoal=null
  if(f&&ratio&&s.sessions){
    const first=points.find(a=>a[3]>=0&&Math.abs(a[1]-f.resetsAt)<120&&Math.abs(a[2]-w.resetsAt)<120&&a[0]<=now&&a[0]>=now-FIVE-120)
    const from=first?.[0]??now
    spent=Math.max(0,(f.usedPercent-(first?.[3]??f.usedPercent))*ratio/100)
    const slots=until=>Math.max(1,Math.ceil((until-from)*s.sessions/DAY))
    sessionGoal=(need+spent)/slots(w.resetsAt)
    let minimum=need-future*ratio
    target=Math.max(0,Math.min(need,fl*ratio/100,Math.max(minimum,sessionGoal-spent)))
  }
  if(blocked)target=0
  return {...base,remaining,need,gap,daily,future,cap,target,risk,blocked,low,state,spent,sessionGoal,
    shortTarget:f&&ratio?target*100/ratio:null}
}
function models(turns){
  let groups={},endOfPrevious=0
  const sorted=[...turns].sort((a,b)=>a[0]-b[0])
  for(let i=0;i<sorted.length;i++){
    const [start,end,model,effort,delta,tokens,,,,status]=sorted[i]
    const overlap=start<endOfPrevious||sorted[i+1]?.[0]<end
    endOfPrevious=Math.max(end,endOfPrevious)
    if(status==='stopped')continue
    const name=model+'|'+effort
    const row=groups[name]??={tokens:[],changes:[],minutes:[]}
    row.tokens.push(tokens)
    row.minutes.push((end-start)/60)
    if(delta>=0&&!overlap)row.changes.push(delta)
  }
  return Object.fromEntries(Object.entries(groups).map(([name,g])=>{
    const a=g.changes
    return [name,{n:g.tokens.length,measured:a.length,median:quantile(g.tokens,.5),minutes:quantile(g.minutes,.5),
      cost:a.length>=5&&mean(a)>0?mean(a):null,large:a.length>=5?quantile(a,.9):null}]
  }))
}
const effortOrder=['ultra','max','xhigh','high','medium','low','minimal','none']
const modelNameOrder=new Intl.Collator('en',{numeric:true,sensitivity:'base'})
function orderedModels(names){
  const models=names.map(name=>{
    const [slug,effort]=name.split('|')
    const version=slug.match(/^gpt-(\d+(?:\.\d+)*)-/)?.[1]||''
    const rank=effortOrder.indexOf(effort)
    return {name,slug,version,rank:rank<0?effortOrder.length:rank}
  })
  return models.sort((a,b)=>modelNameOrder.compare(b.version,a.version)||
    modelNameOrder.compare(a.slug,b.slug)||a.rank-b.rank||modelNameOrder.compare(a.name,b.name))
    .map(model=>model.name)
}
const sol='gpt-6.2-sol|medium', astra='gpt-6.3-astra|medium'
// The last 35 days drive the forecast. Older experience adds at most five
// equivalent observations, so a change in how someone works can win quickly.
function taskStats(learning,task,length=0){
  const rows={}
  for(const source of ['recent','older']){
    for(const [name,kind,counts] of learning?.[source]||[]){
      if(kind!==task)continue
      ;(rows[name]??={})[source]=counts
    }
  }
  for(const data of Object.values(rows)){
    const a=data.recent||Array(10).fill(0),b=data.older||Array(10).fill(0)
    const w=Math.min(.25,5/Math.max(1,b[0]))
    data.n=a[0]+b[0];data.fixes=a[1]+b[1];data.checks=a[2]+b[2];data.stops=a[3]+b[3]
    data.failed=(a[10]||0)+(b[10]||0);data.measured=a[4]+b[4]
    data.cost=data.measured>=5&&(a[5]+b[5])>0?(a[5]+w*b[5])/(a[4]+w*b[4]):null
    if(length>0){
      const i=length<=300?11:length<=1500?13:15
      const count=(a[i]||0)+(b[i]||0)
      const cost=(a[i+1]||0)+w*(b[i+1]||0)
      if(count>=5&&cost>0){
        data.cost=cost/((a[i]||0)+w*(b[i]||0))
        data.sizeMatched=true
      }
    }
    data.rework=(a[1]+w*b[1]+(a[10]||0)+w*(b[10]||0)+.25*(a[2]+w*b[2]))/Math.max(1,a[0]+w*b[0])
    data.cached=a[7]+b[7]>0?100*(a[8]+b[8])/(a[7]+b[7]):null
  }
  return rows
}
function recommend(s,stats,p){
  const choices=p.catalog?.length?p.catalog:[sol,astra,'gpt-6.2-sol|high','gpt-6.3-astra|high',...Object.keys(stats)]
  const task=p.task||s.task
  const hard=s.complexity==='Complex',easy=s.complexity==='Small'
  const deep=['Build','Debug','Fix'].includes(task)
  const start=hard?'gpt-6.3-astra|high':easy||p.low?sol:deep?astra:['Add','Review','Recheck'].includes(task)?'gpt-6.2-sol|high':sol
  const baseline=choices.find(n=>n===start)||choices.find(n=>n.split('|')[1]===start.split('|')[1])||choices[0]
  const pool=choices.filter(n=>{
    const row=p.byTask?.[n]
    const effort=n.split('|')[1]
    return row?.n>=5 && row.cost && (!hard||['high','xhigh','max','ultra'].includes(effort)) &&
      (easy||!['none','minimal','low'].includes(effort))
  })
  if(pool.length>=2){
    const min=Math.min(...pool.map(n=>p.byTask[n].cost))
    const score=n=>{
      const r=p.byTask[n]
      return 3*r.rework+(p.low?1:.55)*Math.log(r.cost/min)
    }
    return {name:pool.sort((a,b)=>score(a)-score(b))[0],learned:true,count:pool.length}
  }
  return {name:baseline,learned:false}
}
function choose(s,stats,p){
  if(s.mode!=='auto'&&(!p.catalog?.length||p.catalog.includes(s.mode)))return s.mode
  return recommend(s,stats,p).name
}
if(typeof module!=='undefined')module.exports={plan,estimate,models,choose,recommend,taskStats,orderedModels,sol,astra,WEEK,DAY,FIVE}

// Split work evenly and redistribute any target that exceeds a window's balance.
function allocateWindows(windows,amount){
  const work=windows.map(window=>({...window,amount:0}))
  const smallestFirst=[...work].sort((a,b)=>a.cap-b.cap)
  for(const [i,window] of smallestFirst.entries()){
    window.amount=Math.min(window.cap,amount/(smallestFirst.length-i))
    amount=Math.max(0,amount-window.amount)
  }
  return {work,unallocated:amount}
}

function remainingWindows(start,end,refresh,balance,ratio){
  const windows=[]
  for(let cursor=start;cursor<end;cursor=refresh){
    if(cursor>=refresh){
      refresh=cursor+FIVE
      balance=100
    }
    windows.push({start:cursor,end:Math.min(end,refresh),balance,cap:balance*ratio/100})
  }
  return windows
}

function schedule(d,s,p,at){
  const reset=d.week.resetsAt
  const midnight=new Date(at*1000)
  midnight.setHours(0,0,0,0)
  const first=p.points.find(r=>r[0]>=midnight.getTime()/1000&&r[0]<=at&&Math.abs(r[2]-reset)<120)
  const spent=Math.max(0,d.week.usedPercent-(first?.[4]??d.week.usedPercent))
  const days=[]
  for(const day=new Date(midnight);day.getTime()/1000<reset;day.setDate(day.getDate()+1)){
    const next=new Date(day)
    next.setDate(next.getDate()+1)
    days.push({day:day.getTime()/1000,from:Math.max(at,day.getTime()/1000),end:Math.min(reset,next.getTime()/1000)})
  }

  const windows=d.five?remainingWindows(at,reset,d.five.resetsAt,p.fl,p.ratio):[]
  const credits=s.planCredits&&p.ratio&&d.five?p.credits.filter(c=>c.expiresAt):[]
  const offerPlan=refillSchedule(d,s,p,at,credits,windows)
  const forecast=offerPlan.phases.length?offerPlan:
    {...offerPlan,...allocateWindows(windows,p.need),total:p.need}
  if(!p.ratio||!d.five)forecast.unallocated=0
  if(offerPlan.warning&&!offerPlan.phases.length)p.creditWarning=offerPlan.warning
  const slots=forecast.work
  const phases=forecast.phases
  let balance=p.wl
  for(const row of days){
    row.slots=slots.filter(slot=>slot.start>=row.from&&slot.start<row.end)
    row.resets=phases.filter(phase=>phase.deadline>=row.from&&phase.deadline<row.end)
    row.amount=p.ratio&&d.five?row.slots.reduce((sum,slot)=>sum+slot.amount,0):
      p.need*(row.end-row.from)/(reset-at)
    row.goal=balance=balance-row.amount+row.resets.reduce((sum,phase)=>sum+100-phase.goal,0)
  }
  return {...forecast,slots,days,today:days[0],spent,milestone:phases[0]}
}
if(typeof module!=='undefined')module.exports.schedule=schedule

function refillSchedule(d,s,p,at,credits,windows){
  const reset=d.week.resetsAt
  const ratio=p.ratio
  const fresh=at=>remainingWindows(at,reset,at,100,ratio)
  const phases=[],work=[],skipped=[]
  let slots=windows,weekly=p.wl,total=0,deferred=0
  for(const credit of credits){
    const limit=d.armed===credit.id?(d.armedAt??s.threshold):s.threshold
    const expiry=credit.expiresAt
    if(expiry>reset){
      const needed=Math.ceil((100-limit)/ratio)
      const nextWeek=Math.ceil(Math.max(0,Math.min(expiry-600,reset+WEEK)-reset)/FIVE)
      if(expiry>reset+WEEK||nextWeek>=deferred+needed){
        deferred+=needed
        continue
      }
    }
    const latest=expiry-Math.min(600,(expiry-at)*.1)
    const need=Math.max(0,weekly-limit)
    let checkpoint=null,prior=0
    if(!phases.length&&weekly<=limit&&p.fl<=limit)checkpoint={deadline:at,cost:0,jobs:[]}
    for(const [i,slot] of slots.entries()){
      if(checkpoint||slot.start>=latest)break
      const minimum=Math.max(0,(slot.balance-limit)*ratio/100)
      const cost=Math.max(need,minimum)
      if(cost<=weekly+1e-6&&cost<=prior+slot.cap+1e-6&&slot.cap>0){
        // Reserve enough of the final window to qualify for the refill.
        const final=Math.max(minimum,cost-prior)
        const {work:jobs}=allocateWindows(slots.slice(0,i),cost-final)
        const end=Math.min(latest,slot.end-Math.min(600,(slot.end-slot.start)*.1))
        const earliest=Math.min(end,slot.start+900)
        const needed=Math.ceil((100-s.reserve)/ratio)
        const deadline=Math.max(earliest,Math.min(end,reset-(needed-1)*FIVE-900))
        jobs.push({...slot,end:deadline,amount:final})
        checkpoint={deadline,cost,jobs}
        break
      }
      prior+=slot.cap
    }
    if(!checkpoint){
      skipped.push(credit)
      continue
    }
    const {deadline,cost,jobs}=checkpoint
    work.push(...jobs.map(slot=>({...slot,phase:phases.length})))
    phases.push({deadline,cost,goal:weekly-cost,limit,expiry,credit})
    total+=cost
    weekly=100
    slots=fresh(deadline)
  }
  const warning=skipped.length?skipped.length+' reset'+(skipped.length>1?'s':'')+' may expire unused. The remaining windows may not bring both limits low enough.':''
  if(!phases.length)return {phases,warning}
  const after=100-s.reserve
  const endPlan=allocateWindows(slots,after)
  work.push(...endPlan.work.map(slot=>({...slot,phase:phases.length})))
  return {phases,work,warning,total:total+after,unallocated:endPlan.unallocated,
    tight:work.some(slot=>slot.amount>ratio*.4&&slot.end-slot.start<2*3600)}
}

// Use the same plan as Overview, even if a picker is holding back a dashboard repaint.
function dotReading(data,settings,at,offline=false){
  const utc=t=>Number.isFinite(t)&&t>0?new Date(t*1000).toISOString().replace('.000Z','Z'):'unknown'
  const pct=n=>Number.isFinite(n)?Number(n.toFixed(1))+'%':'unknown'
  const meter=w=>pct(left(w))+' left, reset '+utc(w?.resetsAt)+'.'
  const usage=plan(data,settings,at)
  const parts=['Weekly '+meter(data.week),'Five-hour '+meter(data.five)]
  const fresh=usage.ready&&!offline
  if(fresh){
    const forecast=schedule(data,settings,usage,at)
    const reset=forecast.milestone
    parts.push('Today, use '+pct(forecast.today.amount)+' of the weekly limit'+(forecast.today.slots.some(x=>x.phase>0&&x.amount>0)?' including planned refill':'')+'.')
    if(reset)parts.push('Aim for both limits at '+pct(reset.limit)+' or less by '+utc(reset.deadline)+' for the next refill.')
    if(usage.creditWarning)parts.push(usage.creditWarning)
  }else parts.push('Waiting for fresh limits.')
  if(data.count>0)parts.push('Earned resets: '+data.count+'. Next expiry: '+utc(usage.credit?.expiresAt)+'.')
  return {key:data.key,synced:data.now,fresh,value:parts.join(' ')}
}
if(typeof module!=='undefined')module.exports.dotReading=dotReading
