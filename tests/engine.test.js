const test=require('node:test'),assert=require('node:assert/strict')
const {plan,estimate,models,choose,sol,astra,DAY,WEEK,FIVE}=require('../web/engine')
const t=2000000
const settings={reserve:1,ratio:16,warning:10,threshold:10,planCredits:true,mode:'auto',ratings:[],task:'Build'}
function read(w=100,f=100,seconds=WEEK,override={}){
 return {now:t,week:{usedPercent:100-w,resetsAt:t+seconds},five:{usedPercent:100-f,resetsAt:t+FIVE},points:[],logs:{points:[]},items:[],...override}
}
test('rolls up the observed rate, ignoring small movements and timer drift',()=>{
 const samples=[[0,500,5000,0,0],[50,501,5001,100,16],[600,1000,5000,0,16],[640,999,5000,50,24],[1500,2000,5000,1,25],[1520,2000,5000,5,25]]
 assert.equal(estimate(samples).ratio,16)
 assert.equal(estimate(samples.slice(0,2)).ratio,null)
})
test('full week, inactivity, and a busy start',()=>{
 let p=plan(read(),settings,t)
 assert.equal(p.daily,99/7)
 assert.equal(p.future,33)
 assert.ok(plan(read(100,100,DAY*3),settings,t).daily>p.daily)
 assert.equal(plan(read(40),settings,t).state,'Room to slow down')
})
test('weekly reset comes first and current capacity is insufficient',()=>{
 let p=plan(read(50,25,3600),settings,t)
 assert.equal(p.future,0);assert.equal(p.cap,4);assert.equal(p.target,4);assert.ok(p.risk)
 assert.equal(plan(read(50,25,FIVE),settings,t).future,0)
})
test('no assumption that a stale window has refilled',()=>{
 assert.equal(plan(read(),settings,t+500).ready,false)
 assert.equal(plan(read(10,5,0),settings,t).ready,false)
 assert.equal(plan(read(0,90),settings,t).target,0)
 assert.equal(plan(read(20,90,DAY,{allowed:false}),settings,t).target,0)
})
test('missing five-hour limit still allows weekly planning',()=>{
 const p=plan(read(24,90,DAY,{five:null}),settings,t)
 assert.equal(p.daily,23);assert.equal(p.cap,null);assert.equal(p.redeem,false)
})
test('earned credit does not inflate remaining allowance',()=>{
 const added={count:1,detailOk:true,items:[{resetType:'codexRateLimits',expiresAt:t+2*DAY}]}
 let p=plan(read(36,60,WEEK,added),settings,t)
 assert.ok(p.daily>5&&p.bonus.possible);assert.equal(p.need,35);assert.equal(p.redeem,false)
 assert.equal(plan(read(10,10,WEEK,added),settings,t).redeem,true)
 assert.equal(plan(read(10,11,WEEK,added),settings,t).redeem,false)
 assert.equal(plan(read(90,10,WEEK,{...added,items:[{resetType:'unknown'}]}),settings,t).credit,undefined)
})
test('separates effort and ignores overlapping sessions for cost',()=>{
 const turns=Array.from({length:6},(_,i)=>[i*100,100*i+50,'gpt-6.2-sol','medium',2,25000])
 turns.push([20,25,'gpt-6.2-sol','high',10,300000])
 const a=models(turns)
 assert.equal(a[sol].measured,5);assert.equal(a[sol].cost,2)
 assert.equal(a['gpt-6.2-sol|high'].cost,null)
})
test('personal ratings, pins and low-budget choices',()=>{
 assert.equal(choose(settings,{},{}),astra)
 assert.equal(choose(settings,{},{low:true}),sol)
 const ratings=[sol,astra,sol,astra].map(name=>({task:'Build',name,rating:name===sol?5:3,fixes:0}))
 assert.equal(choose({...settings,ratings},{},{}),sol)
 assert.equal(choose({...settings,ratings,mode:astra},{},{}),astra)
})
test('active window budget burns down instead of chasing a rolling target',()=>{
 const cfg={...settings,sessions:1}
 const first=read(100,100,WEEK,{points:[[t,t+FIVE,t+WEEK,0,0]]})
 const last=read(85,5,WEEK,{points:first.points})
 assert.ok(Math.abs(plan(first,cfg,t).target-99/7)<.001)
 assert.equal(plan(last,cfg,t).target,0)
 assert.ok(plan(first,{...cfg,sessions:2},t).target<plan(first,cfg,t).target)
})

const {schedule}=require('../web/engine')
const local=(day,hour)=>new Date(2026,11,day,hour).getTime()/1000
function evening(hour,weekly=50,end=local(24,19),extra={}){
  const at=local(22,hour)
  const data=read(weekly,80,end-at,{now:at,week:{usedPercent:100-weekly,resetsAt:end},
    five:{usedPercent:20,resetsAt:local(22,16)},points:[[local(22,10),local(22,16),end,0,50]],...extra})
  const cfg={...settings,begin:1020,finish:1440}
  return schedule(data,cfg,plan(data,cfg,at),at)
}
test('evenings include two possible windows and a shorter reset day',()=>{
  const a=evening(12)
  assert.equal(a.today.from,local(22,17))
  assert.equal(a.today.slots.length,2)
  assert.equal(a.today.slots[1].start,local(22,22))
  assert.equal(a.days[2].hours,2)
  assert.equal(a.days.at(-1).goal,1)
  assert.equal(a.today.amount-evening(13,46).today.amount,4)
})
test('the weekly plan carries early progress forward and flags unavailable time',()=>{
  const done=evening(15,24)
  assert.equal(done.today.amount,0)
  assert.equal(done.days.at(-1).goal,1)
  const closed=evening(12,50,local(22,15))
  assert.equal(closed.today.amount,0)
  assert.equal(closed.unallocated,49)
})
test('an active five-hour balance limits the final evening',()=>{
  const limited=evening(18,50,local(22,20),{five:{usedPercent:90,resetsAt:local(22,21)}})
  assert.equal(limited.today.slots.length,1)
  assert.equal(limited.today.amount,1.6)
  assert.ok(limited.unallocated>47)
})
