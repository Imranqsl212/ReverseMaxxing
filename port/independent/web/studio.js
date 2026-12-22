import {accessRows,buildFlow,commentStarts,declarationLine,integerRows,listingRange,operationSites,pointerEvidence,showFlow,showTypes,sourceLinks,sourceParts,sourceRows,tokenFacts} from './flow.js'
import {openTypeHints,pendingHints,validHint} from './type-hints.js'
const uiText=(en,ru)=>globalThis.document?.documentElement?.lang==='en'?en:ru
// SPDX-License-Identifier: MIT
// Local, read-only program viewer. Imported names, listings and labels are text.
const glyphs = {
  search:'M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  star:'m12 2 3.1 6.3L22 9.4l-5 4.9 1.2 6.9-6.2-3.3-6.2 3.3L7 14.3 2 9.4l6.9-1.1Z',
  pencil:'M15 5l4 4M4 16 17 3a2 2 0 0 1 3 3L7 19l-4 1Z',
  edit:'m7 6-5 6 5 6M17 6l5 6-5 6M14 4l-4 16',
  save:'M12 3v12m-5-5 5 5 5-5M4 14v6h16v-6',
  close:'M6 6l12 12M18 6 6 18',
  map:'M3 4h7v6H3zM14 14h7v6h-7zM14 4h7v6h-7zM6.5 10v7H14M10 7h4',
  ask:'M4 4h16v12h-9l-6 5v-5H4zM8 8h8m-8 4h5',
  next:'M5 12h14m-6-6 6 6-6 6',
  previous:'M19 12H5m6-6-6 6 6 6',
  wrap:'M3 6h18M3 12h14a3 3 0 1 1 0 6h-5m3-3-3 3 3 3M3 18h5',
  side:'M3 4h18v16H3zM14 4v16M6 12h5m-2-2 2 2-2 2',
  dock:'M3 4h18v16H3zM3 9h18M14 9v11',
  expand:'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  restore:'M4 9h5V4M15 4v5h5M20 15h-5v5M9 20v-5H4',
  add:'M12 4v16M4 12h16',
  swap:'M3 8h17l-4-4M21 16H4l4 4',
  chevron:'m9 6 6 6-6 6'
}
function icon(name) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  const path=document.createElementNS(svg.namespaceURI,'path')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  path.setAttribute('d',glyphs[name])
  svg.append(path)
  return svg
}
function el(tag,cls,...children) {
  const node=document.createElement(tag)
  if(cls)node.className='rms-'+cls
  for(const child of children)if(child!==null&&child!==undefined&&child!==false)node.append(child)
  return node
}
const div=(cls,...content)=>el('div',cls,...content)
const span=(cls,text)=>el('span',cls,text)
function button(cls,label,action,symbol,withText=true) {
  const node=el('button',cls,symbol&&icon(symbol),withText&&span('label',label))
  node.type='button'
  node.title=label
  node.setAttribute('aria-label',label)
  node.onclick=action
  return node
}
const pressed=(button,active)=>button.setAttribute('aria-pressed',String(active))
const items=value=>Array.isArray(value)?value:[]
const hex=n=>'0x'+n.toString(16)
const addressKey=value=>typeof value==='string'&&/^0x[0-9a-f]{1,16}$/i.test(value)?'0x'+value.slice(2).toLowerCase().replace(/^0+(?=.)/,''):null
const plain=s=>String(s??'').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').trim()
const number=n=>Number.isSafeInteger(n)&&n>=0?n.toLocaleString('ru-RU'):'—'
const byteSize=n=>number(n)+(Number.isSafeInteger(n)?uiText(" B",' Б'):'')
const field=(label,value)=>div('field',span('muted',label),span('value',value||'—'))
const empty=(title,text,retry)=>div('empty',el('strong',null,title),el('p',null,text),retry&&button('button',uiText("Retry",'Повторить'),retry))
const changedFile=()=>uiText('The stored file is missing or changed. Restore the original file to continue. Your notes are preserved.',
  'Файл в библиотеке отсутствует или изменился. Восстановите исходный файл, чтобы продолжить. Заметки сохранены.')
function staleView(error,retry){
  const file=error.problem==='artifact_changed'
  const alert=empty(file?uiText('Check the file','Проверьте файл'):uiText('Check the analysis','Проверьте анализ'),
    file?changedFile():uiText('The analysis no longer matches this selection. Reanalyze and reopen the file.',
      'Анализ больше не соответствует выбранной записи. Повторите анализ и откройте файл заново.'),retry)
  alert.setAttribute('role','alert')
  return alert
}
const loading=text=>div('loading',text)
const pageSize=256

// Keep expensive listings bounded. Additional rows appear only on request.
function rows(container,entries,render,step=220) {
  let cursor=0
  function append() {
    const chunk=document.createDocumentFragment()
    const end=Math.min(entries.length,cursor+step)
    for(;cursor<end;cursor++)chunk.append(render(entries[cursor],cursor))
    if(end<entries.length)chunk.append(button('more',uiText("Show more · ",'Показать ещё ')+number(Math.min(step,entries.length-end)),event=>{
      event.currentTarget.remove()
      append()
    }))
    container.append(chunk)
  }
  append()
}

// A link to the end of a long function should cost one page, not its
// entire prefix. Explicitly expanded rows belong to this tab/history entry.
function listingRows(container,entries,render,target,position,step=220,last=target){
  const range=listingRange(entries.length,target,position.range,step,last)
  if(range!==position.range){
    delete position.top
    delete position.left
    position.range=range
  }
  function chunk(start,end,control=null,previous=false){
    const part=document.createDocumentFragment()
    if(start>0&&(!control||previous)){
      const count=Math.min(start,step)
      const earlier=button('more',uiText('Show previous · ','Показать предыдущие · ')+number(count),()=>{
        range.start=start-count
        chunk(range.start,start,earlier,true)
      })
      earlier.dataset.direction='previous'
      part.append(earlier)
    }
    let focus
    for(let i=start;i<end;i++){
      const row=render(entries[i],i)
      if(i===(previous?end-1:start))focus=row
      part.append(row)
    }
    if(end<entries.length&&!previous){
      const count=Math.min(entries.length-end,step)
      const later=button('more',uiText('Show more · ','Показать ещё ')+number(count),()=>{
        range.end=end+count
        chunk(end,range.end,later)
      })
      later.dataset.direction='next'
      part.append(later)
    }
    if(!control){container.append(part);return}
    const anchor=previous?control.nextElementSibling:null
    const top=anchor?.getBoundingClientRect().top
    control.replaceWith(part)
    if(anchor){
      const panel=container.closest('.rms-panel')
      panel.scrollTop+=anchor.getBoundingClientRect().top-top
    }
    focus.tabIndex=-1
    focus.focus({preventScroll:true})
    focus.scrollIntoView({block:'nearest',inline:'nearest'})
  }
  chunk(range.start,range.end)
}

export const inspectionUI={uiText,div,el,span,button,rows,byteSize}
const tabNames=['Source','ASM','P-code','Graph','Sections','Strings','Bytes','Search','Info']
const defaultDock=()=>({order:[...tabNames],hidden:[],pinned:null,position:'right',split:42,rail:true})
const validTabs=values=>Array.isArray(values)&&values.length<=tabNames.length&&
  new Set(values).size===values.length&&values.every(name=>tabNames.includes(name))
const only=(value,fields)=>!!value&&typeof value==='object'&&!Array.isArray(value)&&
  Object.keys(value).every(key=>fields.includes(key))

// A tab can be visible in exactly one group. Two panels must never compete
// for the same request, even after importing an old project.
function validTree(tree,visible) {
  const remaining=new Set(visible)
  let nodes=0
  function visit(node){
    if(++nodes>17||!Number.isInteger(node?.weight)||node.weight<1||node.weight>10000)return false
    if(node.kind==='tabs'){
      return only(node,['kind','weight','tabs','active'])&&validTabs(node.tabs)&&node.tabs.includes(node.active)&&
        node.tabs.every(name=>remaining.delete(name))
    }
    return only(node,['kind','weight','children'])&&['column','row'].includes(node.kind)&&
      Array.isArray(node.children)&&node.children.length>=2&&node.children.length<=9&&node.children.every(visit)
  }
  return visit(tree)&&remaining.size===0
}
export function validStudioDock(dock) {
  return !!dock&&validTabs(dock.order)&&dock.order.length===tabNames.length&&validTabs(dock.hidden)&&
    only(dock,['order','hidden','pinned','position','split','rail','tree'])&&
    (dock.pinned===null||tabNames.includes(dock.pinned)&&!dock.hidden.includes(dock.pinned))&&
    dock.order.some(name=>name!==dock.pinned&&!dock.hidden.includes(name))&&
    ['right','left','bottom'].includes(dock.position)&&Number.isInteger(dock.split)&&dock.split>=25&&dock.split<=65&&
    typeof dock.rail==='boolean'&&(dock.tree==null||validTree(dock.tree,dock.order.filter(name=>!dock.hidden.includes(name))))
}
const validWorkspace=v=>only(v,['width','side','dock'])&&Number.isInteger(v.width)&&v.width>=180&&v.width<=480&&
  ['left','right'].includes(v.side)&&(v.dock==null||validStudioDock(v.dock))
const groupsOf=node=>node.kind==='tabs'?[node]:node.children.flatMap(groupsOf)
const groupOf=(node,name)=>groupsOf(node).find(group=>group.tabs.includes(name))
const tabGroup=(tabs,active,weight=100)=>({kind:'tabs',weight,tabs,active:tabs.includes(active)?active:tabs[0]})
function branch(kind,children,weight) {
  const available=children.filter(Boolean)
  if(!available.length)return null
  if(available.length===1)return {...available[0],weight}
  return {kind,children:available,weight}
}
function editGroup(node,name,apply) {
  if(node.kind==='tabs')return node.tabs.includes(name)?apply(node):node
  return branch(node.kind,node.children.map(child=>editGroup(child,name,apply)),node.weight)
}
function removeTab(tree,name) {
  return editGroup(tree,name,group=>{
    const tabs=group.tabs.filter(item=>item!==name)
    if(!tabs.length)return null
    const active=name===group.active?tabs[Math.min(group.tabs.indexOf(name),tabs.length-1)]:group.active
    return tabGroup(tabs,active,group.weight)
  })
}

export function studioTree(dock,active='Source') {
  if(dock.tree)return dock.tree
  const visible=dock.order.filter(name=>!dock.hidden.includes(name)&&name!==dock.pinned)
  const main=tabGroup(visible,active)
  if(!dock.pinned)return main
  const aside=tabGroup([dock.pinned],dock.pinned,dock.split)
  main.weight=100-dock.split
  return branch(dock.position==='bottom'?'column':'row',dock.position==='left'?[aside,main]:[main,aside],100)
}
export function moveStudioTab(tree,name,target,place) {
  if(!tabNames.includes(name)||!groupOf(tree,target)||!['left','right','top','bottom','before','after','join'].includes(place))return tree
  const source=groupOf(tree,name)
  if(name===target){
    if(source.tabs.length===1||['before','after','join'].includes(place))return tree
    target=source.tabs.find(item=>item!==name)
  }
  const clean=removeTab(tree,name)
  return editGroup(clean,target,group=>{
    if(['before','after','join'].includes(place)){
      const tabs=group.tabs.slice()
      const index=place==='join'?tabs.length:tabs.indexOf(target)+(place==='after'?1:0)
      tabs.splice(index,0,name)
      return tabGroup(tabs,name,group.weight)
    }
    const previous={...group,weight:50}
    const next=tabGroup([name],name,50)
    return branch(['left','right'].includes(place)?'row':'column',
      ['top','left'].includes(place)?[next,previous]:[previous,next],group.weight)
  })
}
export function resizeStudioSplit(tree,path,index,ratio) {
  if(tree.kind==='tabs'||!Number.isFinite(ratio))return tree
  const children=tree.children.slice()
  if(path.length){
    const [slot,...rest]=path
    if(!Number.isInteger(slot)||!children[slot])return tree
    children[slot]=resizeStudioSplit(children[slot],rest,index,ratio)
  }else{
    if(!Number.isInteger(index)||!children[index]||!children[index+1])return tree
    // Rescale the sibling set for old 1:1 weights before changing the size.
    const scale=10000/children.reduce((sum,node)=>sum+node.weight,0)
    children.forEach((node,i)=>{children[i]={...node,weight:Math.max(1,Math.round(node.weight*scale))}})
    const pair=children[index].weight+children[index+1].weight
    const first=Math.max(1,Math.min(pair-1,Math.round(pair*Math.min(.9,Math.max(.1,ratio)))))
    children[index].weight=first
    children[index+1].weight=pair-first
  }
  return {...tree,children}
}

// 1.5 used a FlexLayout tree. Only known tab identities and relative sizes
// are meaningful here. Never mount a component from a saved document.
export function importStudioLayout(source,availableWidth=1100) {
  // A 1.5 manifest wraps the project. Do not carry any data beyond its layout.
  const wrapped=source?.format==='rmx-project-manifest-v1'?source.project?.layout:source
  const envelope=wrapped?.layout?.layout?.type==='row'?wrapped.layout:wrapped
  const root=envelope?.layout?.type==='row'?envelope.layout:envelope
  if(root?.type!=='row'||!Array.isArray(root.children))throw Error(uiText("Studio 1.5 layout not found.",'Не найдена раскладка Studio 1.5.'))
  const names=new Map([['overview','Info'],['decompiler','Source'],['assembly','ASM'],['pcode','P-code'],
    ['calls','Graph'],['cfg','Graph'],['hex','Bytes'],['strings','Strings'],['sections','Sections'],
    ['search','Search'],['inspector','Info']])
  const weights=node=>Number.isFinite(node?.weight)&&node.weight>0&&node.weight<=10000?node.weight:100
  const groups=[]
  const owners=new Map()
  let count=0
  function collect(node,depth,horizontal,fraction) {
    if(depth>10||++count>256||!Array.isArray(node?.children)||node.children.length>128)
      throw Error(uiText("The layout is too complex or damaged.",'Слишком сложная или повреждённая раскладка.'))
    const weight=Math.min(10000,Math.max(1,Math.round(weights(node))))
    if(node.type==='row'){
      const total=node.children.reduce((n,child)=>n+weights(child),0)
      return {kind:horizontal?'row':'column',weight,children:node.children.map(child=>
        collect(child,depth+1,!horizontal,horizontal?fraction*weights(child)/total:fraction))}
    }
    if(node.type!=='tabset')return null
    const tabs=node.children.map(child=>child?.type==='tab'?(child.component??child.id):null)
    const known=tabs.map(id=>names.get(id)).filter(Boolean)
    const selected=Number.isInteger(node.selected)?names.get(tabs[node.selected]):undefined
    const group={tabs,known,weight,fraction,depth,selected}
    groups.push(group)
    // Overview and Inspector share one 1.6 view. Prefer the dedicated
    // Inspector pane, then an explicitly selected occurrence of a tab.
    for(const name of known) {
      const rank=name==='Info'&&tabs.includes('inspector')?2:name===selected?1:0
      if(!owners.has(name)||rank>owners.get(name).rank)owners.set(name,{rank,group})
    }
    return group
  }
  const horizontal=envelope?.global?.rootOrientationVertical!==true
  const tree=collect(root,0,horizontal,1)
  const explorer=groups.find(group=>group.tabs.includes('explorer'))
  const content=groups.filter(group=>group.known.length)
  if(!content.length&&!explorer)throw Error(uiText("This layout has no supported panels.",'В раскладке нет знакомых панелей.'))
  const center=content.find(group=>group.tabs.includes('decompiler'))||
    content.reduce((a,b)=>a&&a.known.length>=b.known.length?a:b,null)
  const dock=defaultDock()
  dock.order=[...new Set([...content.flatMap(group=>group.known),...tabNames])]
  const missing=tabNames.filter(name=>!owners.has(name))
  function knownTree(node) {
    if(!node)return null
    if(node.children)return branch(node.kind,node.children.map(knownTree),node.weight)
    const members=[...new Set(node.known.filter(name=>owners.get(name).group===node))]
    if(node===center)members.push(...missing)
    return members.length?tabGroup(members,node.selected,node.weight):null
  }
  const converted=knownTree(tree)
  if(converted){
    const leaves=groupsOf(converted)
    // Keep the classic interface for simple stacks with one pinned view.
    // Explicit selections, nested axes and grouped tabs require the tree.
    const detailed=!horizontal||content.some(group=>group.depth>1||group.selected)||
      leaves.length>2||leaves.length===2&&leaves.every(leaf=>leaf.tabs.length>1)
    if(detailed)dock.tree=converted
    else if(leaves.length===2){
      const aside=leaves.find(leaf=>leaf.tabs.length===1&&!leaf.tabs.includes('Source'))??leaves[1]
      dock.pinned=aside.active
      dock.position=aside===leaves[0]?'left':'right'
      dock.split=Math.max(25,Math.min(65,Math.round(100*aside.weight/(leaves[0].weight+leaves[1].weight))))
    }
  }
  const side=explorer&&center&&groups.indexOf(explorer)>groups.indexOf(center)?'right':'left'
  const width=Math.max(180,Math.min(480,Math.round((explorer?.fraction??0.22)*availableWidth)))
  if(!validStudioDock(dock))throw Error(uiText("Could not assemble tab groups.",'Не удалось собрать группы вкладок.'))
  return {side,width,dock}
}
// Reopening the same project immediately after a drag must see the completed
// write. Standalone viewers share a preference for this app session only.
const workspaceWrites=new Map()
let localWorkspace=null,nextRailID=0
function mountWorkspaceView(layout,rail,ctx,applyDock,dockButton) {
  const endpoint=ctx.projectId==null?null:'/projects/'+encodeURIComponent(ctx.projectId)+'/workspace-view'
  const splitter=div('splitter')
  rail.id='rms-rail-'+(++nextRailID)
  splitter.tabIndex=0
  splitter.setAttribute('role','separator')
  splitter.setAttribute('aria-controls',rail.id)
  splitter.setAttribute('aria-orientation','vertical')
  splitter.setAttribute('aria-label',uiText("Function list width",'Ширина панели функций'))
  splitter.setAttribute('aria-valuemin','180')
  splitter.title=uiText("← → resize · Shift for fine control · Home / End to limits · Space to change sides · Double-click to reset",'← → изменить ширину · Shift для точной настройки · Home / End до края · Пробел сменить сторону · Двойной щелчок сбросить ширину')
  const side=button('tool',uiText("Move panel to the right",'Переместить панель вправо'),flip,'side',false)
  side.classList.add('rms-side')
  const message=span('muted','')
  const warning=div('view-warning',message,button('button',uiText("Load project layout",'Загрузить раскладку проекта'),load))
  warning.setAttribute('role','status')
  warning.hidden=true
  rail.querySelector('.rms-rail-title').append(side)
  rail.querySelector('.rms-list').before(warning)
  // Place the handle before search and the potentially long list in tab order.
  rail.querySelector('.rms-filter').before(splitter)
  let view=(!endpoint&&localWorkspace)||{width:null,side:'left'}
  let revision=null,dirty=false,saving=false,failed=false,closed=false,loading=false
  let timer,drag=null,committed=null
  const valid=validWorkspace
  const undo=[],redo=[]
  const snapshot=()=>({...view,width:view.width??standard()})
  const remember=()=>{
    undo.push(snapshot())
    if(undo.length>25)undo.shift()
    redo.length=0
  }
  function history(previous,next) {
    if(loading||closed||drag||!previous.length)return
    next.push(snapshot())
    view=previous.pop()
    render()
    commit()
  }
  let applied
  const state=value=>{layout.dataset.viewState=value}
  const standard=()=>layout.clientWidth<=920?192:Math.max(208,Math.min(300,Math.round(layout.clientWidth*.22)))
  const limit=()=>Math.max(180,Math.min(480,layout.clientWidth-480))
  const clamp=n=>Math.min(limit(),Math.max(180,Math.round(n)))
  const width=()=>clamp(view.width??standard())
  function render() {
    if(applied!==view.dock){
      applied=view.dock
      applyDock(view.dock??defaultDock())
    }
    rail.hidden=view.dock?.rail===false&&!failed
    layout.dataset.rail=String(!rail.hidden)
    const right=view.side==='right'
    const label=right?uiText("Move panel to the left",'Переместить панель влево'):uiText("Move panel to the right",'Переместить панель вправо')
    side.title=label
    side.setAttribute('aria-label',label)
    layout.dataset.side=view.side
    layout.dataset.width=String(view.width??standard())
    layout.style.setProperty('--rms-rail-width',width()+'px')
    splitter.setAttribute('aria-valuemax',String(limit()))
    splitter.setAttribute('aria-valuenow',String(width()))
    splitter.setAttribute('aria-valuetext',width()+uiText(" pixels, ",' пикселей, ')+(right?uiText("right",'справа'):uiText("left",'слева')))
  }
  function error(conflict) {
    failed=true
    state(conflict?'conflict':'error')
    message.textContent=conflict?uiText("Project layout changed. Your local view has not been saved.",'Раскладка проекта изменилась. Локальный вид не сохранён.'):uiText("Panel settings are available locally only.",'Настройки панели доступны только локально.')
    warning.hidden=false
    rail.hidden=false
    layout.dataset.rail='true'
  }
  async function load() {
    if(loading||saving)return
    loading=side.disabled=dockButton.disabled=true
    splitter.setAttribute('aria-disabled','true')
    state('loading')
    warning.hidden=true
    try{
      if(workspaceWrites.has(endpoint))await workspaceWrites.get(endpoint)
      if(closed)return
      const data=await ctx.api(endpoint,{method:'GET'})
      if(closed)return
      if(!Number.isSafeInteger(data.revision)||data.revision<0||!(data.view===null||valid(data.view)))throw Error()
      revision=data.revision
      layout.dataset.revision=String(revision)
      view=data.view??{width:null,side:'left'}
      undo.length=redo.length=0
      failed=dirty=false
      state('ready')
      render()
    }catch{if(!closed)error(false)}
    finally{
      loading=side.disabled=dockButton.disabled=false
      splitter.removeAttribute('aria-disabled')
    }
  }
  async function save() {
    saving=true
    try{
      while(dirty){
        dirty=false
        const data=await ctx.api(endpoint,{method:'PUT',body:JSON.stringify({revision,view:committed})})
        if(!Number.isSafeInteger(data.revision)||data.revision!==revision+1||!valid(data.view))throw Error()
        revision=data.revision
        layout.dataset.revision=String(revision)
      }
      state('ready')
    }catch(e){error(e?.status===409)}
    finally{saving=false}
  }
  function flush() {
    clearTimeout(timer)
    if(!dirty||saving||failed||!endpoint||revision===null)return
    const writing=save()
    workspaceWrites.set(endpoint,writing)
    writing.finally(()=>{if(workspaceWrites.get(endpoint)===writing)workspaceWrites.delete(endpoint)})
  }
  function commit() {
    if(!endpoint){localWorkspace=view;return}
    if(failed)return
    committed=view
    state('saving')
    dirty=true
    clearTimeout(timer)
    timer=setTimeout(flush,140)
  }
  function flip() {
    if(loading||drag)return
    remember()
    view={...view,width:view.width??standard(),side:view.side==='left'?'right':'left'}
    render()
    commit()
  }
  function resize(n) {
    if(loading||drag||clamp(n)===width())return
    remember()
    view={...view,width:clamp(n)}
    render()
    commit()
  }
  splitter.onkeydown=event=>{
    if(event.altKey||event.ctrlKey||event.metaKey||event.isComposing)return
    const amount=(event.shiftKey?1:12)*(view.side==='right'?-1:1)
    switch(event.key) {
      case 'ArrowLeft':resize(width()-amount);break
      case 'ArrowRight':resize(width()+amount);break
      case 'Home':resize(180);break
      case 'End':resize(limit());break
      case ' ':case 'Enter':if(!event.repeat)flip();break
      case 'Escape':if(drag)cancel();else return;break
      default:return
    }
    event.preventDefault()
    event.stopPropagation()
  }
  splitter.ondblclick=()=>resize(standard())
  splitter.onpointerdown=event=>{
    if(loading||drag||event.button!==0||!event.isPrimary)return
    splitter.setPointerCapture(event.pointerId)
    splitter.focus({preventScroll:true})
    drag={id:event.pointerId,x:event.clientX,width:width(),before:view}
    layout.classList.add('rms-resizing')
    event.preventDefault()
  }
  splitter.onpointermove=event=>{
    if(event.pointerId!==drag?.id)return
    const delta=(event.clientX-drag.x)*(view.side==='right'?-1:1)
    view={...view,width:clamp(drag.width+delta)}
    render()
  }
  function release() {
    const {id}=drag
    drag=null
    layout.classList.remove('rms-resizing')
    if(splitter.hasPointerCapture(id))splitter.releasePointerCapture(id)
  }
  function cancel() {
    view=drag.before
    release()
    render()
  }
  splitter.onpointerup=event=>{
    if(event.pointerId!==drag?.id)return
    if(drag.width===width()){cancel();return}
    undo.push({...drag.before,width:drag.before.width??standard()})
    if(undo.length>25)undo.shift()
    redo.length=0
    release()
    commit()
  }
  splitter.onpointercancel=splitter.onlostpointercapture=event=>{if(event.pointerId===drag?.id)cancel()}
  const observer=new ResizeObserver(render)
  observer.observe(layout)
  render()
  const loaded=endpoint?load():Promise.resolve()
  if(!endpoint)state('ready')
  return {
    loaded,
    arrange(dock,source,record=true){
      if(closed||loading||drag||!validStudioDock(dock))return false
      if(record)remember()
      view={width:source?.width??view.width??standard(),side:source?.side??view.side,dock}
      render()
      commit()
      return true
    },
    snapshot,
    undo:()=>history(undo,redo),
    redo:()=>history(redo,undo),
    get canUndo(){return undo.length>0},
    get canRedo(){return redo.length>0},
    close(){
      closed=true
      observer.disconnect()
      if(drag)cancel()
      flush()
    }
  }
}

// In a two-panel view the stored share is always that of the pinned panel.
// Arrow keys move the divider in screen coordinates, including compact mode.
const pinShare=value=>Math.max(25,Math.min(65,Math.round(value)))
export function pinnedSplitKey(position,split,key,fine=false) {
  if(!['left','right','bottom'].includes(position)||!Number.isInteger(split))return null
  if(key==='Home')return 25
  if(key==='End')return 65
  if(key==='Enter')return 50
  const increase=position==='bottom'?'ArrowUp':position==='left'?'ArrowRight':'ArrowLeft'
  const decrease=position==='bottom'?'ArrowDown':position==='left'?'ArrowLeft':'ArrowRight'
  if(key!==increase&&key!==decrease)return null
  return pinShare(split+(key===increase?1:-1)*(fine?1:5))
}
// Pin and group dividers share pointer capture and commit once on release.
// Each supplies its own units, size limits and keyboard orientation.
function connectDivider(handle,{read,measure,adjust,preview,key,onResize}) {
  handle.tabIndex=0
  handle.setAttribute('role','separator')
  handle.title=uiText("Arrow keys resize · Shift for fine control · Home / End to limits · Enter or double-click to split evenly",'Стрелки меняют размер · Shift для точной настройки · Home / End до края · Enter или двойной щелчок делит место поровну')
  let drag=null
  function resize(value){
    if(value===read()||onResize(value)===false)preview(read())
  }
  function finish(cancel=false){
    const {id,value}=drag
    drag=null
    handle.classList.remove('rms-active')
    if(handle.hasPointerCapture(id))handle.releasePointerCapture(id)
    if(!handle.isConnected)return
    if(cancel)preview(read())
    else resize(value)
  }
  const coordinate=e=>handle.getAttribute('aria-orientation')==='vertical'?e.clientX:e.clientY
  handle.onpointerdown=event=>{
    if(drag||!event.isPrimary||event.button!==0)return
    const size=measure()
    if(size<=0)return
    drag={id:event.pointerId,start:coordinate(event),size,value:read()}
    event.preventDefault()
    handle.setPointerCapture(event.pointerId)
    handle.classList.add('rms-active')
    handle.focus({preventScroll:true})
  }
  handle.onpointermove=event=>{
    if(event.pointerId!==drag?.id)return
    drag.value=adjust((coordinate(event)-drag.start)/drag.size)
    preview(drag.value)
  }
  handle.onpointerup=event=>{if(event.pointerId===drag?.id)finish()}
  handle.onlostpointercapture=handle.onpointercancel=event=>{if(event.pointerId===drag?.id)finish(true)}
  handle.ondblclick=()=>resize(key('Enter'))
  handle.onblur=()=>{if(drag)finish(true)}
  handle.onkeydown=event=>{
    if(event.altKey||event.ctrlKey||event.metaKey||event.isComposing)return
    if(drag&&event.key==='Escape')finish(true)
    else if(drag)return
    else{
      const next=key(event.key,event.shiftKey)
      if(next===null)return
      resize(next)
    }
    event.preventDefault()
    event.stopPropagation()
  }
  return ()=>{if(drag)finish(true)}
}

function mountPinnedDivider(panes,pinned,onResize) {
  const handle=div('divider')
  handle.classList.add('rms-pin-divider')
  handle.hidden=true
  handle.setAttribute('aria-controls',pinned.id)
  handle.setAttribute('aria-label',uiText("Pinned panel size",'Размер закреплённой панели'))
  handle.setAttribute('aria-valuemin','25')
  handle.setAttribute('aria-valuemax','65')
  panes.firstElementChild.after(handle)
  let position='right',split=42
  function preview(share){
    panes.style.setProperty('--rms-dock-share',String(share/100))
    handle.setAttribute('aria-valuenow',String(share))
    const side=position==='left'?uiText("left",'слева'):position==='right'?uiText("right",'справа'):uiText("bottom",'снизу')
    handle.setAttribute('aria-valuetext',share+'% '+side)
  }
  const cancel=connectDivider(handle,{
    read:()=>split,
    measure:()=>position==='bottom'?panes.clientHeight-handle.offsetHeight:panes.clientWidth-handle.offsetWidth,
    adjust:delta=>pinShare(split+100*delta*(position==='left'?1:-1)),
    key:(key,fine)=>pinnedSplitKey(position,split,key,fine),
    preview,onResize
  })
  function orient(width){
    cancel()
    position=width<=680?'bottom':panes.dataset.position??'right'
    handle.setAttribute('aria-orientation',position==='bottom'?'horizontal':'vertical')
    preview(split)
  }
  const observer=new ResizeObserver(([entry])=>orient(entry.contentRect.width))
  observer.observe(panes)
  return {
    handle,
    update(value,show){
      handle.hidden=!show
      split=value
      orient(panes.getBoundingClientRect().width)
    },
    close(){observer.disconnect();cancel()}
  }
}

function groupDivider(horizontal,first,second,id,onResize) {
  const separator=div('divider')
  separator.dataset.split=id
  separator.setAttribute('aria-orientation',horizontal?'vertical':'horizontal')
  separator.setAttribute('aria-label',uiText("Divider between groups ",'Граница групп ')+groupsOf(first).at(-1).active+uiText(" and ",' и ')+groupsOf(second)[0].active)
  const sum=first.weight+second.weight
  const clamp=value=>Math.min(.9,Math.max(.1,value))
  const current=first.weight/sum
  function describe(value) {
    const percent=Math.round(100*value)
    separator.setAttribute('aria-valuenow',String(percent))
    separator.setAttribute('aria-valuetext',percent+uiText("% and ",'% и ')+(100-percent)+'%')
  }
  // Imported proportions may lie outside the range of user-initiated edits.
  separator.setAttribute('aria-valuemin',String(Math.min(10,Math.floor(current*100))))
  separator.setAttribute('aria-valuemax',String(Math.max(90,Math.ceil(current*100))))
  describe(current)
  const length=node=>horizontal?node.offsetWidth:node.offsetHeight
  function preview(value) {
    separator.previousElementSibling.style.flexGrow=String(sum*value)
    separator.nextElementSibling.style.flexGrow=String(sum*(1-value))
    describe(value)
  }
  connectDivider(separator,{
    read:()=>current,
    measure:()=>length(separator.previousElementSibling)+length(separator.nextElementSibling),
    adjust:delta=>clamp(current+delta),
    key(key,fine){
      const step=fine?0.01:0.05
      if(key==='Enter')return .5
      if(key==='Home')return .1
      if(key==='End')return .9
      if(key===(horizontal?'ArrowLeft':'ArrowUp'))return clamp(current-step)
      if(key===(horizontal?'ArrowRight':'ArrowDown'))return clamp(current+step)
      return null
    },
    preview,onResize
  })
  return separator
}

// A cross-reference from the assistant is a request to reveal an existing
// row. Only the current document may supply the text that gets highlighted.
export function matchStudioTarget(detail,target) {
  if(typeof target?.text!=='string'||!detail)return null
  if(target.tab==='Source'&&typeof detail.pseudocode==='string'&&Number.isSafeInteger(target.line)&&target.line>=1) {
    const text=detail.pseudocode.split(/\r?\n/)[target.line-1]
    if(text===target.text)return {tab:'Source',line:target.line}
  }else if(target.tab==='ASM'){
    const key=addressKey(target.instruction)
    if(!key)return null
    const rows=items(detail.instructions).filter(entry=>addressKey(entry?.address)===key)
    if(rows.length===1&&rows[0].text===target.text)return {tab:'ASM',instruction:key}
  }
  return null
}

// The API object belongs to one open library. Different imports can share the
// same bytes, but never a draft. No note is written to browser storage.
const noteSessions=new WeakMap()
export function unsavedNotes(api) {
  let count=pendingHints(api)
  for(const {drafts,saving} of noteSessions.get(api)?.values()??[]){
    count+=drafts.size
    for(const key of saving.keys())if(!drafts.has(key))count++
  }
  return count
}
function openNotes({api,binary,projectId}) {
  const files=noteSessions.get(api)??new Map()
  noteSessions.set(api,files)
  const id=JSON.stringify([projectId??binary.project_id,binary.id,binary.sha256])
  const session=files.get(id)??{drafts:new Map(),saving:new Map(),views:0}
  session.views++
  files.set(id,session)
  const {drafts,saving}=session
  function prune(){
    if(!session.views&&!drafts.size&&!saving.size)files.delete(id)
  }
  return {drafts,saving,prune,history:noteRevisions(api,id),release(){session.views--;prune()}}
}
const sameText=(a,b)=>a.name===b.name&&a.comment===b.comment
const needsReview=(draft,current)=>!!draft&&(draft.review||!sameText(draft.base,current))
const noteData=(item,address)=>({address:item?.address||address,name:item?.name||null,
  comment:item?.comment||'',bookmark:!!item?.bookmark})

// A short in-memory history for the open library. The first save on an empty
// address must undo to no row, even when a blank annotation would look alike.
const noteChanges=new WeakMap()
const sameRow=(a,b)=>a===b||!!a&&!!b&&a.address===b.address&&sameText(a,b)&&a.bookmark===b.bookmark
export function noteRevisions(api,file){
  const entries=noteChanges.get(api)??[]
  noteChanges.set(api,entries)
  const read=key=>entries.filter(item=>item.file===file&&item.key===key)
  function discard(key,redoOnly=false){
    for(let i=entries.length-1;i>=0;i--){
      const item=entries[i]
      if(item.file===file&&item.key===key&&(!redoOnly||item.undone))entries.splice(i,1)
    }
  }
  function choices(key,current){
    const changes=read(key)
    const undo=changes.findLast(item=>!item.undone)
    const redo=changes.find(item=>item.undone)
    return {undo:undo&&sameRow(undo.after,current)?undo:null,redo:redo&&sameRow(redo.before,current)?redo:null}
  }
  function record(key,before,after){
    if(sameRow(before,after))return
    const prior=read(key).findLast(item=>!item.undone)
    discard(key,!!prior&&sameRow(prior.after,before))
    entries.push({file,key,before,after,undone:false})
    if(entries.length>32)entries.shift()
  }
  return {choices,record,discard}
}

// The source name and digest must come from the checked local teaching record.
// This deliberately covers the five bundled C files only. Match unambiguous
// declaration names, never function aliases or a guessed source line.
export function classroomLines(record,digest,catalog) {
  const allowed=['tickets.c','demo.c','callers.c','byte_map.c','receipt.c']
  if(!record||record.sha256!==digest||!/^[0-9a-f]{64}$/.test(digest)||!allowed.includes(record.file)||
    typeof record.text!=='string'||!record.text.trim()||record.text.length>64000)return null
  const symbols=new Map()
  for(const entry of catalog) {
    const address=addressKey(entry.address)
    const name=(entry.original_name||entry.name||'').replace(/^_/,'')
    if(!address||entry.external||!/^[a-zA-Z_]\w*$/.test(name))continue
    symbols.set(name,symbols.has(name)?null:address)
  }
  const lines=record.text.trimEnd().split(/\r?\n/)
  const declarations=[]
  const counts=new Map()
  lines.forEach((text,index)=>{
    const match=text.match(/^(?:STEP |__attribute__\(\(noinline\)\) )?(?:int|unsigned) (\w+)\([^{};]*\)\s*\{/)
    if(!match)return
    const name=match[1]
    counts.set(name,(counts.get(name)||0)+1)
    declarations.push({name,index,address:symbols.get(name)})
  })
  return {file:record.file,lines,sections:declarations.flatMap((row,i)=>{
    if(!row.address||counts.get(row.name)!==1)return []
    let stop=declarations[i+1]?.index??lines.length
    while(stop>row.index+1&&!lines[stop-1].trim())stop--
    return [{...row,stop}]
  })}
}

// Model the small, fixed range used by the classroom form. No program runs.
export function museumFare(adults,children) {
  if(![adults,children].every(v=>Number.isInteger(v)&&v>=0&&v<=99))return null
  const adult=adults*300, child=children*150
  const saving=adults+children>=5?200:0
  return {adult,child,saving,total:adult+child-saving}
}

export function mountStudio(host,ctx) {
  const binary=ctx.binary
  const base='/binaries/'+encodeURIComponent(binary.id)
  const meta=binary.metadata||{}
  const root=div('studio')
  const prefix='rms-'+(nextRailID+1)+'-'
  const announcement=div('announce')
  announcement.setAttribute('role','status')
  announcement.setAttribute('aria-atomic','true')
  const say=text=>{announcement.textContent=text}
  const workspace=div('layout')
  const rail=el('aside','rail')
  const list=div('list')
  list.id=prefix+'functions'
  list.setAttribute('role','toolbar')
  list.setAttribute('aria-label',uiText("Function list",'Список функций'))
  list.setAttribute('aria-orientation','vertical')
  const search=el('input','search')
  const count=span('count','…')
  const starred=button('tool',uiText("Bookmarks only",'Только закладки'),()=>{onlyStars=!onlyStars;filter()},'star',false)
  search.type='search'
  search.placeholder=uiText("Name or address",'Имя или адрес')
  search.spellcheck=false
  search.autocomplete='off'
  search.setAttribute('aria-label',uiText("Filter functions",'Фильтр функций'))
  search.setAttribute('aria-controls',list.id)
  count.setAttribute('role','status')
  count.setAttribute('aria-atomic','true')
  rail.setAttribute('aria-label',uiText("Functions",'Функции'))
  rail.append(div('rail-title',el('h2',null,uiText("Functions",'Функции')),count,starred),div('filter',icon('search'),search),list)
  const main=el('section','main')
  const header=div('heading')
  const tabs=div('tabs')
  const panel=div('panel')
  const editor=div('editor')
  const status=div('status')
  status.setAttribute('role','status')
  const dockButton=button('dock-button',uiText("Panels and layout",'Панели и раскладка'),openDock,'dock',false)
  dockButton.setAttribute('aria-haspopup','dialog')
  const titleDock=el('strong')
  const dockPanel=div('panel')
  dockPanel.id=prefix+'pinned'
  dockPanel.tabIndex=0
  const zoomMain=button('tool',uiText("Expand main panel",'Развернуть основную панель'),()=>togglePanel('main'),'expand',false)
  const zoomPinned=button('tool',uiText("Expand pinned panel",'Развернуть закреплённую панель'),()=>togglePanel('pinned'),'expand',false)
  zoomMain.dataset.panelZoom='main'
  zoomPinned.dataset.panelZoom='pinned'
  zoomMain.hidden=zoomPinned.hidden=true
  const pinHeading=div('dock-heading',titleDock,zoomPinned,
    button('tool',uiText("Swap panels",'Поменять панели местами'),swapPanes,'swap',false),
    button('tool',uiText("Return to tabs",'Вернуть во вкладки'),()=>{
      if(arrange({pinned:null}))focusTab(tab)
    },'close',false))
  const docked=el('section','docked',pinHeading,dockPanel)
  docked.hidden=true
  const treeHost=div('tree')
  const treeHeading=div('tree-heading')
  treeHeading.setAttribute('role','group')
  treeHeading.setAttribute('aria-label',uiText("Go to group",'Перейти к группе'))
  treeHost.hidden=treeHeading.hidden=true
  const panes=div('panes',panel,docked,treeHost)
  const pinDivider=mountPinnedDivider(panes,dockPanel,split=>arrange({split}))
  tabs.setAttribute('aria-label',uiText("Program view",'Представление программы'))
  tabs.setAttribute('role','tablist')
  panel.id=prefix+'main'
  panel.setAttribute('role','tabpanel')
  dockPanel.setAttribute('role','region')
  panel.tabIndex=0
  editor.hidden=true
  const tabBar=div('tab-bar',tabs,treeHeading,zoomMain,dockButton)
  main.append(header,tabBar,editor,panes,status)
  workspace.append(rail,main)
  root.append(workspace,announcement)
  host.replaceChildren(root)
  let dock=defaultDock()
  let builtTree=null,maximized=null,panelZoom=null
  const treeBodies=new Map()
  let groups=[]

  let closed=false,initialized=false,onlyStars=false,wrap=false,showEditor=false,annotationReady=false
  let selected=null,detail=null,loadingDetail=false,detailFailed=false,tab='Source',offset=0,total=binary.size
  let raw=false,visit=-1,lesson=null,compareSource=false,ticketValues=[2,3]
  const visits=[]
  let functions=[],visible=[],cursor=0,pending=addressKey(ctx.address),pendingTarget=ctx.target
  let explicit=ctx.address!=null||ctx.target!=null
  const functionsByID=new Map(),duplicates=new Map(),annotations=new Map()
  const {drafts,saving,prune,release,history:noteHistory}=openNotes(ctx)
  const hints=openTypeHints(ctx,updateHintViews)
  const requests=new Map()
  const tabButtons=new Map()
  function request(slot) {
    requests.get(slot)?.abort()
    const controller=new AbortController()
    requests.set(slot,controller)
    return controller.signal
  }
  const alias=fn=>annotations.get(addressKey(fn.address))?.name
  const functionName=fn=>plain(alias(fn)||fn.name)||fn.address
  const currentKey=()=>addressKey(selected?.address)
  function labelFor(address) {
    const fn=functionsByID.get(addressKey(address))
    return fn?functionName(fn):plain(address)
  }
  function notify(message) {
    if(!closed)ctx.notify?.(message)
  }

  function filter(reveal=false) {
    const query=search.value.toLowerCase().trim()
    pressed(starred,onlyStars)
    visible=functions.filter(fn=>{
      const note=annotations.get(addressKey(fn.address))
      if(onlyStars&&!note?.bookmark)return false
      return !query||[fn.name,note?.name,fn.address].some(value=>value&&value.toLowerCase().includes(query))
    })
    const partial=binary.clipped??(functions.length>=60000)
    count.textContent=number(visible.length)+(partial?'+':'')
    count.setAttribute('aria-label',uiText("Functions found · ",'Найдено функций · ')+number(visible.length)+
      (partial?uiText(' · partial list',' · неполный список'):''))
    count.title=(partial?uiText('Partial function index · ','Неполный список функций · '):
      uiText("Total functions in file · ",'Всего функций в файле — '))+number(functions.length)
    const index=reveal?visible.indexOf(selected):-1
    cursor=Math.max(0,Math.floor(index/100)*100)
    drawList(reveal)
  }
  function drawList(reveal=false) {
    const wasFocused=list.contains(document.activeElement)
    const previous=reveal?list.scrollTop:0
    list.replaceChildren()
    if(!visible.length){
      list.append(empty(functions.length?uiText("No matches",'Совпадений нет'):uiText("This list is empty",'Список пуст'),onlyStars?uiText("Bookmark a function to see it here.",'Добавьте закладку к функции.'):functions.length?uiText("Change your filter.",'Измените фильтр.'):uiText("Check the file information.",'Проверьте сведения о файле.')))
      if(wasFocused)search.focus({preventScroll:true})
      return
    }
    const page=visible.slice(cursor,cursor+100)
    if(cursor>0)list.append(button('more',uiText("Previous 100",'Предыдущие 100'),()=>focusRow(cursor-100)))
    const active=currentKey()
    let current
    for(const [index,fn] of page.entries()) {
      const key=addressKey(fn.address)
      const note=annotations.get(key)
      const name=duplicates.has(key)?plain(fn.name)||fn.address:functionName(fn)
      const row=button('function',name+' · '+fn.address,()=>navigate(fn.address),null,false)
      row.dataset.index=String(cursor+index)
      row.tabIndex=-1
      if(key===active)current=row
      pressed(row,key===active)
      row.append(div('name',span('function-name',name),note?.bookmark?icon('star'):(note?.comment||drafts.has(key))&&icon('pencil')),
        div('function-meta',span('address',fn.address),span('size',duplicates.has(key)?
          uiText('Shared address','Общий адрес'):fn.external?uiText("Import",'Импорт'):byteSize(fn.size))))
      if(duplicates.has(key)){
        row.title=locationError(key)
        row.setAttribute('aria-label',name+' · '+row.title)
      }
      list.append(row)
    }
    if(cursor+page.length<visible.length){
      list.append(button('more',uiText("Next ",'Следующие ')+Math.min(100,visible.length-cursor-page.length),()=>focusRow(cursor+100)))
    }
    const first=current??list.querySelector('.rms-function')
    first.tabIndex=0
    if(wasFocused)first.focus({preventScroll:true})
    list.scrollTop=previous
    if(reveal&&current) {
      const bounds=list.getBoundingClientRect(),row=current.getBoundingClientRect()
      if(row.top<bounds.top)list.scrollTop+=row.top-bounds.top
      else if(row.bottom>bounds.bottom)list.scrollTop+=row.bottom-bounds.bottom
    }
  }
  function focusRow(index) {
    if(index<0||!visible.length){search.focus();return}
    index=Math.min(index,visible.length-1)
    const next=Math.floor(index/100)*100
    if(next!==cursor){cursor=next;drawList()}
    const row=list.querySelector('[data-index="'+index+'"]')
    if(row)row.focus()
  }
  list.addEventListener('focusin',event=>{
    if(!event.target.matches('.rms-function'))return
    for(const row of list.querySelectorAll('.rms-function'))row.tabIndex=row===event.target?0:-1
  })
  search.oninput=()=>filter()
  search.onkeydown=event=>{
    if(event.isComposing)return
    if(event.key==='Enter'&&visible.length)navigate(visible[0].address)
    else if(event.key==='ArrowDown')focusRow(0)
    else if(event.key==='Escape'&&search.value){search.value='';filter(true)}
    else return
    event.preventDefault()
    event.stopPropagation()
  }
  list.onkeydown=event=>{
    if(event.altKey||event.metaKey||event.ctrlKey)return
    const index=Number(event.target.dataset.index??cursor)
    const next={ArrowDown:index+1,ArrowUp:index-1,PageDown:index+10,PageUp:Math.max(0,index-10),
      Home:0,End:visible.length-1,Escape:-1}[event.key]
    if(!Number.isInteger(next))return
    event.preventDefault()
    event.stopPropagation()
    focusRow(next)
  }

  async function initialize() {
    const signal=request('list')
    search.disabled=starred.disabled=true
    list.replaceChildren(loading(uiText("Loading functions…",'Загружаем функции…')))
    header.replaceChildren(div('path',span('name',plain(binary.name))))
    panel.replaceChildren(loading(uiText("Opening program…",'Открываем программу…')))
    const [catalog,notes,teaching]=await Promise.allSettled([
      ctx.api(base+'/functions',{signal}),
      // An explicit save belongs to the file, even when the user immediately
      // changes projects. Reopen only after that file's pending writes settle.
      Promise.all(saving.values()).then(()=>signal.aborted?[]:ctx.api(base+'/annotations',{signal})),
      ctx.lesson&&binary.size<=2000000?ctx.lesson(base,signal):null
    ])
    if(signal.aborted)return
    annotationReady=notes.status==='fulfilled'&&Array.isArray(notes.value)
    if(annotationReady) {
      annotations.clear()
      for(const note of notes.value) {
        const key=addressKey(note.address)
        if(key)annotations.set(key,note)
      }
      // A save may have committed just as the previous view was closed.
      for(const [key,draft] of drafts){
        if(!draft.review&&sameText(draft,noteData(annotations.get(key),key)))drafts.delete(key)
      }
    } else notify(uiText("Could not read notes. Editing is disabled to protect your work.",'Не удалось прочитать заметки. Изменения отключены, чтобы сохранить данные.'))
    if(catalog.status!=='fulfilled'||!Array.isArray(catalog.value)) {
      list.replaceChildren()
      panel.replaceChildren(catalog.reason?.status===409?staleView(catalog.reason,initialize):
        empty(uiText("Function list unavailable",'Список функций недоступен'),uiText("Check whether processing has finished.",'Проверьте, завершена ли обработка файла.'),initialize))
      return
    }
    functions=[]
    functionsByID.clear()
    duplicates.clear()
    for(const fn of catalog.value) {
      const key=addressKey(fn?.address)
      if(!key)continue
      const item=fn.original_name?{...fn,name:fn.original_name}:fn
      functions.push(item)
      if(functionsByID.has(key)){
        duplicates.set(key,[functionsByID.get(key),item])
        functionsByID.delete(key)
      }else if(duplicates.has(key))duplicates.get(key).push(item)
      else functionsByID.set(key,item)
    }
    lesson=classroomLines(teaching.value,binary.sha256,functions)
    initialized=true
    applyDock(dock,false)
    search.disabled=false
    starred.disabled=!annotationReady
    const available=duplicates.size?Array.from(functionsByID.values()):functions
    const first=explicit?functionsByID.get(pending):functionsByID.get(addressKey(meta.entrypoint))||
      available.find(fn=>/^_*(w?main|w?winmain)$/i.test(fn.name))||available.find(fn=>!fn.external)||available[0]
    if(first){
      const target=pendingTarget
      pendingTarget=null
      if(!target&&!ctx.origin&&pending===addressKey(first.address)&&
        ['Source','ASM','P-code','Graph'].includes(ctx.resumeTab)){
        await workspaceView.loaded
        if(signal.aborted||closed)return
        if(!dock.tree&&primary(ctx.resumeTab))tab=ctx.resumeTab
      }
      await navigate(first.address,target||true)
    }else{
      if(explicit||duplicates.size){
        notify(locationError(explicit?pending:duplicates.keys().next().value))
        ctx.select?.(null)
      }
      filter()
      tab='Info'
      render()
    }
    const origin=ctx.origin
    if(!closed&&origin?.kind==='bytes'&&origin.binary_sha256===binary.sha256&&
      Number.isSafeInteger(origin.offset)&&origin.offset>=0&&origin.offset<binary.size){
      offset=origin.offset
      switchTab('Bytes')
    }
  }
  // Preserve the last result page while navigating within this document.
  // No query or result is stored on disk.
  const lookup={kind:'instruction',query:'',pages:[null],page:null}
  let lineTarget=null,sourceTarget=null,byteFocus=null,callGraph=null,links=null,typeState={}
  let graphState={},flowModel=null,positions=new Map(),observations=null,integers=null,sourceMap=null,sites=null
  const panelPositions=new WeakMap()
  function currentLinks(){
    return links??=sourceLinks(detail)
  }
  function currentSourceMap(){
    if(!detail?.source_lines)return null
    return sourceMap??=sourceRows(detail)
  }
  function currentFlow(){
    return flowModel??=buildFlow(detail)
  }
  function currentAccesses(){
    if(!detail?.accesses)return null
    return observations??=accessRows(detail)
  }
  function currentIntegers(){
    if(!detail?.integer_uses)return null
    return integers??=integerRows(detail)
  }
  function saveVisit(){
    if(!detail||visits[visit]?.key!==currentKey())return
    Object.assign(visits[visit],{tab,raw,lineTarget,sourceTarget,positions,graphState,typeState})
  }
  function showLookup(panel) {
    const box=div('lookup')
    const mode=el('select','input')
    const query=el('input','input')
    mode.setAttribute('aria-label',uiText("Search in",'Область поиска'))
    const types={instruction:[uiText("Instruction",'Инструкция'),uiText("Try ret",'Например, ret')],constant:[uiText("Number",'Число'),uiText("35, 0x23 or 0b100011",'35, 0x23 или 0b100011')],
      references:[uiText("References to address",'Ссылки на адрес'),uiText("Try ",'Например, ')+(currentKey()||'0x1000')],bytes:[uiText("Hex bytes",'Байты HEX'),uiText("Try 41 42 43",'Например, 41 42 43')]}
    for(const [key,[title]] of Object.entries(types))mode.add(new Option(title,key))
    mode.value=lookup.kind
    query.type='search'
    query.spellcheck=false
    query.maxLength=256
    query.required=true
    query.autocomplete='off'
    query.setAttribute('aria-label',uiText("Search entire file",'Поиск по всему файлу'))
    query.value=lookup.query
    query.placeholder=types[mode.value][1]
    const submit=button('button',uiText("Find",'Найти'),null,'search')
    submit.type='submit'
    const form=el('form','lookup-form',mode,query,submit)
    const result=div('hits')
    const info=div('lookup-info')
    info.setAttribute('role','status')
    const footer=div('lookup-pager')
    box.append(form,info,result,footer)
    panel.append(box)
    function clear() {
      requests.get('lookup')?.abort()
      lookup.kind=mode.value
      lookup.query=query.value
      lookup.pages=[null]
      lookup.page=null
      query.placeholder=types[mode.value][1]
      submit.disabled=false
      renderResults()
    }
    mode.onchange=()=>{
      query.value=mode.value==='references'&&currentKey()?currentKey():''
      clear()
      query.focus()
      query.select()
    }
    query.oninput=clear
    form.onsubmit=e=>{e.preventDefault();clear();load([null])}
    async function load(pages) {
      const signal=request('lookup')
      const {kind,query}=lookup
      submit.disabled=true
      info.textContent=uiText("Searching file…",'Поиск по файлу…')
      footer.replaceChildren()
      try {
        const page=await ctx.api(base+'/search',{method:'POST',signal,
          body:JSON.stringify({kind,query,start:pages.at(-1),limit:80})})
        if(signal.aborted||!box.isConnected)return
        lookup.page=page
        lookup.pages=pages
        renderResults()
      }catch(error){
        if(!signal.aborted&&box.isConnected) {
          renderResults()
          info.textContent=error.message||uiText("Search failed.",'Ошибка поиска.')
        }
      }finally{if(!signal.aborted)submit.disabled=false}
    }
    function renderResults() {
      const {page,pages}=lookup
      result.replaceChildren()
      footer.replaceChildren()
      if(!page){
        info.textContent=uiText("Search entire file · ",'Поиск по всему файлу · ')+plain(binary.name)
        return
      }
      info.textContent=uiText("Page ",'Страница ')+pages.length+'  ·  '+(page.items.length?uiText("Matches · ",'Совпадений ')+page.items.length:
        page.next?uiText("No matches on this page",'На этой странице совпадений нет'):uiText("No matches",'Совпадений нет'))+uiText("  ·  Checked ",'  ·  Проверено ')+number(page.scanned)
      for(const hit of page.items) {
        const bytes=hit.offset!=null
        const position=bytes?hit.offset:hit.address
        const known=!bytes&&functionsByID.has(addressKey(hit.function_address))
        const title=known?labelFor(hit.function_address):bytes?uiText("Offset",'Смещение'):uiText("Address",'Адрес')
        const row=button('hit',title+' · '+position,()=>{
          if(bytes){
            offset=Number(hit.offset)
            byteFocus={offset,length:hit.length}
            switchTab('Bytes')
          }else if(known){
            tab='ASM'
            navigate(hit.function_address,true,hit.address)
          }else openAddress(hit.address)
        },null,false)
        row.append(span('address',position),span('hit-name',title),
          span('hit-code',plain(hit.text)),span('hit-label',plain(hit.symbol)))
        result.append(row)
      }
      if(pages.length>1)footer.append(button('button',uiText("Previous matches",'Предыдущие совпадения'),()=>load(pages.slice(0,-1)),'previous'))
      if(page.next)footer.append(button('button',uiText("Next matches",'Следующие совпадения'),()=>load([...pages,page.next]),'next'))
    }
    renderResults()
    if(!lookup.page&&!dock.tree&&panel!==dockPanel&&!root.querySelector('dialog[open]'))query.focus({preventScroll:true})
  }
  async function openAddress(key) {
    const signal=request('address')
    try {
      const address=addressKey(key)
      if(!address)throw Error(uiText("Enter an address such as 0x1234.",'Введите адрес в виде 0x1234.'))
      const result=await ctx.api(base+'/hex?address='+address+'&length=1',{signal})
      if(signal.aborted||closed)return
      offset=result.offset
      byteFocus={offset,length:1}
      switchTab('Bytes')
    }catch(e){if(!signal.aborted)notify(e.message||uiText("Address unavailable.",'Адрес недоступен.'))}
  }

  function move(step) {
    const next=visit+step
    if(next<0||next>=visits.length)return
    saveVisit()
    visit=next
    navigate(visits[next].key,false)
  }
  root.addEventListener('keydown',event=>{
    if(event.isComposing||event.defaultPrevented||event.target.closest('dialog'))return
    if(event.altKey&&event.shiftKey&&!event.metaKey&&!event.ctrlKey&&event.code==='KeyC'&&
        !event.target.closest('input,textarea,select,[contenteditable]')&&canCompare()){
      event.stopPropagation()
      event.preventDefault()
      compareFunction()
      return
    }
    if(event.key==='F6'&&!event.altKey&&!event.metaKey&&!event.ctrlKey){
      const areas=[]
      if(!rail.hidden&&!search.disabled)areas.push([rail,search])
      if(dock.tree){
        for(const {part,group} of groups)if(!part.hidden)areas.push([part,tabButtons.get(group.active)])
      }else{
        if(!panel.hidden)areas.push([tabs,tabButtons.get(tab)],[panel,panel])
        if(!pinDivider.handle.hidden)areas.push([pinDivider.handle,pinDivider.handle])
        if(!docked.hidden)areas.push([docked,dockPanel])
      }
      if(!dockButton.disabled)areas.push([dockButton,dockButton])
      const origin=pinHeading.contains(event.target)?docked:zoomMain.contains(event.target)?tabs:event.target
      const current=areas.findIndex(([area])=>area.contains(origin))
      const index=(current+(event.shiftKey?-1:1)+areas.length)%areas.length
      const focus=areas[index][1]
      if(focus.matches('.rms-tab'))focusTab(focus.getAttribute('aria-label'))
      else if(!focus.disabled)focus.focus()
      else activePanel().focus()
      event.stopPropagation()
      event.preventDefault()
      return
    }
    if(event.target.closest('input,textarea,select,[contenteditable]'))return
    if(event.key==='Escape'&&panelZoom){
      togglePanel(panelZoom)
      event.preventDefault()
      event.stopPropagation()
      return
    }
    if(event.key==='Escape'&&maximized){
      const name=maximized
      maximized=null
      redrawGroups()
      focusTab(groupOf(dock.tree,name).active)
      event.preventDefault()
      event.stopPropagation()
      return
    }
    const back=event.altKey&&event.key==='ArrowLeft'||event.metaKey&&event.key==='['
    const forward=event.altKey&&event.key==='ArrowRight'||event.metaKey&&event.key===']'
    if(!back&&!forward)return
    event.stopPropagation()
    event.preventDefault()
    move(back?-1:1)
  })
  function locationError(key){
    const rows=duplicates.get(key)
    if(!rows)return uiText('The function is missing from the current file.','Функция отсутствует в текущем файле.')+(key?' '+key:'')
    return uiText('Several functions share this address. No unique match.',
      'По этому адресу несколько функций. Однозначной привязки нет.')+' '+key+' · '+
      rows.slice(0,4).map(row=>plain(row.name).slice(0,72)).join(', ')+(rows.length>4?'…':'')
  }
  async function navigate(address,record=true,highlight=null) {
    if(closed)return
    const target=typeof record==='object'&&record!==null?record:null
    const key=addressKey(address)
    if(!initialized){explicit=true;pending=key;pendingTarget=target;return}
    const fn=functionsByID.get(key)
    if(!fn){notify(locationError(key));return}
    if(record&&visits[visit]?.key!==key){
      saveVisit()
      visits.splice(visit+1,visits.length,{key})
      if(visits.length>250)visits.shift()
      visit=visits.length-1
    }
    const focused=root.contains(document.activeElement)
    const signal=request('function')
    // The example opener and the guide may still be waiting on the function
    // list. An explicit choice owns the selection even before its detail loads.
    const opening=selected===null
    selected=fn
    if(!opening)ctx.select?.(fn.address)
    root.querySelector('dialog:is(.rms-choices,.rms-inspect)[open]')?.close()
    const restore=!record?visits[visit]:null
    typeState=restore?.typeState??{}
    graphState=restore?.graphState??{}
    positions=restore?.positions??new Map()
    if(restore)raw=!!restore.raw
    links=flowModel=observations=integers=sourceMap=sites=null
    lineTarget=restore?.lineTarget??addressKey(highlight)
    sourceTarget=restore?.sourceTarget??null
    loadingDetail=true
    detail=null
    detailFailed=false
    showEditor=false
    const returnTo=restore?.tab
    if(returnTo&&primary(returnTo)&&canShow(returnTo))tab=returnTo
    else if(!dock.tree&&!['Source','ASM','P-code','Graph'].includes(tab))tab='Source'
    if(!visible.includes(fn)){search.value='';onlyStars=false}
    filter(true)
    render()
    if(focused&&!root.contains(document.activeElement))activePanel().focus({preventScroll:true})
    try {
      const data=await ctx.api(base+'/functions/'+encodeURIComponent(fn.address),{signal})
      if(signal.aborted)return
      if(!data||addressKey(data.address)!==key)throw new Error('different function')
      detail=data
    }catch(error){
      if(signal.aborted)return
      detailFailed=error?.status===409?error:true
    }
    loadingDetail=false
    render()
    if(restore&&detail&&dock.tree&&returnTo&&!dock.hidden.includes(returnTo))switchTab(returnTo)
    if(target?.kind==='saved-note'){
      if(annotationReady){
        showEditor=true
        drawHeader()
        drawEditor()
        editor.querySelector('textarea')?.focus({preventScroll:true})
      }else notify(uiText('Could not load saved notes. Reopen this file to retry.','Не удалось загрузить заметки. Откройте файл ещё раз.'))
    }else if(detail&&(target||highlight)){
      await workspaceView.loaded
      if(signal.aborted||closed)return
      const at=addressKey(highlight)
      const destination=target?matchStudioTarget(detail,target):
        at&&items(detail.instructions).filter(row=>addressKey(row?.address)===at).length===1?{tab:'ASM',instruction:at}:null
      if(destination){
        sourceTarget=destination.line??null
        lineTarget=destination.instruction??null
        if(destination.tab==='Source')raw=false
        switchTab(destination.tab)
        say(destination.tab==='Source'?uiText("Showing line ",'Показана строка ')+destination.line:uiText("Showing ASM line ",'Показана строка ASM ')+destination.instruction)
      }else notify(uiText("This reference no longer matches. Opened the function without highlighting.",'Текст ссылки не совпадает с текущим файлом. Открыта функция без выделения.'))
    }
    if(detail){
      if(opening)ctx.select?.(fn.address,detail)
      ctx.remember?.(fn.address,tab)
    }
  }

  function drawHeader() {
    const title=selected?functionName(selected):plain(binary.name)
    const caption=selected?[selected.address,byteSize(selected.size),alias(selected)&&plain(selected.name)]:[meta.format,meta.architecture]
    const info=div('path',el('h2','title',title),div('subtitle',caption.filter(Boolean).join('  ·  ')))
    info.title=title
    header.replaceChildren(info)
    if(!selected)return
    const back=button('tool',uiText("Back",'Назад'),()=>move(-1),'previous',false)
    const forward=button('tool',uiText("Forward",'Вперёд'),()=>move(1),'next',false)
    back.disabled=visit<=0
    forward.disabled=visit>=visits.length-1
    if(!back.disabled)back.title=uiText("Back · ",'Назад · ')+labelFor(visits[visit-1].key)+' · ⌥←'
    if(!forward.disabled)forward.title=uiText("Forward · ",'Вперёд · ')+labelFor(visits[visit+1].key)+' · ⌥→'
    header.prepend(div('history',back,forward))
    const book=button('tool',uiText("Bookmark",'Закладка'),toggleBookmark,'star',false)
    pressed(book,!!annotations.get(currentKey())?.bookmark)
    const note=button('tool',uiText("Note",'Заметка'),()=>{showEditor=!showEditor;drawHeader();drawEditor();if(showEditor)editor.querySelector('textarea')?.focus()},'pencil')
    note.setAttribute('aria-expanded',String(showEditor))
    if(drafts.has(currentKey())||hints?.hasDraft(currentKey()))note.classList.add('rms-draft')
    book.disabled=!annotationReady||saving.has(currentKey())
    note.disabled=!annotationReady
    header.append(book,note)
    if(ctx.map){
      const map=button('tool',uiText("Map",'Карта'),()=>ctx.map(),'map')
      map.disabled=loadingDetail
      header.append(map)
    }
    if(ctx.ask){
      const ask=button('ask',uiText("Ask",'Спросить'),()=>ctx.ask(),'ask')
      ask.disabled=!detail
      header.append(ask)
    }
  }
  function drawStatus() {
    const info=[meta.format,meta.architecture,meta.bits&&meta.bits+uiText(" bits",' бит')].filter(Boolean).join('  ·  ')
    const draft=drafts.get(currentKey())
    const text=draft&&needsReview(draft,savedNote())?uiText("Note changed. Compare versions.",'Заметка изменилась. Сравните версии.'):
      drafts.size||hints?.count()?uiText("Unsaved notes · ",'Несохранённые заметки · ')+(drafts.size+(hints?.count()||0)):
      binary.clipped||detail?.clipped||detail?.listing_clipped?uiText("Showing partial data",'Показана часть данных'):plain(binary.name)
    status.replaceChildren(span('format',info),span('state',text))
  }

  function savedNote() {
    return noteData(annotations.get(currentKey()),selected.address)
  }
  function toggleBookmark() {
    const note=savedNote()
    save({...note,bookmark:!note.bookmark},false)
  }
  function reflectNote(key,note) {
    const renamed=(annotations.get(key)?.name??null)!==(note?.name??null)
    if(note)annotations.set(key,note)
    else annotations.delete(key)
    filter(true)
    if(renamed&&detail&&visibleNames().some(name=>name==='Source'||name==='Graph')){
      const positions=[...panes.querySelectorAll('.rms-panel')].map(node=>[node,node.scrollTop,node.scrollLeft])
      renderPanel()
      for(const [node,top,left] of positions)node.scrollTo(left,top)
    }
  }
  async function readNote(key,signal) {
    const records=await ctx.api(base+'/annotations',{signal})
    if(signal.aborted)return
    const matches=records.filter(item=>addressKey(item.address)===key)
    if(matches.length>1){
      ctx.notify?.(uiText("Multiple notes at this address. All entries are in the full manifest.",'Несколько заметок по одному адресу. Все записи доступны в полном манифесте.'))
      return
    }
    // null means the address is unoccupied. An empty saved note is a real row.
    return matches.length?noteData(matches[0],key):null
  }
  async function save(note,submit,revision=null) {
    const key=addressKey(note.address)
    if(!annotationReady||saving.has(key))return
    if(revision&&drafts.has(key))return
    const controller=new AbortController()
    const {signal}=controller
    const timeout=setTimeout(()=>controller.abort(),20000)
    const fromEditor=editor.contains(document.activeElement)
    let finish
    saving.set(key,new Promise(done=>{finish=done}))
    try {
      drawHeader()
      drawEditor()
      // A draft can outlive its panel. Re-read the note before writing, even
      // if this panel hasn't been remounted since another window edited it.
      const expected=revision?(revision.undone?revision.before:revision.after):await readNote(key,signal)
      if(expected===undefined)return
      const latest=expected??noteData(null,note.address)
      const original=drafts.get(key)?.base??noteData(annotations.get(key),note.address)
      if(submit&&!sameText(latest,original)&&!sameText(latest,note)){
        if(!closed)reflectNote(key,expected)
        ctx.notify?.(uiText("The note in the library changed. Review the saved text before writing.",'Заметка в библиотеке изменилась. Проверьте сохранённый текст перед записью.'))
        return
      }
      // Toggling a bookmark never publishes a partially edited text. Saving
      // text in turn keeps a bookmark set since the draft was started.
      let next=revision?(revision.undone?revision.after:revision.before):
        submit?{...latest,name:note.name,comment:note.comment}:{...latest,bookmark:note.bookmark}
      // Even if the preflight saw identical text, commit a real draft before
      // dropping it. Another window could otherwise change it during that read.
      if(!submit||drafts.has(key)||!sameText(latest,next)){
        // A second window can edit the note even after our last read. Never
        // retry a stale update automatically or switch to an unconditional POST.
        try {
          const payload=next===null?{undo_creation:true,expected}:{note:next,expected}
          const saved=await ctx.api(base+'/annotations',{method:'PUT',headers:{'Content-Type':'application/json'},
            body:JSON.stringify(payload),signal})
          if(next===null){
            if(saved?.removed!==true)throw Error('Removal was not confirmed')
          }else next=noteData(saved,key)
        }catch(error){
          if(error.status!==409)throw error
          if(error.problem==='artifact_changed'){
            if(!closed&&currentKey()===key){
              detail=null
              detailFailed=error
              renderPanel()
            }
            ctx.notify?.(changedFile())
            return
          }
          noteHistory.discard(key)
          const updated=await readNote(key,signal)
          if(updated===undefined)return
          const draft=drafts.get(key)
          if(draft)draft.review=true
          if(!closed)reflectNote(key,updated)
          ctx.notify?.(draft?uiText("Another window changed this note. Your draft is here. Compare versions.",'В другом окне изменили заметку. Черновик остался здесь. Сравните версии.'):
            uiText("Another window changed this note. Review the latest version before saving.",'В другом окне изменили заметку. Проверьте актуальную версию перед повторной записью.'))
          return
        }
        if(signal.aborted)return
        if(revision)revision.undone=!revision.undone
        else noteHistory.record(key,expected,next)
      }
      if(submit)drafts.delete(key)
      if(closed)return
      reflectNote(key,next)
      if(currentKey()===key&&submit)showEditor=false
      if(submit)notify(uiText("Note saved",'Заметка сохранена'))
      if(revision)notify(revision.undone?uiText('Note change undone','Изменение заметки отменено'):
        uiText('Note change redone','Изменение заметки повторено'))
    }catch{
      ctx.notify?.(uiText("Could not save note changes. Try again.",'Не удалось сохранить изменения заметки. Повторите попытку.'))
    }finally{
      clearTimeout(timeout)
      saving.delete(key)
      finish()
      prune()
      if(!closed){
        drawStatus()
        if(currentKey()===key){
          drawHeader()
          drawEditor()
          if(fromEditor&&document.activeElement===document.body){
            const focus=showEditor?editor.querySelector('textarea'):header.querySelector(uiText("[aria-label=\"Note\"]",'[aria-label="Заметка"]'))
            focus?.focus({preventScroll:true})
          }
        }
      }
    }
  }

  function compareNote(key,draft,saved) {
    const box=el('dialog','dock-dialog')
    box.dataset.note='compare'
    box.setAttribute('aria-label',uiText("Compare notes",'Сравнить заметки'))
    const close=button('tool',uiText("Close",'Закрыть'),()=>box.close(),'close',false)
    const preview=(label,version)=>{
      const text=el('textarea','input')
      text.readOnly=true
      text.rows=4
      text.value=version.comment
      text.placeholder=uiText("No text",'Без текста')
      text.setAttribute('aria-label',label)
      // The browser displays CRLF, LF and CR identically in a textarea.
      const eol={ '\r\n':'CRLF','\n':'LF','\r':'CR' }
      const endings=[...new Set(version.comment.match(/\r\n?|\n/g))].map(key=>eol[key]).join(', ')
      const heading=[label,version.name||uiText("no label",'без метки'),endings].filter(Boolean).join(' · ')
      const title=el('strong',null,heading)
      title.style.overflowWrap='anywhere'
      box.append(title,text)
      return text
    }
    box.append(div('dock-heading',el('h2',null,uiText("Compare notes",'Сравнить заметки')),close),
      span('muted',uiText("The saved note changed while you edited it. Address ",'Во время правки заметка в библиотеке изменилась. Адрес ')+saved.address+
        (saved.bookmark?uiText(" · bookmarked",' · есть закладка'):uiText(" · no bookmark",' · без закладки'))))
    preview(uiText("In library",'В библиотеке'),saved)
    const own=preview(uiText("Your draft",'Ваш черновик'),draft)
    const feedback=span('muted','')
    feedback.setAttribute('role','status')
    const copy=button('tool',uiText("Copy draft text",'Скопировать текст черновика'),async()=>{
      try{
        await navigator.clipboard.writeText(draft.comment)
        feedback.textContent=uiText("Text copied.",'Текст скопирован.')
      }catch{
        own.focus()
        own.select()
        feedback.textContent=uiText("Text selected. Press ⌘C or Ctrl+C.",'Текст выделен. Нажмите ⌘C или Ctrl+C.')
      }
    })
    copy.disabled=!draft.comment
    box.append(div('dock-controls',copy,feedback))
    const choose=keep=>{
      if(drafts.get(key)===draft){
        if(keep){draft.base=saved;draft.review=false}
        else drafts.delete(key)
      }
      box.close()
    }
    box.append(span('muted',uiText("Discard the draft to return to the library version. If you keep your draft, it will replace that version only after you select Save.",'Удалите черновик, чтобы вернуться к записи из библиотеки. Если выберете черновик, он заменит сохранённую версию только после нажатия «Сохранить».')),
      div('dock-controls',button('tool',uiText("Discard draft",'Удалить черновик'),()=>choose(false)),
        button('button',uiText("Use draft",'Использовать черновик'),()=>choose(true))))
    box.onclose=()=>{
      box.remove()
      if(closed||key!==currentKey())return
      drawHeader()
      drawStatus()
      drawEditor()
      editor.querySelector('textarea')?.focus()
    }
    root.append(box)
    box.showModal()
    close.focus()
  }

  function startHint(){
    if(!annotationReady||!selected)return
    showEditor=true
    drawHeader()
    drawEditor()
    const box=editor.querySelector('.rms-hint-editor')
    const input=box?.querySelector('input')
    if(input)input.focus()
    else if(box){box.tabIndex=-1;box.focus()}
  }
  function attachHint(panel,allowCreate=false){
    if(!hints||!detail)return
    const view=div('hint')
    view.dataset.key=currentKey()
    if(allowCreate)view.dataset.create='true'
    panel.append(view)
    refreshHint(view,currentKey())
  }
  function refreshHint(view,key){
    const {failed,saved,busy,draft}=hints.snapshot(key)
    const create=!!view.dataset.create&&annotationReady
    const wanted=hints.wants(key)
    if(!saved&&!failed&&!busy&&(wanted||draft))hints.read(key)
    view.hidden=!(create||saved?.text||draft||failed&&wanted)
    view.replaceChildren()
    if(view.hidden)return
    const caption=saved?.text?uiText('My signature','Моя сигнатура'):draft?uiText('Signature draft','Черновик сигнатуры'):
      failed?uiText('Signature unavailable','Сигнатура недоступна'):uiText('Add signature','Добавить сигнатуру')
    const action=button('link',caption,startHint,'pencil')
    action.disabled=!annotationReady
    action.title=uiText('Your annotation. The Ghidra listing stays unchanged.',
      'Ваша пометка. Листинг Ghidra остаётся без изменений.')
    view.append(action)
    if(saved?.text&&!failed)view.append(el('code',null,saved.text))
    if(draft&&saved?.text)view.append(span('muted',uiText('Draft','Черновик')))
  }
  function updateHintViews(affected){
    const key=currentKey()
    if(closed||!key)return
    if(affected&&affected!==key){
      drawStatus()
      return
    }
    for(const view of root.querySelectorAll('.rms-hint'))if(view.dataset.key===key)refreshHint(view,key)
    if(!affected)return
    const box=editor.querySelector('.rms-hint-editor')
    if(box&&showEditor)drawHintEditor(box,key)
    drawStatus()
    markDraft(key)
  }
  function markDraft(key){
    const note=header.querySelector(uiText('[aria-label="Note"]','[aria-label="Заметка"]'))
    note?.classList.toggle('rms-draft',drafts.has(key)||!!hints?.hasDraft(key))
  }
  function drawHintEditor(box,key){
    const {saved,draft,busy,failed,conflict,undo,redo}=hints.snapshot(key)
    const focus=box.contains(document.activeElement)
    box.replaceChildren()
    const label=uiText('My function signature','Моя сигнатура функции')
    if(failed){
      box.append(span('muted',uiText('Could not verify the saved signature.','Не удалось проверить сохранённую сигнатуру.')),
        button('tool',uiText('Read signature again','Перечитать сигнатуру'),()=>{hints.read(key,true);drawHintEditor(box,key)}))
      if(draft)box.append(el('code',null,draft.text),
        button('tool',uiText('Discard signature draft','Сбросить черновик сигнатуры'),()=>hints.resolve(key,false)))
      if(focus)box.querySelector('button')?.focus({preventScroll:true})
      return
    }
    if(!saved){
      box.append(loading(label+'…'))
      if(!busy)hints.read(key)
      if(focus){box.tabIndex=-1;box.focus({preventScroll:true})}
      return
    }
    if(saved.read_only){
      box.append(span('muted',uiText('This project uses a different signature format. Open it in the version that saved it.',
        'В проекте другой формат сигнатур. Откройте его в той версии, где он был сохранён.')))
      if(saved.text)box.append(el('code',null,saved.text))
      if(draft)box.append(el('code',null,draft.text),
        button('tool',uiText('Discard signature draft','Сбросить черновик сигнатуры'),()=>hints.resolve(key,false)))
      return
    }
    const input=el('input','input')
    input.value=draft?.text??saved.text
    input.disabled=busy
    input.spellcheck=false
    input.autocomplete='off'
    input.placeholder=uiText('Type or full signature','Тип или полная сигнатура')
    const message=span('muted','')
    message.setAttribute('role','status')
    async function commit(operation){
      if(closed||currentKey()!==key||!box.isConnected)return
      const ok=await hints.save(key,operation)
      if(closed||currentKey()!==key)return
      if(ok)say(uiText('Signature saved.','Сигнатура сохранена.'))
      else notify(uiText('Could not save the signature. Review the current version and the file.',
        'Не удалось сохранить сигнатуру. Проверьте текущую версию и файл.'))
    }
    const submit=button('button',uiText('Save signature','Сохранить сигнатуру'),()=>commit('save'))
    const cancel=button('tool',uiText('Discard signature draft','Сбросить черновик сигнатуры'),()=>hints.resolve(key,false))
    const history=[]
    if(undo)history.push(button('tool',uiText('Undo signature','Отменить правку сигнатуры'),()=>commit('undo'),'previous',false))
    if(redo)history.push(button('tool',uiText('Redo signature','Вернуть правку сигнатуры'),()=>commit('redo'),'next',false))
    box.append(el('label',null,label,input),div('actions',...history,cancel,submit),message)
    if(conflict){
      const compare=div('hint-conflict',span('muted',uiText('The saved signature has changed. In the library',
        'Сохранённая сигнатура изменилась. В библиотеке')),el('code',null,saved.text||uiText('(empty)','(пусто)')),
        button('tool',uiText('Keep draft for review','Оставить черновик для проверки'),()=>hints.resolve(key,true)))
      box.append(compare)
    }
    function update(){
      const state=hints.snapshot(key)
      const valid=validHint(input.value)
      const problem=valid?'':uiText('Use one line of up to 512 characters.','Введите одну строку до 512 символов.')
      input.setCustomValidity(problem)
      submit.disabled=busy||!state.draft||state.conflict||!valid
      cancel.hidden=!state.draft
      cancel.disabled=busy
      for(const item of history)item.disabled=busy||!!state.draft
      message.textContent=problem||(state.draft&&!input.value?
        uiText('Saving an empty line deletes the signature.','Сохранение пустой строки удалит сигнатуру.'):
        uiText('Saved separately in this project. Included in full project backups. Ghidra output stays unchanged.',
          'Сохраняется отдельно в проекте и его полной копии. Вывод Ghidra остаётся без изменений.'))
    }
    update()
    // A native text field strips newlines on paste and maxlength truncates
    // by UTF-16 units. Never silently submit part of a declaration.
    input.onpaste=event=>{
      const text=event.clipboardData?.getData('text/plain')
      if(text&&/[\r\n]/.test(text)){
        event.preventDefault()
        message.textContent=uiText('Paste one line. The current draft was kept.',
          'Вставьте одну строку. Текущий черновик сохранён.')
      }
    }
    input.oninput=()=>{
      const previous=hints.hasDraft(key)
      hints.edit(key,input.value)
      update()
      if(!hints.snapshot(key).conflict)box.querySelector('.rms-hint-conflict')?.remove()
      if(previous!==hints.hasDraft(key)){
        markDraft(key)
        drawStatus()
        for(const view of root.querySelectorAll('.rms-hint'))if(view.dataset.key===key)refreshHint(view,key)
      }
    }
    input.onkeydown=event=>{
      if(event.isComposing)return
      if(event.key==='Enter'||(event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='s'){
        event.preventDefault()
        event.stopPropagation()
        if(!submit.disabled)submit.click()
      }else if(event.key==='Escape'){
        event.preventDefault()
        event.stopPropagation()
        showEditor=false
        drawEditor()
        drawHeader()
        header.querySelector(uiText('[aria-label="Note"]','[aria-label="Заметка"]'))?.focus({preventScroll:true})
      }
    }
    if(focus){
      if(busy){box.tabIndex=-1;box.focus({preventScroll:true})}
      else input.focus({preventScroll:true})
    }
  }
  function drawEditor() {
    editor.hidden=!showEditor
    editor.replaceChildren()
    if(!showEditor)return
    const key=currentKey()
    const current=savedNote()
    const note=drafts.get(key)||current
    const original=note.base??current
    const name=el('input','input')
    name.value=note.name||''
    name.placeholder=plain(selected.name)
    name.autocomplete='off'
    name.maxLength=120
    name.pattern='[A-Za-z_][A-Za-z_0-9]*'
    name.title=uiText("Use letters A–Z, digits and underscores. Start with a letter or underscore.",'Используйте латиницу, цифры и знак подчёркивания. Начните с буквы или подчёркивания.')
    const text=el('textarea','input')
    text.value=note.comment
    text.maxLength=10000
    text.rows=2
    text.spellcheck=false
    text.placeholder=uiText("What does this function do?",'Что делает эта функция?')
    const submit=button('button',uiText("Save",'Сохранить'))
    submit.type='submit'
    const cancel=button('tool',uiText("Cancel",'Отменить'),()=>{
      drafts.delete(key)
      drawStatus()
      showEditor=false
      drawHeader()
      drawEditor()
      header.querySelector(uiText("[aria-label=\"Note\"]",'[aria-label="Заметка"]'))?.focus({preventScroll:true})
    })
    cancel.title=uiText("Discard draft and close note",'Удалить черновик и закрыть заметку')
    name.disabled=text.disabled=submit.disabled=cancel.disabled=saving.has(key)
    const form=el('form','note',el('label',null,uiText("Function label",'Метка функции'),name),el('label',null,uiText("Note",'Заметка'),text),div('actions',cancel,submit))
    const choices=noteHistory.choices(key,annotations.has(key)?current:null)
    const adjustments=[]
    for(const [direction,item] of Object.entries(choices)){
      if(!item)continue
      const undo=direction==='undo'
      const label=undo?uiText('Undo saved change','Отменить запись'):uiText('Redo saved change','Вернуть запись')
      const change=button('tool',label,()=>{
        if(key===currentKey()&&!drafts.has(key))save(current,false,item)
      },undo?'previous':'next')
      change.dataset.note=direction
      change.title=label+uiText(' for this function. Only this session.',' для этой функции. Только в текущем сеансе.')
      adjustments.push(change)
    }
    if(adjustments.length)form.append(div('note-history',...adjustments))
    const values=()=>{
      // Textarea represents CRLF, CR and LF identically. A label edit must
      // preserve even mixed line endings in an existing comment.
      const unchanged=[note.comment,original.comment].find(value=>text.value===value.replace(/\r\n?/g,'\n'))
      const comment=unchanged??text.value
      return {name:name.value.trim()||null,comment}
    }
    const updateSubmit=()=>{
      const draft=drafts.get(key)
      for(const item of adjustments)item.disabled=!!draft||saving.has(key)
      const conflict=needsReview(draft,current)
      form.dataset.conflict=String(conflict)
      const label=conflict?uiText("Compare",'Сравнить'):uiText("Save",'Сохранить')
      submit.querySelector('.rms-label').textContent=label
      submit.setAttribute('aria-label',label)
      submit.title=label
      header.querySelector(uiText("[aria-label=\"Note\"]",'[aria-label="Заметка"]'))?.classList.toggle('rms-draft',!!draft||!!hints?.hasDraft(key))
    }
    updateSubmit()
    form.oninput=()=>{
      const hadDraft=drafts.has(key)
      const next=values()
      if(sameText(next,current))drafts.delete(key)
      else drafts.set(key,{...next,base:original,review:!!drafts.get(key)?.review})
      if(hadDraft!==drafts.has(key)){
        updateSubmit()
        drawStatus()
      }
    }
    form.onsubmit=event=>{
      event.preventDefault()
      if(key!==currentKey()||saving.has(key))return
      const draft=drafts.get(key)
      if(needsReview(draft,current))compareNote(key,draft,current)
      else save({...current,...values()},true)
    }
    form.onkeydown=event=>{
      if(event.key==='Escape'&&!event.isComposing){
        event.preventDefault()
        event.stopPropagation()
        showEditor=false
        drawHeader()
        drawEditor()
        header.querySelector(uiText("[aria-label=\"Note\"]",'[aria-label="Заметка"]'))?.focus({preventScroll:true})
        if(drafts.has(key))say(uiText("Your note draft is still in this window.",'Черновик заметки оставлен в текущем окне.'))
      }
      if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='s'){
        event.preventDefault()
        form.requestSubmit()
      }
    }
    editor.append(form)
    if(hints){
      const hint=div('hint-editor')
      editor.append(hint)
      drawHintEditor(hint,key)
    }
  }

  const wrapButton=button('tool',uiText("Wrap lines",'Перенос строк'),()=>{
    wrap=!wrap
    panes.classList.toggle('rms-wrap',wrap)
    pressed(wrapButton,wrap)
  },'wrap',false)
  pressed(wrapButton,wrap)
  tabBar.insertBefore(wrapButton,dockButton)
  const canShow=name=>!!selected||!['Source','ASM','P-code','Graph'].includes(name)
  const primary=name=>name!==dock.pinned&&!dock.hidden.includes(name)
  const firstPrimary=()=>dock.order.find(name=>primary(name)&&canShow(name))??dock.order.find(primary)
  const activePanel=()=>panelZoom==='pinned'?dockPanel:treeBodies.get(tab)??groups[0]?.body??panel
  const visibleNames=()=>dock.tree?groups.map(view=>view.group.active):[tab,dock.pinned].filter(Boolean)
  const idFor=name=>prefix+'tab-'+name
  function prepareTab(name,active,target) {
    const control=tabButtons.get(name)
    control.setAttribute('aria-selected',String(active))
    control.setAttribute('aria-controls',target.id)
    control.tabIndex=active?0:-1
    control.disabled=!canShow(name)
  }
  function clearGroups() {
    if(!builtTree)return
    for(const body of treeBodies.values())stopPanel(body)
    treeBodies.clear()
    treeHost.replaceChildren()
    treeHeading.replaceChildren()
    groups=[]
    builtTree=maximized=null
  }
  function redrawGroups() {
    const beforeFocus=document.activeElement
    const scroll=[treeHost.scrollLeft,treeHost.scrollTop]
    const activeNames=groupsOf(dock.tree).map(group=>group.active)
    for(const [name,body] of treeBodies)if(!activeNames.includes(name)){
      stopPanel(body)
      treeBodies.delete(name)
    }
    if(maximized&&!groupOf(dock.tree,maximized))maximized=null
    groups=[]
    function build(node,path) {
      const leaf=node.kind==='tabs'
      const part=div(leaf?'group':'branch')
      part.id=prefix+'part-'+(path.join('-')||'root')
      part.style.flexGrow=String(node.weight)
      part.dataset.kind=node.kind
      part.hidden=!!maximized&&!groupOf(node,maximized)
      if(leaf) {
        const index=groups.length+1
        const tabs=div('tabs')
        tabs.setAttribute('role','tablist')
        tabs.setAttribute('aria-label',uiText("Group ",'Группа ')+index)
        const body=treeBodies.get(node.active)??div('panel')
        treeBodies.set(node.active,body)
        body.id=prefix+'group-'+index
        body.setAttribute('role','tabpanel')
        body.setAttribute('aria-labelledby',idFor(node.active))
        body.tabIndex=0
        for(const name of node.tabs){
          const control=tabButtons.get(name)
          control.hidden=false
          prepareTab(name,node.active===name,body)
          tabs.append(control)
        }
        part.dataset.group=String(index)
        part.dataset.active=node.active
        const zoom=button('tool',maximized?uiText("All groups",'Все группы'):uiText("Expand group ",'Развернуть группу ')+index,()=>{
          maximized=maximized?null:node.active
          redrawGroups()
          groups[index-1].zoom.focus({preventScroll:true})
        },maximized?'restore':'expand',false)
        zoom.hidden=activeNames.length<2
        zoom.dataset.zoom=String(index)
        zoom.setAttribute('aria-controls',part.id)
        if(maximized){
          zoom.setAttribute('aria-keyshortcuts','Escape')
          zoom.append(el('kbd','zoom-key','Esc'))
        }
        const zones=div('drop-zones')
        for(const [edge,label] of [['left',uiText("Left",'Слева')],['top',uiText("Top",'Сверху')],['join',uiText("Tab",'Вкладка')],['bottom',uiText("Bottom",'Снизу')],['right',uiText("Right",'Справа')]]){
          const zone=div('drop-zone',label)
          zone.dataset.position=edge
          target(zone,name=>relocate(name,node.active,edge))
          zones.append(zone)
        }
        part.append(div('group-heading',tabs,zoom),body,zones)
        groups.push({group:node,body,tabs,part,zoom})
      }else{
        node.children.forEach((child,index)=>{
          if(index){
            const id=[...path,index-1].join('-')
            const separator=groupDivider(node.kind==='row',node.children[index-1],child,id,value=>{
              const next=resizeStudioSplit(dock.tree,path,index-1,value)
              if(!arrange({tree:next}))return false
              treeHost.querySelector('[data-split="'+id+'"]')?.focus({preventScroll:true})
              return true
            })
            separator.hidden=!!maximized
            separator.setAttribute('aria-controls',part.lastElementChild.id)
            part.append(separator)
          }
          part.append(build(child,[...path,index]))
        })
      }
      return part
    }
    const branch=build(dock.tree,[])
    treeHost.replaceChildren(branch)
    treeHost.dataset.solo=String(!!maximized)
    treeHost.scrollLeft=scroll[0]
    treeHost.scrollTop=scroll[1]
    builtTree=dock.tree
    if(!activeNames.includes(tab))tab=activeNames[0]
    treeHeading.replaceChildren(...groups.map(({group},index)=>{
      const name=group.active
      const jump=button('group-link',uiText("Group ",'Группа ')+(index+1)+' · '+name,()=>{
        if(maximized&&!group.tabs.includes(maximized)){
          maximized=name
          redrawGroups()
        }
        focusTab(name)
      },null,false)
      jump.append(span(null,String(index+1)),name)
      jump.dataset.target=name
      pressed(jump,name===tab)
      return jump
    }))
    if(beforeFocus?.isConnected&&beforeFocus!==document.body&&beforeFocus!==document.activeElement)
      beforeFocus.focus({preventScroll:true})
  }
  treeHost.addEventListener('focusin',event=>{
    const active=event.target.closest('.rms-group')?.dataset.active
    if(!active||active===tab)return
    tab=active
    for(const item of treeHeading.children)pressed(item,item.dataset.target===active)
  })
  // Zoom is temporary. Keep the actual panels mounted (including their
  // scroll position and form fields) and never write zoom into a project.
  function displayPanels(){
    const pair=!dock.tree&&!!dock.pinned
    if(panelZoom)panes.dataset.panelSolo=panelZoom
    else delete panes.dataset.panelSolo
    tabs.hidden=panel.hidden=!!dock.tree||panelZoom==='pinned'
    docked.hidden=!pair||panelZoom==='main'
    if(panelZoom==='pinned')tabBar.insertBefore(pinHeading,zoomMain)
    else if(pinHeading.parentElement!==docked)docked.prepend(pinHeading)
    pinDivider.update(dock.split,pair&&!panelZoom)
    for(const [control,label] of [[zoomMain,uiText("Expand main panel",'Развернуть основную панель')],[zoomPinned,uiText("Expand pinned panel",'Развернуть закреплённую панель')]]){
      const restore=panelZoom===control.dataset.panelZoom
      control.hidden=!pair||!!panelZoom&&!restore
      control.setAttribute('aria-controls',panel.id+' '+dockPanel.id)
      const action=restore?uiText("Show both panels",'Показать обе панели'):label
      if(control.title===action)continue
      control.title=action
      control.setAttribute('aria-label',action)
      control.replaceChildren(icon(restore?'restore':'expand'))
      if(restore){
        control.setAttribute('aria-keyshortcuts','Escape')
        control.append(el('kbd','zoom-key','Esc'))
      }else control.removeAttribute('aria-keyshortcuts')
    }
    updateWrapButton()
  }
  function togglePanel(which){
    if(dock.tree||!dock.pinned)return
    panelZoom=panelZoom===which?null:which
    displayPanels()
    const control=which==='main'?zoomMain:zoomPinned
    control.focus({preventScroll:true})
    say(panelZoom?uiText("Expanded panel · ",'Развёрнута панель ')+(which==='main'?tab:dock.pinned)+uiText(". Press Esc to show both panels.",'. Esc вернёт обе панели.'):uiText("Both panels visible.",'Обе панели видны.'))
  }
  function updateWrapButton(){
    const names=panelZoom?[panelZoom==='main'?tab:dock.pinned]:visibleNames()
    wrapButton.hidden=!names.some(name=>['Source','ASM','P-code'].includes(name))
  }
  function applyDock(next,paintNow=true) {
    const previous=dock.pinned
    const hadTree=!!builtTree
    dock=next
    if(!initialized)return
    treeHost.hidden=treeHeading.hidden=!dock.tree
    panes.dataset.position=dock.position
    if(previous!==dock.pinned||dock.tree||!dock.pinned)panelZoom=null
    displayPanels()
    docked.dataset.pinned=dock.pinned??''
    titleDock.textContent=dock.pinned??''
    for(const name of dock.hidden)tabButtons.get(name).hidden=true
    if(dock.tree){
      if(!hadTree){stopPanel(panel);stopPanel(dockPanel)}
      if(builtTree!==dock.tree)redrawGroups()
      if(paintNow)renderGroups(false)
      return
    }
    clearGroups()
    const focused=document.activeElement
    for(const name of dock.order){
      const control=tabButtons.get(name)
      control.hidden=!primary(name)
      tabs.append(control)
    }
    if(paintNow&&(hadTree||!primary(tab)||previous!==dock.pinned))renderPanel()
    if(focused?.isConnected&&focused.classList.contains('rms-tab')&&!focused.hidden)focused.focus({preventScroll:true})
  }
  function arrange(changes,source,record=true) {
    const next={...dock,...changes}
    if(!next.tree)delete next.tree
    if(!validStudioDock(next))return false
    return workspaceView.arrange(next,source,record)
  }
  function useTree(tree,hidden=dock.hidden,record=true) {
    if(!tree)return false
    const order=groupsOf(tree).flatMap(group=>group.tabs).concat(hidden)
    return arrange({tree,order,hidden,pinned:null},undefined,record)
  }
  function focusTab(name) {
    const control=tabButtons.get(name)
    if(control?.isConnected&&!control.disabled&&!control.hidden){
      control.focus({preventScroll:true})
      control.scrollIntoView({block:'nearest',inline:'nearest'})
      // On compact windows a group is a stacked reading area. Revealing
      // only its tab would leave the entire document below the viewport.
      control.closest('.rms-group')?.scrollIntoView({block:'nearest',inline:'nearest'})
    }else if(!dockButton.disabled)dockButton.focus({preventScroll:true})
  }
  function relocate(name,anchor,direction) {
    maximized=null
    const tree=moveStudioTab(studioTree(dock,tab),name,anchor,direction)
    if(!useTree(tree))return false
    const group=groups.findIndex(view=>view.group.tabs.includes(name))
    say(name+uiText(" · group ",' · группа ')+(group+1)+uiText(" of ",' из ')+groups.length)
    return true
  }
  function swapPanes() {
    if(!dock.pinned)return
    const control=document.activeElement
    const next=tab
    tab=dock.pinned
    if(!arrange({pinned:next}))tab=next
    if(pinHeading.contains(control))control.focus({preventScroll:true})
  }
  function pinTab(name,position=dock.position) {
    return arrange({pinned:name,position,hidden:dock.hidden.filter(id=>id!==name)})
  }
  function moveTab(name,index) {
    if(index<0||index>=dock.order.length)return false
    if(dock.tree){
      const group=groupOf(dock.tree,name)
      if(!group?.tabs.includes(dock.order[index]))return false
      return relocate(name,dock.order[index],index<dock.order.indexOf(name)?'before':'after')
    }
    const order=dock.order.filter(id=>id!==name)
    order.splice(index,0,name)
    return arrange({order})
  }
  function toggleTab(name,select=false) {
    const hidden=dock.hidden.includes(name)
    const updated=hidden?dock.hidden.filter(id=>id!==name):[...dock.hidden,name]
    if(dock.tree){
      if(!hidden)return useTree(removeTab(dock.tree,name),updated)
      const anchor=groupOf(dock.tree,tab)?.active??groups[0].group.active
      const tree=editGroup(dock.tree,anchor,group=>tabGroup([...group.tabs,name],select?name:group.active,group.weight))
      return useTree(tree,updated)
    }
    return arrange({hidden:updated,pinned:dock.pinned===name?null:dock.pinned})
  }
  function newGroup(){
    const tree=studioTree(dock,tab)
    const largest=groupsOf(tree).reduce((a,b)=>b.tabs.length>a.tabs.length?b:a)
    const next=largest.tabs.find(name=>name!==largest.active)
    if(next)relocate(next,largest.active,groupsOf(tree).length%2?'right':'bottom')
  }
  function openDock() {
    const dialog=el('dialog','dock-dialog')
    dialog.setAttribute('aria-label',uiText("Panels and layout",'Панели и раскладка'))
    const close=button('tool',uiText("Close",'Закрыть'),()=>dialog.close(),'close',false)
    close.dataset.dock='close'
    const undo=button('tool',uiText("Undo layout change",'Отменить изменение раскладки'),()=>{workspaceView.undo();update()},'previous',false)
    const redo=button('tool',uiText("Redo layout change",'Вернуть изменение раскладки'),()=>{workspaceView.redo();update()},'next',false)
    const heading=div('dock-heading',el('h2',null,uiText("Panels and layout",'Панели и раскладка')),undo,redo,close)
    const rows=div('dock-rows')
    const message=div('muted')
    message.setAttribute('role','status')
    const position=el('select','input')
    position.setAttribute('aria-label',uiText("Second panel position",'Сторона второй панели'))
    position.dataset.dock='position'
    position.append(new Option(uiText("Right",'Справа'),'right'),new Option(uiText("Left",'Слева'),'left'),new Option(uiText("Bottom",'Снизу'),'bottom'))
    position.onchange=()=>{arrange({position:position.value});update()}
    const split=el('input')
    split.type='range'
    split.min='25'
    split.max='65'
    split.setAttribute('aria-label',uiText("Second panel share",'Доля второй панели'))
    const ratio=span()
    let changingSize=false
    split.oninput=()=>{
      arrange({split:Number(split.value)},undefined,!changingSize)
      changingSize=true
      ratio.textContent=dock.split+'%'
      outline()
    }
    split.onchange=()=>{changingSize=false;update()}
    const railCheck=el('input')
    railCheck.type='checkbox'
    railCheck.dataset.dock='rail'
    railCheck.onchange=()=>{arrange({rail:railCheck.checked});update()}
    const splitControl=el('label',null,split,ratio)
    const controls=div('dock-controls',el('label',null,railCheck,uiText("Functions",'Функции')),position,splitControl)
    const preview=div('dock-preview')
    preview.setAttribute('aria-hidden','true')
    const addGroup=button('button',uiText("Add group",'Добавить группу'),()=>{newGroup();update()},'add')
    addGroup.dataset.dock='groups'
    const merge=button('button',uiText("Merge tabs",'Собрать вкладки'),()=>{
      arrange({pinned:null,tree:null})
      update()
    })
    merge.dataset.dock='merge'
    function outline(){
      let n=0
      function draw(node) {
        const box=div('schematic')
        box.style.flexGrow=String(node.weight)
        box.dataset.kind=node.kind
        if(node.kind==='tabs')box.textContent=++n+' · '+node.active
        else box.append(...node.children.map(draw))
        return box
      }
      const picture=draw(studioTree(dock,tab))
      const sidebar=dock.rail?div('schematic-rail','ƒ'):null
      if(sidebar)preview.replaceChildren(...(workspace.dataset.side==='left'?[sidebar,picture]:[picture,sidebar]))
      else preview.replaceChildren(picture)
    }
    function update(focusName,focusAction) {
      outline()
      undo.disabled=!workspaceView.canUndo
      redo.disabled=!workspaceView.canRedo
      addGroup.disabled=!groupsOf(studioTree(dock,tab)).some(group=>group.tabs.length>1)
      merge.disabled=!dock.tree&&!dock.pinned
      position.hidden=splitControl.hidden=!!dock.tree
      position.value=dock.position
      railCheck.checked=dock.rail
      split.value=String(dock.split)
      ratio.textContent=dock.split+'%'
      rows.replaceChildren()
      const members=dock.tree?groupsOf(dock.tree):[]
      const names=dock.tree?members.flatMap(group=>group.tabs).concat(dock.hidden):dock.order
      names.forEach((name,index)=>{
        const hidden=dock.hidden.includes(name)
        const pinned=name===dock.pinned
        const membership=members.find(group=>group.tabs.includes(name))
        const action=(label,attr,perform,symbol)=>{
          const control=button('tool',label+' · '+name,()=>{
            perform()
            update(name,attr)
          },symbol,false)
          control.dataset[attr]=name
          if(!symbol)control.textContent=label
          return control
        }
        const move=delta=>dock.tree?relocate(name,names[index+delta],delta>0?'after':'before'):moveTab(name,index+delta)
        const previous=action(uiText("Up",'Выше'),'dockUp',()=>move(-1),'previous')
        const next=action(uiText("Down",'Ниже'),'dockDown',()=>move(1),'next')
        previous.disabled=index===0||!!dock.tree&&!membership?.tabs.includes(names[index-1])
        next.disabled=index===names.length-1||!!dock.tree&&!membership?.tabs.includes(names[index+1])
        const toggle=action(hidden?uiText("Show",'Показать'):uiText("Hide",'Скрыть'),'dockHide',()=>toggleTab(name))
        toggle.disabled=!hidden&&!pinned&&dock.order.filter(primary).length===1
        let pin
        if(dock.tree) {
          pin=el('select','input')
          pin.dataset.dockGroup=name
          pin.setAttribute('aria-label',uiText("Tab group · ",'Группа вкладки ')+name)
          if(hidden)pin.add(new Option(uiText("Hidden",'Скрыта'),''))
          members.forEach((group,i)=>pin.add(new Option(uiText("Group ",'Группа ')+(i+1),'join:'+group.active)))
          if(membership?.tabs.length>1){
            for(const [value,label] of [['left',uiText("New on left",'Новая слева')],['right',uiText("New on right",'Новая справа')],['top',uiText("New above",'Новая сверху')],['bottom',uiText("New below",'Новая снизу')]])
              pin.add(new Option(label,value))
          }
          pin.value=hidden?'':'join:'+membership.active
          pin.onchange=()=>{
            const [edge,target]=pin.value.split(':')
            const tree=moveStudioTab(dock.tree,name,target??name,edge)
            useTree(tree,dock.hidden.filter(id=>id!==name))
            update(name,'dockGroup')
          }
        }else{
          pin=action(pinned?uiText("Restore",'Вернуть'):uiText("Pin",'Закрепить'),'dockPin',()=>pinned?arrange({pinned:null}):pinTab(name))
          pressed(pin,pinned)
          pin.disabled=toggle.disabled&&!dock.pinned
        }
        const row=div('dock-row',span(null,name),previous,next,pin,toggle)
        row.dataset.hidden=String(hidden)
        rows.append(row)
        if(name===focusName){
          const active=[previous,next,pin,toggle].find(item=>item.dataset[focusAction]===name)
          const focus=active?.disabled?pin:active
          if(focus?.disabled)close.focus()
          else focus?.focus()
        }
      })
    }
    const reset=button('button',uiText("Reset panels",'Сбросить панели'),()=>{
      arrange({...defaultDock(),tree:null})
      message.textContent=''
      update()
    })
    const file=el('input')
    file.type='file'
    file.accept='.json,application/json'
    file.hidden=true
    file.setAttribute('aria-label',uiText("1.5 layout JSON",'JSON раскладки 1.5'))
    async function restore(read,legacyOnly=false) {
      const before=dock
      try{
        const data=await read()
        if(!dialog.open||closed)return
        if(before!==dock)throw Error(uiText("View changed. Try importing again.",'Вид изменился. Повторите импорт.'))
        const layout=data?.format==='rmx-project-manifest-v1'?data.project?.layout:data?.layout
        const portable=data?.format==='rmx-studio-view-v1'?data.view:layout?.rmxWorkspaceV1?.view
        const imported=portable&&!legacyOnly?portable:importStudioLayout(data,workspace.clientWidth)
        if(!validWorkspace(imported))throw Error(uiText("Invalid layout settings in this file.",'В файле некорректные параметры раскладки.'))
        if(!arrange({...(imported.dock??defaultDock()),tree:imported.dock?.tree},imported))
          throw Error(uiText("Layout temporarily unavailable.",'Раскладка временно недоступна.'))
        update()
        message.textContent=uiText("Groups imported · ",'Групп перенесено · ')+groupsOf(studioTree(dock,tab)).length+
          (portable&&!legacyOnly?'':uiText(". Matching 1.5 tabs were merged. Unavailable tabs were skipped.",'. Совпадающие вкладки 1.5 объединены. Недоступные пропущены.'))
      }catch(e){message.textContent=e.message||uiText("Could not read the layout.",'Не удалось прочитать раскладку.')}
    }
    file.onchange=()=>{
      const selected=file.files[0]
      file.value=''
      if(selected)restore(async()=>{
        if(selected.size>100*1024*1024)throw Error(uiText("File is larger than 100 MiB.",'Файл больше 100 МиБ.'))
        return JSON.parse(await selected.text())
      })
    }
    const importFile=button('button',uiText("Open JSON",'Открыть JSON'),()=>file.click())
    importFile.title=uiText("Load a 1.5 or 1.6 layout from a project file",'Открыть раскладку 1.5 или 1.6 из файла проекта')
    const download=ctx.download&&button('button',uiText("Save layout",'Скачать вид'),async()=>{
      try{
        const json={format:'rmx-studio-view-v1',view:workspaceView.snapshot()}
        await ctx.download('studio-view.json',JSON.stringify(json,null,2)+'\n')
      }catch{message.textContent=uiText("Could not save the layout.",'Не удалось сохранить раскладку.')}
    })
    const legacy=ctx.projectId==null?null:button('button',uiText("1.5 project view",'Вид 1.5 из проекта'),
      ()=>restore(()=>ctx.api('/projects/'+encodeURIComponent(ctx.projectId)+'?compact=true',{method:'GET'}),true))
    const shortcuts=el('details','shortcuts',el('summary',null,uiText("Working with panels",'Как управлять панелями')),
      el('p',null,uiText("Drag a tab to the edge of a group to split it. Drop in the center to add the tab to the group.",'Перетащите вкладку к краю группы, чтобы разделить её. Перенос в центр добавляет вкладку в группу.')),
      el('p',null,uiText("Use ← → to select a tab and Enter to open it. Shift + Alt + ← → reorders tabs.",'Стрелки ← → выбирают вкладку. Enter открывает её. Shift + Alt + ← → меняет порядок.')),
      el('p',null,uiText("F6 and Shift + F6 move focus between areas. At a divider, arrows resize by 5%, or 1% with Shift. Enter or double-click to split evenly.",'F6 и Shift + F6 переносят фокус между областями. На границе панелей стрелки меняют размер на 5%, с Shift на 1%. Enter или двойной щелчок делит место поровну.')),
      el('p',null,uiText("Expand a panel from its header. Esc restores the previous view. Both panel sizes are saved in the project.",'Разверните панель кнопкой в заголовке. Esc вернёт прежний вид. В проекте сохраняются размеры обеих панелей.')),
      el('p',null,uiText("Changes apply immediately. Open a layout JSON or a project from 1.5 or 1.6. Save layout exports only display settings.",'Изменения применяются сразу. Можно открыть JSON раскладки или проекта 1.5 и 1.6. «Скачать вид» сохраняет только настройки.')))
    dialog.append(heading,div('dock-top',preview,div('dock-mode',addGroup,merge)),controls,rows,
      div('dock-controls',reset,importFile,download,legacy,file),message,shortcuts)
    root.append(dialog)
    dialog.onclose=()=>{dialog.remove();if(!closed)dockButton.focus({preventScroll:true})}
    update()
    dialog.showModal()
  }
  let dragged=null
  const dropZones=div('drop-zones')
  dropZones.hidden=true
  panes.append(dropZones)
  function finishDrag() {
    dragged=null
    dropZones.hidden=true
    treeHost.classList.remove('rms-dragging')
    for(const node of workspace.querySelectorAll('.rms-drop-target'))node.classList.remove('rms-drop-target')
  }
  function target(node,accept) {
    node.ondragover=event=>{
      if(!dragged)return
      event.preventDefault()
      event.dataTransfer.dropEffect='move'
      node.classList.add('rms-drop-target')
    }
    node.ondragleave=()=>node.classList.remove('rms-drop-target')
    node.ondrop=event=>{
      if(!dragged)return
      event.preventDefault()
      event.stopPropagation()
      const name=dragged
      finishDrag()
      accept(name)
      if(dock.pinned===name)dockPanel.focus({preventScroll:true})
      else focusTab(name)
    }
  }
  for(const [position,title] of [['left',uiText("Left",'Слева')],['right',uiText("Right",'Справа')],['bottom',uiText("Bottom",'Снизу')]]){
    const zone=div('drop-zone',title)
    zone.dataset.position=position
    target(zone,name=>dock.pinned?relocate(name,tab,position):pinTab(name,position))
    dropZones.append(zone)
  }
  for(const item of tabNames) {
    const b=button('tab',item,()=>switchTab(item,true))
    b.id=idFor(item)
    b.setAttribute('role','tab')
    b.title=item+uiText(" · Drag to dock",' · Перетащите для стыковки')
    b.setAttribute('aria-keyshortcuts','Alt+Shift+ArrowLeft Alt+Shift+ArrowRight')
    b.onkeydown=event=>{
      if(event.ctrlKey||event.metaKey||event.isComposing)return
      const options=[...b.parentElement.querySelectorAll('.rms-tab:not([hidden]):not(:disabled)')]
      const index=options.indexOf(b)
      if(index<0)return
      const delta=event.key==='ArrowRight'?1:event.key==='ArrowLeft'?-1:0
      if(event.altKey&&event.shiftKey&&delta) {
        const adjacent=options[index+delta]?.getAttribute('aria-label')
        if(adjacent){
          if(dock.tree)relocate(item,adjacent,delta>0?'after':'before')
          else moveTab(item,dock.order.indexOf(adjacent))
          focusTab(item)
          say(item+uiText(" · position ",' · позиция ')+(index+delta+1)+uiText(" of ",' из ')+options.length)
        }
      }else if(event.altKey||event.shiftKey)return
      else if(delta||['Home','End'].includes(event.key)){
        const next=delta?(index+delta+options.length)%options.length:event.key==='Home'?0:options.length-1
        options.forEach((control,i)=>{control.tabIndex=i===next?0:-1})
        options[next].focus({preventScroll:true})
        options[next].scrollIntoView({block:'nearest',inline:'nearest'})
      }else return
      event.preventDefault()
      event.stopPropagation()
    }
    b.draggable=true
    b.ondragstart=event=>{
      if(dockButton.disabled){event.preventDefault();return}
      dragged=item
      event.dataTransfer.setData('application/x-rmx-tab',item)
      event.dataTransfer.effectAllowed='move'
      if(dock.tree)treeHost.classList.add('rms-dragging')
      else dropZones.hidden=false
    }
    b.ondragend=finishDrag
    target(b,name=>{
      if(name===item)return
      if(dock.tree)relocate(name,item,dock.order.indexOf(name)<dock.order.indexOf(item)?'after':'before')
      else moveTab(name,dock.order.indexOf(item))
    })
    tabButtons.set(item,b)
    tabs.append(b)
  }
  function switchTab(next,fromButton=false) {
    if(!tabNames.includes(next))return
    if(dock.hidden.includes(next)&&!toggleTab(next,true))return
    if(detail&&selected&&['Source','ASM','P-code','Graph'].includes(next)){
      ctx.remember?.(selected.address,next)
    }
    if(dock.tree){
      const group=groupOf(dock.tree,next)
      if(!group)return
      const reveal=maximized&&!group.tabs.includes(maximized)
      if(reveal)maximized=null
      tab=next
      if(group.active!==next){
        const tree=editGroup(dock.tree,next,leaf=>({...leaf,active:next}))
        if(!arrange({tree},undefined,false))return
      }else{
        if(reveal)redrawGroups()
        if(!fromButton)paint(treeBodies.get(next),next)
      }
      if(fromButton)focusTab(next)
      else if(!root.querySelector('dialog[open]')){
        const body=treeBodies.get(next)
        body.focus({preventScroll:true})
        body.closest('.rms-group')?.scrollIntoView({block:'nearest',inline:'nearest'})
      }
      return
    }
    if(panelZoom&&(panelZoom==='pinned')!==(next===dock.pinned)){
      panelZoom=null
      displayPanels()
    }
    if(next===dock.pinned){
      paint(dockPanel,next)
      dockPanel.focus({preventScroll:true})
      return
    }
    if(!fromButton||tab!==next){
      tab=next
      renderPanel(false)
    }
    if(!fromButton&&next!=='Search'&&!root.querySelector('dialog[open]'))panel.focus({preventScroll:true})
  }
  function render(){
    drawHeader()
    // A function can finish loading while the user is already typing a note.
    if(!showEditor||!editor.childElementCount)drawEditor()
    renderPanel()
    drawStatus()
  }
  function stopPanel(target) {
    const position=panelPositions.get(target)
    if(position&&target.isConnected&&target.clientHeight){
      position.top=target.scrollTop
      position.left=target.scrollLeft
      const inner=target.querySelector('.rms-type-scroll')
      if(inner){position.typeTop=inner.scrollTop;position.typeLeft=inner.scrollLeft}
    }
    panelPositions.delete(target)
    target.querySelector('.rms-board')?.stopFlow?.()
    const slot={Bytes:'bytes',Strings:'strings',Search:'lookup',Graph:'callers'}[target.getAttribute('aria-label')]
    if(slot)requests.get(slot)?.abort()
    target.removeAttribute('aria-label')
    target.replaceChildren()
  }
  function renderGroups(refresh) {
    for(const {group,body} of groups){
      const active=group.active
      for(const name of group.tabs)prepareTab(name,name===active,body)
      if(body.getAttribute('aria-label')!==active||refresh&&['Source','ASM','P-code','Graph','Info'].includes(active))
        paint(body,active)
    }
    updateWrapButton()
  }
  function renderPanel(refreshPinned=true) {
    requests.get('address')?.abort()
    if(dock.tree){renderGroups(refreshPinned);return}
    if(!primary(tab)||!canShow(tab))tab=firstPrimary()
    for(const name of tabNames)prepareTab(name,name===tab,panel)
    panel.setAttribute('aria-labelledby',idFor(tab))
    updateWrapButton()
    if(refreshPinned)stopPanel(dockPanel)
    paint(panel,tab)
    if(refreshPinned&&dock.pinned)paint(dockPanel,dock.pinned)
  }
  function paint(panel,tab) {
    stopPanel(panel)
    panel.setAttribute('aria-label',tab)
    panel.setAttribute('aria-busy',String(loadingDetail&&['Source','ASM','P-code','Graph'].includes(tab)))
    panel.scrollTop=panel.scrollLeft=0
    const key=tab==='Source'&&raw?'Raw':tab
    const keep=detail&&['Source','ASM','P-code','Graph','Info'].includes(tab)
    const position=keep&&positions.get(key)
    if(keep&&!position)positions.set(key,{})
    fillPanel(panel,tab)
    if(!keep)return
    if(position?.top!=null){
      panel.scrollTop=position.top??0
      panel.scrollLeft=position.left??0
      const inner=panel.querySelector('.rms-type-scroll')
      if(inner){
        inner.scrollTop=position.typeTop??0
        inner.scrollLeft=position.typeLeft??0
      }
    }
    panelPositions.set(panel,positions.get(key))
  }
  function fillPanel(panel,tab){
    if(detailFailed?.status===409){
      panel.append(staleView(detailFailed,()=>navigate(selected.address)))
      return
    }
    if(tab==='Bytes'){readBytes(panel);return}
    if(tab==='Search'){showLookup(panel);return}
    if(tab==='Sections'){sections(panel);return}
    if(tab==='Strings'){fileText(panel);return}
    if(tab==='Info'){fileInfo(panel);return}
    if(!selected){panel.append(empty(uiText("No function selected",'Нет выбранной функции'),uiText("Open the file information.",'Откройте сведения о файле.')));return}
    if(loadingDetail){panel.append(loading(uiText("Reading function…",'Читаем функцию…')));return}
    if(detailFailed||!detail){
      panel.append(empty(uiText("Function unavailable",'Функция недоступна'),uiText("Try opening it again.",'Попробуйте открыть её ещё раз.'),()=>navigate(selected.address)))
      return
    }
    if(tab==='Source')showSource(panel)
    if(tab==='ASM'||tab==='P-code')listing(panel,tab)
    if(tab==='Graph')graph(panel)
  }

  // Only the two classroom listings built from demo.c get a lesson shortcut.
  // Compare the full listing, including the compiler's prologue and epilogue.
  function add35Lesson(source) {
    if(!ctx.arithmetic||meta.format!=='Mach-O'||!/^_?add35$/.test(selected.name)||detail.listing_clipped)return false
    const arch=String(meta.architecture).toLowerCase()
    const expected=arch==='arm64'||arch==='aarch64'?
      'subsp,sp,#16|strw0,[sp,#12]|ldrw8,[sp,#12]|addw0,w8,#35|addsp,sp,#16|ret':
      arch==='x86_64'||arch==='x86-64'?
      'pushrbp|movrbp,rsp|movdwordptr[rbp-4],edi|moveax,dwordptr[rbp-4]|addeax,35|poprbp|ret':null
    if(!expected||source.length>8192||source.includes('|'))return false
    return source.toLowerCase().split('\n').map(line=>line.replace(/\s/g,'')
      .replace(/\b0x(?:10|c|23|4)\b/g,n=>String(Number(n))).replace('rbp+-4','rbp-4')).join('|')===expected
  }
  function classroomSource(panel){
    const section=lesson.sections.find(row=>row.address===currentKey())
    const compare=div('comparison')
    const original=el('section','original')
    const generated=el('section','generated')
    const name=uiText("Original C",'Исходник C')
    const title=uiText("Generated pseudocode",'Восстановленный псевдокод')
    original.setAttribute('aria-label',name)
    generated.setAttribute('aria-label',title)
    original.append(div('source-caption',name+' · '+lesson.file))
    generated.append(div('source-caption',title+' · '+selected.address))
    const render=(start,stop)=>{
      const code=div('class-source')
      lesson.lines.slice(start,stop).forEach((text,i)=>{
        const line=span('class-line',String(start+i+1))
        line.setAttribute('aria-hidden','true')
        const row=div('class-row',line,el('code','class-text',text||' '))
        if(section&&start+i>=section.index&&start+i<section.stop)row.dataset.match='true'
        code.append(row)
      })
      return code
    }
    if(section)original.append(render(section.index,section.stop))
    else original.append(div('class-hint',uiText("No unique symbol matches. Showing the whole file.",'Однозначного совпадения имён нет. Показан весь файл.')))
    if(lesson.sections.length>1){
      const jump=div('class-jump')
      jump.setAttribute('role','group')
      jump.setAttribute('aria-label',uiText("Functions in the original C",'Функции из исходного кода C'))
      for(const row of lesson.sections){
        const b=button('class-go',row.name,async()=>{
          if(section===row)return
          const keyboard=document.activeElement===b
          await navigate(row.address)
          if(keyboard&&!closed&&currentKey()===row.address)
            panel.querySelector('.rms-class-go[aria-pressed=true]')?.focus({preventScroll:true})
        })
        pressed(b,section===row)
        b.dataset.name=row.name
        b.title=lesson.file+':'+(row.index+1)+' → '+row.address
        jump.append(b)
      }
      original.append(jump)
    }
    if(!section)original.append(render(0,lesson.lines.length))
    compare.append(original,generated)
    const intro=div('class-intro',span('class-note',uiText("Matched this example by file contents. Line numbers differ across views.",
      'Образец найден по содержимому. Нумерация строк в двух текстах различается.')))
    panel.append(intro,compare)
    if(lesson.file==='tickets.c'&&section){
      const model=fareLesson(section.name)
      original.append(model)
      intro.append(button('class-try',uiText("Try inputs",'Ввести числа'),()=>{
        model.querySelector('[data-fare=children]').focus({preventScroll:true})
        model.scrollIntoView({block:'center',inline:'nearest'})
      }))
    }
    if(section)panel.append(el('details','class-details',el('summary','',uiText("Full C file",'Исходный файл целиком')+' · '+lesson.file),render(0,lesson.lines.length)))
    return generated
  }
  function fareLesson(name){
    const lesson=el('section','fare')
    const heading=uiText("Museum tickets · cents",'Билеты в музей · центы')
    lesson.setAttribute('aria-label',heading)
    const intro=div('fare-intro',span('fare-title',heading),span('fare-legend',uiText("Calculated locally from the example rules",'Локальная модель по правилам примера')))
    const controls=div('fare-fields')
    const result=el('output','fare-result')
    result.setAttribute('aria-live','polite')
    function update(){
      const [adults,children]=fields.map(field=>field.valueAsNumber)
      const calculation=museumFare(adults,children)
      for(const input of fields)input.setAttribute('aria-invalid',String(!input.validity.valid))
      if(!calculation){
        result.replaceChildren(uiText("Use a whole number from 0 to 99.",'Введите целое число от 0 до 99.'))
        return
      }
      ticketValues=[adults,children]
      const {adult,child,saving,total}=calculation
      const line=(id,text)=>{
        const node=span('fare-part',text)
        if(id===name||(name==='main'&&id==='admission'))node.dataset.current='true'
        node.title=id
        return node
      }
      result.replaceChildren(line('adult_fare',adults+' × 300 = '+adult),
        line('child_fare',children+' × 150 = '+child),
        line('group_saving',uiText("Discount ",'Скидка ')+saving),
        line('admission',adult+' + '+child+' − '+saving+' = '+total))
    }
    const fields=[uiText("Adults",'Взрослые'),uiText("Children",'Дети')].map((label,i)=>{
      const input=el('input','fare-count')
      input.type='number';input.required=true;input.min='0';input.max='99';input.step='1'
      input.value=String(ticketValues[i])
      input.dataset.fare=i===0?'adults':'children'
      input.oninput=update
      controls.append(el('label','fare-label',label,input))
      return input
    })
    const tip=div('fare-tip',uiText("Keep two adults and switch between two and three children. Five people get 200 cents off.",'Оставьте двух взрослых и поменяйте число детей с двух на три. От пяти человек действует скидка 200 центов.'))
    const reset=button('class-reset',uiText("Reset",'Сбросить'),()=>{
      fields[0].value='2';fields[1].value='3';update()
    })
    controls.append(reset)
    lesson.append(intro,controls,result,tip)
    update()
    return lesson
  }
  function canCompare(){
    return !!(ctx.compare&&detail&&!loadingDetail&&selected&&!selected.external&&
      addressKey(selected.address)===addressKey(detail.address)&&
      functionsByID.get(addressKey(selected.address))===selected&&
      /^[0-9a-f]{64}$/.test(binary.sha256))
  }
  function compareFunction(){
    if(canCompare())ctx.compare({address:selected.address,name:selected.name,body:selected.body_sha256})
  }
  function parameterCounts(){
    const counts=detail?.parameter_counts
    return counts&&Array.isArray(detail.parameters)&&
      [counts.database,counts.high].every(n=>Number.isSafeInteger(n)&&n>=0)&&
      Math.min(counts.high,512)===detail.parameters.length?counts:null
  }
  function codeTools(source,asm,panel) {
    const bar=div('code-tools')
    if(!asm){
      const mode=value=>{
        raw=value
        paint(panel,'Source')
        panel.querySelector('.rms-mode[aria-pressed=true]')?.focus({preventScroll:true})
      }
      const read=button('mode','Read',()=>mode(false))
      const original=button('mode','Raw',()=>mode(true))
      read.title=uiText("Highlighting, labels and links to functions",'Подсветка, метки и ссылки на функции')
      original.title=uiText("Original pseudocode",'Псевдокод без изменений')
      pressed(read,!raw)
      pressed(original,raw)
      bar.append(div('modes',read,original))
      const counts=parameterCounts()
      if(counts&&counts.database!==counts.high){
        const label=uiText('Parameters','Параметры')
        const db=number(counts.database),high=number(counts.high)
        const warning=button('button',label+' '+db+' ≠ '+high,()=>{
          Object.assign(typeState,{active:false,access:false,integers:false,source:false})
          positions.delete('Info')
          switchTab('Info')
          const target=root.querySelector('.rms-info [data-parameters]')
          target?.focus({preventScroll:true})
          target?.scrollIntoView({block:'nearest',inline:'nearest'})
        })
        warning.dataset.parameterGap=counts.database+'/'+counts.high
        warning.title=label+' · '+uiText('Ghidra database','База Ghidra')+' '+db+' · High P-code '+high+
          ' · '+uiText('Check the difference','Проверить расхождение')
        warning.setAttribute('aria-label',warning.title)
        bar.append(warning)
      }
      if(lesson){
        const compare=button('compare-source',uiText("Compare C",'Сверить с C'),()=>{
          compareSource=!compareSource
          paint(panel,'Source')
          panel.querySelector('.rms-compare-source')?.focus()
        },'side')
        compare.title=uiText("Compare with the classroom C file",'Сопоставить с исходником учебного примера')+' · '+lesson.file
        pressed(compare,compareSource)
        bar.append(compare)
      }
    }else if(add35Lesson(source)){
      const lesson=view=>ctx.arithmetic(view,source,meta.architecture)
      bar.append(button('button',uiText("Translate to C",'Перевод в C'),()=>lesson('translate')),
        button('button',uiText("Step by step",'По шагам'),()=>lesson('emulate')))
    }
    if(canCompare()){
      const jump=button('button','A/B',compareFunction)
      const label=uiText('Compare this function between builds','Сравнить эту функцию в сборках')
      jump.dataset.compare='function'
      jump.title=label+' · Alt+Shift+C'
      jump.setAttribute('aria-label',label)
      jump.setAttribute('aria-keyshortcuts','Alt+Shift+C')
      bar.append(jump)
    }
    const accesses=currentAccesses()
    if(accesses?.rows.length||accesses?.unbound?.length)bar.append(button('button',accessCaption(accesses),()=>{
      Object.assign(typeState,{access:true,active:false,integers:false,source:false})
      positions.delete('Info')
      switchTab('Info')
    }))
    const uses=currentIntegers()
    if(uses?.rows.length)bar.append(button('button',integerCaption(uses),()=>openIntegers(null)))
    const mapping=currentSourceMap()
    if(mapping?.groups.length)bar.append(button('button',mapCaption(mapping),()=>openSourceMap(null)))
    const name=(functionName(selected).replace(/[^\p{L}\p{N}_-]/gu,'_').slice(0,100)||'function')+(asm?'.asm':'.c')
    const actions=div('code-actions')
    if(ctx.edit) {
      const edit=button('tool',uiText("Open in editor",'В редактор'),()=>ctx.edit(name,source),'edit')
      edit.title=uiText("Edit a copy of the original text without replacing labels",'Редактировать копию исходного текста без подстановки меток')
      actions.append(edit)
    }
    if(ctx.download) {
      const download=button('tool',uiText("Save as…",'Сохранить как…'),async()=>{
        try{await ctx.download(name,source)}catch{notify(uiText("Could not save the text.",'Не удалось сохранить текст.'))}
      },'save')
      download.title=uiText("Save the original text without replacing labels",'Сохранить исходный текст без подстановки меток')
      actions.append(download)
    }
    if(actions.childElementCount)bar.append(actions)
    if(bar.childElementCount)panel.append(bar)
  }

  function chooseEvidence(title,reason,options,describe,go){
    if(options.length===1){go(options[0]);return}
    if(!options.length)return
    const owner=detail
    const dialog=el('dialog','dock-dialog')
    dialog.classList.add('rms-choices')
    dialog.setAttribute('aria-label',title)
    const close=button('tool',uiText('Close','Закрыть'),()=>dialog.close(),'close',false)
    const body=div('candidates')
    dialog.append(div('dock-heading',el('h2',null,title+' · '+number(options.length)),close),
      span('muted',reason),body)
    rows(body,options,option=>{
      const [place,description]=describe(option)
      const choice=button('candidate',place,()=>{
        dialog.close()
        if(!closed&&detail===owner)go(option)
      })
      const value=plain(description)
      const snippet=value.length>180?value.slice(0,179)+'…':value
      if(snippet)choice.append(el('code',null,snippet))
      choice.title=place+' · '+value
      choice.setAttribute('aria-label',place+' · '+snippet)
      return choice
    },60)
    dialog.onkeydown=event=>{
      if(event.isComposing||!['ArrowUp','ArrowDown','Home','End'].includes(event.key))return
      const buttons=Array.from(body.querySelectorAll('button'))
      const at=buttons.indexOf(document.activeElement)
      const index=event.key==='Home'?0:event.key==='End'?buttons.length-1:at+(event.key==='ArrowUp'?-1:1)
      buttons[Math.min(buttons.length-1,Math.max(0,index))]?.focus()
      event.preventDefault()
    }
    dialog.onclose=()=>dialog.remove()
    root.append(dialog)
    dialog.showModal()
    body.querySelector('button')?.focus({preventScroll:true})
  }
  function focusVisibleLocation(line,address,view){
    // Reuse only rows that are still mounted for the current detail and
    // history entry. Hidden panels and out-of-range links need a fresh paint.
    if(!detail||loadingDetail||detailFailed||panelZoom||maximized||!['Source','ASM'].includes(view))return false
    const source=view==='Source'
    if(source?!Number.isSafeInteger(line)||line<1:!addressKey(address))return false
    const body=root.querySelector('.rms-panel[aria-label="'+view+'"]')
    const current=positions.get(view)
    if(!current||!body||panelPositions.get(body)!==current||!body.clientHeight)return false
    const selector=source?'[data-source-line="'+line+'"]':'[data-instruction="'+addressKey(address)+'"]'
    const matches=body.querySelectorAll(selector)
    if(matches.length!==1)return false
    if(selected)ctx.remember?.(selected.address,view)
    if(dock.tree)tab=view
    for(const row of body.querySelectorAll('.rms-highlight'))row.classList.remove('rms-highlight')
    matches[0].classList.add('rms-highlight')
    if(!root.querySelector('dialog[open]'))body.focus({preventScroll:true})
    matches[0].scrollIntoView({block:'center',inline:'nearest'})
    return true
  }
  function syncLocation(line,address,view) {
    sourceTarget=line
    lineTarget=address
    if(view==='Source')raw=false
    if(view!=='Graph'){
      const model=currentFlow()
      const owners=model.byAddress.get(address)
      if(owners?.length===1){
        const {key,address:start}=model.nodes[owners[0]]
        graphState.node={key,address:start}
        graphState.location=address
        graphState.reveal=true
      }else graphState.location=null
    }
    if(!focusVisibleLocation(line,address,view)){
      positions.delete(view)
      switchTab(view)
    }
    // A pinned pane can stay mounted while its counterpart is repainted.
    for(const body of root.querySelectorAll('.rms-panel')){
      const tabName=body.getAttribute('aria-label')
      if(tabName==='Graph'&&view!=='Graph'&&graphState.mode==='cfg'){
        paint(body,'Graph')
        continue
      }
      if(!['Source','ASM','P-code'].includes(tabName)||tabName===view)continue
      for(const row of body.querySelectorAll('.rms-highlight'))row.classList.remove('rms-highlight')
      let row=tabName==='Source'?body.querySelector('[data-source-line="'+line+'"]'):
        body.querySelector('[data-instruction="'+address+'"]')
      if(row&&tabName==='P-code'&&address){
        const count=(sites??=operationSites(detail)).get(address)?.codes.length
        if(count>body.querySelectorAll('[data-instruction="'+address+'"]').length)row=null
      }
      if(!row&&(tabName==='Source'?line&&!raw:address)){
        positions.delete(tabName)
        paint(body,tabName)
        row=body.querySelector('.rms-highlight')
      }
      if(tabName==='P-code'&&address){
        for(const related of body.querySelectorAll('[data-instruction="'+address+'"]'))
          related.classList.add('rms-highlight')
      }else row?.classList.add('rms-highlight')
      row?.scrollIntoView({block:'nearest',inline:'nearest'})
    }
    say([line&&uiText('Line ','Строка ')+line,address&&'ASM '+address].filter(Boolean).join(' ↔ '))
  }
  function openLayout(i,member,evidence){
    if(Number.isInteger(typeState.index)&&typeState.index!==i){
      const stack=typeState.stack??=[]
      stack.push(typeState.index)
      if(stack.length>128)stack.shift()
    }
    Object.assign(typeState,{index:i,active:true,access:false,integers:false,source:false,member})
    if(evidence)Object.assign(typeState,{revealDwarf:evidence.param,query:''})
    positions.delete('Info')
    switchTab('Info')
    const panel=root.querySelector('.rms-types-panel:not([hidden])')
    if(evidence){
      const matches=[...(panel?.querySelectorAll('.rms-qualifiers')||[])]
        .filter(el=>el.dataset.die===evidence.param)
      if(matches.length===1){
        matches[0].open=true
        matches[0].scrollIntoView({block:'center',inline:'nearest'})
        matches[0].querySelector('summary').focus({preventScroll:true})
        return
      }
    }
    const row=panel?.querySelector('.rms-type-members .rms-highlight')
    row?.scrollIntoView({block:'center',inline:'nearest'})
    panel?.querySelector('select')?.focus({preventScroll:true})
  }
  function inspectToken(token) {
    const owner=detail,defs=items(owner.type_info?.types)
    const {index,parent,offset,symbol,symbolOffset,decimal,scalar,enumValue,mismatch}=tokenFacts(token,owner.type_info)
    const title=uiText('Inspect ','Проверить ')+token.text
    const dialog=el('dialog','dock-dialog')
    dialog.classList.add('rms-inspect')
    dialog.setAttribute('aria-label',title)
    const close=button('tool',uiText('Close','Закрыть'),()=>dialog.close(),'close',false)
    const data=div('facts')
    const actions=div('switch')
    const add=(label,value)=>data.append(field(label,value))
    const action=(label,run)=>actions.append(button('button',label,()=>{
      dialog.close()
      if(!closed&&detail===owner)run()
    }))
    function type(i) {
      const entry=defs[i]
      if(/^undefined\d*$/.test(entry.name))return uiText('Undetermined','Не определён')+' · '+entry.name
      const sign=typeof entry.signed!=='boolean'?'':entry.signed?uiText('signed','со знаком'):uiText('unsigned','без знака')
      return [plain(entry.name)||'#'+(i+1),entry.kind!=='function'&&Number.isSafeInteger(entry.size)&&entry.size>=0&&byteSize(entry.size),
        sign,plain(entry.debug)].filter(Boolean).join(' · ')
    }
    function openType(i,member=token,at=offset){
      openLayout(i,i===member.parent_ref&&at!=null?{index:i,offset:at,name:member.text}:null)
    }
    dialog.append(div('dock-heading',el('h2',null,el('code',null,token.text)),close),
      span('muted',functionName(selected)+' · '+selected.address+' · '+uiText('Line ','Строка ')+token.line+' · '+uiText('Column ','Столбец ')+token.column),data)
    if(parent!=null){
      add(uiText('Record','Структура'),type(parent))
      add(uiText('Member offset','Смещение поля'),offset==null?uiText('No exact match','Точного совпадения нет'):'+'+hex(offset)+' · '+byteSize(offset))
      const field=offset!=null&&items(defs[parent].members).find(f=>f?.offset===offset&&f.name===token.text)
      if(field){
        if(Number.isSafeInteger(field.bits)&&field.bits>0)
          add(uiText('Field size','Размер поля'),number(field.bits)+uiText(' bits',' бит'))
        else if(Number.isSafeInteger(field.size)&&field.size>=0)
          add(uiText('Field size','Размер поля'),byteSize(field.size))
      }
      action(uiText('Layout','Разметка'),()=>openType(parent))
    }
    if(token.kind==='variable'){
      add(uiText('Symbol type','Тип переменной'),symbol==null?uiText('Unknown','Не определён'):type(symbol))
      if(symbol!=null)action(uiText('Symbol','Переменная')+' · '+(plain(defs[symbol].name)||'#'+(symbol+1)),()=>openType(symbol))
      if(Number.isInteger(token.parameter)&&token.parameter_symbol){
        const slots=items(owner.parameters).filter(p=>p.index===token.parameter)
        const param=items(owner.type_info?.variables).filter(v=>v.role==='parameter')[token.parameter]
        if(slots.length===1&&slots[0].symbol_id===token.parameter_symbol&&slots[0].name===token.text&&
           param?.name===token.text&&param.ref===symbol){
          const origin=pointerEvidence(owner.type_info,param)
          if(origin){
            add('DWARF',origin.marks.join(' · ')||uiText('No qualifiers recorded','Квалификаторы не указаны'))
            action('DWARF · '+origin.param,()=>openLayout(symbol,null,origin))
          }
        }
        const uses=currentIntegers()?.rows.filter(row=>row.inputs.some(arg=>arg.parameter===token.parameter&&
          arg.symbol===token.parameter_symbol&&arg.name===token.text))
        if(uses?.length)action(uiText('Input operations','Операции над аргументом')+' · '+number(uses.length),
          ()=>openIntegers(token.parameter))
      }
      if(symbolOffset!=null)add(uiText('Offset within symbol','Смещение в переменной'),
        '+'+hex(symbolOffset)+(token.symbol_source==='SUBPIECE'?' · SUBPIECE':''))
      if(token.memberAccess){
        const {op,field}=token.memberAccess
        const match=tokenFacts(field,owner.type_info)
        if(match.offset!=null){
          add(token.text+op+field.text,type(match.parent)+' · +'+hex(match.offset))
          action(uiText('Layout','Разметка')+' · '+field.text,()=>openType(match.parent,field,match.offset))
        }
      }
    }
    if(index!=null&&index!==symbol){
      const title=token.kind==='variable'?uiText('Value type','Тип значения'):uiText('Type','Тип')
      add(title,type(index))
      action(title+' · '+(plain(defs[index].name)||'#'+(index+1)),()=>openType(index))
    }
    if(enumValue!=null)add(uiText('Enumerator','Константа enum'),enumValue)
    if(decimal!=null)add(uiText('Literal in decimal','Литерал в десятичной записи'),decimal)
    if(scalar){
      add(uiText('Ghidra bits','Биты Ghidra'),scalar.raw+' · '+scalar.bits+uiText(' bits',' бит'))
      add(uiText('As unsigned','Без знака'),scalar.unsigned)
      add(uiText('As signed','Со знаком'),scalar.signed)
    }
    if(mismatch)dialog.append(div('link-warning',uiText(
      'The printed value and the underlying bits differ. Check the casts and the instruction.',
      'Отображённое значение и биты различаются. Проверьте приведения типа и инструкцию.')))
    if(token.kind==='literal'&&(!scalar||index==null||typeof defs[index].signed!=='boolean'))
      dialog.append(span('muted',uiText('The width or signedness is not fully specified. Conversions are for inspection only.',
        'Разрядность или знаковость известны не полностью. Пересчёты приведены для проверки.')))
    if(index!=null||parent!=null||symbol!=null)dialog.append(span('muted',uiText(
      'Types are those assigned by Ghidra. Debug labels describe the type definition. Optimized code may omit source distinctions.',
      'Типы приведены по данным Ghidra. Метка отладки относится к определению типа. При оптимизации различия исходных типов могут исчезнуть.')))
    const address=addressKey(token.address)
    if(address&&currentLinks().byLine.get(token.line)?.includes(address)){
      add(uiText('Location','Привязка'),(token.location_source==='pcode'?'P-code':'Ghidra')+' · '+address)
      action('ASM · '+address,()=>syncLocation(token.line,address,'ASM'))
    }else add(uiText('Instruction','Инструкция'),uiText('No exact link','Точной привязки нет'))
    dialog.append(actions)
    dialog.onclose=()=>dialog.remove()
    root.append(dialog)
    dialog.showModal()
  }
  function showPointerMarks(panel){
    const data=detail.type_info
    const marked=items(data?.variables).flatMap(v=>{
      const evidence=pointerEvidence(data,v)
      return evidence?.marks.length?[{v,evidence}]:[]
    })
    if(!marked.length)return
    const strip=div('debug-parameters',span('muted','DWARF'))
    for(const {v,evidence} of marked.slice(0,6)){
      const link=button('link',evidence.marks.join(' · '),()=>openLayout(v.ref,null,evidence))
      link.title=uiText('Show parameter DIE ','Открыть DIE параметра ')+evidence.param
      link.dataset.die=evidence.param
      strip.append(link)
    }
    if(marked.length>6)strip.append(button('link',uiText('All parameters','Все параметры'),()=>{
      typeState.query=''
      openLayout(marked[6].v.ref,null,marked[6].evidence)
    }))
    panel.append(strip)
  }
  function showSource(panel) {
    if(binary.name==='byte-map'&&selected.name==='main')ctx.byteMap?.(panel)
    const text=detail.pseudocode
    if(typeof text!=='string'||!text.trim()){
      panel.append(empty(uiText("No pseudocode",'Псевдокод отсутствует'),selected.external?uiText("This is an external function. Its body is in a different file.",'Это внешняя функция. Её тело находится в другом файле.'):uiText("Check the ASM tab for instructions or Graph for links.",'Посмотрите доступные инструкции во вкладке ASM или связи во вкладке Graph.')))
      return
    }
    codeTools(text,false,panel)
    if(!raw){
      attachHint(panel)
      showPointerMarks(panel)
    }
    const view=lesson&&compareSource?classroomSource(panel):panel
    if(raw){
      view.append(el('pre','raw',text))
      return
    }
    const code=div('code')
    view.append(code)
    const keywords=/^(if|else|for|while|do|switch|case|break|return|goto|default|true|false|NULL|continue)$/
    const types=/^(u?int(\d+_t)?|long|void|char|float|double|bool|const|struct|unsigned|signed|short|undefined\d*)$/
    const callees=new Map()
    for(const address of new Set(items(detail.calls).map(addressKey))) {
      const target=functionsByID.get(addressKey(address))
      if(!target)continue
      if(!callees.has(target.name))callees.set(target.name,[])
      callees.get(target.name).push(target)
    }
    const {byLine,spans,missing}=currentLinks()
    if(missing||detail.skipped_lines||detail.clipped||detail.listing_clipped||detail.token_details_clipped)
      code.before(div('link-warning',uiText('Partial mapping. Links are shown only for matching instructions.',
        'Неполная привязка. Ссылки показаны только для совпавших инструкций.')))
    // One tab stop for token inspection. Arrow keys step across the exact
    // tokens already rendered. Call and line links remain ordinary controls.
    let focusToken=null
    code.addEventListener('focusin',event=>{
      if(!event.target.matches('.rms-token'))return
      if(focusToken)focusToken.tabIndex=-1
      focusToken=event.target
      focusToken.tabIndex=0
    })
    code.addEventListener('keydown',event=>{
      if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||event.isComposing||
         !event.target.matches('.rms-token')||!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return
      const controls=Array.from(code.querySelectorAll('.rms-token'))
      const next=event.key==='Home'?0:event.key==='End'?controls.length-1:controls.indexOf(event.target)+(event.key==='ArrowRight'?1:-1)
      controls[next]?.focus()
      event.preventDefault()
    })
    let active
    const lines=text.split(/\r?\n/)
    const comments=text.includes('/*')?commentStarts(lines,spans):null
    listingRows(code,lines,(line,index)=>{
      const source=el('code','source')
      const parsed=sourceParts(line,spans.get(index+1),!!comments?.[index])
      for(const {text:value,end:stop,kind,token} of parsed.parts){
        if(!kind){source.append(value);continue}
        const style=kind==='word'?keywords.test(value)?'keyword':types.test(value)?'type':null:
          kind==='literal'?/^["']/.test(value)?'string':'number':kind
        const asFunction=(kind==='word'||kind==='function')&&/^\s*\(/.test(line.slice(stop,stop+30))
        const named=callees.get(value)
        const targets=token?.callee!=null?named?.filter(fn=>addressKey(fn.address)===addressKey(token.callee)):named
        if(asFunction&&value===selected.name&&alias(selected)&&!targets?.some(t=>t!==selected)){
          const name=span('alias',alias(selected))
          name.title=value
          source.append(name)
        }else if(asFunction&&targets?.length){
          const multiple=targets.length>1
          const link=button('link',multiple?value:functionName(targets[0]),()=>chooseEvidence(
            value,uiText('Several callees have this name. Match the address before opening.',
              'У нескольких вызываемых функций одинаковое имя. Сверьте адрес перед переходом.'),
            targets,t=>[t.address,functionName(t)],t=>navigate(t.address)))
          link.title=value+' · '+targets.map(t=>t.address).join(', ')
          if(multiple){link.dataset.multiple='true';link.setAttribute('aria-haspopup','dialog')}
          source.append(link)
        }else if(token&&(token.type_ref!=null||token.symbol_ref!=null||token.parent_ref!=null||token.memberAccess||token.scalar!=null||
            kind==='literal'&&/^[+-]?\d/.test(value))){
          const item=button('token',value,()=>inspectToken(token))
          item.dataset.kind=style
          item.setAttribute('aria-haspopup','dialog')
          item.setAttribute('aria-label',uiText('Inspect ','Проверить ')+value)
          item.title=uiText('Inspect · ← → between tokens','Проверить · ← → по фрагментам')
          if(focusToken)item.tabIndex=-1
          else focusToken=item
          source.append(item)
        }else if(style&&!['function','field','variable'].includes(style))source.append(span(style,value))
        else source.append(value)
      }
      const n=index+1,addresses=byLine.get(n)
      const marker=addresses?button('lineno',String(n),()=>{
        const instructions=addresses.length>1?new Map(items(detail.instructions).map(row=>[addressKey(row.address),row.text])):null
        chooseEvidence(uiText('Instructions for line ','Инструкции строки ')+n,
          uiText('Different tokens on this line map to different instructions. Choose an address.',
            'Фрагменты строки относятся к разным инструкциям. Выберите адрес.'),
          addresses,address=>[address,instructions.get(address)],address=>syncLocation(n,address,'ASM'))
      }):span('lineno',String(n))
      if(addresses){
        if(addresses.length>1){
          marker.dataset.multiple='true'
          marker.setAttribute('aria-haspopup','dialog')
        }
        marker.title=addresses.length===1?uiText("Go to instruction ",'Перейти к инструкции ')+addresses[0]:
          uiText('Choose an instruction','Выбрать инструкцию')+' · '+number(addresses.length)
        marker.setAttribute('aria-label',uiText("Line ",'Строка ')+n+' → ASM '+(addresses.length===1?addresses[0]:marker.title))
      }
      const row=div('line',marker,source)
      row.dataset.sourceLine=n
      if(n===sourceTarget){active=row;row.classList.add('rms-highlight')}
      return row
    },(sourceTarget||0)-1,positions.get('Source'))
    active?.scrollIntoView({block:'center',inline:'nearest'})
  }
  function chooseLine(address,lines){
    const source=lines.length>1?detail.pseudocode.split(/\r?\n/):null
    chooseEvidence(uiText('Pseudocode for ','Псевдокод для ')+address,
      uiText('This instruction is linked to several lines. Choose a line.',
        'Инструкции соответствует несколько строк. Выберите строку.'),
      lines,line=>[uiText('Line ','Строка ')+line,source[line-1]],line=>syncLocation(line,address,'Source'))
  }
  function listing(panel,tab){
    const asm=tab==='ASM'
    const entries=items(asm?detail.instructions:detail.operations)
    if(!entries.length) {
      panel.append(empty(uiText("No entries · ",'Нет записей ')+tab,uiText("No listing available for this function.",'Для этой функции листинг недоступен.')))
      return
    }
    const list=div('listing')
    if(asm)codeTools(entries.map(entry=>String(entry.text??entry.mnemonic??'')).join('\n'),true,panel)
    list.append(div('column-heading',span('address',uiText("Address",'Адрес')),span('mnemonic',asm?uiText("Instruction",'Инструкция'):uiText("Operation",'Операция')),span('operands',asm?uiText("Operands",'Операнды'):uiText("Representation",'Представление'))))
    panel.append(list)
    const target=entries.findIndex(row=>lineTarget&&addressKey(row.address)===lineTarget)
    let last=target
    if(!asm&&target>=0){
      while(last+1<entries.length&&addressKey(entries[last+1].address)===lineTarget)last++
    }
    const {byAddress}=currentLinks()
    const mapping=currentSourceMap()
    const model=currentFlow()
    let active
    listingRows(list,entries,(entry,index)=>{
      const op=plain(asm?entry.mnemonic:entry.opcode)
      const text=plain(entry.text)
      const operands=op&&text.split(/\s+/,1)[0]===op?text.slice(op.length).trim():text
      const pos=button('link',entry.address,()=>openAddress(entry.address))
      pos.classList.add('rms-address')
      pos.title=uiText("Show bytes at ",'Показать байты по адресу ')+entry.address
      const address=addressKey(entry.address)
      const lines=byAddress.get(address)
      const end=span('operands',operands)
      const owners=model.byAddress.get(address)
      if(owners?.length){
        const caption=owners.length===1?'B'+(owners[0]+1):'CFG × '+owners.length
        const jump=button('cfg-jump',caption,()=>chooseEvidence(
          uiText('Blocks for ','Блоки для ')+address,
          uiText('This instruction occurs in several blocks. Choose a block.',
            'Эта инструкция входит в несколько блоков. Выберите блок.'),
          owners,id=>['B'+(id+1),model.nodes[id].address+' – '+model.nodes[id].end],id=>{
            const node=model.nodes[id]
            graphState.node={key:node.key,address:node.address}
            graphState.mode='cfg'
            graphState.location=address
            graphState.reveal=true
            syncLocation(lines?.length===1?lines[0]:lines?.includes(sourceTarget)?sourceTarget:null,address,'Graph')
          }))
        if(owners.length>1)jump.setAttribute('aria-haspopup','dialog')
        jump.title=uiText('Open block in graph','Открыть блок в графе')+' · '+caption
        jump.setAttribute('aria-label',jump.title+' · '+address)
        end.append(jump)
      }
      if(lines) {
        const label=uiText('Line ','Строка ')
        const link=button('source-jump','↖ '+(lines.length===1?lines[0]:lines.length+uiText(' lines',' стр.')),
          ()=>chooseLine(address,lines))
        if(lines.length>1)link.setAttribute('aria-haspopup','dialog')
        link.title=lines.length===1?uiText("Go to line ",'Перейти к строке ')+lines[0]+uiText(" in pseudocode",' в псевдокоде'):
          uiText('Choose a pseudocode line','Выбрать строку псевдокода')+' · '+number(lines.length)
        link.setAttribute('aria-label',link.title)
        end.append(link)
      }
      if(asm&&entry.bytes)pos.title+=' · '+entry.bytes
      const match=mapping?.byAddress.get(address)
      if(match){
        const link=button('origin-jump','F'+match.file+' · '+match.line,()=>openSourceMap(match))
        link.title=sourceLabel(match)+' · ['+match.start+', '+match.end+')'
        link.setAttribute('aria-label',link.title)
        end.append(link)
      }
      const row=div('listing-row',pos,span('mnemonic',op),end)
      if(address)row.dataset.instruction=address
      if(index===target||!asm&&lineTarget&&address===lineTarget) {
        active??=row
        row.classList.add('rms-highlight')
      }
      return row
    },target,positions.get(tab),220,last)
    if(active)active.scrollIntoView({block:'center',inline:'nearest'})
    else if(lineTarget&&asm)panel.prepend(div('lookup-info',uiText("This line is outside the visible listing.",'Эта строка за пределами показанной части листинга.')))
  }

  function graph(panel){
    const calls=Array.from(new Set(items(detail.calls)))
    const imports=Array.from(new Set(items(detail.imports)))
    const model=currentFlow()
    const blocks=model.nodes
    const body=div('graph')
    const board=div('board')
    const toolbar=div('switch')
    const direct=button('button',uiText("Calls · ",'Вызовы · ')+calls.length,drawCalls)
    const flow=button('button','CFG · '+blocks.length,drawFlow)
    flow.title=uiText("Control flow graph",'Граф потока управления')
    flow.disabled=!blocks.length
    const incoming=button('button',uiText("Called by",'Кто вызывает'),drawCallers)
    toolbar.append(direct,incoming,flow)
    body.append(toolbar,board)
    panel.append(body)
    async function drawCallers(){
      graphState.mode='incoming'
      board.stopFlow?.()
      const signal=request('callers')
      pressed(incoming,true)
      pressed(direct,false)
      pressed(flow,false)
      board.replaceChildren(loading(uiText("Reading call graph…",'Читаем граф вызовов…')))
      try {
        const graph=callGraph||await ctx.api(base+'/callgraph',{signal})
        if(signal.aborted||!board.isConnected)return
        callGraph=graph
        const refs=new Set(items(graph.edges).filter(e=>addressKey(e.target)===currentKey()).map(e=>e.source))
        const links=div('links')
        board.replaceChildren(div('origin',span('name',functionName(selected)),span('address',selected.address)),links)
        rows(links,[...refs],address=>{
          const item=button('target',labelFor(address),()=>navigate(address),null,false)
          item.append(span('name',labelFor(address)),span('address',address))
          item.disabled=!functionsByID.has(addressKey(address))
          return div('link-row',icon('chevron'),item)
        },80)
        if(!refs.size)links.append(div('muted',uiText("No incoming calls found.",'Входящие вызовы не найдены.')))
      }catch(e){if(!signal.aborted)board.replaceChildren(empty(uiText("Graph unavailable",'Граф недоступен'),e.message,drawCallers))}
    }
    function drawCalls(){
      graphState.mode='calls'
      board.stopFlow?.()
      requests.get('callers')?.abort()
      pressed(incoming,false)
      pressed(direct,true)
      pressed(flow,false)
      board.replaceChildren()
      const info=div('origin',span('name',functionName(selected)),span('address',selected.address))
      const links=div('links')
      board.append(info,links)
      rows(links,[...calls,...imports],(entry,index)=>{
        const external=index>=calls.length
        const label=external?plain(entry):labelFor(entry)
        const item=button('target',label,()=>navigate(entry),null,false)
        item.append(span('name',label),span('address',external?uiText("Import",'Импорт'):entry))
        item.disabled=external||!functionsByID.has(addressKey(entry))
        return div('link-row',icon('chevron'),item)
      },80)
      if(!calls.length&&!imports.length)links.append(div('muted',uiText("No direct calls recorded.",'Прямые вызовы не записаны.')))
    }
    function drawFlow(){
      graphState.mode='cfg'
      requests.get('callers')?.abort()
      board.stopFlow?.()
      pressed(incoming,false)
      pressed(direct,false)
      pressed(flow,true)
      board.replaceChildren()
      board.stopFlow=showFlow(board,model,address=>{
        address=addressKey(address)
        const lines=currentLinks().byAddress.get(address)
        const line=lines?.length===1?lines[0]:lines?.includes(sourceTarget)?sourceTarget:null
        syncLocation(line,address,'ASM')
      },inspectionUI,graphState)
    }
    if(graphState.mode==='incoming')drawCallers()
    else if((graphState.mode==='cfg'||!graphState.mode&&!calls.length)&&blocks.length)drawFlow()
    else drawCalls()
  }

  // The file parser and the analysis index may use different image bases.
  // Convert addresses as integers for navigation only. File positions stay
  // untouched, including older projects that store them as hex strings.
  function recordAddress(value,relative=false) {
    const raw=addressKey(value)
    if(!raw||raw==='0x0')return null
    const old=addressKey(meta.original_imagebase||meta.imagebase)
    const current=addressKey(meta.imagebase)
    if(!old||!current)return raw
    const n=BigInt(raw),original=BigInt(old)
    const adjusted=BigInt(current)+(relative&&n<original?n:n-original)
    return adjusted<0n?null:addressKey(hex(adjusted))
  }
  function functionLink(address,caption) {
    const key=addressKey(address)
    if(!functionsByID.has(key))return plain(caption)||'—'
    const link=button('link',plain(caption),()=>navigate(key))
    link.title=uiText("Open function ",'Открыть функцию ')+functionName(functionsByID.get(key))+' · '+key
    return link
  }
  function entropyLabel(value) {
    return Number.isFinite(value)&&value>=0&&value<=8?value.toFixed(4):'—'
  }
  function integerCaption(data){
    return uiText('Integer operations','Целые числа')+' · '+number(data.rows.length)
  }
  function openIntegers(parameter){
    Object.assign(typeState,{active:false,access:false,integers:true,source:false,parameter})
    positions.delete('Info')
    switchTab('Info')
    root.querySelector('.rms-types-panel:not([hidden]) .rms-integer-filter')?.focus({preventScroll:true})
  }
  function mapCaption(data){
    return uiText('Source lines','Строки файла')+' · '+number(data.groups.length)
  }
  function sourceLabel(row){
    return uiText('File F','Файл F')+row.file+uiText(' · Line ',' · Строка ')+row.line
  }
  function openSourceMap(match){
    Object.assign(typeState,{active:false,access:false,integers:false,source:true,
      sourceMatch:match?.address,sourceQuery:''})
    positions.delete('Info')
    switchTab('Info')
    const active=root.querySelector('.rms-types-panel:not([hidden]) .rms-map-view')
    const target=active?.querySelector('.rms-highlight button')||active?.querySelector('input')
    target?.focus({preventScroll:true})
    target?.scrollIntoView({block:'nearest',inline:'nearest'})
  }
  function showSourceMap(panel,data){
    const body=div('types')
    body.classList.add('rms-map-view')
    const note=div('type-note',uiText(
      'Ghidra source map. File numbers apply only within this function. The end address is excluded. Optimized instructions can represent several expressions.',
      'Карта исходника Ghidra. Номера файлов действуют только в этой функции. Конечный адрес не входит в диапазон. После оптимизации одна инструкция может соответствовать нескольким выражениям.'))
    const count=span('count')
    const search=el('input','input')
    search.type='search'
    search.placeholder=uiText('Source line, file number (F1) or ASM address','Строка файла, номер файла (F1) или адрес ASM')
    search.setAttribute('aria-label',search.placeholder)
    search.value=typeState.sourceQuery||''
    const sections=div('origin-list')
    const reasons={
      no_line:uiText('No line number','Номер строки не указан'),
      overlap:uiText('Overlapping records','Записи пересекаются'),
      gap:uiText('No range at this address','Нет диапазона по адресу'),
      boundary:uiText('Instruction crosses a boundary','Инструкция пересекает границу'),
      unknown:uiText('No unique match','Однозначной привязки нет')
    }
    const groups=[...data.groups]
    if(data.unresolved.length)groups.push({id:'unknown',rows:data.unresolved})
    function show(){
      typeState.sourceQuery=search.value
      const q=search.value.trim().toLowerCase()
      const key=typeState.sourceMatch
      const visible=groups.filter(g=>!q||String(g.line??'').includes(q)||('f'+g.file).toLowerCase()===q||
        g.rows.some(r=>r.address.includes(q)))
      const at=key?visible.findIndex(g=>g.rows.some(r=>r.address===key)):-1
      if(at>0)visible.unshift(...visible.splice(at,1))
      count.textContent=visible.length+' / '+groups.length
      sections.replaceChildren()
      if(!visible.length)sections.append(span('muted',uiText('No matches','Совпадений нет')))
      rows(sections,visible,g=>{
        const label=g.id==='unknown'?uiText('No confirmed line','Нет подтверждённой строки'):sourceLabel(g)
        const summary=el('summary',null,span(null,label),span('muted','ASM · '+number(g.rows.length)))
        const group=el('details','origin-group',summary)
        group.dataset.group=g.id
        const current=key&&g.rows.find(row=>row.address===key)
        function expand(){
          if(group.childElementCount>1)return
          const items=div('origin-items')
          const order=current?[current,...g.rows.filter(r=>r!==current)]:g.rows
          rows(items,order,row=>{
            const caption=row.reason?reasons[row.reason]:'['+row.start+', '+row.end+')'
            const entry=div('origin-row',observationLinks({...row,operation:label,opcode:'ASM'}),
              el('code','muted',caption))
            entry.dataset.instruction=row.address
            if(row===current)entry.classList.add('rms-highlight')
            return entry
          },48)
          group.append(items)
        }
        group.ontoggle=()=>{if(group.open)expand()}
        if(current||q&&visible.length===1){group.open=true;expand()}
        return group
      },48)
    }
    search.oninput=()=>{typeState.sourceMatch=null;show()}
    body.append(el('h3',null,uiText('Source map','Карта исходника')+' · '+number(data.byAddress.size)+' / '+
      number(items(detail.instructions).length)+' ASM'),note)
    if(data.partial)body.append(div('link-warning',uiText('Only verified ranges are linked. Some instructions or mappings are missing.',
      'Показаны только подтверждённые связи. Часть инструкций или привязок отсутствует.')))
    body.append(div('type-nav',search,count),sections)
    panel.append(body)
    show()
  }
  function observationLinks(row){
    const {address}=row
    const lines=currentLinks().byAddress.get(address)
    const pos=button('link','ASM · '+address,()=>syncLocation(lines?.length===1?lines[0]:null,address,'ASM'))
    pos.title=row.operation+' · '+(row.opcode||(row.kind==='read'?'LOAD':'STORE'))
    const jump=lines?.length?button('link',lines.length===1?uiText('Line ','Строка ')+lines[0]:
      uiText('Lines','Строки')+' · '+number(lines.length),()=>chooseLine(address,lines)):null
    if(lines?.length>1)jump.setAttribute('aria-haspopup','dialog')
    return div('access-links',pos,jump)
  }
  function showOperationSite(row){
    const site=(sites??=operationSites(detail)).get(row.address)
    if(!site)return null
    const {address}=row,{asm,codes,partial}=site
    const opcode=row.opcode??(row.kind==='read'?'LOAD':'STORE')
    const matches=codes.filter(name=>name===opcode).length
    const info=div('instruction-site',el('code',null,asm))
    info.dataset.matches=matches?String(matches):partial?'unknown':'0'
    if(codes.length){
      const jump=button('link','P-code · '+number(codes.length),()=>{
        const lines=currentLinks().byAddress.get(address)
        syncLocation(lines?.length===1?lines[0]:null,address,'P-code')
      })
      jump.title=uiText('Instruction P-code','P-code инструкции')+' · '+address+' · '+codes.slice(0,16).join(', ')+
        (codes.length>16?'…':'')
      info.append(jump)
    }
    const message=partial?uiText('Partial listing','Неполный листинг'):
      matches?uiText('Same opcode','То же имя операции')+' × '+matches:
      codes.length?uiText('Different opcodes','Другие операции'):
        uiText('No instruction P-code','У инструкции нет P-code')
    info.append(span('muted',message))
    return info
  }
  function showIntegers(panel,data){
    const body=div('types')
    const note=div('type-note',uiText(
      'Signedness here describes an operation in High P-code. A cast or optimization can change it. The original declaration may differ.',
      'Знак относится к конкретной операции High P-code. После приведения типа или оптимизации он может отличаться от знака в исходном объявлении.'))
    const guide=el('details','operation-guide',el('summary',null,uiText('Reading the links','Как читать привязки')))
    guide.append(div(null,uiText(
      'ASM and P-code open the associated instruction. Only operation names are compared. Operands can differ, and one reconstructed operation can span several instructions.',
      'ASM и P-code открывают связанную инструкцию. Сравниваются только имена операций. Операнды могут отличаться, а одна восстановленная операция может охватывать несколько инструкций.')))
    guide.append(div(null,uiText(
      'A parameter is named only for the original input or a chain of copies and casts that preserve all bits. Other values are marked by width.',
      'Указаны только исходные параметры и их копии или приведения без изменения разрядности. Для остальных значений показана ширина.')))
    if(data.rows.some(row=>row.inputs.some(arg=>arg.definition)))guide.append(div(null,uiText(
      'An arrow points to the High P-code operation that produced this input.',
      'Стрелка указывает на операцию High P-code, давшую входное значение.')))
    if(data.rows.some(row=>row.inputs.some(arg=>arg.definition?.opcode==='MULTIEQUAL')))guide.append(div(null,uiText(
      'MULTIEQUAL joins control-flow paths. The path taken is unknown.',
      'MULTIEQUAL объединяет варианты из разных ветвей. Какая ветвь сработала, неизвестно.')))
    note.append(guide)
    if(data.partial)note.append(div('link-warning',uiText('This list is incomplete.','Список неполный.')))
    const labels={
      INT_LESS:uiText('Unsigned comparison <','Сравнение без знака <'),
      INT_LESSEQUAL:uiText('Unsigned comparison ≤','Сравнение без знака ≤'),
      INT_SLESS:uiText('Signed comparison <','Сравнение со знаком <'),
      INT_SLESSEQUAL:uiText('Signed comparison ≤','Сравнение со знаком ≤'),
      INT_DIV:uiText('Unsigned division','Деление без знака'),
      INT_SDIV:uiText('Signed division','Деление со знаком'),
      INT_REM:uiText('Unsigned remainder','Остаток без знака'),
      INT_SREM:uiText('Signed remainder','Остаток со знаком'),
      INT_RIGHT:uiText('Logical right shift','Логический сдвиг вправо'),
      INT_SRIGHT:uiText('Arithmetic right shift','Арифметический сдвиг вправо'),
      INT_ZEXT:uiText('Zero extension','Расширение нулями'),
      INT_SEXT:uiText('Sign extension','Знаковое расширение')
    }
    const bits=n=>number(n)+uiText(' bits',' бит')
    const label=arg=>'#'+(arg.parameter+1)+(arg.name?' '+arg.name:'')
    const params=new Map()
    for(const row of data.rows)for(const arg of row.inputs)
      if(arg.parameter!=null)params.set(arg.parameter,label(arg))
    const filter=el('select','integer-filter')
    filter.setAttribute('aria-label',uiText('Filter by input parameter','Отбор по входному параметру'))
    const choice=(value,caption)=>{
      const option=el('option',null,caption)
      option.value=value
      filter.append(option)
    }
    choice('',uiText('All operations','Все операции'))
    for(const [index,name] of [...params].sort(([a],[b])=>a-b))choice(String(index),name)
    if(params.has(typeState.parameter))filter.value=String(typeState.parameter)
    const count=span('muted',''),list=div('integer-list')
    count.setAttribute('role','status')
    body.append(el('h3',null,functionName(selected)+' · '+selected.address),note,
      div('type-nav',params.size?filter:null,count),list)
    panel.append(body)
    function show(row){
      const {operation,address,opcode,width,inputs}=row
      const result=opcode.includes('LESS')?uiText('Boolean','Логическое значение'):bits(width)
      const title=div('integer-head',el('strong',null,labels[opcode]),el('code',null,opcode),
        span('type-sign','→ '+result))
      const block=div('integer',title)
      block.dataset.operation=operation
      block.dataset.instruction=address
      if(address===lineTarget)block.classList.add('rms-highlight')
      inputs.forEach((arg,i)=>{
        const name=arg.parameter!=null?label(arg):arg.raw??uiText('Value','Значение')
        const input=div('integer-operand',span('muted',String(i+1)),el('code',null,name),span('type-sign',bits(arg.bits)))
        if(arg.path?.length)input.append(span('muted',[...arg.path].reverse().join(' → ')))
        if(arg.raw!=null){
          const isCount=opcode.endsWith('RIGHT')&&i===1
          const signed=!isCount&&opcode.startsWith('INT_S')
          const value=signed?arg.signed:arg.unsigned
          input.append(span('integer-value','= '+value))
        }
        block.append(input)
        if(arg.definition){
          const source=arg.definition
          const origin=button('link','← '+source.opcode+' · '+source.address,()=>{
            const lines=currentLinks().byAddress.get(source.address)
            syncLocation(lines?.length===1?lines[0]:null,source.address,'ASM')
          })
          origin.title=uiText('Input ','Вход ')+(i+1)+' · High P-code '+source.operation+' → ASM'
          origin.setAttribute('aria-label',origin.title+' · '+source.opcode)
          const caption=uiText('Input ','Вход ')+(i+1)
          const line=div('integer-definition',span('muted',caption),origin)
          line.dataset.producer=source.operation
          line.dataset.input=String(i)
          if(source.opcode==='MULTIEQUAL')line.append(span('muted',uiText('Merged paths','Слияние ветвей')))
          block.append(line)
        }
      })
      block.append(observationLinks(row))
      const site=showOperationSite(row)
      if(site)block.append(site)
      return block
    }
    function render(){
      const index=filter.value===''?null:Number(filter.value)
      typeState.parameter=index
      const values=index==null?data.rows:data.rows.filter(row=>row.inputs.some(arg=>arg.parameter===index))
      count.textContent=number(values.length)+' / '+number(data.rows.length)
      list.replaceChildren()
      rows(list,values,show,60)
    }
    filter.onchange=render
    render()
  }
  function accessCaption(data){
    return uiText('Accesses','Обращения')+' · '+number(data.rows.length+(data.unbound?.length||0))
  }
  function showAccesses(panel,data){
    const body=div('types')
    const notes=div('type-note',uiText(
      'Widths and byte offsets describe High P-code. Ghidra can combine several instructions into one operation. ASM opens the associated location. Field links require matching debug layouts.',
      'Размеры и смещения в байтах относятся к High P-code. Ghidra может объединить несколько инструкций в одну операцию. ASM открывает связанный адрес. Ссылки на поля требуют совпадения с отладочной разметкой.'))
    if(data.rows.some(row=>row.scale!=null))notes.append(div(null,uiText(
      'i marks a variable index. Its value may differ between instructions.',
      'i обозначает переменный индекс. У разных инструкций значения могут различаться.')))
    if(data.rows.some(row=>row.record?.relative))notes.append(div('relative-layout',uiText(
      'A relative index is calculated from the pointer and the record size. The length of the array is unknown.',
      'Относительный индекс рассчитан от указателя по размеру структуры. Длина массива неизвестна.')))
    if(data.unresolved)notes.append(div(null,uiText('Operations without a known parameter','Операции без привязки к параметру')+' · '+number(data.unresolved)))
    if(data.partial)notes.append(div('link-warning',uiText('Only verified operations are shown. The list is incomplete.',
      'Показаны только проверенные операции. Список неполный.')))
    body.append(el('h3',null,functionName(selected)+' · '+selected.address),notes)
    const list=div('access-list')
    const reasons={
      indirect:uiText('The pointer may have changed','Указатель мог измениться'),
      merge:uiText('Several paths supply the address','Адрес зависит от пути выполнения'),
      call:uiText('The address comes from a call','Адрес получен при вызове'),
      derived:uiText('The address comes from another read','Адрес получен из другого чтения'),
      unknown:uiText('No unique parameter or offset','Не определён параметр или смещение')
    }
    function accessItem(row){
      const {parameter,name,address,kind,offset,size,scale,record}=row
      const path=record?button('link',record.path,()=>openLayout(record.member.index,record.member)):null
      const place=row.reason?reasons[row.reason]:
        '#'+(parameter+1)+(name?' '+name:'')+' + '+hex(offset)+(scale!=null?' + i × '+scale:'')
      const mode=kind==='read'?uiText('Read','Чтение'):uiText('Write','Запись')
      const item=div('access',div('access-place',row.reason?span('muted',place):el('code',null,place),path),span('type-sign',mode+' · '+byteSize(size)+' · High P-code'),
        observationLinks(row))
      if(record?.relative){
        const {index,stride,offset:inside}=record.relative
        const formula=hex(offset)+' = '+index+' × '+stride+' + '+inside
        const caption=uiText('Relative index','Относительный индекс')
        const description=span('muted',caption+' · '+formula)
        item.firstElementChild.append(description)
        path.title=caption+' · '+formula
        path.setAttribute('aria-label',record.path+' · '+path.title)
      }
      const site=showOperationSite(row)
      if(site)item.append(site)
      item.dataset.instruction=address
      if(address===lineTarget)item.classList.add('rms-highlight')
      return item
    }
    rows(list,data.rows,accessItem,80)
    body.append(list)
    if(data.unbound){
      const unbound=el('details','access-unbound',el('summary',null,
        uiText('Unresolved addresses','Неустановленные адреса')+' · '+number(data.unbound.length)))
      unbound.open=!data.rows.length
      rows(unbound,data.unbound,accessItem,40)
      body.append(unbound)
    }
    panel.append(body)
  }
  function fileInfo(panel){
    const order=plain(meta.endianness).toLowerCase()
    const endian=order==='little'?'Little endian':order==='big'?'Big endian':plain(meta.endianness)
    const format=meta.format==='MACHO'?'Mach-O':plain(meta.format)
    const info=div('info',el('h3',null,uiText("File information",'Сведения о файле')))
    const parts=items(meta.sections)
    const jump=button('link',number(parts.length)+(meta.sections_truncated?'+':''),()=>switchTab('Sections'))
    jump.setAttribute('aria-label',uiText("Open section table",'Открыть таблицу секций'))
    jump.title=uiText("Open section table",'Открыть таблицу секций')
    const properties=div('file-details',
      field(uiText("Name",'Имя'),plain(binary.name)),field(uiText("Size",'Размер'),byteSize(binary.size)),
      field(uiText("Format",'Формат'),[format,plain(meta.architecture),meta.bits&&meta.bits+uiText(" bits",' бит')].filter(Boolean).join(' · ')),
      meta.object_type&&field(uiText("File type",'Тип файла'),plain(meta.object_type)),field(uiText("Byte order",'Порядок байтов'),endian),
      field(uiText("Base address",'Базовый адрес'),plain(meta.imagebase)),
      meta.original_imagebase&&meta.original_imagebase!==meta.imagebase&&field(uiText("File base",'База в файле'),plain(meta.original_imagebase)),
      field(uiText("Entry point",'Точка входа'),functionLink(meta.entrypoint,meta.entrypoint)),
      field(uiText("Functions",'Функции'),number(functions.length)),field(uiText("Sections",'Секции'),parts.length?jump:'0'),
      Number.isFinite(meta.entropy)&&field(uiText("File entropy",'Энтропия файла'),entropyLabel(meta.entropy)+uiText(" bits/byte",' бит/байт')),
      typeof meta.debug_symbols==='boolean'&&field(uiText("Debug information",'Сведения об отладке'),meta.debug_symbols?uiText("Yes",'Есть'):uiText("No",'Нет')),
      meta.source&&field(uiText("Metadata source",'Источник метаданных'),plain(meta.source)),field('SHA-256',plain(binary.sha256)))
    info.append(properties)
    if(detail){
      if(detail.signature)info.append(field(uiText('Ghidra database','База Ghidra'),plain(detail.signature)))
      const header=declarationLine(detail)
      if(header){
        const link=button('link',header.text,()=>syncLocation(header.line,null,'Source'))
        link.dataset.declaration=header.line
        link.title=uiText('Open line ','Открыть строку ')+header.line
        info.append(field(uiText('Decompiler','Декомпилятор'),link))
      }
      if(detail.signature)info.append(field(uiText('Calling convention','Соглашение о вызовах'),plain(detail.calling_convention)),
        field(uiText('Processor language','Язык процессора'),plain(detail.language)))
      const params=items(detail.parameters)
      const references=items(detail.legacy_xrefs||detail.xrefs)
      const blocks=items(detail.cfg?.nodes)
      const counts=parameterCounts()
      const panel=div('function-details')
      if(counts&&counts.database!==counts.high){
        const mismatch=field(uiText('Parameter counts differ','Число параметров различается'),
          div('signature-difference',el('strong',null,uiText('Database ','В базе ')+number(counts.database)+
            ' · High P-code '+number(counts.high)),
          span('muted',uiText('The decompiler can infer arguments. Check their types and uses before relying on the signature.',
            'Декомпилятор может предполагать наличие аргументов. Сверьте их типы и использование.'))))
        mismatch.dataset.parameters=counts.database+'/'+counts.high
        mismatch.tabIndex=-1
        panel.append(mismatch)
      }else panel.append(field(uiText('Parameters · High P-code','Параметры · High P-code'),
        counts?number(counts.high):detail.high_available===false||!Array.isArray(detail.parameters)?'—':number(params.length)))
      const subject=detail
      const profile=el('details','records',el('summary',null,uiText("Function summary · High P-code",'Сводка функции · High P-code')))
      profile.dataset.group='profile'
      const content=div('function-details')
      profile.append(content)
      panel.append(profile)
      profile.ontoggle=async()=>{
        if(!profile.open||profile.dataset.state)return
        profile.dataset.state='loading'
        content.replaceChildren(loading(uiText("Preparing summary…",'Собираем сводку…')))
        try {
          const result=await ctx.api(base+'/functions/'+encodeURIComponent(subject.address)+'/intelligence')
          if(!content.isConnected||subject!==detail)return
          const stats=result.summary
          content.replaceChildren(field(uiText("Instructions",'Инструкции'),number(stats.instructions)),field(uiText("Blocks",'Блоки'),number(stats.blocks)),
            field(uiText("High P-code operations",'Операции High P-code'),number(stats.operations)),field(uiText("Local variables",'Локальные переменные'),number(stats.locals)))
          if(result.clipped)content.append(div('muted',uiText("Showing part of a large function.",'Показана часть большой функции.')))
          content.append(el('strong',null,uiText("Operation types",'Виды операций')))
          rows(content,items(result.counts),entry=>field(plain(entry.opcode),number(entry.count)),20)
          if(stats.locals){
            content.append(el('strong',null,uiText("Local variables",'Локальные переменные')))
            rows(content,items(result.locals),v=>field(plain(v.name),plain(v.type)+' · '+byteSize(v.size)),30)
          }
          content.append(div('muted',uiText("Source · ",'Источник · ')+plain(result.source)+uiText(" · Summary of the function structure.",' · Сводка по структуре функции.')))
          profile.dataset.state='ready'
          if(profile.open && content.isConnected)content.firstElementChild?.scrollIntoView({block:'nearest',inline:'nearest'})
        }catch(err){
          content.replaceChildren(div('muted',plain(err.message)))
          delete profile.dataset.state
        }
      }
      for(const p of params){
        panel.append(field(plain(p.name)||'№ '+(p.index+1),plain(p.type)+' · '+byteSize(p.size)))
      }
      if(blocks.length){
        const list=el('details','records',el('summary',null,uiText("Function blocks · ",'Блоки функции · ')+number(blocks.length)))
        list.dataset.group='blocks'
        rows(list,blocks,b=>{
          const follow=items(detail.cfg.edges).filter(edge=>edge.source===b.id).map(edge=>edge.label+' → '+edge.target)
          return field(plain(b.label),b.address+' — '+b.end+' · '+number(items(b.instructions).length)+uiText(" instr.",' инстр.')+
            (follow.length?' · '+follow.join(', '):''))
        },50)
        panel.append(list)
      }
      for(const [direction,title] of [['incoming',uiText("Incoming references",'Входящие ссылки')],['outgoing',uiText("Outgoing references",'Исходящие ссылки')]]){
        const refs=references.filter(r=>r.direction===direction)
        if(!refs.length)continue
        const list=el('details','records',el('summary',null,title+' · '+number(refs.length)))
        list.dataset.group=direction
        rows(list,refs,r=>{
          const dest=direction==='incoming'?r.function_address:r.to
          return field(r.from+' → '+r.to,functionLink(dest,[plain(r.name),plain(r.type)].filter(Boolean).join(' · ')))
        },60)
        panel.append(list)
      }
      info.append(panel)
    }
    for(const [key,title] of [['symbols',uiText("Symbols",'Символы')],['functions',uiText("LIEF functions",'Функции LIEF')],['imports',uiText("Import",'Импорт')],['exports',uiText("Export",'Экспорт')]]){
      const records=items(meta[key])
      if(!records.length)continue
      const group=el('details','records',el('summary',null,title+' · '+number(records.length)+(meta[key+'_truncated']?'+':'')))
      group.dataset.group=key
      group.ontoggle=()=>{
        if(!group.open||group.childElementCount>1)return
        const filter=el('input','input')
        filter.type='search'
        filter.placeholder=uiText("Name, address or type",'Имя, адрес или тип')
        filter.setAttribute('aria-label',uiText("Filter · ",'Фильтр · ')+title)
        const counter=span('count','')
        const list=div('record-list')
        const render=()=>{
          const q=filter.value.trim().toLowerCase()
          const matches=q?records.filter(item=>[item.name,item.address,item.value,item.type,item.binding]
            .some(value=>plain(value).toLowerCase().includes(q))):records
          counter.textContent=number(matches.length)+' / '+number(records.length)
          list.replaceChildren()
          if(!matches.length)list.append(div('muted',uiText("No matches",'Совпадений нет')))
          rows(list,matches,item=>{
            const adjusted=recordAddress(item.address,key==='functions'&&['PE','Mach-O'].includes(format))
            const label=plain(item.name)||uiText("Unnamed",'Без имени')
            const facts=[plain(item.type),plain(item.binding),Number.isSafeInteger(item.size)&&byteSize(item.size)]
            const original=plain(item.address||item.value)
            if(adjusted && addressKey(original)!==adjusted)facts.push(uiText("In file · ",'В файле ')+original)
            return div('record',span('address',functionLink(adjusted,adjusted||original)),
              div('record-name',span('value',label),span('muted',facts.filter(Boolean).join(' · '))))
          },100)
        }
        filter.oninput=render
        group.append(div('record-tools',filter,counter),list)
        render()
      }
      info.append(group)
    }
    if(detail){
      const types=div('types-panel')
      const accesses=div('types-panel')
      const data=currentAccesses()
      const numbers=div('types-panel')
      const uses=currentIntegers()
      const origins=div('types-panel')
      const mapping=currentSourceMap()
      const fileButton=button('button',uiText('File','Файл'),()=>toggle('file'))
      const typesButton=button('button',uiText('Types','Типы'),()=>toggle('types'))
      const accessButton=data&&(data.rows.length||data.partial||data.unresolved)?
        button('button',accessCaption(data),()=>toggle('access')):null
      const integerButton=uses&&(uses.rows.length||uses.partial)?
        button('button',integerCaption(uses),()=>toggle('integers')):null
      const originButton=mapping?button('button',mapCaption(mapping),()=>toggle('source')):null
      const current=detail
      function toggle(mode){
        pressed(fileButton,mode==='file')
        pressed(typesButton,mode==='types')
        if(accessButton)pressed(accessButton,mode==='access')
        if(integerButton)pressed(integerButton,mode==='integers')
        if(originButton)pressed(originButton,mode==='source')
        info.hidden=mode!=='file'
        types.hidden=mode!=='types'
        accesses.hidden=mode!=='access'
        numbers.hidden=mode!=='integers'
        origins.hidden=mode!=='source'
        typeState.source=!origins.hidden
        typeState.integers=!numbers.hidden
        typeState.active=!types.hidden
        typeState.access=!accesses.hidden
        if(!types.hidden&&!types.childElementCount){
          attachHint(types,true)
          showTypes(types,current,inspectionUI,typeState)
        }
        if(!accesses.hidden&&!accesses.childElementCount)showAccesses(accesses,data)
        if(!numbers.hidden&&!numbers.childElementCount)showIntegers(numbers,uses)
        if(!origins.hidden&&!origins.childElementCount)showSourceMap(origins,mapping)
      }
      toggle(typeState.source&&originButton?'source':typeState.integers&&integerButton?'integers':
        typeState.access&&accessButton?'access':typeState.active?'types':'file')
      panel.append(div('type-switch',fileButton,typesButton,accessButton,integerButton,originButton),types,accesses,numbers,origins)
    }
    panel.append(info)
  }
  let textData=null,textFilter='',textEncoding=''
  async function fileText(panel){
    const signal=request('strings')
    panel.append(loading(uiText("Reading file text…",'Читаем текст файла…')))
    try{
      const data=textData||await ctx.api(base+'/strings',{signal})
      if(signal.aborted||closed)return
      textData=data
      const filter=el('input','input')
      filter.type='search'
      filter.placeholder=uiText("String fragment or address",'Фрагмент строки или адрес')
      filter.setAttribute('aria-label',uiText("Filter strings",'Фильтр строк'))
      filter.value=textFilter
      const encoding=el('select','input')
      encoding.setAttribute('aria-label',uiText("String encoding",'Кодировка строк'))
      for(const value of ['','ASCII','UTF-16LE']){
        const option=el('option',null,value||uiText("All encodings",'Все кодировки'))
        option.value=value
        encoding.append(option)
      }
      encoding.value=textEncoding
      const count=span('count','')
      const listing=div('string-list')
      const jump=(at,length)=>{
        if(!Number.isSafeInteger(at)||at<0)return
        offset=at
        byteFocus={offset,length}
        switchTab('Bytes')
      }
      const graph=div('distribution')
      for(const part of items(data.entropy_map)){
        const key=part.offset+' · '+Number(part.entropy).toFixed(4)+uiText(" bits/byte",' бит/байт')
        const bar=button('bucket',key,()=>jump(Number(part.offset),part.size),null,false)
        bar.style.setProperty('--height',Math.max(4,part.entropy*12.5)+'%')
        graph.append(bar)
      }
      const stats=el('details','text-stats',el('summary',null,uiText("File entropy · ",'Энтропия файла · ')+
        Number(data.entropy).toFixed(4)+uiText(" bits/byte",' бит/байт')),graph)
      const show=()=>{
        textFilter=filter.value
        textEncoding=encoding.value
        const q=textFilter.trim().toLowerCase()
        const matches=items(data.strings).filter(item=>(!textEncoding||item.encoding===textEncoding)&&
          (!q||item.value.toLowerCase().includes(q)||item.offset.includes(q)||item.address?.includes(q)))
        count.textContent=number(matches.length)+' / '+number(data.strings.length)+(data.strings_truncated?'+':'')
        listing.replaceChildren()
        if(!matches.length)listing.append(empty(uiText("No strings found",'Строки не найдены'),uiText("Strings contain at least four printable characters.",'Показаны последовательности от четырёх печатных символов.')))
        rows(listing,matches,item=>{
          const length=item.value.length*(item.encoding==='ASCII'?1:2)
          const at=button('link',item.offset,()=>jump(Number(item.offset),length))
          at.title=uiText("Open bytes at offset ",'Открыть байты со смещения ')+item.offset
          return div('string',at,span('muted',item.address||'—'),span('muted',item.encoding),span('literal',item.value))
        },100)
      }
      filter.oninput=encoding.onchange=show
      panel.replaceChildren(div('string-tools',filter,encoding,count),stats,listing)
      show()
    }catch(error){
      if(!signal.aborted)panel.replaceChildren(empty(uiText("Could not read strings",'Не удалось прочитать строки'),error.message,()=>paint(panel,'Strings')))
    }
  }
  let sectionFilter='',sectionOrder='file'
  function sections(panel){
    const data=items(meta.sections)
    if(!data.length){
      panel.append(empty(uiText("No sections",'Нет секций'),uiText("No section table in the file description.",'В описании файла отсутствует таблица секций.')))
      return
    }
    const filter=el('input','input')
    filter.classList.add('rms-section-filter')
    filter.type='search'
    filter.value=sectionFilter
    filter.placeholder=uiText("Name, address, type or flag",'Имя, адрес, тип или флаг')
    filter.setAttribute('aria-label',uiText("Filter sections",'Фильтр секций'))
    const sort=el('select','input')
    sort.setAttribute('aria-label',uiText("Section order",'Порядок секций'))
    for(const [value,label] of [['file',uiText("File order",'В файле')],['name',uiText("By name",'По имени')],['size',uiText("By size",'По размеру')],['entropy',uiText("By entropy",'По энтропии')]]){
      sort.add(new Option(label,value))
    }
    sort.value=sectionOrder
    const count=span('count','')
    const table=el('table','sections')
    const header=el('tr',null)
    for(const label of [uiText("Section",'Секция'),uiText("Offset",'Смещение'),uiText("Data",'Данные'),uiText("Address / RVA",'Адрес / RVA'),uiText("In memory",'В памяти'),uiText("Bits/byte",'Бит/байт'),uiText("Flags",'Флаги')]){
      header.append(el('th',null,label))
    }
    const body=el('tbody',null)
    table.append(el('thead',null,header),body)
    const state=div('section-notes')
    panel.append(div('section-tools',filter,sort,count),state,div('section-table',table))

    // A single address index avoids scanning all functions for every row.
    const index=functions.filter(fn=>!fn.external&&addressKey(fn.address))
      .map(fn=>({address:BigInt(fn.address),fn})).sort((a,b)=>a.address<b.address?-1:a.address>b.address?1:0)
    const lowerBound=target=>{
      let lo=0,hi=index.length
      while(lo<hi){
        const mid=(lo+hi)>>1
        if(index[mid].address<target)lo=mid+1
        else hi=mid
      }
      return lo
    }
    function flags(part){
      if(items(part.flag_names).length)return part.flag_names.map(plain)
      return plain(part.flags).replace(/[\[\]]/g,'').split(',').map(item=>item.trim().split('.').at(-1)).filter(Boolean)
    }
    function renderRow(part){
      const at=Number(part.offset)
      const valid=(Number.isSafeInteger(part.offset)||addressKey(part.offset))&&Number.isSafeInteger(at)&&at>=0
      const size=part.virtual_size??part.size
      const sectionName=plain(part.name)||uiText("Unnamed",'Без имени')
      const name=el('td',null,span('section-name',sectionName))
      const description=[plain(part.segment),plain(part.type)].filter(Boolean)
      if(description.length)name.append(span('section-type',description.join(' · ')))
      if(part.mapped!==false&&addressKey(part.address)&&Number.isSafeInteger(size)&&size>0){
        const va=BigInt(part.address),start=lowerBound(va),end=lowerBound(va+BigInt(size))
        if(end>start){
          const group=el('details','section-functions',el('summary',null,uiText("Functions · ",'Функции · ')+number(end-start)))
          group.ontoggle=()=>{
            if(!group.open||group.childElementCount>1)return
            const list=div('section-index')
            rows(list,index.slice(start,end),({fn})=>button('link',functionName(fn)+' · '+fn.address,()=>navigate(fn.address)),60)
            group.append(list)
          }
          name.append(group)
        }
      }
      const location=el('td',null)
      if(valid&&part.file_size>0&&at<binary.size){
        const jump=button('link',hex(at),()=>{offset=at;byteFocus=null;switchTab('Bytes')})
        jump.classList.add('rms-section-offset')
        jump.title=uiText("Open section bytes · ",'Открыть байты секции ')+sectionName
        location.append(jump)
      }else location.append(valid?hex(at):'—')
      const stored=el('td',null,byteSize(part.file_size))
      if(Number.isSafeInteger(part.raw_size)&&part.raw_size!==part.file_size)stored.append(span('section-type',byteSize(part.raw_size)+uiText(" on disk",' на диске')))
      const address=el('td',null,part.mapped===false?'—':plain(part.address)||'—')
      if(part.mapped!==false&&part.rva)address.append(span('section-type',plain(part.rva)))
      const stat=el('td','section-stat',entropyLabel(part.entropy))
      if(stat.textContent!=='—'){
        const track=span('section-track','')
        track.style.setProperty('--fraction',(part.entropy*12.5)+'%')
        stat.append(track)
      }
      const properties=el('td','section-flags')
      for(const flag of flags(part))properties.append(span('section-flag',flag))
      if(!properties.childNodes.length)properties.append('—')
      return el('tr',null,name,location,stored,address,el('td',null,part.mapped===false?'—':byteSize(size)),stat,properties)
    }
    function show(){
      sectionOrder=sort.value
      sectionFilter=filter.value
      const query=sectionFilter.trim().toLowerCase()
      const matches=data.filter(item=>!query||[item.name,item.type,item.segment,item.address,item.rva,
        Number.isSafeInteger(item.offset)?hex(item.offset):item.offset,...flags(item)].some(v=>plain(v).toLowerCase().includes(query)))
      if(sectionOrder==='name')matches.sort((a,b)=>plain(a.name).localeCompare(plain(b.name)))
      if(sectionOrder==='size')matches.sort((a,b)=>b.file_size-a.file_size)
      if(sectionOrder==='entropy')matches.sort((a,b)=>(b.entropy??-1)-(a.entropy??-1))
      count.textContent=number(matches.length)+' / '+number(data.length)+(meta.sections_truncated?'+':'')
      state.textContent=matches.length?uiText("Section sizes exclude alignment padding. Select an offset to open the bytes.",'Данные секции указаны без выравнивания. Нажмите на смещение, чтобы открыть байты.'):uiText("No sections match this filter.",'По этому фильтру секций нет.')
      table.hidden=!matches.length
      body.replaceChildren()
      let cursor=0
      const append=()=>{
        const end=Math.min(cursor+100,matches.length)
        for(;cursor<end;cursor++)body.append(renderRow(matches[cursor]))
        if(cursor<matches.length){
          const cell=el('td',null),last=el('tr',null,cell)
          cell.colSpan=7
          cell.append(button('more',uiText("More sections",'Ещё секции'),()=>{last.remove();append()}))
          body.append(last)
        }
      }
      append()
    }
    filter.oninput=sort.onchange=show
    show()
  }
  function byteGrid(bytes,start) {
    const grid=div('hex')
    const cells=[]
    const selection=span('muted','')
    const transfer=button('button',uiText("Send to pipeline",'В Byte pipeline'),()=>{
      const [first,last]=range()
      if(first>=0)ctx.pipeline?.(bytes.slice(first,last+1).join(''),{
        kind:'bytes',binary_sha256:binary.sha256,binary_name:binary.name,
        binary_id:binary.id,offset:start+first,length:last-first+1
      })
    })
    const reset=button('tool',uiText("Clear selection",'Снять выделение'),()=>choose(-1),'close',false)
    const all=button('tool',uiText("Select page",'Выбрать страницу'),()=>{anchor=0;choose(bytes.length-1,true)})
    const controls=div('selection',selection,reset,all,transfer)
    selection.setAttribute('role','status')
    let anchor=-1,focus=-1,dragPointer=null
    grid.onpointerleave=grid.onpointercancel=grid.onpointerup=()=>{dragPointer=null}
    const range=()=>[Math.min(anchor,focus),Math.max(anchor,focus)]
    function choose(index,extend=false) {
      if(anchor===-1||!extend)anchor=index
      focus=index
      const [first,last]=range()
      for(let i=0;i<cells.length;i++) {
        pressed(cells[i],first<=i&&i<=last)
        cells[i].tabIndex=i===Math.max(focus,0)?0:-1
      }
      reset.disabled=transfer.disabled=first<0
      selection.textContent=first<0?uiText("Select bytes with the mouse or Shift + arrows",'Выделите байты мышью или Shift + стрелками'):
        hex(start+first)+(first===last?'':' – '+hex(start+last))+' · '+byteSize(last-first+1)
    }
    function cell(value,index) {
      if(!ctx.pipeline)return span('hex-byte',value)
      const target=button('hex-byte',value,event=>{
        if(event.detail===0)choose(index,event.shiftKey)
      })
      target.title=hex(start+index)+' · '+value
      target.setAttribute('aria-label',target.title)
      target.onpointerdown=event=>{
        if(event.button!==0)return
        dragPointer=event.pointerId
        choose(index,event.shiftKey)
      }
      target.onpointerenter=event=>{
        if(event.buttons===1&&event.pointerId===dragPointer)choose(index,true)
      }
      target.onkeydown=event=>{
        const step={ArrowUp:-16,ArrowDown:16,ArrowLeft:-1,ArrowRight:1}[event.key]
        if(step&&!event.altKey&&!event.metaKey){
          event.preventDefault()
          event.stopPropagation()
          if(anchor===-1)anchor=index
          choose(Math.min(bytes.length-1,Math.max(0,index+step)),event.shiftKey)
          cells[focus].focus()
        }else if(event.key==='Escape'){
          choose(-1)
        }else if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='a'){
          event.preventDefault()
          all.click()
        }
      }
      cells.push(target)
      return target
    }
    const headings=Array.from({length:16},(_,i)=>span('hex-byte',i.toString(16).padStart(2,'0')))
    grid.append(div('hex-row',span('address',uiText("Offset",'Смещение')),...headings,span('ascii','ASCII')))
    for(let i=0;i<bytes.length;i+=16) {
      const chunk=bytes.slice(i,i+16)
      const chars=chunk.map(h=>Number.parseInt(h,16)).map(n=>n>=32&&n<=126?String.fromCharCode(n):'·').join('')
      grid.append(div('hex-row',span('address',(start+i).toString(16).padStart(8,'0')),
        ...chunk.map((value,j)=>cell(value,i+j)),span('ascii',chars)))
    }
    if(!ctx.pipeline)return [grid]
    const ref=byteFocus?.offset===start?{...byteFocus,kind:'bytes',binary_sha256:binary.sha256}:ctx.origin
    byteFocus=null
    if(ref?.kind==='bytes'&&ref.binary_sha256===binary.sha256&&ref.offset===start&&
       Number.isSafeInteger(ref.length)&&ref.length>0){
      anchor=0
      choose(Math.min(bytes.length,ref.length)-1,true)
    }else choose(-1)
    return [controls,grid]
  }
  async function readBytes(panel) {
    const signal=request('bytes')
    const start=offset
    const size=Number.isSafeInteger(total)?Math.min(pageSize,total-start):pageSize
    if(size<=0){
      panel.replaceChildren(empty(uiText("Offset outside the file",'Смещение за пределами файла'),uiText("Open the first page.",'Откройте первую страницу.'),()=>jump(0)))
      return
    }
    function jump(next,length) {
      if(signal.aborted||closed)return
      offset=next
      if(Number.isSafeInteger(length)&&length>0)byteFocus={offset:next,length}
      paint(panel,'Bytes')
    }
    panel.replaceChildren(loading(uiText("Reading bytes…",'Читаем байты…')))
    try {
      const data=await ctx.api(base+'/bytes?offset='+start+'&size='+size,{signal})
      if(signal.aborted)return
      const text=String(data.hex||'').replace(/\s/g,'')
      if(!Number.isSafeInteger(data.total)||data.offset!==start||!/^([0-9a-f]{2})+$/i.test(text)||text.length>2*size){
        throw new Error('Invalid page')
      }
      total=data.total
      const bytes=text.match(/../g)
      const end=start+bytes.length
      const back=button('tool',uiText("Previous bytes",'Предыдущие байты'),()=>jump(Math.max(0,start-pageSize)),'previous',false)
      const next=button('tool',uiText("Next bytes",'Следующие байты'),()=>jump(end),'next',false)
      back.disabled=start===0
      next.disabled=end>=total
      const position=el('input','input')
      position.value=hex(start)
      position.maxLength=18
      position.spellcheck=false
      position.autocomplete='off'
      position.setAttribute('aria-label',uiText("File offset",'Смещение в файле'))
      const go=button('button',uiText("Go",'Перейти'))
      go.type='submit'
      const unit=el('select','input')
      unit.setAttribute('aria-label',uiText("Coordinate system",'Система координат'))
      unit.append(new Option(uiText("Offset",'Смещение'),'offset'),new Option(uiText("Address",'Адрес'),'address'))
      unit.onchange=()=>{
        const va=unit.value==='address'
        position.setAttribute('aria-label',va?uiText("Program address",'Адрес в программе'):uiText("File offset",'Смещение в файле'))
        position.value=va?(currentKey()||''):hex(start)
        position.select()
      }
      const controls=el('form','byte-controls',back,next,unit,position,go,span('muted',number(start)+'–'+number(end-1)+uiText(" of ",' из ')+byteSize(total)))
      controls.onsubmit=event=>{
        event.preventDefault()
        const text=position.value.trim()
        if(unit.value==='address'){openAddress(text);return}
        const n=Number(text)
        if(!/^(0x[a-f\d]+|\d+)$/i.test(text)||!Number.isSafeInteger(n)||n>=total) {
          notify(uiText("Enter an offset from 0 to ",'Укажите смещение от 0 до ')+hex(total-1)+uiText(" in decimal or hexadecimal.",' в десятичной или шестнадцатеричной записи.'))
          return
        }
        jump(n)
      }
      const reveal=byteFocus?.offset===start
      panel.replaceChildren(controls,...byteGrid(bytes,start))
      if(ctx.mountFindBytes){
        const find=div('find-bytes')
        controls.after(find)
        ctx.mountFindBytes(find,ctx.api,base,jump,notify)
      }
      if(reveal&&(document.activeElement===document.body||panel.contains(document.activeElement)))
        panel.querySelector('.rms-hex-byte[aria-pressed=true]')?.focus()
    }catch{
      if(!signal.aborted)panel.replaceChildren(empty(uiText("Could not read bytes",'Не удалось прочитать байты'),uiText("Check that the original file is available.",'Проверьте доступность исходного файла.'),()=>paint(panel,'Bytes')))
    }
  }

  const workspaceView=mountWorkspaceView(workspace,rail,ctx,applyDock,dockButton)
  hints?.index()
  initialize()
  return {navigate,destroy(){
    closed=true
    hints?.close()
    release()
    pinDivider.close()
    workspaceView.close()
    for(const controller of requests.values())controller.abort()
    requests.clear()
    root.remove()
  }}
}

