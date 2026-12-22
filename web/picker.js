'use strict'
let activePicker
const choices=new Map()
const fieldNames={
  task:'Task',mode:'Forecast model',leftModel:'First model',rightModel:'Second model',
  trial:'Model used',reserve:'Weekly goal',begin:'Free from',finish:'Finish by',
  threshold:'Earned reset threshold',warning:'Large task warning',ratio:'Weekly points per window'
}
const sparkle='<svg class="spark" role="img" aria-label="Recommended" width="15" height="15" viewBox="0 0 20 20"><title>Recommended</title><path d="M10 2Q11 9 18 10Q11 11 10 18Q9 11 2 10Q9 9 10 2Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>'

function optionText(item){
  return `<span class="choiceText">${esc(item.label)}</span>${item.recommended?sparkle:''}`
}
function select(id,values,current,title=fieldNames[id]){
  const modelField=['mode','leftModel','rightModel','trial'].includes(id)
  const suggested=modelField?choose({...s,mode:'auto'},stats,p):null
  const items=values.map(value=>{
    const [key,label]=Array.isArray(value)?value:[value,value]
    return {key:String(key),label:String(label),recommended:key===suggested||id==='ratio'&&key===0}
  })
  if(!items.some(item=>item.key===String(current)) && modelField){
    items.push({key:String(current),label:nameOf(current),recommended:false})
  }
  choices.set(id,{items,title})
  const item=items.find(entry=>entry.key===String(current))||items[0]
  return `<button class="pick" type="button" id="${id}" data-picker="${id}" value="${esc(item.key)}" aria-label="${esc(title)}" aria-haspopup="listbox" aria-expanded="false" aria-describedby="${id}-text"><span id="${id}-text" class="choiceBody">${optionText(item)}</span></button>`
}
function picker(id,labels,title){
  return select(id,labels.map((label,i)=>[i,label]),0,title)
}
function restoreField(id,value){
  const field=document.getElementById(id)
  const item=choices.get(id).items.find(entry=>entry.key===String(value))
  if(!item)return
  field.value=item.key
  field.querySelector('.choiceBody').innerHTML=optionText(item)
}
function closePicker(){
  if(!activePicker)return
  activePicker.trigger.setAttribute('aria-expanded','false')
  activePicker.trigger.removeAttribute('aria-controls')
  activePicker.menu.remove()
  activePicker=null
}
function openPicker(trigger){
  closePicker()
  const {items,title}=choices.get(trigger.id)
  const menu=document.createElement('div')
  menu.className='wheel'
  menu.id='activeOptions'
  menu.role='listbox'
  menu.tabIndex=0
  menu.ariaLabel=title
  const rect=trigger.getBoundingClientRect()
  const height=rect.height
  const peek=Math.round(height*.8)
  const size=height+2*peek
  const top=Math.max(4,Math.min(innerHeight-size-4,rect.top-peek))
  Object.assign(menu.style,{top:top+'px',left:rect.left+'px',width:rect.width+'px',height:size+'px'})
  menu.style.setProperty('--row',height+'px')
  menu.style.setProperty('--peek',peek+'px')
  const strip=document.createElement('div')
  strip.className='options'
  menu.append(strip)
  const fade=document.createElement('div')
  fade.className='fade'
  menu.append(fade)
  let index=Math.max(0,items.findIndex(item=>item.key===trigger.value))
  const last=items.length-1
  const clamp=value=>Math.max(0,Math.min(last,value))
  const rows=items.map((item,i)=>{
    const row=document.createElement('div')
    row.role='option'
    row.id='choice-'+i
    row.dataset.index=i
    row.innerHTML=optionText(item)
    row.title=item.label+(item.recommended?' · Recommended':'')
    strip.append(row)
    return row
  })
  function move(position,animate=true){
    position=clamp(position)
    rows[index].ariaSelected='false'
    index=Math.round(position)
    rows[index].ariaSelected='true'
    menu.setAttribute('aria-activedescendant',rows[index].id)
    menu.classList.toggle('first',index===0)
    menu.classList.toggle('last',index===last)
    strip.classList.toggle('smooth',animate)
    strip.style.transform=`translateY(${-position*height}px)`
  }
  function commit(i){
    const changed=trigger.value!==items[i].key
    restoreField(trigger.id,items[i].key)
    closePicker()
    if(changed)trigger.dispatchEvent(new Event('change',{bubbles:true}))
    document.getElementById(trigger.id)?.focus({preventScroll:true})
  }
  move(index,false)
  document.body.append(menu)
  activePicker={menu,trigger}
  trigger.setAttribute('aria-expanded','true')
  trigger.setAttribute('aria-controls',menu.id)
  menu.focus({preventScroll:true})
  menu.onkeydown=e=>{
    if(e.key==='Tab'){closePicker();trigger.focus({preventScroll:true});return}
    if(e.key==='Escape'){closePicker();trigger.focus({preventScroll:true});return}
    if(e.key==='Enter'||e.key===' '){e.preventDefault();commit(index);return}
    const destination={Home:0,End:last,ArrowDown:index+1,ArrowUp:index-1,PageDown:index+5,PageUp:index-5}
    if(Object.hasOwn(destination,e.key)){e.preventDefault();move(destination[e.key])}
  }
  let travel=0,lastWheel=0
  menu.onwheel=e=>{
    e.preventDefault()
    if(e.timeStamp-lastWheel>160||Math.sign(e.deltaY)!==Math.sign(travel))travel=0
    lastWheel=e.timeStamp
    travel+=e.deltaY*(e.deltaMode?height:1)
    if(Math.abs(travel)>=24){move(index+Math.sign(travel));travel=0}
  }
  let drag=null
  menu.onpointerdown=e=>{
    if(e.button!==0)return
    const row=e.target.closest('[role=option]')
    drag={y:e.clientY,from:index,clicked:row?Number(row.dataset.index):null,moved:false}
    menu.setPointerCapture(e.pointerId)
  }
  menu.onpointermove=e=>{
    if(!drag)return
    const distance=drag.y-e.clientY
    if(Math.abs(distance)>4)drag.moved=true
    if(drag.moved)move(drag.from+distance/height,false)
  }
  menu.onpointerup=()=>{
    if(!drag)return
    const {clicked,moved}=drag
    drag=null
    if(!moved&&clicked!==null)commit(clicked)
    else move(index)
  }
  menu.onpointercancel=()=>{drag=null;move(index)}
  menu.onclick=e=>{
    const row=e.target.closest('[role=option]')
    if(e.detail===0&&row)commit(Number(row.dataset.index))
  }
}
document.addEventListener('pointerdown',e=>{
  if(activePicker&&!activePicker.menu.contains(e.target))closePicker()
})
window.addEventListener('resize',closePicker)
window.addEventListener('scroll',closePicker)
window.addEventListener('blur',closePicker)
