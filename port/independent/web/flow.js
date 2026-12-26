// SPDX-License-Identifier: MIT
// The graph is a view of the existing per-function detail. No analysis requests.
const list=value=>Array.isArray(value)?value:[]
const clean=value=>String(value??'').slice(0,384).replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ')
const hex=s=>typeof s==='string'&&/^0x[\da-f]{1,16}$/i.test(s)?'0x'+BigInt(s).toString(16):null
const W=204,H=74,STEP=W+56,ROW=H+63,MARGIN=36
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x))
function instructionLocations(detail){
  const addresses=new Map()
  for(const ins of list(detail?.instructions)){
    const address=hex(ins?.address)
    if(address)addresses.set(address,!addresses.has(address))
  }
  return addresses
}

// Only compare operation names at an address. A HighFunction operation need
// not occur in the instruction's raw P-code, even when the address is exact.
export function operationSites(detail){
  const sites=new Map(),raw=new Map()
  if(!Array.isArray(detail?.operations)||detail.operations.length>8192)return sites
  const addresses=instructionLocations(detail)
  for(const op of detail.operations){
    const key=hex(op?.address)
    if(!addresses.get(key))continue
    if(!raw.has(key))raw.set(key,[])
    raw.get(key).push(op)
  }
  for(const instruction of list(detail.instructions)){
    const key=hex(instruction?.address)
    if(!addresses.get(key))continue
    const entries=raw.get(key)??[],local=instruction.pcode
    if(!Array.isArray(local)||entries.length!==local.length||
        entries.some((op,i)=>typeof op.opcode!=='string'||!/^[A-Z][A-Z0-9_]{0,47}$/.test(op.opcode)||
          op.opcode!==local[i]?.opcode||typeof op.text!=='string'||op.text!==local[i].text))continue
    const codes=entries.map(op=>op.opcode)
    sites.set(key,{asm:clean(instruction.text),codes,partial:!!detail.listing_clipped})
  }
  return sites
}

// Source-file lines are distinct from decompiled line numbers. The map uses
// identifiers local to this function. No pathname or source text is required.
export function sourceRows(detail){
  const map=detail?.source_lines
  if(!map)return null
  const instructions=list(detail.instructions),unique=instructionLocations(detail)
  const byAddress=new Map(),groups=new Map(),unresolved=[]
  const candidates=new Map(),reasons=new Map()
  let partial=!!(map.partial||detail.listing_clipped)
  for(const item of list(map.items)){
    const key=hex(item?.address)
    if(!unique.get(key)){partial=true;continue}
    candidates.set(key,candidates.has(key)?null:item)
  }
  for(const item of list(map.unresolved)){
    const key=hex(item?.address)
    if(!unique.get(key)){partial=true;continue}
    const reason=['gap','no_line','boundary','overlap'].includes(item.reason)?item.reason:'unknown'
    reasons.set(key,reasons.has(key)?'unknown':reason)
  }
  for(const instruction of instructions){
    const address=hex(instruction?.address)
    if(!unique.get(address)){partial=true;continue}
    const item=candidates.get(address),start=hex(item?.start),end=hex(item?.end_exclusive)
    const bytes=instruction.bytes
    const size=typeof bytes==='string'&&bytes.length<=767&&/^[0-9a-f]{2}( [0-9a-f]{2})*$/i.test(bytes)?
      (bytes.length+1)/3:0
    if(!start||!end||!size||reasons.has(address)||
       !Number.isInteger(item.file_id)||item.file_id<1||item.file_id>4096||
       !Number.isInteger(item.line)||item.line<1||item.line>0x7fffffff||
       BigInt(address)<BigInt(start)||BigInt(address)+BigInt(size)>BigInt(end)){
      partial=true
      unresolved.push({address,reason:candidates.has(address)?'unknown':reasons.get(address)||'unknown'})
      continue
    }
    const {file_id:file,line}=item
    const id=file+'/'+line
    const row={address,start,end,file,line,id}
    byAddress.set(address,row)
    if(!groups.has(id))groups.set(id,{id,file,line,rows:[]})
    groups.get(id).rows.push(row)
  }
  return {byAddress,groups:[...groups.values()],unresolved,partial}
}

// Ghidra can attach different instructions to individual tokens on one line.
// Keep every distinct pair in the order supplied by the engine. Columns are
// one-based UTF-16 offsets with an exclusive end, matching String.slice.
export function sourceLinks(detail) {
  const byLine=new Map(),byAddress=new Map(),spans=new Map()
  const lines=typeof detail?.pseudocode==='string'?detail.pseudocode.split(/\r?\n/):[]
  const addresses=instructionLocations(detail)
  let missing=0
  const add=(map,key,value)=>{
    if(!map.has(key))map.set(key,new Set())
    map.get(key).add(value)
  }
  for(const token of list(detail?.line_map)){
    if(!token||typeof token!=='object')continue
    const address=hex(token.address)
    const {line,column,end_column:end,text}=token
    const source=Number.isSafeInteger(line)&&line>0?lines[line-1]:null
    // Older projects have line-only mappings. Never guess a new column or
    // reuse a span if its text does not match the current engine result.
    if(!source?.trim()||
        ((column!=null||end!=null)&&
         (!Number.isSafeInteger(column)||!Number.isSafeInteger(end)||column<1||
          end<=column||end>source.length+1||source.slice(column-1,end-1)!==text))){
      if(token.address!=null||column!=null||end!=null)missing++
      continue
    }
    if(column!=null&&['literal','type','field','variable','function'].includes(token.kind)){
      if(!spans.has(line))spans.set(line,[])
      spans.get(line).push(token)
    }
    if(token.address==null)continue // Declarations often have no instruction.
    if(!address||!addresses.get(address)){missing++;continue}
    add(byLine,line,address)
    add(byAddress,address,line)
  }
  for(const map of [byLine,byAddress])for(const [key,set] of map)map.set(key,[...set])
  // Overlapping claims cannot safely be bound to separate controls. Their
  // line-level links still let the reader examine all candidate instructions.
  for(const [line,tokens] of spans){
    tokens.sort((a,b)=>a.column-b.column)
    let end=0
    const valid=tokens.filter((item,i)=>{
      const overlaps=item.column<end||tokens[i+1]?.column<item.end_column
      end=Math.max(end,item.end_column)
      if(overlaps)missing++
      return !overlaps
    })
    // The field identifies the record in a.b or p->b. Keep this evidence
    // separate from the variable declaration and the individual value.
    for(let i=0;i+1<valid.length;i++){
      const token=valid[i],field=valid[i+1]
      if(token.kind!=='variable'||field.kind!=='field')continue
      const op=lines[line-1].slice(token.end_column-1,field.column-1).trim()
      if(op!=='.'&&op!=='->')continue
      const facts=tokenFacts(field,detail.type_info)
      if(facts.offset!=null)valid[i]={...token,memberAccess:{op,field}}
    }
    spans.set(line,valid)
  }
  return {byLine,byAddress,spans,missing}
}

// Parse only complete integral tokens. Preserve the spelling in the listing,
// even when it differs from the bit pattern printed by the decompiler.
export function integerText(text) {
  if(typeof text!=='string'||text.length>100)return null
  const m=/^([+-]?)(0x[a-f\d]+|0b[01]+|0[0-7]*|[1-9]\d*)(?:u(?:ll?)?|ll?u?)?$/i.exec(text)
  if(!m||m[0]!==text)return null
  const digits=/^0\d/.test(m[2])?'0o'+m[2].slice(1):m[2]
  return ((m[1]==='-'?-1n:1n)*BigInt(digits)).toString()
}

export function tokenFacts(token,info) {
  const types=list(info?.types)
  const ref=i=>Number.isSafeInteger(i)&&i>=0&&types[i]&&typeof types[i]==='object'?i:null
  const field=token.kind==='field'
  const parent=field?ref(token.parent_ref):null
  let index=field?null:ref(token.type_ref)
  const fact={index,parent}
  if(token.kind==='variable'){
    const symbol=ref(token.symbol_ref)
    if(symbol!=null){
      fact.symbol=symbol
      const at=token.symbol_offset,size=types[symbol].size
      if(Number.isSafeInteger(at)&&at>=0&&Number.isSafeInteger(size)&&at<size)fact.symbolOffset=at
    }
  }
  if(field&&parent!=null){
    const at=token.field_offset
    const matches=list(types[parent].members).filter(m=>m?.name===token.text&&m.offset===at)
    if(Number.isSafeInteger(at)&&at>=0&&matches.length===1){
      fact.offset=at
      fact.index=index=ref(matches[0].ref)
    }
  }
  if(token.kind==='literal'){
    const value=integerText(token.text)
    if(value!=null)fact.decimal=value
    const {bits,raw}=token.scalar||{}
    if(Number.isInteger(bits)&&bits>=1&&bits<=64&&hex(raw)&&BigInt(raw)<(1n<<BigInt(bits))){
      const n=BigInt(raw)
      fact.scalar={bits,raw:hex(raw),unsigned:n.toString(),signed:BigInt.asIntN(bits,n).toString()}
      if(value!=null&&value!==fact.scalar.unsigned&&value!==fact.scalar.signed)fact.mismatch=true
    }
    if(index!=null&&types[index].kind==='enum'){
      const matches=list(types[index].values).filter(v=>v?.name===token.text)
      if(matches.length===1&&typeof matches[0].value==='string'&&/^-?\d{1,20}$/.test(matches[0].value)){
        fact.enumValue=matches[0].value
        if(fact.scalar&&![fact.scalar.unsigned,fact.scalar.signed].includes(fact.enumValue))fact.mismatch=true
      }
    }
  }
  return fact
}

// Lexical colouring is the fallback for older projects. Complete engine
// tokens (including signs, suffixes and compound types) stay indivisible.
export function sourceParts(line,spans=[],inComment=false) {
  const parts=[]
  let cursor=0,i=0
  const add=(start,end,kind,token)=>{
    if(cursor<start)parts.push({text:line.slice(cursor,start)})
    parts.push({text:line.slice(start,end),kind,token,end})
    cursor=end
  }
  if(inComment){
    const close=line.indexOf('*/')
    inComment=close<0
    add(0,inComment?line.length:close+2,'comment')
  }
  const words=/\/\/.*|\/\*.*?(?:\*\/|$)|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|0[xX][\da-fA-F]+|\b\d+\b|[A-Za-z_]\w*/g
  const before=stop=>{
    while(i<spans.length&&spans[i].column-1<=stop){
      const token=spans[i++]
      if(token.column-1>=cursor)add(token.column-1,token.end_column-1,token.kind,token)
    }
  }
  words.lastIndex=cursor
  for(const match of line.matchAll(words)){
    const value=match[0],start=match.index,stop=start+value.length
    before(start)
    if(start<cursor)continue
    const quoted=/^["']/.test(value)
    const comment=value[0]==='/'
    if(value.startsWith('/*'))inComment=value.length<4||!value.endsWith('*/')
    if(!comment&&!quoted&&spans[i]?.column-1<stop)continue
    add(start,stop,comment?'comment':quoted?'string':/^\d/.test(value)?'number':'word')
  }
  before(line.length)
  if(cursor<line.length)parts.push({text:line.slice(cursor)})
  return {parts,inComment}
}

// Only a delimiter can change state between lines. Keep the fallback lexer
// authoritative for delimiters in strings, token spans and single-line comments.
export function commentStarts(lines,spans){
  const states=new Uint8Array(lines.length)
  let inComment=false
  for(let i=0;i<lines.length;i++){
    states[i]=Number(inComment)
    if(lines[i].includes(inComment?'*/':'/*'))
      inComment=sourceParts(lines[i],spans.get(i+1),inComment).inComment
  }
  return states
}

export function listingRange(length,target,previous,step=220,last=target){
  // The selected instruction can own several consecutive raw operations.
  // Include the end of the group even when it crosses the page boundary.
  const end=Number.isInteger(last)&&target>=0&&last>=target&&last<length?last+1:target+1
  if(previous&&previous.start>=0&&previous.start<previous.end&&previous.end<=length&&
    (target<0||target>=previous.start&&target<previous.end))
    return end<=previous.end?previous:{start:previous.start,end}
  const start=target>=step&&target<length?Math.min(length-step,target-Math.floor(step/2)):0
  return {start,end:Math.min(length,Math.max(start+step,target<length?end:0))}
}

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
    nodes.push({id,key,address,end:hex(row.end)||address,rank:0,in:[],out:[],body:[],row})
  }
  const listing=list(detail?.instructions)
  const byAddress=new Map()
  const exact=new Map(listing.map(item=>[hex(item?.address),item]))
  let remaining=8192
  function attach(node,ins){
    const address=hex(ins?.address)
    if(!address||!exact.has(address)||ins.text!=null&&String(ins.text)!==String(exact.get(address).text)){
      partial=true
      return
    }
    if(!byAddress.has(address))byAddress.set(address,[])
    const owners=byAddress.get(address)
    if(owners.at(-1)===node.id)return
    owners.push(node.id)
    node.body.push(exact.get(address))
  }
  if(high){
    outer:for(const node of nodes)for(const ins of list(node.row.instructions)){
      if(remaining--<=0){partial=true;break outer}
      attach(node,ins)
    }
  }else{
    // Some instructions belong to multiple blocks. Intersect all ranges
    // with the actual listing, including address values above 2^53.
    const sorted=[...exact.keys()].filter(Boolean).map(BigInt).sort((a,b)=>a<b?-1:a>b?1:0)
    outer:for(const node of nodes){
      const start=BigInt(node.address),end=BigInt(node.end)
      let lo=0,hi=sorted.length
      while(lo<hi){
        const mid=(lo+hi)>>1
        if(sorted[mid]<start)lo=mid+1
        else hi=mid
      }
      for(;lo<sorted.length&&sorted[lo]<=end;lo++){
        if(remaining--<=0){partial=true;break outer}
        attach(node,exact.get('0x'+sorted[lo].toString(16)))
      }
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
  return {nodes,edges,high,entry,partial,byAddress,...size}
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

export function showFlow(board,model,openAsm,{uiText:t,el,div,span,button,rows},state={}) {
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
  const saved=nodes.find(n=>n.key===state.node?.key&&n.address===state.node.address)
  let zoom=1,x=0,y=0,selected=saved?.id??entry,drag=null,auto=true,ready=false
  const view=()=>[Math.max(1,area.clientWidth),Math.max(1,area.clientHeight)]
  function transform(){
    const [w,h]=view()
    x=clamp(x,Math.min(0,w/2-width*zoom),w/2)
    y=clamp(y,Math.min(0,h/2-height*zoom),h/2)
    content.setAttribute('transform','translate('+x+' '+y+') scale('+zoom+')')
    amount.textContent=Math.round(zoom*1000)/10+'%'
    if(area.clientWidth&&area.clientHeight)state.viewport={x,y,zoom,auto,w,h}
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
    auto=all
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
    state.node={key:current.key,address:current.address}
    if(state.location&&!current.body.some(i=>hex(i.address)===state.location))state.location=null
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
        const row=div('block-line',jump,span('operands',clean(ins.text)))
        if(hex(ins.address)===state.location)row.classList.add('rms-highlight')
        return row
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
  select(selected)
  function restore(){
    if(!area.clientWidth||!area.clientHeight)return
    const previous=state.viewport
    if(saved&&previous&&!previous.auto&&Number.isFinite(previous.zoom)&&previous.zoom>0){
      ready=true
      auto=false
      zoom=previous.zoom
      const [w,h]=view()
      x=previous.x+(w-previous.w)/2
      y=previous.y+(h-previous.h)/2
      transform()
    }else fit(!!previous?.auto)
    if(state.reveal){state.reveal=false;select(selected,true)}
  }
  restore()
  const observer=new ResizeObserver(()=>{
    if(!area.isConnected){observer.disconnect();return}
    if(!ready)restore()
    else if(auto)fit()
    else if(area.clientWidth&&area.clientHeight)transform()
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

// Match a concrete byte range to a known, unambiguous member. Do not use
// inferred names, union alternatives, partial records or bitfields as proof.
function recordPath(info,param,access){
  const types=list(info?.types)
  const read=i=>Number.isSafeInteger(i)&&i>=0?types[i]:null
  const args=list(info?.variables).filter(v=>v?.role==='parameter')
  const arg=args[access.parameter]
  if(info?.partial||!arg||!arg.name||arg.name!==param.name||arg.source!=='imported')return null
  const unalias=i=>{
    for(let n=0;n<8&&read(i)?.kind==='alias';n++)i=read(i).target
    return read(i)
  }
  const pointer=unalias(arg.ref)
  if(pointer?.kind!=='pointer'||pointer.size!==param.size)return null
  let type=unalias(pointer.target),offset=access.offset,path='',member
  if(!type||type.kind!=='struct'||!type.debug||!Number.isSafeInteger(type.size)||type.size<=0)return null
  if(access.scale!=null&&access.scale!==type.size)return null
  path=clean(type.name)+(access.scale!=null?'[i]':'')
  let relative
  if(offset>=type.size){
    // Decompose a constant displacement into whole records and the byte
    // position inside one record. A pointer gives no array length. Do not
    // project flexible tails, overlaps or expressions with a dynamic index.
    const members=list(type.members)
    if(access.scale!=null||!type.name||members.length!==type.count)return null
    let end=0
    for(const field of members){
      if(!Number.isSafeInteger(field?.offset)||!Number.isSafeInteger(field.size)||
        field.size<=0||field.offset<end||field.bits!=null||field.offset+field.size>type.size||
        unalias(field.ref)?.size!==field.size)return null
      end=field.offset+field.size
    }
    const index=Math.floor(offset/type.size)
    offset%=type.size
    relative={index,stride:type.size,offset}
    path+='['+index+']'
  }
  for(let n=0;n<12;n++){
    if(!type||!Number.isSafeInteger(type.size)||offset<0||offset+access.size>type.size)return null
    if(type.kind==='array'){
      const step=type.element_size
      if(!Number.isSafeInteger(step)||step<=0||!Number.isSafeInteger(type.count)||step*type.count!==type.size)return null
      const i=Math.floor(offset/step)
      if(offset%step+access.size>step)return null
      path+='['+i+']'
      offset%=step
      type=unalias(type.target)
    }else if(type.kind==='struct'&&type.debug){
      const fields=list(type.members)
      if(!fields.length||fields.length!==type.count)return null
      const hits=fields.filter(f=>Number.isSafeInteger(f?.offset)&&Number.isSafeInteger(f?.size)&&
        f.offset<offset+access.size&&offset<f.offset+f.size)
      const field=hits[0]
      if(hits.length!==1||!field.name||field.bits!=null||field.offset<0||field.offset>offset||
          field.offset+field.size>type.size||offset+access.size>field.offset+field.size)return null
      member={index:types.indexOf(type),offset:field.offset,name:field.name}
      path+='.'+clean(field.name)
      offset-=field.offset
      type=unalias(field.ref)
      if(type?.size!==field.size)return null
    }else return null
    if(member&&offset===0&&type?.size===access.size)return relative?{path,member,relative}:{path,member}
  }
  return null
}

// Scope an ID to the parameter table of this exact decompilation. Slots
// alone remain useful for older field records which omitted symbol IDs.
function parameterTable(parameters){
  const params=new Map(),ids=new Set(),collisions=new Set()
  for(const p of list(parameters)){
    const id=p?.symbol_id
    if(typeof id==='string'&&id){
      if(ids.has(id))collisions.add(id)
      ids.add(id)
    }
    if(!Number.isInteger(p?.index)||p.index<0||p.index>=512)continue
    params.set(p.index,params.has(p.index)?null:p)
  }
  for(const [index,p] of params){
    if(p&&'symbol_id' in p&&(typeof p.symbol_id!=='string'||!p.symbol_id||collisions.has(p.symbol_id)))
      params.delete(index)
  }
  return params
}

export function sourceParameter(parameters,token){
  if(token?.kind!=='variable'||typeof token.parameter_symbol!=='string'||!token.parameter_symbol||
     typeof token.text!=='string'||!token.text)return null
  const p=parameterTable(parameters).get(token.parameter)
  return p&&p.symbol_id===token.parameter_symbol&&p.name===token.text?p:null
}

// A parameter name is available only with an explicit chain of equal-width
// copies/casts. Sharing an instruction address with a token is insufficient.
export function integerRows(detail){
  const data=detail?.integer_uses,values=list(data?.items)
  let partial=!!(data?.partial||detail?.profile_clipped||detail?.listing_clipped||values.length>1024)
  if(!values.length)return {rows:[],partial}
  const params=parameterTable(detail.parameters),ops=new Map()
  for(const op of list(detail.high_operations))if(typeof op?.id==='string')
    ops.set(op.id,ops.has(op.id)?null:op)
  const addresses=instructionLocations(detail),seen=new Set()
  const rows=[]
  const width=bits=>Number.isInteger(bits)&&bits>=8&&bits<=64&&bits%8===0
  function operand(input){
    if(!width(input?.bits))return null
    const {bits,raw,parameter,path}=input
    if(parameter!=null){
      const p=params.get(parameter)
      if(!p||!Number.isSafeInteger(p.size)||bits!==8*p.size||raw!=null||
          !p.symbol_id||
          !Array.isArray(path)||path.length>8||path.some(x=>x!=='COPY'&&x!=='CAST'))return null
      return {bits,parameter,name:clean(p.name),symbol:p.symbol_id,path}
    }
    if(path!=null)return null
    if(raw==null)return {bits}
    const pattern=hex(raw)
    if(!pattern||BigInt(pattern)>=(1n<<BigInt(bits)))return null
    const n=BigInt(pattern)
    return {bits,raw:pattern,signed:BigInt.asIntN(bits,n).toString(),unsigned:n.toString()}
  }
  for(const row of values.slice(0,1024)){
    const op=ops.get(row?.operation),address=hex(op?.address)
    const opcode=op?.opcode
    const type=typeof opcode==='string'&&/^INT_(?:S?(LESS|LESSEQUAL|DIV|REM|RIGHT)|([SZ]EXT))$/.exec(opcode)
    if(!type||!address||!addresses.get(address)||seen.has(op.id)||!width(op.width)||
       !op.id.startsWith(address+':')||list(row.inputs).length!==(type[2]?1:2)){
      partial=true
      continue
    }
    const inputs=row.inputs.map(operand)
    const a=inputs[0]?.bits,b=inputs[1]?.bits
    const valid=type[2]?op.width>a:type[1]==='RIGHT'?op.width===a:
      type[1].startsWith('LESS')?op.width===8&&a===b:op.width===a&&a===b
    if(!valid||!inputs.every(Boolean)){partial=true;continue}
    seen.add(op.id)
    rows.push({operation:op.id,address,opcode,width:op.width,inputs})
  }
  // A producer is identified by its sequence in the same function. Sharing
  // an address, opcode or width is insufficient. Reject duplicate edges.
  if(data.definitions_partial)partial=true
  if(data.definitions!=null){
    const definitions=list(data.definitions),byUse=new Map(rows.map(r=>[r.operation,r]))
    const targets=new Map()
    if(!Array.isArray(data.definitions)||definitions.length>2048)partial=true
    else for(const edge of definitions){
      const use=byUse.get(edge?.operation)
      const arg=Number.isInteger(edge?.input)&&use?.inputs[edge.input]
      if(!arg||arg.parameter!=null||arg.raw!=null){partial=true;continue}
      const op=ops.get(edge.source),address=hex(op?.address)
      if(targets.has(arg)||!op||!addresses.get(address)||op.id===use.operation||
          !op.id.startsWith(address+':')||!/^0x[\da-f]+:\d{1,10}$/.test(op.id)||
          op.width!==arg.bits||typeof op.opcode!=='string'||!/^[A-Z][A-Z0-9_]{0,47}$/.test(op.opcode)){
        partial=true
        targets.set(arg,null)
      }else targets.set(arg,{operation:op.id,address,opcode:op.opcode})
    }
    for(const [input,definition] of targets)if(definition)input.definition=definition
  }
  return {rows,partial}
}

export function accessRows(detail){
  const data=detail?.accesses
  const rows=[]
  const observations=list(data?.items)
  let partial=!!(detail?.profile_clipped||detail?.listing_clipped||data?.partial||observations.length>1024)
  const params=parameterTable(detail?.parameters),ops=new Map()
  for(const op of list(detail?.high_operations))if(typeof op?.id==='string')
    ops.set(op.id,ops.has(op.id)?null:op)
  const addresses=instructionLocations(detail)
  const seen=new Set()
  for(const row of observations.slice(0,1024)){
    const op=ops.get(row?.operation),param=params.get(row?.parameter),address=hex(row?.address)
    if(!op||!param||!address||!addresses.get(address)||!Number.isSafeInteger(row.parameter)||row.parameter<0||
       seen.has(op.id)||hex(op.address)!==address||!['read','write'].includes(row.kind)||
       op.opcode!==(row.kind==='read'?'LOAD':'STORE')||
       !Number.isSafeInteger(row.size)||row.size<1||row.size>4096||
       (row.kind==='read'?op.width:op.stored_bits)!==8*row.size||
       !Number.isSafeInteger(row.offset)||row.offset<0||row.offset>2**24||
       row.scale!=null&&(!Number.isSafeInteger(row.scale)||row.scale<1||row.scale>65536)){
      partial=true
      continue
    }
    seen.add(op.id)
    const {operation,parameter,kind,offset,size,scale}=row
    rows.push({operation,parameter,kind,offset,size,scale,address,name:clean(param.name),
      record:recordPath(detail.type_info,param,row)})
  }
  rows.sort((a,b)=>a.parameter-b.parameter||Number(a.scale!=null)-Number(b.scale!=null)||a.offset-b.offset)
  const unresolved=Number.isSafeInteger(data?.unresolved)&&data.unresolved>=0?data.unresolved:0
  const unbound=[]
  if(list(data?.unbound).length>Math.min(128,unresolved))partial=true
  for(const entry of list(data?.unbound).slice(0,Math.min(128,unresolved))){
    const op=ops.get(entry?.operation),address=hex(op?.address)
    const bits=op?.opcode==='STORE'?op.stored_bits:op?.width
    if(!op||!addresses.get(address)||seen.has(op.id)||!['LOAD','STORE'].includes(op.opcode)||
       !Number.isSafeInteger(bits)||bits<8||bits>32768||bits%8!==0){
      partial=true
      continue
    }
    seen.add(op.id)
    const reason=['merge','derived','call','indirect','ambiguous-parameter'].includes(entry.reason)?entry.reason:'unknown'
    unbound.push({operation:op.id,address,kind:op.opcode==='LOAD'?'read':'write',size:bits/8,reason})
  }
  return {rows,partial,unresolved,...(unbound.length?{unbound}:{})}
}

// A gap is a byte range not covered by the reported members. Do not invent
// padding for older, clipped or incomplete layouts.
export function typeRows(value) {
  const members=list(value?.members).filter(field=>field&&typeof field==='object')
  const rows=members.map(field=>({field,offset:field.offset}))
  if(value?.count!==members.length||!members.length||!Number.isSafeInteger(value.size))return rows
  const gaps=list(value.gaps)
  if(!gaps.length)return rows
  const inside=v=>Number.isSafeInteger(v?.offset)&&v.offset>=0&&Number.isSafeInteger(v.size)&&
    v.size>=0&&v.offset<=value.size-v.size
  if(!members.every(inside)||!gaps.every(g=>inside(g)&&g.size>0))return rows
  const combined=[...rows,...gaps.map(gap=>({gap,offset:gap.offset}))].sort((a,b)=>a.offset-b.offset)
  let end=0,gapEnd=0
  for(const {field,gap,offset} of combined) {
    if(gap){
      if(offset<end)return rows
      gapEnd=offset+gap.size
      end=gapEnd
    }else if(field.size){
      if(offset<gapEnd)return rows
      end=Math.max(end,offset+field.size)
    }
  }
  return combined
}

// Qualifiers belong to a single parameter. Never decorate a shared type.
export function pointerEvidence(data,v){
  const dwarf=v?.dwarf,levels=dwarf?.qualifiers
  if(!dwarf||!data||data.partial||v.role!=='parameter'||v.source!=='imported'||
      typeof v.name!=='string'||!v.name||
      !hex(dwarf.function_die)||!hex(dwarf.parameter_die)||!Array.isArray(levels)||
      levels.length<2||levels.length>9)return null
  const types=list(data.types),seen=new Set()
  let ref=v.ref,depth=0
  for(;;){
    if(!Number.isInteger(ref)||!types[ref]||seen.has(ref)||seen.size>=32)return null
    seen.add(ref)
    const node=types[ref]
    if(node.kind==='pointer')depth++
    else if(node.kind!=='alias'){
      if(!['struct','union','scalar','enum'].includes(node.kind))return null
      break
    }
    ref=node.target
  }
  if(depth+1!==levels.length)return null
  const marks=[]
  for(const [i,layer] of levels.entries()){
    if(!Array.isArray(layer)||layer.length>3||new Set(layer).size!==layer.length||
      layer.some(tag=>!['const','volatile','restrict'].includes(tag)))return null
    if(layer.length)marks.push('*'.repeat(i)+clean(v.name)+' · '+layer.join(' '))
  }
  return {marks,fn:hex(dwarf.function_die),param:hex(dwarf.parameter_die)}
}

// Link a single complete line printed by the decompiler. Never search the
// body by name: it may include a recursive call, a string or a comment.
export function declarationLine(detail){
  const code=detail?.pseudocode,name=detail?.original_name??detail?.name
  if(!name||typeof name!=='string'||typeof code!=='string'||!code||code.length>100000||
      detail.clipped||detail.missing||!Array.isArray(detail.line_map))return null
  const matches=detail.line_map.filter(t=>t?.kind==='function'&&t.address===null&&
    t.callee==null&&t.text===name)
  if(matches.length!==1)return null
  const {line,column,end_column:end}=matches[0]
  if(!Number.isSafeInteger(line)||line<1||!Number.isSafeInteger(column)||column<2||end!==column+name.length)
    return null
  const lines=code.split(/\r?\n/),text=lines[line-1]
  if(!text||text.length>2048||text.slice(column-1,end-1)!==name||
      !text.slice(0,column-1).trim()||/[;{}]/.test(text.slice(0,column-1)))return null
  // A Ghidra warning can precede the header. Accept only complete block
  // comments and whitespace there, and require the opening body brace.
  let prefix=lines.slice(0,line-1).join('\n').trim()
  while(prefix.startsWith('/*')){
    const stop=prefix.indexOf('*/',2)
    if(stop<0)return null
    prefix=prefix.slice(stop+2).trimStart()
  }
  const tail=text.slice(end-1).trim()
  if(prefix||!/^\([^;{}]*\)\s*\{?$/.test(tail)||
      (!tail.endsWith('{')&&lines.slice(line).find(s=>s.trim())?.trim()!=='{'))return null
  return {line,text}
}

// Resolve aliases within this type graph. The declared width still matters
// when the only underlying value is a Ghidra undefinedN placeholder.
function resolvedType(info,ref){
  const type=i=>Number.isInteger(i)&&i>=0?info.types[i]:null
  const outer=type(ref),seen=new Set()
  let leaf=outer
  while(leaf?.kind==='alias'){
    if(seen.has(leaf)||seen.size>=32)return null
    seen.add(leaf)
    leaf=type(leaf.target)
    if(!leaf||outer.size!==leaf.size)return null
  }
  return leaf
}

function typeStatus(leaf,source){
  if(!leaf||!leaf.name||leaf.kind==='scalar'&&/^undefined[0-9]*$/i.test(leaf.name))return 'missing'
  if(source==='user'||source==='imported')return 'declared'
  return 'inferred'
}

export function typeOrigin(source,status,t){
  if(status==='missing'){
    if(source==='imported')return t('Imported · type unknown','Импорт · тип неизвестен')
    if(source==='user')return t('User · type unknown','Пользователь · тип неизвестен')
    return t('Ghidra · type unknown','Ghidra · тип неизвестен')
  }
  if(source==='imported')return t('Imported signature','Импорт сигнатуры')
  if(source==='user')return t('User declaration','Указано пользователем')
  if(source==='analysis')return t('Ghidra analysis','Анализ Ghidra')
  return t('Inferred by Ghidra','Предположение Ghidra')
}

// Compare only the observations at the same signature position. A matching
// byte count does not identify a type, and equal bodies do not transfer debug
// provenance from one program to another.
export function signaturePair(a,b){
  function read(info){
    if(!info||info.partial||!Array.isArray(info.variables)||!Array.isArray(info.types))return null
    const result=info.variables.filter(v=>v?.role==='return')
    const params=info.variables.filter(v=>v?.role==='parameter')
    if(result.length!==1||params.length>512||
        info.variables.some(v=>!['local','parameter','return'].includes(v?.role)))return null
    const type=i=>Number.isInteger(i)&&i>=0?info.types[i]:null
    const rows=[]
    for(const v of [...result,...params]){
      const outer=type(v.ref)
      if(!outer||typeof outer.name!=='string'||!outer.name||
          !['inferred','imported','user','analysis'].includes(v.source))return null
      const leaf=resolvedType(info,v.ref)
      if(!leaf)return null
      const status=typeStatus(leaf,v.source)
      const signed=status!=='missing'&&leaf.kind==='scalar'&&typeof leaf.signed==='boolean'?leaf.signed:null
      const bytes=Number.isSafeInteger(outer.size)&&outer.size>0?outer.size:null
      const marks=pointerEvidence(info,v)?.marks??[]
      rows.push({name:clean(v.name),type:clean(outer.name),ref:v.ref,bytes,signed,
        source:v.source,status,marks,debug:clean(outer.debug)})
    }
    return rows
  }
  const left=read(a?.type_info),right=read(b?.type_info)
  if(!left||!right)return {issue:'partial'}
  if(left.length!==right.length)return {issue:'arity',counts:[left.length-1,right.length-1]}
  const rows=left.map((item,pos)=>{
    const other=right[pos]
    const width=item.bytes!==null&&other.bytes!==null?item.bytes!==other.bytes:null
    const sign=item.signed!==null&&other.signed!==null?item.signed!==other.signed:null
    return {pos,sides:[item,other],width,sign}
  })
  return {rows}
}

// Links are indices rather than embedded type trees. A recursive field opens
// the existing type, and a bounded back stack records explicit navigation.
export function showTypes(container,detail,{uiText:t,div,el,span,button,rows,byteSize},state={}) {
  const data=detail.type_info
  const defs=list(data?.types)
  const variables=list(data?.variables)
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
  const signed=value=>typeof value?.signed==='boolean'?
    value.signed?t('signed','со знаком'):t('unsigned','без знака'):''
  const layouts=defs.flatMap((d,i)=>['struct','union'].includes(d.kind)?[i]:[])
  const duplicates=new Map()
  defs.forEach((d,i)=>duplicates.set(caption(i),(duplicates.get(caption(i))||0)+1))
  const display=i=>caption(i)+(duplicates.get(caption(i))>1?' · #'+(i+1):'')
  const chooser=el('select','input')
  chooser.setAttribute('aria-label',t('Inspect type','Открыть тип'))
  defs.forEach((d,i)=>{
    const option=el('option',null,[display(i),d.kind==='function'?'':size(d.size),signed(d),clean(d.debug)].filter(Boolean).join(' · '))
    option.value=i
    chooser.append(option)
  })
  const stack=state.stack??=[],body=div('type-details')
  const back=button('button',t('Previous type','Предыдущий тип'),()=>show(stack.pop(),false))
  let selected
  function link(i){
    if(!byIndex(i))return span('muted',caption(i))
    const item=button('link',display(i),()=>{
      show(i)
      chooser.focus({preventScroll:true})
      chooser.scrollIntoView({block:'nearest',inline:'nearest'})
    })
    item.title=t('Inspect ','Открыть ')+display(i)
    return item
  }
  function table(labels){
    const grid=el('table','type-members')
    const head=el('tr')
    for(const label of labels){
      const th=el('th',null,label);th.scope='col';head.append(th)
    }
    const tbody=el('tbody')
    grid.append(el('thead',null,head),tbody)
    body.append(div('type-scroll',grid))
    return tbody
  }
  const typeCell=ref=>el('td',null,link(ref),signed(byIndex(ref))&&span('type-sign',signed(byIndex(ref))))
  function show(i,remember=true) {
    if(!byIndex(i))return
    if(remember&&Number.isInteger(selected)&&selected!==i){
      stack.push(selected)
      if(stack.length>128)stack.shift()
    }
    back.disabled=!stack.length
    selected=i
    state.index=i
    chooser.value=i
    const value=defs[i]
    const kind={alias:'typedef',pointer:t('Pointer','Указатель'),array:t('Array','Массив'),
      struct:'struct',union:'union',enum:'enum',function:t('Function','Функция'),scalar:t('Value','Значение')}[value.kind]||t('Type','Тип')
    const title=div('type-heading',span('type-kind',kind),el('strong',null,display(i)))
    if(value.kind!=='function')title.append(span('address',size(value.size)))
    if(signed(value))title.append(span('type-sign',signed(value)))
    if(value.debug)title.append(span('type-debug',clean(value.debug)))
    body.replaceChildren(title)
    if(Object.hasOwn(value,'target')){
      const child={array:t('Elements','Элементы')+' × '+(Number.isSafeInteger(value.count)?value.count:'?'),pointer:t('Points to','Указывает на'),
        alias:t('Underlying type','Исходный тип')}[value.kind]
      const relation=div('type-heading',span('muted',child),link(value.target))
      if(value.kind==='array'&&Number.isSafeInteger(value.element_size)&&value.element_size>0)
        relation.append(span('muted',t('Stride ','Шаг ')+size(value.element_size)))
      body.append(relation)
    }
    if(value.kind==='enum') {
      const constants=list(value.values)
      const note=signed(value)?t('Signedness follows Ghidra’s interpretation of the values.',
        'Знаковость определена Ghidra по значениям.'):t('Signedness is unknown.','Знаковость не установлена.')
      body.append(div('type-note',note))
      if(constants.length){
        const tbody=table([t('Value','Значение'),t('Enumerator','Константа')])
        for(const {name,value} of constants){
          // Decimal strings preserve 64-bit values, including aliases.
          const valid=typeof value==='string'&&/^-?\d{1,20}$/.test(value)
          tbody.append(el('tr',null,el('td',null,valid?value:'—'),el('td',null,clean(name)||'—')))
        }
      }
      if(!constants.length||value.count>constants.length)
        body.append(div('type-note',t('Some values are unavailable.','Не все значения доступны.')))
    }
    if(value.kind==='function'){
      body.append(div('type-heading',span('muted',roles.return),link(value.return_ref)))
      const args=list(value.parameters)
      if(args.length){
        const tbody=table(['#',roles.parameter,t('Type','Тип')])
        args.forEach((arg,n)=>tbody.append(el('tr',null,
          el('td',null,String(n+1)),el('td',null,clean(arg.name)||'—'),typeCell(arg.ref))))
      }
      if(!args.length||value.count>args.length)
        body.append(div('type-note',t('The parameter list may be incomplete.','Список параметров может быть неполным.')))
      if(value.variadic===true)body.append(div('type-note',t('… · Variable arguments','… · Переменное число аргументов')))
    }
    if(list(value.members).length){
      const tbody=table([t('Offset','Смещение'),t('Member','Поле'),t('Type','Тип'),t('Size','Размер')])
      const layout=typeRows(value)
      for(const {field,gap,offset:at} of layout){
        const offset=Number.isSafeInteger(at)&&at>=0?'+0x'+at.toString(16):'—'
        if(gap){
          const label=el('td',null,t('Uncovered bytes','Байты без полей'))
          label.colSpan=2
          tbody.append(el('tr','type-gap',el('td',null,offset),label,el('td',null,size(gap.size))))
          continue
        }
        const bits=Number.isInteger(field.bits)
        const selected=state.member?.index===i&&state.member.offset===at&&state.member.name===field.name
        tbody.append(el('tr',selected?'highlight':null,
          el('td',null,offset+(bits&&Number.isInteger(field.bit_offset)?' · '+t('bit ','бит ')+field.bit_offset:'')),
          el('td',null,clean(field.name)||'—'),
          typeCell(field.ref),el('td',null,bits?field.bits+t(' bits',' бит'):size(field.size))))
      }
      if(layout.some(row=>row.gap))body.append(div('type-note',t(
        'Uncovered bytes may be alignment padding. Their purpose is unknown.',
        'Байты без полей могут служить для выравнивания. Их назначение неизвестно.')))
    }
    if(value.count>list(value.members).length&&['struct','union'].includes(value.kind))
      body.append(div('muted',t('Only some fields are shown.','Показана часть полей.')))
  }
  chooser.onchange=()=>show(Number(chooser.value))
  panel.append(div('type-nav',chooser,back),body)
  show(byIndex(state.index)?state.index:layouts[0]??variables[0]?.ref??0)
  if(data.partial)panel.append(div('muted',t('Partial type information','Сведения о типах неполные')))
  const status=v=>typeStatus(resolvedType(data,v.ref),v.source)
  if(variables.some(v=>status(v)!=='declared'))panel.append(div('type-limits',t(
    'Ghidra estimates can be inaccurate. For undefined types, a known size alone gives neither the original type nor its sign.',
    'Ghidra может ошибаться. Для undefined по одному размеру нельзя установить исходный тип и знак.')))
  const query=el('input','input')
  query.type='search'
  query.value=state.query||''
  query.placeholder=t('Filter variables by name or type','Поиск переменной по имени или типу')
  query.setAttribute('aria-label',query.placeholder)
  const matches=div('type-variables')
  const count=span('count','')
  function filter(){
    state.query=query.value
    const text=query.value.trim().toLowerCase()
    const visible=variables.filter(v=>[v.name,caption(v.ref),roles[v.role],...(pointerEvidence(data,v)?.marks||[])]
      .some(s=>clean(s).toLowerCase().includes(text)))
    // A direct jump may target a later page. Keep all variables accessible,
    // and move just the selected declaration into view on the first render.
    if(state.revealDwarf){
      const at=visible.findIndex(v=>pointerEvidence(data,v)?.param===state.revealDwarf)
      if(at>0)visible.unshift(...visible.splice(at,1))
      delete state.revealDwarf
    }
    count.textContent=visible.length+' / '+variables.length
    matches.replaceChildren()
    if(!visible.length)matches.append(span('muted',t('No matches','Совпадений нет')))
    rows(matches,visible,v=>{
      const d=byIndex(v.ref)
      const state=status(v)
      const provenance=span('type-source',typeOrigin(v.source,state,t))
      provenance.dataset.source=v.source
      provenance.dataset.status=state
      const row=div('type-row',div('type-var',span('muted',roles[v.role]),el('strong',null,clean(v.name))),
        div('type-var',link(v.ref),span('address',size(d?.size))),provenance)
      const evidence=pointerEvidence(data,v)
      if(evidence){
        const label=evidence.marks.join(' · ')||t('No qualifiers recorded','Квалификаторы не указаны')
        const details=el('details','qualifiers',el('summary',null,'DWARF · '+label),
          div('muted',t('Function DIE ','DIE функции ')+evidence.fn+' · '+t('Parameter DIE ','DIE параметра ')+evidence.param),
          div('muted',t('Each * dereferences the argument once. These records come from the embedded debug information.',
            'Каждая * означает одно разыменование аргумента. Данные получены из встроенной отладочной информации.')))
        details.dataset.parameter=clean(v.name)
        details.dataset.die=evidence.param
        row.append(details)
      }
      return row
    },48)
  }
  query.oninput=filter
  filter()
  panel.append(div('type-nav',query,count),matches,
    div('muted',t('Offsets and sizes are in bytes unless marked as bits. Inferred types may be incomplete.',
      'Смещения и размеры указаны в байтах, кроме помеченных битовых полей. Восстановленные типы могут быть неточны.')))
  return i=>{
    if(!container.isConnected||!byIndex(i))return
    show(i)
    chooser.focus({preventScroll:true})
    chooser.scrollIntoView({block:'nearest',inline:'nearest'})
  }
}
