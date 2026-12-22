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

// Split the remaining week into local calendar days, including the partial reset day.
// Keep today's share anchored to the first reading so it falls as work is completed.
function schedule(d,s,p,at){
  const midnight=new Date(at*1000)
  midnight.setHours(0,0,0,0)
  const startOfDay=midnight.getTime()/1000
  const reset=d.week.resetsAt
  const first=p.points.find(r=>r[0]>=startOfDay && r[0]<=at && Math.abs(r[2]-reset)<120)
  const spent=Math.max(0,d.week.usedPercent-(first?.[4]??d.week.usedPercent))
  const days=[]
  const clock=(offset,minutes)=>{
    const local=new Date(midnight)
    local.setDate(local.getDate()+offset)
    local.setMinutes(minutes)
    return local.getTime()/1000
  }
  let refresh=d.five?.resetsAt
  let balance=p.fl
  for(let i=0;i<9 && clock(i,0)<reset;i++){
    const start=Math.max(clock(i,s.begin),reset-WEEK)
    const end=Math.min(clock(i,s.finish),reset)
    const from=Math.max(start,at)
    const hours=Math.max(0,end-Math.max(start,first?.[0]??at))/3600
    const slots=[]
    let capacity=0
    if(end>from && d.five){
      let cursor=from
      while(cursor<end){
        if(refresh<=cursor){
          refresh=cursor+FIVE
          balance=100
        }
        slots.push({start:cursor,end:Math.min(end,refresh),balance})
        capacity+=balance*p.ratio/100
        cursor=refresh
        balance=0
      }
    }
    days.push({day:clock(i,0),start,end,from,hours,slots,
      capacity:end<=from?0:d.five&&p.ratio?capacity:Infinity})
  }
  const today=days[0]
  // A credit expiring just after the weekly reset can be effectively due
  // this week. Reserve enough future windows to reach both limits again.
  const credits=[]
  let deferred=0
  if(s.planCredits)for(const c of p.credits){
    if(!c.expiresAt)continue
    if(c.expiresAt<=reset){credits.push(c);continue}
    if(!p.ratio||!d.five||c.expiresAt>reset+WEEK)continue
    let next=reset, windows=0
    for(let i=0;i<=15&&clock(i,0)<c.expiresAt;i++){
      next=Math.max(next,clock(i,s.begin))
      const end=Math.min(clock(i,s.finish),c.expiresAt-600)
      while(next<end){windows++;next+=FIVE}
    }
    const required=Math.ceil((100-s.threshold)/p.ratio)
    if(windows>=deferred+required)deferred+=required
    else credits.push(c)
  }
  if(credits.length&&p.ratio&&d.five){
    const result=refillSchedule(d,s,p,at,days,credits,spent)
    if(result.milestone)return result
    if(result.warning)p.creditWarning=result.warning
  }
  const totalHours=days.reduce((sum,row)=>sum+row.hours,0)
  let assigned=spent,elapsed=0
  let leftToUse=p.need
  for(const [i,row] of days.entries()){
    elapsed+=row.hours
    const normal=totalHours?(p.need+spent)*elapsed/totalHours:0
    const later=days.slice(i+1).reduce((sum,r)=>sum+r.capacity,0)
    const desired=normal-assigned
    row.amount=Math.min(row.capacity,leftToUse,Math.max(0,desired,leftToUse-later))
    leftToUse-=row.amount
    assigned+=row.amount
    row.goal=p.wl-(p.need-leftToUse)
    if(p.ratio){
      let windowBudget=row.amount
      for(const slot of row.slots){
        slot.amount=Math.min(windowBudget,slot.balance*p.ratio/100)
        windowBudget-=slot.amount
      }
    }
  }
  return {days,today,spent,unallocated:leftToUse,total:p.need,phases:[]}
}
if(typeof module!=='undefined')module.exports.schedule=schedule

// Each earned reset is a checkpoint, never part of the live balance.
// Use the earliest reachable window and preserve enough subsequent windows
// for the refill. A window is a capacity limit, not a promise of throughput.
function refillSchedule(d,s,p,at,days,credits,spent){
  const ratio=p.ratio, reset=d.week.resetsAt
  const sum=(xs,key)=>xs.reduce((a,x)=>a+x[key],0)
  const slotsFrom=(start,refresh=start,balance=100)=>{
    const slots=[]
    for(const [day,r] of days.entries()){
      let t=Math.max(r.from,start)
      while(t<r.end){
        if(t>=refresh){refresh=t+FIVE;balance=100}
        slots.push({day,start:t,end:Math.min(r.end,refresh),balance,cap:balance*ratio/100})
        t=refresh;balance=0
      }
    }
    return slots
  }
  const phases=[],work=[],skipped=[]
  let slots=slotsFrom(at,d.five.resetsAt,p.fl),weekly=p.wl,total=0
  for(const [i,credit] of credits.entries()){
    const limit=d.armed&&credit.id===d.armed?d.armedAt:s.threshold
    const expiry=credit.expiresAt
    const latest=expiry-Math.min(600,(expiry-at)*.1)
    const need=Math.max(0,weekly-limit)
    let checkpoint=null,prior=0
    if(!phases.length&&weekly<=limit&&p.fl<=limit){
      checkpoint={deadline:at,cost:0,goal:weekly,work:[],day:0}
    }
    for(let j=0;!checkpoint&&j<slots.length;j++){
      const slot=slots[j]
      if(slot.start>=latest)break
      const minimum=Math.max(0,(slot.balance-limit)*ratio/100)
      const cost=Math.max(need,minimum)
      if(cost<=weekly+1e-6 && cost<=prior+slot.cap+1e-6 && slot.cap>0){
        // Leave room for the last 90% (at a 10% threshold). Emptying
        // the weekly meter too soon can strand a fresh five-hour meter.
        const final=Math.max(minimum,cost-prior)
        let earlier=cost-final
        const jobs=slots.slice(0,j).map(x=>{
          const amount=Math.min(x.cap,earlier);earlier-=amount
          return {...x,amount}
        })
        const end=Math.min(latest,slot.end-Math.min(600,(slot.end-slot.start)*.1))
        const first=Math.min(end,slot.start+900)
        const after=100-s.reserve+(credits.length-i-1)*(100-s.threshold)
        const desired=Math.min(Math.ceil(after/ratio),slotsFrom(first).filter(x=>x.end-x.start>=900).length)
        // Pick the latest quarter-hour that still leaves the required windows.
        // Do not count a minute before closing as a whole extra allowance.
        let deadline=end
        const capacityAfter=t=>slotsFrom(t).filter(x=>x.end-x.start>=900).length
        if(capacityAfter(end)<desired){
          const best=Math.min(desired,capacityAfter(first))
          while(deadline>first&&capacityAfter(deadline)<best)deadline=Math.max(first,Math.floor((deadline-1)/900)*900)
        }
        jobs.push({...slot,end:deadline,amount:final})
        checkpoint={deadline,cost,goal:weekly-cost,work:jobs,day:slot.day}
      }
      prior+=slot.cap
    }
    if(!checkpoint){skipped.push(credit);continue}
    const {deadline,cost,goal,day}=checkpoint
    const phase={deadline,cost,goal,day,limit,expiry,credit}
    work.push(...checkpoint.work.map(x=>({...x,phase:phases.length})))
    phases.push(phase)
    total+=cost;weekly=100;slots=slotsFrom(deadline).filter(x=>x.end-x.start>=900)
  }
  const warning=skipped.length?skipped.length+' reset'+(skipped.length>1?'s':'')+' may expire unused. Your scheduled windows may not bring both limits low enough. Check the live balances and your hours.':''
  if(!phases.length)return {warning}
  // Spread the last refill through the remaining work hours, moving any
  // overflow to earlier windows instead of dropping it on the last day.
  let remaining=100-s.reserve
  total+=remaining
  for(const [day] of days.entries()){
    const group=slots.filter(x=>x.day===day)
    const later=slots.filter(x=>x.day>day)
    const seconds=xs=>sum(xs,'end')-sum(xs,'start')
    const share=remaining*seconds(group)/Math.max(1,seconds(group)+seconds(later))
    let amount=Math.max(share,remaining-sum(later,'cap'))
    for(const x of group){
      const use=Math.min(amount,x.cap)
      work.push({...x,amount:use,phase:phases.length})
      amount-=use;remaining-=use
    }
  }
  let balance=p.wl
  for(const [i,row] of days.entries()){
    row.slots=work.filter(x=>x.day===i)
    row.resets=phases.filter(x=>x.day===i)
    row.amount=sum(row.slots,'amount')
    row.goal=balance=balance-row.amount+row.resets.reduce((a,x)=>a+100-x.goal,0)
  }
  const milestone=phases[0]
  // A current window that ends before the user's evening can make a
  // same-day reset possible. Never quietly extend their working hours.
  const today=days[0]
  let extra=null
  if(at<today.from&&d.five.resetsAt<=today.from&&milestone.day>0&&milestone.expiry>today.from){
    const available=slotsFrom(at,d.five.resetsAt,p.fl).filter(x=>x.day===0&&x.start<milestone.expiry-600)
    const gap=milestone.cost-sum(available,'cap')
    if(gap>0&&gap<=p.fl*ratio/100&&available.length)extra={amount:gap,end:d.five.resetsAt}
  }
  return {days,today,spent,phases,milestone,total,warning,extra,unallocated:Math.max(0,remaining),
    tight:work.some(x=>x.amount>ratio*.4&&x.end-x.start<2*3600)}
}
