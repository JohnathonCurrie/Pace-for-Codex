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
 assert.equal(p.credits.length,1);assert.equal(p.need,35);assert.equal(p.redeem,false)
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
test('recommendations respect complexity, effort, available models, pins and observed corrections',()=>{
 const {taskStats,recommend}=require('../web/engine')
 assert.equal(choose(settings,{},{}),astra)
 assert.equal(choose(settings,{},{low:true}),sol)
 assert.equal(choose({...settings,complexity:'Complex'},{},{}),'gpt-6.3-astra|high')
 assert.equal(choose({...settings,mode:astra},{},{catalog:[sol]}),sol)
 const learning={recent:[[sol,'Build',[8,0,0,0,8,16,900,800,400,0,0]],[astra,'Build',[10,5,0,0,10,15,0,0,0,0,2]],[sol,'Plan',[80,80,80,0,80,800,0,0,0,0,0]]],
   older:[[sol,'Build',[100,10,0,0,100,200,0,0,0,0,0]]]}
 const byTask=taskStats(learning,'Build')
 assert.equal(byTask[sol].n,108);assert.equal(byTask[sol].cost,2);assert.equal(byTask[sol].cached,50)
 assert.equal(byTask[astra].failed,2)
 assert.equal(choose(settings,{},{byTask}),sol)
 assert.equal(choose({...settings,mode:astra},{},{byTask}),astra)
 assert.equal(recommend(settings,{},{byTask,catalog:[sol]}).learned,false)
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
function forecast(at,weekly,reset,five,extra={}){
 const data=read(weekly,100,reset-at,{now:at,week:{usedPercent:100-weekly,resetsAt:reset},five,...extra})
 return schedule(data,{...settings,begin:1020,finish:1440},plan(data,settings,at),at)
}
test('every remaining window gets an equal target across midnight, regardless of saved hours',()=>{
 const at=local(22,20), reset=at+3*FIVE
 const cal=forecast(at,17,reset,{usedPercent:0,resetsAt:at+FIVE})
 assert.equal(cal.slots.length,3)
 assert.equal(cal.slots[0].start,at)
 assert.equal(cal.slots.at(-1).end,reset)
 for(const slot of cal.slots)assert.ok(Math.abs(slot.amount/16-1/3)<1e-9)
 assert.equal(cal.today.slots.length,1)
 assert.ok(Math.abs(cal.days.at(-1).goal-1)<1e-9)
})
test('a missed window raises the remaining targets while measured progress lowers them',()=>{
 const at=local(22,20)+FIVE,reset=at+2*FIVE,five={usedPercent:0,resetsAt:at+FIVE}
 const missed=forecast(at,17,reset,five)
 assert.deepEqual(missed.slots.map(slot=>slot.amount),[8,8])
 const caughtUp=forecast(at,9,reset,five)
 assert.deepEqual(caughtUp.slots.map(slot=>slot.amount),[4,4])
})
test('caps a partly spent current window and reflects any shortfall at weekly reset',()=>{
 const at=local(22,18)
 const three=forecast(at,17,at+3*FIVE,{usedPercent:90,resetsAt:at+FIVE})
 assert.deepEqual(three.slots.map(slot=>slot.amount),[1.6,7.2,7.2])
 const limited=forecast(at,50,at+3600,{usedPercent:90,resetsAt:at+FIVE})
 assert.equal(limited.slots.length,1)
 assert.equal(limited.slots[0].amount,1.6)
 assert.equal(limited.slots[0].end,at+3600)
 assert.ok(limited.unallocated>47)
})
test('weekly-only readings still have a daily plan',()=>{
 const at=local(22,12)
 const cal=forecast(at,21,at+86400,null)
 assert.equal(cal.slots.length,0)
 assert.equal(cal.today.amount,10)
 assert.equal(cal.days.at(-1).goal,1)
})

function withCredits(weekly,expires=[local(25,23)],options={},change={}){
 const at=local(22,14),end=local(26,18)+41*60
 const cfg={...settings,ratio:15.7,begin:1020,finish:1440,...options}
 const data=read(weekly,24,end-at,{now:at,week:{usedPercent:100-weekly,resetsAt:end},
   five:{usedPercent:76,resetsAt:local(22,16)+22*60},count:expires.length,detailOk:true,
   items:expires.map((expiresAt,i)=>({expiresAt,resetType:'codexRateLimits',id:String(i)})),...change})
 const p=plan(data,cfg,at)
 return {p,cal:schedule(data,cfg,p,at)}
}
test('a refill is separate from live usage and is planned early enough for a second allowance',()=>{
 const {cal,p}=withCredits(41)
 assert.equal(p.wl,41);assert.equal(p.need,40)
 assert.equal(cal.milestone.cost,31);assert.equal(cal.milestone.goal,10)
 assert.ok(cal.milestone.deadline<local(23,3))
 assert.equal(cal.total,130)
 const before=cal.slots.filter(slot=>slot.phase===0)
 assert.equal(before[0].start,local(22,14))
 assert.equal(before.at(-1).end,cal.milestone.deadline)
 assert.ok(before.at(-1).amount>=.9*15.7)
 assert.ok(Math.abs(before.reduce((sum,slot)=>sum+slot.amount,0)-31)<.001)
 assert.ok(Math.abs(cal.days.at(-1).goal-1)<.001)
 assert.ok(cal.unallocated<.01)
})
test('multiple credits, ordered by expiry, never increase the live balance',()=>{
 const {cal,p}=withCredits(40,[local(25,22),local(24,22)],{ratio:25,begin:0})
 assert.equal(cal.phases.length,2);assert.equal(cal.phases[0].credit.id,'1')
 assert.equal(cal.total,219);assert.equal(p.wl,40)
 assert.ok(cal.phases[1].deadline>cal.phases[0].deadline)
 assert.ok(Math.abs(cal.days.reduce((n,x)=>n+x.amount,0)+cal.unallocated-cal.total)<.01)
})
test('impossible, unconfirmed, future and disabled refills stay out of daily totals',()=>{
 const early=withCredits(90,[local(22,15)])
 assert.ok(early.p.creditWarning);assert.equal(early.cal.total,89)
 assert.equal(withCredits(40,[local(31,22)]).cal.total,39)
 assert.equal(withCredits(40,undefined,{planCredits:false}).cal.total,39)
 assert.equal(withCredits(40,undefined,{}, {detailOk:false}).cal.total,39)
 const tooLow=withCredits(8,undefined,{}, {five:{usedPercent:10,resetsAt:local(22,16)}})
 assert.equal(tooLow.cal.total,7)
 assert.ok(tooLow.p.creditWarning)
})
test('a ready credit and an armed threshold use the real conditions',()=>{
 const ready=withCredits(8,undefined,{}, {five:{usedPercent:92,resetsAt:local(22,16)}})
 assert.equal(ready.cal.milestone.cost,0);assert.equal(ready.cal.total,99)
 assert.ok(ready.p.redeem)
 const armed=withCredits(40,undefined,{}, {armed:'0',armedAt:5})
 assert.equal(armed.cal.milestone.limit,5)
 assert.equal(armed.cal.milestone.cost,35)
})
test('late refills report the missing capacity instead of promising a full spend',()=>{
 const {cal}=withCredits(41,[local(23,0)],{}, {week:{usedPercent:59,resetsAt:local(23,6)}})
 assert.ok(cal.unallocated>60)
 assert.ok(cal.days.at(-1).goal>60)
})
test('look ahead when expiry lands shortly after the regular reset',()=>{
 const {cal}=withCredits(40,[local(26,19)])
 assert.equal(cal.total,129)
 assert.ok(cal.milestone.deadline<local(26,18))
})

test('model pickers group newer versions first and list higher efforts above lower ones',()=>{
 const {orderedModels}=require('../web/engine')
 const catalog=['gpt-6.3-astra|low','gpt-6.2-sol|ultra','gpt-6.3-astra|medium','gpt-6.10-astra|high','gpt-6.3-astra|high']
 assert.deepEqual(orderedModels(catalog),[
   'gpt-6.10-astra|high','gpt-6.3-astra|high','gpt-6.3-astra|medium','gpt-6.3-astra|low','gpt-6.2-sol|ultra'
 ])
 assert.equal(catalog[0],'gpt-6.3-astra|low')
})

test('question costs use similar request lengths when measured and accept older summary rows',()=>{
 const {taskStats}=require('../web/engine')
 const learning={
   recent:[[sol,'Question',[10,0,0,0,10,30,0,0,0,0,0,5,5,5,25,0,0]],
     [astra,'Question',[5,0,0,0,5,20,0,0,0,0,0]]],
   older:[[sol,'Question',[1,0,0,0,0,0,0,0,0,0,0]]]
 }
 const short=taskStats(learning,'Question',30)
 assert.equal(short[sol].cost,1)
 assert.equal(short[sol].sizeMatched,true)
 assert.equal(short[astra].cost,4)
 assert.equal(taskStats(learning,'Question',900)[sol].cost,5)
 assert.equal(taskStats(learning,'Question',3000)[sol].cost,3)
})

const {dotReading}=require('../web/engine')
test('Dot reports actual UTC sync and resets, both balances, target and refill',()=>{
  const data=read(30,70,WEEK,{key:'test',count:1,detailOk:true,items:[{resetType:'codexRateLimits',expiresAt:t+3*DAY}]})
  const row=dotReading(data,settings,t+100)
  assert.equal(row.synced,t)
  assert.ok(row.fresh)
  assert.match(row.value,/Weekly 30% left, reset .*Z\. Five-hour 70% left, reset .*Z\. Today, use .*%/)
  assert.match(row.value,/both limits at 10% or less by .*Z/)
  assert.match(row.value,/Next expiry: .*Z/)
  assert.ok(!row.value.includes('\n'))
})
test('Dot does not advance stale timestamps or invent missing limits',()=>{
  for(const row of [dotReading(read(),settings,t+361),dotReading(read(),settings,t,true),dotReading(read(50,20,10),settings,t+11)]){
    assert.equal(row.synced,t)
    assert.equal(row.fresh,false)
    assert.doesNotMatch(row.value,/Today, use/)
  }
  assert.match(dotReading(read(55,10,WEEK,{five:null}),settings,t).value,/Five-hour unknown left, reset unknown/)
})
