'use strict'
let activePicker
const choices={}
function picker(id,labels,title){
  choices[id]=labels
  return `<button type="button" class="pick" id="${id}" data-picker="${id}" value="0" aria-haspopup="listbox" aria-expanded="false" aria-label="${title}">${labels[0]}</button>`
}
function restoreField(id,value){
  const field=document.getElementById(id)
  field.value=value
  if(field.dataset.picker)field.textContent=choices[id][value]
}
function closePicker(){
  if(!activePicker)return
  activePicker.trigger.setAttribute('aria-expanded','false')
  activePicker.menu.remove()
  activePicker=null
}
function openPicker(trigger){
  closePicker()
  const menu=document.createElement('div')
  const labels=choices[trigger.id]
  menu.className='wheel'
  menu.role='listbox'
  menu.tabIndex=0
  menu.ariaLabel=trigger.ariaLabel
  const rect=trigger.getBoundingClientRect()
  const top=Math.max(4,Math.min(innerHeight-116,rect.top+rect.height/2-56))
  Object.assign(menu.style,{left:rect.left+'px',top:top+'px',width:rect.width+'px'})
  let index=Number(trigger.value)
  function commit(i){
    restoreField(trigger.id,i)
    closePicker()
    trigger.focus()
  }
  const rows=labels.map((label,i)=>{
    const row=document.createElement('div')
    row.role='option'
    row.id='choice-'+i
    row.textContent=label
    row.onclick=()=>commit(i)
    menu.append(row)
    return row
  })
  function highlight(i){
    index=i
    menu.setAttribute('aria-activedescendant',rows[i].id)
    rows.forEach((row,n)=>row.setAttribute('aria-selected',n===i))
  }
  document.body.append(menu)
  activePicker={menu,trigger}
  trigger.setAttribute('aria-expanded','true')
  const height=rows[0].offsetHeight
  menu.scrollTop=index*height
  highlight(index)
  menu.focus({preventScroll:true})
  menu.onscroll=()=>highlight(Math.min(rows.length-1,Math.max(0,Math.round(menu.scrollTop/height))))
  menu.onkeydown=e=>{
    if(e.key==='Tab'){closePicker();return}
    if(!['Enter','Escape','ArrowDown','ArrowUp','Home','End'].includes(e.key))return
    e.preventDefault()
    if(e.key==='Enter')return commit(index)
    if(e.key==='Escape'){closePicker();trigger.focus();return}
    const next=e.key==='Home'?0:e.key==='End'?rows.length-1:index+(e.key==='ArrowDown'?1:-1)
    highlight(Math.max(0,Math.min(next,rows.length-1)))
    menu.scrollTo({top:index*height,behavior:'instant'})
  }
  menu.onwheel=e=>{
    e.preventDefault()
    const direction=Math.sign(e.deltaY)
    menu.scrollTo({top:(index+direction)*height,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})
  }
}
document.addEventListener('pointerdown',e=>{
  if(activePicker&&!activePicker.menu.contains(e.target))closePicker()
})
window.addEventListener('resize',closePicker)
window.addEventListener('scroll',closePicker)
