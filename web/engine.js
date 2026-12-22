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
  const credit=d.items.find(c=>c.resetType==='codexRateLimits'&&(!c.expiresAt||c.expiresAt>now))
  const base={observed,ratio,wl,fl,ready,redeem,credit,points}
  if(!ready)return base
  const remaining=w.resetsAt-now,need=Math.max(0,wl-s.reserve)
  const gap=wl-(s.reserve+(100-s.reserve)*Math.min(1,remaining/WEEK))
  let daily=need*Math.min(1,DAY/remaining)
  const future=f?Math.max(0,Math.ceil((w.resetsAt-f.resetsAt)/FIVE)):null
  const cap=f&&ratio?(future+fl/100)*ratio:null
  const horizon=f?Math.min(remaining,f.resetsAt-now):Math.min(remaining,DAY)
  let target=Math.max(0,need*horizon/remaining)
  if(cap!=null)target=Math.min(fl*ratio/100,Math.max(target,need-future*ratio))
  const risk=cap!=null&&cap+0.01<need
  const blocked=d.allowed===false||wl===0||fl===0
  const low=wl<=s.warning||fl!=null&&fl<=s.warning
  let state=blocked?'Pause work':!need?'Goal reached':risk?'Capacity risk':gap>2?'Pick up pace':gap< -2?'Room to slow down':'On pace'
  const expiry=credit?.expiresAt
  let bonus=null
  if(expiry&&f&&ratio){
    // Leave room to verify the final reading and redeem before expiry.
    const deadline=Math.min(expiry-Math.min(3*3600,(expiry-now)*0.1),w.resetsAt)
    const cost=Math.max(0,wl-s.threshold,(fl-s.threshold)*ratio/100)
    const windows=Math.max(0,Math.ceil((deadline-f.resetsAt)/FIVE))
    const possible=cost<=(windows+fl/100)*ratio+.01&&cost<=wl&&cost<=need+.01
    const finalWindow=(100-s.threshold)*ratio/100
    bonus={deadline,cost,daily:cost*Math.min(1,DAY/(deadline-now)),possible,finalWindow}
    if(possible && expiry<w.resetsAt && !redeem && s.planCredits && !blocked && need>0){
      daily=Math.max(daily,Math.min(need,bonus.daily))
      const share=cost*Math.min(1,horizon/(deadline-now))
      target=Math.min(fl*ratio/100,need,Math.max(target,share,cost-windows*ratio))
      if(!risk)state='Expiry plan'
    }
  }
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
    if(state==='Expiry plan'){
      sessionGoal=Math.max(sessionGoal,(bonus.cost+spent)/slots(bonus.deadline))
      minimum=Math.max(minimum,bonus.cost-Math.max(0,Math.ceil((bonus.deadline-f.resetsAt)/FIVE))*ratio)
    }
    target=Math.max(0,Math.min(need,fl*ratio/100,Math.max(minimum,sessionGoal-spent)))
  }
  if(blocked)target=0
  return {...base,remaining,need,gap,daily,future,cap,target,risk,blocked,low,state,bonus,spent,sessionGoal,
    shortTarget:f&&ratio?target*100/ratio:null}
}
function models(turns){
  let groups={}
  for(let [start,end,model,effort,delta,tokens] of turns){
    const name=model+'|'+effort
    const row=groups[name]??={tokens:[],changes:[],minutes:[]}
    row.tokens.push(tokens)
    row.minutes.push((end-start)/60)
    if(delta>=0&&!turns.some(t=>t[0]!==start&&t[0]<end&&t[1]>start))row.changes.push(delta)
  }
  return Object.fromEntries(Object.entries(groups).map(([name,g])=>{
    const a=g.changes
    return [name,{n:g.tokens.length,measured:a.length,median:quantile(g.tokens,.5),minutes:quantile(g.minutes,.5),
      cost:a.length>=5&&mean(a)>0?mean(a):null,large:a.length>=5?quantile(a,.9):null}]
  }))
}
const sol='gpt-6.2-sol|medium', astra='gpt-6.3-astra|medium'
function choose(s,stats,p){
  if(s.mode!=='auto')return s.mode
  const fallback=s.task==='Build'&&!p.low?astra:sol
  const scores=[]
  for(const name of new Set([sol,astra,...Object.keys(stats),...s.ratings.map(r=>r.name)])){
    const trials=s.ratings.filter(r=>r.name===name&&r.task===s.task)
    if(trials.length<2)continue
    const score=mean(trials.map(r=>r.rating-.5*r.fixes))
    scores.push([name,score-(stats[name]?.cost??0)*(p.low?.3:.05)])
  }
  return scores.length>=2?scores.sort((a,b)=>b[1]-a[1])[0][0]:fallback
}
if(typeof module!=='undefined')module.exports={plan,estimate,models,choose,sol,astra,WEEK,DAY,FIVE}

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
  const milestone=s.planCredits && p.credit?.expiresAt<reset && p.bonus?.possible && !p.redeem ? p.bonus : null
  const totalHours=days.reduce((sum,row)=>sum+row.hours,0)
  const earlyHours=days.map(row=>milestone?Math.min(row.hours,Math.max(0,milestone.deadline-row.start)/3600):0)
  const earlyTotal=earlyHours.reduce((a,b)=>a+b,0)
  let assigned=spent,elapsed=0,early=0
  let leftToUse=p.need
  for(const [i,row] of days.entries()){
    elapsed+=row.hours
    early+=earlyHours[i]
    const normal=totalHours?(p.need+spent)*elapsed/totalHours:0
    const beforeCredit=earlyTotal?(milestone.cost+spent)*early/earlyTotal:0
    const later=days.slice(i+1).reduce((sum,r)=>sum+r.capacity,0)
    const desired=Math.max(normal,beforeCredit)-assigned
    row.amount=Math.min(row.capacity,leftToUse,Math.max(0,desired,leftToUse-later))
    leftToUse-=row.amount
    assigned+=row.amount
    row.goal=p.wl-(p.need-leftToUse)
  }
  return {days,today,spent,unallocated:leftToUse,milestone,earlyTotal}
}
if(typeof module!=='undefined')module.exports.schedule=schedule
