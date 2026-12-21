// SPDX-License-Identifier: MIT
// The graph is a view of the existing per-function detail. No analysis requests.
const list=value=>Array.isArray(value)?value:[]
const clean=value=>String(value??'').slice(0,384).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ')
const hex=s=>typeof s==='string'&&/^0x[\da-f]{1,16}$/i.test(s)?'0x'+BigInt(s).toString(16):null
const W=204,H=74,STEP=W+56,ROW=H+63,MARGIN=36
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x))

// Rank using the longest forward path. Mark cycle edges during a non-recursive
// DFS so a large loop or switch never grows the JavaScript stack.
function arrange(nodes) {
  const order=[]
  for(const root of nodes) {
    if(root.state)continue
    const stack=[{node:root,next:0}]
    root.state=1
    while(stack.length) {
      const frame=stack.at(-1)
      const edge=frame.node.out[frame.next++]
      if(!edge){
        frame.node.state=2
        order.push(frame.node)
        stack.pop()
      }else{
        const child=nodes[edge.to]
        if(child.state===1)edge.loop=true
        else if(!child.state){
          child.state=1
          stack.push({node:child,next:0})
        }
      }
    }
  }
  for(const node of order.reverse())for(const edge of node.out){
    const child=nodes[edge.to]
    if(!edge.loop)child.rank=Math.max(child.rank,node.rank+1)
  }
  const layers=[]
  for(const node of nodes)(layers[node.rank]??=[]).push(node)
  const columns=Math.max(1,...layers.map(layer=>layer.length))
  const width=2*MARGIN+(columns-1)*STEP+W
  for(const layer of layers)layer.forEach((n,i)=>{
    n.x=(width-W-(layer.length-1)*STEP)/2+i*STEP
    n.y=MARGIN+n.rank*ROW
    delete n.state
  })
  return {width,height:2*MARGIN+Math.max(0,layers.length-1)*ROW+H}
}

export function buildFlow(detail) {
  const high=list(detail?.cfg?.nodes).length>0
  const source=high?detail.cfg.nodes:list(detail?.blocks)
  const nodes=[],edges=[],index=new Map()
  let partial=!!detail?.listing_clipped||source.length>1024
  for(const row of source.slice(0,1024)){
    const address=hex(row?.address)
    const key=high?String(row?.id??''):address
    if(!address||!key||index.has(key)){partial=true;continue}
    const id=nodes.length
    index.set(key,id)
    nodes.push({id,address,end:hex(row.end)||address,rank:0,in:[],out:[],body:[],row})
  }
  const listing=list(detail?.instructions)
  if(high){
    for(const node of nodes)node.body=list(node.row.instructions)
  }else{
    // Low-level blocks have address ranges instead of attached instructions.
    const sorted=[...nodes].sort((a,b)=>BigInt(a.address)<BigInt(b.address)?-1:1)
    for(const ins of listing){
      const key=hex(ins?.address)
      if(!key)continue
      let lower=0,upper=sorted.length
      while(lower<upper){
        const at=(lower+upper)>>1
        if(BigInt(sorted[at].address)<=BigInt(key))lower=at+1
        else upper=at
      }
      const owner=sorted[lower-1]
      if(owner&&BigInt(key)<=BigInt(owner.end))owner.body.push(ins)
    }
  }
  function link(from,to,label){
    if(from===undefined||to===undefined){partial=true;return}
    const edge={from,to,label,loop:false}
    nodes[from].out.push(edge)
    nodes[to].in.push(edge)
    edges.push(edge)
  }
  if(high){
    const links=list(detail.cfg.edges)
    for(const edge of links.slice(0,4096)){
      const label=['true','false'].includes(edge?.label)?edge.label:'flow'
      link(index.get(String(edge?.source)),index.get(String(edge?.target)),label)
    }
    if(links.length>4096)partial=true
  }else{
    let count=0
    outer:for(const node of nodes)for(const address of list(node.row.successors)){
      if(++count>4096){partial=true;break outer}
      link(node.id,index.get(hex(address)),'flow')
    }
  }
  const entry=nodes.find(n=>n.address===hex(detail?.address))?.id??0
  const size=arrange(nodes)
  for(const node of nodes)delete node.row
  return {nodes,edges,high,entry,partial,...size}
}

export function edgePath(a,b,edge) {
  const branch=edge.label==='true'?-28:edge.label==='false'?28:0
  const x=a.x+W/2+branch,y=a.y+H
  const tx=b.x+W/2,ty=b.y-5
  if(edge.loop||b.rank>a.rank+1){
    // Route non-adjacent edges outside the rows to avoid covering a node.
    const rail=MARGIN-10-(edge.from%5)*5
    return 'M'+x+' '+y+' v15 H'+rail+' V'+(ty-12)+' H'+tx+' V'+ty
  }
  return 'M'+x+' '+y+' C'+x+' '+(y+38)+' '+tx+' '+(ty-38)+' '+tx+' '+ty
}

function graphic(tag,attrs={},text) {
  const el=document.createElementNS('http://www.w3.org/2000/svg',tag)
  for(const [k,v] of Object.entries(attrs))el.setAttribute(k,v)
  if(text!==undefined)el.textContent=text
  return el
}
let sequence=0

export function showFlow(board,model,openAsm,{uiText:t,el,div,span,button,rows}) {
  const {nodes,edges,width,height,entry}=model
  const id='rms-cfg-'+(++sequence)+'-'
  const block=n=>'B'+(n+1)
  const description=n=>block(n.id)+' · '+n.address
  const edgeName=e=>({true:t('True','Да'),false:t('False','Нет'),flow:t('Next','Далее')})[e.label]
  const chooser=el('select','input')
  chooser.setAttribute('aria-label',t('Main block','Основной блок'))
  const viewport=graphic('svg',{class:'rms-flow-view',tabindex:0,role:'group',
    'aria-label':t('Control flow graph. Arrow keys pan, + and − zoom, 0 fits.','Граф потока управления. Стрелки сдвигают, + и − меняют масштаб, 0 показывает весь граф.')})
  const content=graphic('g'),defs=graphic('defs')
  for(const label of ['true','false','flow']){
    const marker=graphic('marker',{id:id+label,markerUnits:'userSpaceOnUse',markerWidth:9,markerHeight:9,
      refX:5,refY:4.5,orient:'auto'})
    marker.append(graphic('path',{d:'M0 0 L9 4.5 L0 9Z','data-arrow':label}))
    defs.append(marker)
  }
  viewport.append(defs,content)
  const paths=edges.map(edge=>{
    const a=nodes[edge.from],b=nodes[edge.to]
    const path=graphic('path',{class:'rms-flow-edge',d:edgePath(a,b,edge),
      'data-kind':edge.label,'data-loop':edge.loop,'marker-end':'url(#'+id+edge.label+')'})
    path.append(graphic('title',{},block(a.id)+' → '+block(b.id)+' · '+edgeName(edge)))
    content.append(path)
    return path
  })
  const cards=nodes.map(node=>{
    const option=el('option',null,description(node))
    option.value=node.id
    chooser.append(option)
    const card=graphic('g',{class:'rms-flow-node',role:'button','aria-label':description(node),
      transform:'translate('+node.x+' '+node.y+')','data-index':node.id})
    const tail=clean(node.body.at(-1)?.text)
    const detail=tail.length>26?tail.slice(0,25)+'…':tail
    card.append(graphic('title',{},description(node)+' · '+tail),
      graphic('rect',{width:W,height:H,rx:9}),
      graphic('text',{x:12,y:19,class:'rms-flow-title'},block(node.id)),
      graphic('text',{x:W-12,y:19,'text-anchor':'end',class:'rms-flow-count'},
        node.id===entry?t('Entry','Вход'):!node.out.length?t('Exit','Выход'):String(node.body.length)+t(' instr.',' инстр.')),
      graphic('text',{x:12,y:40,class:'rms-flow-address'},node.address),
      graphic('text',{x:12,y:59},detail||'—'))
    content.append(card)
    return card
  })
  const area=div('flow-stage',viewport)
  const inspector=div('flow-inspector')
  const amount=span('flow-scale','')
  let zoom=1,x=0,y=0,selected=entry,drag=null,auto=true,ready=false
  const view=()=>[Math.max(1,area.clientWidth),Math.max(1,area.clientHeight)]
  function transform(){
    const [w,h]=view()
    x=clamp(x,Math.min(0,w/2-width*zoom),w/2)
    y=clamp(y,Math.min(0,h/2-height*zoom),h/2)
    content.setAttribute('transform','translate('+x+' '+y+') scale('+zoom+')')
    amount.textContent=Math.round(zoom*1000)/10+'%'
  }
  function center(node){
    const [w,h]=view()
    x=w/2-(node.x+W/2)*zoom
    y=h/2-(node.y+H/2)*zoom
    transform()
  }
  function fit(all=true){
    // A docked pane can be mounted before it is made visible.
    if(!area.clientWidth||!area.clientHeight)return
    ready=true
    const [w,h]=view()
    const scale=Math.min(w/width,h/height,1.2)
    if(!all&&scale<.55){
      zoom=Math.min(1,w/(W+16));center(nodes[selected])
    }else{
      zoom=scale
      x=(w-width*zoom)/2
      y=(h-height*zoom)/2
      transform()
    }
    auto=all
  }
  function scale(factor,point){
    const [w,h]=view(),[cx,cy]=point||[w/2,h/2]
    const next=clamp(zoom*factor,Math.min(w/width,h/height,.2),3)
    x=cx-(cx-x)*next/zoom
    y=cy-(cy-y)*next/zoom
    zoom=next
    auto=false
    transform()
  }
  function select(index,reveal=false){
    selected=index
    chooser.value=String(index)
    const current=nodes[index]
    cards.forEach((card,i)=>{
      card.setAttribute('aria-pressed',String(index===i))
      card.setAttribute('tabindex',index===i?'0':'-1')
    })
    paths.forEach((path,i)=>path.dataset.related=String(edges[i].from===index||edges[i].to===index))
    if(reveal){
      auto=false
      if(zoom<.55)zoom=Math.min(1,view()[0]/(W+16))
      center(current)
    }
    const title=div('flow-selection',el('strong',null,block(index)),span('address',current.address+' – '+current.end))
    const first=current.body.find(i=>hex(i?.address))
    if(first)title.append(button('button',t('Show in ASM','Открыть в ASM'),()=>openAsm(first.address)))
    inspector.replaceChildren(title)
    for(const [way,caption] of [['in',t('From','Из')],['out',t('To','В')]]){
      if(!current[way].length)continue
      const links=div('flow-links',span('muted',caption))
      rows(links,current[way],edge=>{
        const other=way==='in'?edge.from:edge.to
        const label=block(other)+(edge.label==='flow'?'':' · '+edgeName(edge))+(edge.loop?' ↩':'')
        const item=button('button',label,()=>{
          select(other,true)
          cards[other].focus({preventScroll:true})
        })
        item.dataset.kind=edge.label
        item.title=caption+' '+description(nodes[other])+' · '+edgeName(edge)
        return item
      },24)
      inspector.append(links)
    }
    if(current.body.length){
      const listing=div('block-list')
      rows(listing,current.body,ins=>{
        const jump=button('link',clean(ins.address),()=>openAsm(ins.address))
        jump.disabled=!hex(ins.address)
        return div('block-line',jump,span('operands',clean(ins.text)))
      })
      inspector.append(listing)
    }
  }
  const minus=button('button','−',()=>scale(.8))
  const plus=button('button','+',()=>scale(1.25))
  for(const [control,name] of [[minus,t('Zoom out','Уменьшить')],[plus,t('Zoom in','Увеличить')]]){
    control.title=name
    control.setAttribute('aria-label',name)
  }
  chooser.onchange=()=>select(Number(chooser.value),true)
  const reset=button('button',t('Fit','Весь граф'),()=>fit())
  const locate=button('button',t('Center','К блоку'),()=>select(selected,true))
  const controls=div('flow-controls',chooser,div('flow-zoom',minus,amount,plus,reset,locate))
  const key=div('flow-key',span('muted',model.high?'High P-code':'ASM'),
    span('muted',t('Blocks','Блоки')+' · '+nodes.length),span('muted',t('Edges','Переходы')+' · '+edges.length))
  for(const label of ['true','false']){
    if(!edges.some(e=>e.label===label))continue
    const branch=span('flow-legend',edgeName({label}))
    branch.dataset.kind=label
    key.append(branch)
  }
  if(edges.some(e=>e.loop))key.append(span('muted',t('↩ Loop','↩ Цикл')))
  if(model.partial)key.append(span('muted',t('Partial listing','Неполный листинг')))
  board.append(div('flow',controls,area,key,inspector))
  select(entry)
  fit(false)
  const observer=new ResizeObserver(()=>{
    if(!area.isConnected){observer.disconnect();return}
    if(!ready)fit(false)
    else if(auto)fit()
    else transform()
  })
  observer.observe(area)
  viewport.onwheel=event=>{
    if(!event.ctrlKey&&!event.metaKey)return
    event.preventDefault()
    const r=viewport.getBoundingClientRect()
    scale(Math.exp(clamp(-event.deltaY*.004,-1,1)),[event.clientX-r.left,event.clientY-r.top])
  }
  viewport.onpointerdown=e=>{
    if(e.button!==0||drag)return
    drag={pointer:e.pointerId,x,y,startX:e.clientX,startY:e.clientY,
      node:e.target.closest('.rms-flow-node')}
    viewport.setPointerCapture(e.pointerId)
  }
  viewport.onpointermove=e=>{
    if(e.pointerId!==drag?.pointer)return
    const dx=e.clientX-drag.startX,dy=e.clientY-drag.startY
    if(!drag.moved&&Math.hypot(dx,dy)<4)return
    drag.moved=true
    auto=false
    x=drag.x+dx;y=drag.y+dy
    viewport.dataset.panning='true'
    transform()
  }
  viewport.onpointerup=e=>{
    if(e.pointerId!==drag?.pointer)return
    if(!drag.moved&&drag.node){
      select(Number(drag.node.dataset.index))
      drag.node.focus({preventScroll:true})
    }
    drag=null
    delete viewport.dataset.panning
  }
  viewport.onlostpointercapture=viewport.onpointercancel=()=>{drag=null;delete viewport.dataset.panning}
  viewport.onkeydown=e=>{
    if(e.altKey||e.metaKey||e.ctrlKey)return
    const pan={ArrowLeft:[60,0],ArrowRight:[-60,0],ArrowUp:[0,60],ArrowDown:[0,-60]}[e.key]
    if(pan){auto=false;x+=pan[0];y+=pan[1];transform()}
    else if(e.key==='+'||e.key==='=')scale(1.25)
    else if(e.key==='-')scale(.8)
    else if(e.key==='0')fit()
    else if(e.key==='Enter'||e.key===' '){
      const card=e.target.closest('.rms-flow-node')
      if(!card)return
      select(Number(card.dataset.index),true)
    }else return
    e.preventDefault()
  }
  return ()=>observer.disconnect()
}

// Links are indices rather than embedded type trees. A recursive field opens
// the existing type, and a bounded back stack records explicit navigation.
export function showTypes(container,detail,{uiText:t,div,el,span,button,rows,byteSize}) {
  const data=detail.type_info
  const defs=list(data?.types)
  const variables=list(data?.variables)
  const source={
    imported:t('Imported signature','Импорт сигнатуры'),
    user:t('User declaration','Указано пользователем'),
    analysis:t('Ghidra analysis','Анализ Ghidra'),
    inferred:t('Inferred by Ghidra','Предположение Ghidra')
  }
  const roles={return:t('Return','Результат'),parameter:t('Parameter','Параметр'),local:t('Local','Локальная')}
  const size=n=>Number.isSafeInteger(n)&&n>=0?byteSize(n):t('Unknown size','Размер неизвестен')
  const panel=div('types')
  container.append(panel)
  panel.append(el('h3',null,t('Types in ','Типы в ')+clean(detail.name||detail.address)))
  if(!defs.length){
    panel.append(div('muted',t('Type details unavailable for this function.','Для этой функции нет подробных сведений о типах.')))
    for(const [role,items] of [['parameter',detail.parameters],['local',detail.locals]]){
      rows(panel,list(items),item=>div('field',span('muted',roles[role]),
        span('value',clean(item.type)+' '+clean(item.name)+' · '+size(item.size))))
    }
    return
  }
  const byIndex=i=>Number.isInteger(i)&&i>=0&&i<defs.length?defs[i]:null
  const caption=i=>clean(byIndex(i)?.name)||t('Unresolved','Не определён')
  const layouts=defs.flatMap((d,i)=>['struct','union'].includes(d.kind)?[i]:[])
  const chooser=el('select','input')
  chooser.setAttribute('aria-label',t('Inspect type','Открыть тип'))
  defs.forEach((d,i)=>{
    const option=el('option',null,caption(i)+' · '+size(d.size))
    option.value=i
    chooser.append(option)
  })
  const stack=[],body=div('type-details')
  const back=button('button',t('Previous type','Предыдущий тип'),()=>show(stack.pop(),false))
  let selected
  function link(i){
    if(!byIndex(i))return span('muted',caption(i))
    const item=button('link',caption(i),()=>{
      show(i)
      chooser.focus({preventScroll:true})
      chooser.scrollIntoView({block:'nearest',inline:'nearest'})
    })
    item.title=t('Inspect ','Открыть ')+caption(i)
    return item
  }
  function show(i,remember=true) {
    if(!byIndex(i))return
    if(remember&&Number.isInteger(selected)&&selected!==i){
      stack.push(selected)
      if(stack.length>128)stack.shift()
    }
    back.disabled=!stack.length
    selected=i
    chooser.value=i
    const value=defs[i]
    const kind={alias:'typedef',pointer:t('Pointer','Указатель'),array:t('Array','Массив'),
      struct:'struct',union:'union',scalar:t('Value','Значение')}[value.kind]
    const title=div('type-heading',span('type-kind',kind),el('strong',null,caption(i)),span('address',size(value.size)))
    if(value.debug)title.append(span('type-debug',clean(value.debug)))
    body.replaceChildren(title)
    if(Object.hasOwn(value,'target')){
      const child={array:t('Elements','Элементы')+' × '+value.count,pointer:t('Points to','Указывает на'),
        alias:t('Underlying type','Исходный тип')}[value.kind]
      body.append(div('type-heading',span('muted',child),link(value.target)))
    }
    if(list(value.members).length){
      const table=el('table','type-members')
      const head=el('tr')
      for(const label of [t('Offset','Смещение'),t('Member','Поле'),t('Type','Тип'),t('Size','Размер')]){
        const th=el('th',null,label);th.scope='col';head.append(th)
      }
      table.append(el('thead',null,head))
      const tbody=el('tbody')
      for(const field of value.members){
        const offset='+0x'+field.offset.toString(16)
        const bits=Number.isInteger(field.bits)
        tbody.append(el('tr',null,
          el('td',null,offset+(bits?' · '+t('bit ','бит ')+field.bit_offset:'')),
          el('td',null,clean(field.name)||'—'),
          el('td',null,link(field.ref)),el('td',null,bits?field.bits+t(' bits',' бит'):size(field.size))))
      }
      table.append(tbody)
      body.append(div('type-scroll',table))
    }
    if(value.count>list(value.members).length&&['struct','union'].includes(value.kind))
      body.append(div('muted',t('Only some fields are shown.','Показана часть полей.')))
  }
  chooser.onchange=()=>show(Number(chooser.value))
  panel.append(div('type-nav',chooser,back),body)
  show(layouts[0]??variables[0]?.ref??0)
  if(data.partial)panel.append(div('muted',t('Partial type information','Сведения о типах неполные')))
  const query=el('input','input')
  query.type='search'
  query.placeholder=t('Filter variables by name or type','Поиск переменной по имени или типу')
  query.setAttribute('aria-label',query.placeholder)
  const matches=div('type-variables')
  const count=span('count','')
  function filter(){
    const text=query.value.trim().toLowerCase()
    const visible=variables.filter(v=>[v.name,caption(v.ref),roles[v.role]].some(s=>clean(s).toLowerCase().includes(text)))
    count.textContent=visible.length+' / '+variables.length
    matches.replaceChildren()
    if(!visible.length)matches.append(span('muted',t('No matches','Совпадений нет')))
    rows(matches,visible,v=>{
      const d=byIndex(v.ref)
      const provenance=span('type-source',source[v.source]||source.inferred)
      provenance.dataset.source=v.source
      return div('type-row',div('type-var',span('muted',roles[v.role]),el('strong',null,clean(v.name))),
        div('type-var',link(v.ref),span('address',size(d?.size))),provenance)
    },48)
  }
  query.oninput=filter
  filter()
  panel.append(div('type-nav',query,count),matches,
    div('muted',t('Offsets and sizes are in bytes unless marked as bits. Inferred types may be incomplete.',
      'Смещения и размеры указаны в байтах, кроме помеченных битовых полей. Восстановленные типы могут быть неточны.')))
}
