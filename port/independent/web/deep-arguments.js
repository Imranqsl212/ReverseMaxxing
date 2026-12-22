// SPDX-License-Identifier: MIT
// Bind the server's bounded argument observation to three current function pages.
// These checks establish which saved instructions to display, never runtime state.
import {targetOf,siteAddress,sameTarget,queryURL,symbolNames} from './deep-model.js'

const hex=value=>typeof value==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]{0,15})$/.test(value)
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
const point=row=>!!targetOf(row)&&hex(row.rva)&&hex(row.address)&&digest(row.module_sha256)
const located=(a,b)=>!!targetOf(a)&&sameTarget(a,b)&&a.address===b.address
const list=(xs,n)=>Array.isArray(xs)&&xs.length===n
const finite=(xs,n)=>Array.isArray(xs)&&xs.length<=n
const index=n=>Number.isSafeInteger(n)&&n>0
const compare=code=>code==='INT_LESS'||code==='INT_LESSEQUAL'
const literal=(s,bits)=>hex(s)&&BigInt(s)<(1n<<BigInt(bits))
const sameWord=(arg,bits)=>arg?.bits===bits&&arg.parameter===0&&arg.cast==null&&arg.source==null&&arg.raw==null
const origin=(page,ref,thunk)=>{
  const row=page?.function,b=page?.body
  return point(ref)&&located(row,ref)&&row.module_sha256===ref.module_sha256&&row.status==='ok'&&
    row.architecture==='arm64'&&['Mach-O','PE'].includes(row.format)&&row.thunk===thunk&&
    b?.status==='ok'&&b.rva===ref.rva&&b.address===ref.address&&hex(b.imagebase)&&
    BigInt(b.imagebase)+BigInt(ref.rva)===BigInt(ref.address)&&!b.clipped&&!b.listing_clipped&&
    (!b.module_sha256||b.module_sha256===row.module_sha256)&&(!b.module||b.module===row.module)
}
const matchesEdge=(page,from,to,kind,id,site)=>{
  const [edge]=list(page?.outgoing,1)?page.outgoing:[]
  return !page?.more_outgoing&&index(id)&&edge?.id===id&&edge.kind===kind&&edge.site===site&&
    edge.status==='linked'&&edge.computed===false&&edge.truncated===false&&list(edge.conflicts,0)&&
    located(edge.source,from)&&located(edge.target,to)&&!!edge.symbol&&typeof edge.symbol==='string'
}
function operations(body,bits){
  const {flow,high_operations:ops,instructions,line_map:map}=body
  if(!list(body.parameters,1)||body.parameters[0]?.size!==bits/8||
    flow?.version!==1||flow.partial!==false||!finite(ops,64)||!list(flow.operations,ops.length)||
    !finite(instructions,128)||!finite(map,512)||body.evidence_limits?.length||body.call_supplement)return
  const table=new Map(),wires=new Map(),rows=new Map()
  for(const op of ops){
    if(!op?.id||table.has(op.id))return
    table.set(op.id,op)
  }
  for(const wire of flow.operations){
    if(!table.has(wire?.id)||wires.has(wire.id)||!Array.isArray(wire.inputs))return
    wires.set(wire.id,wire)
  }
  for(const row of instructions){
    if(!hex(row?.address)||rows.has(row.address))return
    rows.set(row.address,row)
  }
  function site(s,mnemonics){
    const op=table.get(s?.operation),row=rows.get(s?.address)
    if(!op||op.opcode!==s.opcode||op.block!==s.block||op.address!==s.address||
       !mnemonics.includes(row?.mnemonic)||!row.text?.startsWith?.(row.mnemonic+' ')||
       !/^(?:[0-9a-fA-F]{2} ){3}[0-9a-fA-F]{2}$/.test(row.bytes))return
    const lines=[...new Set(map.filter(x=>x?.address===s.address&&index(x.line)).map(x=>x.line))]
      .sort((a,b)=>a-b).slice(0,8)
    if(!list(s.lines,lines.length)||!lines.every((n,i)=>n===s.lines[i]))return
    return {op,row,wire:wires.get(op.id)}
  }
  return {site,wires}
}
function pair(site,bits,wire){
  const position=site.parameter_input
  if(![0,1].includes(position)||!list(wire.inputs,2)||!literal(site.constant,bits)||
    !sameWord(wire.inputs[position],bits))return false
  const other=wire.inputs[1-position]
  return other?.bits===bits&&other.raw===site.constant&&other.source==null&&other.parameter==null&&other.cast==null
}
function maskValue(site,bits){
  if(!literal(site?.constant,bits))return false
  const n=BigInt(site.constant)
  return n>0n&&n<(1n<<BigInt(bits))-1n&&(n&(n+1n))===0n
}
function predicate(s,mask){
  if(!mask||!compare(s.opcode))return 'unknown'
  const bound=BigInt(s.constant)+BigInt(s.opcode==='INT_LESS'?s.parameter_input:1-s.parameter_input)
  if(BigInt(mask.constant)>=bound)return 'unknown'
  return s.parameter_input?'false':'true'
}

// Perform local checks first. Do not open additional pages on selection.
export function argumentSource(item,detail){
  if(item?.kind!=='provider-argument'||item.scope!=='argument-use-only')return false
  const {source,bridge,target,call,mask,bits,uses}=item
  if(![32,64].includes(bits)||item.caller_parameter!==0||item.callee_parameter!==0||
    !origin(detail,source,false)||!point(bridge)||!point(target)||!index(bridge.edge)||
    source.module!==bridge.module||source.rva===bridge.rva||source.module_sha256!==bridge.module_sha256||
    source.module===target.module||source.module_sha256===target.module_sha256||bridge.site!==bridge.rva||
    siteAddress(source,bridge.rva)!==bridge.address||call?.opcode!=='CALL'||!hex(call.site)||
    siteAddress(source,call.site)!==call.address||!matchesEdge(detail,source,bridge,'direct',call.edge,call.site)||
    !list(detail.outgoing[0].candidates,0)||detail.outgoing[0].via_thunk!==bridge.rva||
    detail.body.facts?.enabled!==true||detail.body.facts.partial!==false||
    !finite(uses,4)||!uses.length||!uses.every(s=>hex(s?.address)&&literal(s.constant,bits)))return false
  const flow=operations(detail.body,bits),entry=flow?.site(call,['bl'])
  if(!entry||entry.wire.target!==bridge.address||!list(entry.wire.inputs,2)||
    entry.wire.inputs[0]?.bits!==64||flow.wires.size!==(mask?3:2))return false
  const arg=entry.wire.inputs[1]
  if(mask===null)return item.transfer==='forwarded'&&sameWord(arg,bits)
  if(item.transfer!=='mask'||mask?.opcode!=='INT_AND'||!maskValue(mask,bits)||!list(mask.range,2)||
    mask.range[0]!=='0'||mask.range[1]!==String(BigInt(mask.constant))||mask.block!==call.block||
    !hex(mask.address)||BigInt(mask.address)+4n!==BigInt(call.address)||arg?.bits!==bits||
    arg.source!==mask.operation||arg.parameter!=null||arg.cast!=null||arg.raw!=null)return false
  const m=flow.site(mask,['and'])
  return !!m&&m.op.width===bits&&pair(mask,bits,m.wire)
}

function provider(item,detail,stub,target){
  const {source,bridge}=item
  if(!origin(stub,bridge,true)||!origin(target,item.target,false)||!target.function.exported||
    stub.function.format!==detail.function.format||target.function.format!==detail.function.format||
    !matchesEdge(stub,bridge,item.target,'import',bridge.edge,bridge.site))return
  const edge=stub.outgoing[0],name=detail.outgoing[0].symbol
  if(edge.origin!=='Ghidra thunk'||edge.via_thunk!==bridge.rva||edge.symbol!==name||
    target.function.name!==name||!list(edge.candidates,1)||!list(edge.declarations,1))return
  const c=edge.candidates[0],d=edge.declarations[0]
  if(!located(c,item.target)||c.mid!==item.target.module||c.known_function!==true||c.catalog_status!=='ready'||
    c.library_origin!=='install-name'||c.architecture!=='arm64'||c.format!==target.function.format||
    c.symbol!==name||d?.symbol!==name||!edge.library||edge.library!==d.library||c.library!==d.library||
    d.origin!==(c.format==='PE'?'PE import table':'Mach-O nlist')||d.origin!==edge.declaration)return
  const rows=stub.body.instructions
  if(!list(rows,3)||!rows.every((row,i)=>hex(row?.address)&&BigInt(row.address)===BigInt(bridge.address)+4n*BigInt(i)&&
    row.mnemonic===['adrp','ldr','br'][i]&&/^(?:[0-9a-fA-F]{2} ){3}[0-9a-fA-F]{2}$/.test(row.bytes))||
    !/^adrp x16,0x[0-9a-f]+$/.test(rows[0].text)||!/^ldr x16,\[x16(?:, #0x[0-9a-f]+)?\]$/.test(rows[1].text)||
    rows[2].text!=='br x16'||source.module!==stub.function.module)return
  return edge
}
const mnemonics={INT_DIV:['udiv'],INT_AND:['and'],INT_RIGHT:['lsr'],INT_LESS:['cmp','subs'],INT_LESSEQUAL:['cmp','subs']}
export function argumentEvidence(item,detail,stub,target){
  if(!argumentSource(item,detail))return null
  const edge=provider(item,detail,stub,target)
  if(!edge)return null
  const {bits,uses,mask}=item
  const flow=operations(target.body,bits)
  if(!flow)return null
  const keys=new Set()
  for(const wire of flow.wires.values()){
    for(const input of wire.inputs)if(input?.parameter===0)keys.add(wire.id)
  }
  if(keys.size!==uses.length)return null
  const instructions=[]
  for(const s of uses){
    if(!Object.hasOwn(mnemonics,s.opcode)||!keys.delete(s.operation))return null
    const at=flow.site(s,mnemonics[s.opcode])
    if(!at||!pair(s,bits,at.wire)||at.op.width!==(compare(s.opcode)?8:bits)||
      s.condition!==predicate(s,mask))return null
    const n=BigInt(s.constant)
    if((s.opcode==='INT_AND'&&!maskValue(s,bits))||
      (['INT_RIGHT','INT_DIV'].includes(s.opcode)&&(s.parameter_input!==0||n===0n))||
      (s.opcode==='INT_RIGHT'&&n>=BigInt(bits)))return null
    instructions.push(at.row)
  }
  return {edge,instructions}
}

const signs={INT_AND:'&',INT_DIV:'÷',INT_LESS:'<',INT_LESSEQUAL:'≤',INT_RIGHT:'>>'}
export function argumentExpression(op){
  const values=['x',op.constant]
  if(op.parameter_input===1)values.reverse()
  return values.join(' '+signs[op.opcode]+' ')
}

export function createArgument(React,{t,tag,button,bits,useRead,Fold,Reference,ObservationSite}){
  const {createElement:h,useMemo}=React
  const message=text=>h('p',{className:'dpa-dim'},text)
  function Verified({item,detail,path,visit,jump}){
    // Both reads are scoped to the current project and are cancelled on close.
    const url=row=>/^\/deep\/[a-f0-9]{32}$/.test(path)&&targetOf(row)?
      queryURL(path+'/function',{...targetOf(row),refine:false}):null
    const stub=useRead(url(item.bridge)),provider=useRead(url(item.target))
    const proof=useMemo(()=>argumentEvidence(item,detail,stub.data,provider.data),
      [item,detail,stub.data,provider.data])
    if(stub.error||provider.error)return h('div',{role:'alert',className:'dpa-warn'},
      t('Could not read both functions.','Не удалось прочитать обе функции.'),
      button(t('Retry','Повторить'),()=>{stub.retry();provider.retry()},tag('argument-retry',{className:'dpa-link'})))
    if(stub.loading||provider.loading)return h('p',{role:'status'},
      t('Matching the import stub and library function…','Сверяем переход импорта и функцию библиотеки…'))
    if(!proof)return h('p',tag('argument-mismatch',{role:'alert',className:'dpa-warn'}),
      t('These pages do not support the same argument path.','Данные функций не подтверждают общий путь аргумента.'))
    const {mask,call,uses}=item,row=provider.data.function,bridge=stub.data.function
    const site=(item,refRow)=>h(ObservationSite,{item,refRow,jump,visit})
    return h('article',tag('argument-evidence',{className:'dpa-fact','data-transfer':item.transfer,
      'data-module':row.module,'data-rva':row.rva}),
      h('strong',null,t('First argument','Первый аргумент'),' · ',bits(item.bits)),
      mask?h('div',null,h('code',null,'x & ',mask.constant,' → [0, ',mask.range[1],']'),site(mask)):
        message(t('Passed through without a mask.','Передан без маски.')),
      site(call),
      h('small',null,t('Import stub','Переход импорта'),' · ',proof.edge.declaration),
      h(Reference,{row:bridge,visit,action:'argument-bridge'}),
      h('small',null,t('Library export','Экспорт библиотеки'),' · ',proof.edge.library),
      h(Reference,{row,visit,action:'argument-target'}),
      message(t('Here x is the value received by the library. Operations use unsigned values.',
        'Здесь x — значение на входе библиотеки. Операции используют беззнаковые значения.')),
      ...uses.map((s,i)=>h('section',tag('argument-use',{key:s.operation,'data-condition':s.condition}),
        h('strong',null,h('code',null,argumentExpression(s))),
        compare(s.opcode)&&h('span',null,' · ',s.condition==='unknown'?t('Outcome unknown','Исход неизвестен'):
          s.condition==='true'?t('True for this range','Истинно в этом диапазоне'):t('False for this range','Ложно в этом диапазоне')),
        site(s,row),h('code',null,proof.instructions[i].text))),
      message(t('Constants above come from High P-code. The instruction may use another immediate. This static path does not establish which code ran.',
        'Константы в выражениях взяты из High P-code. У инструкции может быть другой операнд. Статический путь не доказывает, какой код выполнялся.')),
      h(Fold,{title:t('File identities','Контрольные суммы файлов')},()=>h('div',{className:'dpa-operation-lines'},
        ...[detail.function,row].map(fn=>h('code',{key:fn.module},fn.module_name,' · ',symbolNames(fn).display,
          ' · SHA-256 ',fn.module_sha256)))))
  }
  return function ArgumentPath(props){
    return h('div',{'data-observation':'provider-argument'},
      h(Fold,{title:t('Check the first argument across modules','Проверить первый аргумент между модулями'),
        tagName:'argument-open'},()=>h(Verified,props)))
  }
}
