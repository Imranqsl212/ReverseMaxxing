// SPDX-License-Identifier: MIT
// Operation evidence stays local to a recorded instruction. Neither a
// register extension nor pointer arithmetic selects a source declaration.
import {codeIndex,locate,markedText,queryURL,sameTarget,siteAddress,symbolNames,targetOf} from './deep-model.js'

const near=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max
const list=(items,min,max)=>Array.isArray(items)&&near(items.length,min,max)
const address=value=>typeof value==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]{0,15})$/.test(value)
const unique=values=>new Set(values).size===values.length
const match=(item,op)=>!!op&&item?.operation===op.id&&item.opcode===op.opcode&&
  item.address===op.address&&item.block===op.block
const actual=(row,body)=>!!targetOf(row)&&address(row.address)&&body?.status==='ok'&&body.high_available===true&&
  row.address===body.address&&row.rva===body.rva&&(body.module==null||body.module===row.module)
const raw=row=>typeof row?.bytes==='string'&&/^[0-9a-f]{2}( [0-9a-f]{2}){0,14}$/i.test(row.bytes)

// A parameter's width here describes a High P-code operand. Check a direct
// use against the recorded SSA input before offering a shortcut. In particular
// a shift's second input says nothing about the shifted value's signedness.
function parameterInput(site,item,ops,flow,index){
  const info=item.inferred,op=ops.get(site?.operation)
  if(!match(site,op)||site.relation!=='input'||site.bits!==info.bits||site.signed!==info.signed||
      typeof op.id!=='string'||op.id.split(':')[0]!==op.address||!/^0x[0-9a-f]{1,16}:-?\d{1,10}$/.test(op.id)||
      typeof op.opcode!=='string'||!near(op.width,8,32768)||op.width%8||
      site.output_bits!==op.width||!address(op.address)||!raw(index.listing[index.rows.get(op.address)])||
      !list(site.via,0,12)||!unique(site.via))return false
  const code=op.opcode,bits=site.bits,args=flow.get(op.id)?.inputs
  const compare=/^INT_S?LESS(EQUAL)?$/.test(code),divide=/^INT_S?(DIV|REM)$/.test(code)
  const shift=code==='INT_RIGHT'||code==='INT_SRIGHT',extend=code==='INT_ZEXT'||code==='INT_SEXT'
  if(!compare&&!divide&&!shift&&!extend&&code!=='FLOAT_INT2FLOAT')return false
  const n=compare||divide||shift?2:1
  if(!list(args,n,n)||!near(site.input,0,shift?0:n-1)||!args.every(a=>near(a?.bits,8,32768)&&a.bits%8===0)||
      (code.startsWith('INT_S')||code==='FLOAT_INT2FLOAT')!==info.signed||
      (compare||divide)&&!args.every(a=>a?.bits===bits)||compare&&op.width!==8||
      (divide||shift)&&op.width!==bits||extend&&!(op.width>bits))return false
  let arg=args[site.input]
  for(const id of site.via){
    const copy=ops.get(id),inputs=flow.get(id)?.inputs
    if(!arg||arg.source!==id||arg.bits!==bits||'parameter' in arg||'raw' in arg||
        copy?.opcode!=='COPY'||copy.width!==bits||!list(inputs,1,1))return false
    arg=inputs[0]
  }
  return arg?.parameter===item.index&&arg.bits===bits&&!('source' in arg)&&!('raw' in arg)&&
    (arg.path===undefined||list(arg.path,0,8)&&arg.path.every(step=>step==='COPY'))
}

export function inputSites(row,body,index,ops){
  const result=new Map()
  if(!actual(row,body)||!body.facts?.enabled||!list(body.facts.values,1,128)||
      !list(body.parameters,1,256)||!list(body.high_operations,1,1024)||
      body.flow?.version!==1||body.flow.partial||!list(body.flow.operations,1,1024))return result
  const flow=new Map(body.flow.operations.map(o=>[o?.id,o]))
  const params=new Map(body.parameters.map(p=>[p?.index,p]))
  ops??=new Map(body.high_operations.map(o=>[o?.id,o]))
  if(flow.size!==body.flow.operations.length||ops.size!==body.high_operations.length||
      params.size!==body.parameters.length||flow.has(undefined)||ops.has(undefined))return result
  index??=codeIndex(body)
  for(const item of body.facts.values){
    const info=item?.inferred
    if(item?.role!=='parameter'||item.status!=='observed'||info?.basis!=='input'||info.kind!=='integer'||
        typeof info.signed!=='boolean'||!near(item.index,0,255)||!list(item.sites,1,16)||
        !near(info.bits,8,64)||info.bits%8||params.get(item.index)?.size!==info.bits/8)continue
    const site=item.sites.find(s=>parameterInput(s,item,ops,flow,index))
    if(site)result.set(item,site)
  }
  return result
}

// The service verifies the instruction encoding. Check the saved listing,
// destination and widths against that receipt before presenting a summary.
function registerRead(item,row){
  const {mnemonic,destination,read_bits:read,write_bits:write,extension}=item
  if(!raw(row)||typeof row.mnemonic!=='string'||typeof row.text!=='string'||row.text.length>192||
      row.mnemonic.toLowerCase()!==mnemonic||typeof destination!=='string'||![8,16].includes(read)||
      ![32,64].includes(write)||!['sign','zero'].includes(extension))return false
  const parsed=/^([a-z0-9]+)\s+([a-z0-9]+)\s*,\s*(.+)$/.exec(row.text.trim().toLowerCase())
  if(!parsed||parsed[1]!==mnemonic||parsed[2]!==destination)return false
  const signed=extension==='sign'
  if(mnemonic==='movsx'||mnemonic==='movzx'){
    const reg=write===32?/^(?:e[acdb]x|e[bs]p|e[sd]i|r(?:[89]|1[0-5])d)$/:/^r(?:[acdb]x|[bs]p|[sd]i|[89]|1[0-5])$/
    return signed===(mnemonic==='movsx')&&reg.test(destination)&&
      (read===8?/^byte\s+ptr\s+\[.+\]$/:/^word\s+ptr\s+\[.+\]$/).test(parsed[3])
  }
  return row.bytes.length===11&&/^[wx](?:[0-9]|[12][0-9]|30)$/.test(destination)&&
    destination[0]===(write===32?'w':'x')&&(signed||write===32)&&
    ['ldr','ldur'].some(prefix=>prefix+(signed?'s':'')+(read===8?'b':'h')===mnemonic)
}

function linkedAddress(item,ops,flow){
  const {address_path:keys,site,parameter}=item
  if(!list(keys,1,12)||keys[0]!==site.operation||!unique(keys))return false
  return keys.every((key,i)=>{
    const op=ops.get(key),args=flow.get(key)?.inputs
    if(!list(args,1,3)||!op||!address(op.address))return false
    if(i&&(!['INT_ADD','INT_SUB','PTRADD','PTRSUB','CAST','COPY'].includes(op.opcode)||op.width!==64))return false
    const input=x=>x?.bits===64&&(i===keys.length-1?x.parameter===parameter:x.source===keys[i+1])
    if(!i)return args.length===2&&input(args[1])
    return input(args[0])||op.opcode==='INT_ADD'&&input(args[1])
  })
}

// A return can merge several paths, including repeated zero inputs.
// Traverse recorded operands only, bounded by the service's own limit.
function linkedReturn(item,ops,flow,validSite){
  const {terminal,site,read_bits:bits,destination}=item
  if(!terminal)return terminal==null
  const {scope,via,return_site:ret,stores,zero_inputs:zeros}=terminal
  if(scope!=='loaded-path'||!['w0','x0','eax','rax'].includes(destination)||!list(via,1,16)||!unique(via)||
      !validSite(ret)||ret.opcode!=='RETURN'||!match(ret,ops.get(ret.operation))||
      !near(zeros,0,16)||!list(stores,0,1)||!stores.every(s=>validSite(s)&&s.opcode==='STORE'&&
        match(s,ops.get(s.operation))&&BigInt(s.address)>BigInt(site.address)&&BigInt(s.address)<BigInt(ret.address))||
      BigInt(ret.address)<=BigInt(site.address))return false
  const args=flow.get(ret.operation)?.inputs
  if(!list(args,2,2))return false
  const todo=[args[1]],seen=new Set()
  let zero=0,steps=0
  while(todo.length){
    const arg=todo.pop()
    if(++steps>16||arg?.bits!==bits)return false
    if(arg.raw==='0x0'){zero++;continue}
    const key=arg.source,op=ops.get(key)
    if(!op||op.width!==bits||!address(op.address))return false
    seen.add(key)
    if(key===site.operation)continue
    const inputs=flow.get(key)?.inputs
    if(!['MULTIEQUAL','COPY'].includes(op.opcode)||!list(inputs,1,16))return false
    todo.push(...inputs)
  }
  return seen.has(site.operation)&&seen.size===via.length&&via.every(key=>seen.has(key))&&zero===zeros
}

export function readEvidence(item,{detail,ops},validSite){
  const body=detail?.body,row=detail?.function,site=item.site
  if(item.kind!=='read-conversion'||!actual(row,body)||row.status!=='ok'||!list(body.high_operations,1,1024)||
      ops?.size!==body.high_operations.length||!Array.isArray(body.instructions)||!body.facts?.enabled||
      !Array.isArray(body.facts.fields)||body.flow?.version!==1||body.flow.partial||!list(body.flow.operations,1,1024)||
      !near(item.parameter,0,126)||!near(item.offset,0,1<<24)||!(item.scale===null||near(item.scale,1,65536))||
      !validSite(site)||site.opcode!=='LOAD'||!match(site,ops.get(site.operation))||
      ops.get(site.operation).width!==item.read_bits)return false
  const fields=body.facts.fields.filter(field=>field?.operation===site.operation)
  const [field]=fields
  if(fields.length!==1||field.kind!=='read'||field.overlap!==false||field.address!==site.address||
      field.parameter!==item.parameter||field.size!==item.read_bits/8||field.offset!==item.offset||field.scale!==item.scale)return false
  const lines=body.instructions.filter(row=>row?.address===site.address)
  const flow=new Map(body.flow.operations.map(op=>[op?.id,op]))
  return lines.length===1&&registerRead(item,lines[0])&&!flow.has(undefined)&&flow.size===body.flow.operations.length&&
    linkedAddress(item,ops,flow)&&linkedReturn(item,ops,flow,validSite)
}

// Only compare validated observations when the recorded operands prove
// LOAD -> extension -> RETURN. A shared address alone is insufficient.
export function returnWidths(packet,detail){
  if(!packet||packet.partial!==false||packet.reasons.length)return null
  const reads=packet.items.filter(item=>item.kind==='read-conversion')
  const results=packet.items.filter(item=>item.kind==='return-conversion')
  if(reads.length!==1||results.length!==1)return null
  const [read]=reads,[result]=results,{body}=detail
  if(read.terminal||read.read_bits!==result.input_bits||read.write_bits===result.output_bits||
     result.sites.length!==1||result.returns.length!==1)return null
  const [convert]=result.sites,[exit]=result.returns
  if(convert.address!==read.site.address||convert.block!==read.site.block||
     convert.opcode!==(read.extension==='sign'?'INT_SEXT':'INT_ZEXT'))return null
  const ops=body.high_operations,flow=body.flow.operations
  const step=ops.find(op=>op.id===convert.operation)
  const value=flow.find(op=>op.id===convert.operation)?.inputs
  const returned=flow.find(op=>op.id===exit.operation)?.inputs
  if(!match(convert,step)||step.width!==result.output_bits||ops.filter(op=>op.opcode==='RETURN').length!==1||
     !list(value,1,1)||!list(returned,2,2))return null
  const from=(arg,id,width)=>arg?.source===id&&arg.bits===width&&arg.raw==null&&arg.parameter==null
  if(!from(value[0],read.site.operation,read.read_bits)||!from(returned[1],convert.operation,step.width))return null
  return {address:convert.address,destination:read.destination,instruction:read.mnemonic,
    written:read.write_bits,operation:convert.opcode,returned:step.width}
}

export function subrangeEvidence(item,{edge,operation,site},validSite){
  const {source,target}=edge||{}
  const {call,via,sites,delta}=item
  const limit=1<<20
  if(item.kind!=='forwarded-subrange'||!targetOf(source)||!targetOf(target)||source.module!==target.module||
      source.rva===target.rva||!address(target.address)||!address(source.address)||edge.kind!=='direct'||
      edge.status!=='linked'||edge.computed||edge.truncated||edge.conflicts?.length||edge.candidates?.length||
      !validSite(call)||call.opcode!=='CALL'||call.operation!==operation||call.address!==site||
      siteAddress(source,edge.site)!==site||target.address!==item.target||siteAddress(source,target.rva)!==item.target||
      item.bits!==64||!near(item.caller_parameter,0,126)||!near(item.callee_parameter,0,126)||
      !near(delta,1,limit)||typeof item.cast!=='boolean'||!list(via,1,8)||!via.every(validSite)||
      !list(sites,2,8)||!sites.every(validSite))return false
  const sums=via.filter(s=>!['COPY','CAST'].includes(s.opcode))
  return sums.length===1&&['INT_ADD','PTRADD','PTRSUB'].includes(sums[0].opcode)&&
    (item.cast||via.every(s=>s.opcode!=='CAST'))&&unique([...via,call].map(s=>s.operation))&&
    unique(sites.map(s=>s.operation))&&new Set(sites.map(s=>s.offset)).size>=2&&
    sites.every(s=>s.opcode==='LOAD'&&near(s.offset,0,limit)&&[1,2,4,8].includes(s.size_bytes)&&
      s.caller_offset===delta+s.offset&&s.caller_offset+s.size_bytes<=limit)&&
    sites.every(a=>sites.every(b=>a.offset===b.offset?a.size_bytes===b.size_bytes:
      a.offset+a.size_bytes<=b.offset||b.offset+b.size_bytes<=a.offset))
}

// Keep a small view of the instruction linked by the operation. The
// operation's line numbers are hints. Only the shared token mapper can
// promote a line to a verified pseudocode link.
export function operationWindow(row,site,detail){
  const body=detail?.body,fn=detail?.function
  if(!actual(row,body)||!sameTarget(row,fn)||fn?.address!==row.address||fn.status!=='ok'||
      !list(body.high_operations,1,1024)||!Array.isArray(body.instructions)||!address(site?.address))return null
  const ops=body.high_operations.filter(op=>op?.id===site.operation)
  if(ops.length!==1||!match(site,ops[0])||(site.size_bytes!=null&&ops[0].width!==site.size_bytes*8))return null
  if(site.target!=null){
    const calls=body.flow?.operations
    if(!Array.isArray(calls)||site.opcode!=='CALL'||
       calls.filter(op=>op?.id===site.operation&&op.target===site.target).length!==1)return null
  }
  try{
    const index=codeIndex(body)
    const {instructions,lines}=locate(index,'address',site.address)
    if(instructions.size!==1)return null
    const [selected]=instructions
    const instruction=index.listing[selected]
    if(instruction.address!==site.address)return null
    const complete=row=>raw(row)&&typeof row.text==='string'&&!!row.text.trim()
    const listing=complete(instruction)?index.listing.slice(Math.max(0,selected-1),selected+2).filter(complete):[]
    const source=[...lines].sort((a,b)=>a[0]-b[0]).slice(0,3).map(([line,ranges])=>({
      line:line+1,parts:markedText(index.source[line],ranges)
    }))
    return {listing,source,count:lines.size}
  }catch{return null}
}

function bookmark(trigger){
  const nodes=['.dpa-inspect-scroll','.dpa-reader'].map(css=>trigger.closest(css)).filter(Boolean)
  const positions=nodes.map(node=>[node,node.scrollTop,node.scrollLeft])
  return ()=>{
    if(!trigger.isConnected)return
    trigger.focus({preventScroll:true})
    for(const [node,top,left] of positions){
      if(node.isConnected){node.scrollTop=top;node.scrollLeft=left}
    }
  }
}

export function createOperations(React,{t,button,tag,number,size,bits,name,useRead,Explore}){
  const {createElement:h,Fragment,useLayoutEffect,useRef,useState,useMemo,useId}=React
  function Peek({path,row,site,detail,close,id}){
    const host=useRef(null)
    const url=!detail&&/^\/deep\/[a-f0-9]{32}$/.test(path)&&targetOf(row)?
      queryURL(path+'/function',{...targetOf(row),refine:false}):null
    const {data,error,loading}=useRead(url)
    const result=useMemo(()=>error?null:operationWindow(row,site,detail||data),[row,site,detail,data,error])
    useLayoutEffect(()=>{
      host.current?.focus({preventScroll:true})
      host.current?.scrollIntoView({block:'nearest'})
    },[])
    return h('section',tag('operation-window',{id,ref:host,className:'dpa-operation-window',tabIndex:-1,
      'data-module':row.module,'data-rva':row.rva,'data-address':site.address,'data-operation':site.operation,
      'aria-label':t('Instruction evidence','Данные инструкции')+' · '+site.address,
      onKeyDown:e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close()}}}),
      h('div',{className:'dpa-head'},
        h('strong',null,symbolNames(row).display||row.rva),
        button(loading?t('Stop','Остановить'):t('Back to observation','К наблюдению'),close,
          tag('operation-back',{className:'dpa-link','aria-keyshortcuts':'Escape'}))),
      h('small',null,row.module_name||row.module.slice(0,10),' · RVA ',row.rva,' · ',site.opcode,' · ',site.address),
      loading?h('p',{role:'status'},t('Checking the recorded body…','Сверяем сохранённое тело…')):
        !result?h('p',{role:'alert',className:'dpa-warn'},t('Could not match this operation to the selected function.',
          'Не удалось сверить эту операцию с выбранной функцией.')):
          h(Fragment,null,
            result.listing.length?h('div',{className:'dpa-operation-lines','aria-live':'polite'},
              ...result.listing.map((line,i)=>h('code',{key:i,'data-address':line.address,
                'aria-current':line.address===site.address?'location':undefined},line.address,'  ',line.text,
                line.address===site.address&&h('small',null,line.bytes)))):
              h('p',{className:'dpa-warn',role:'status'},t('The operation matches. Instruction bytes or text are unavailable.',
                'Операция совпала. Нет байтов или текста инструкции.')),
            result.source.length?h(Fragment,null,
              h('small',null,t('Linked lines','Связанные строки'),' · ',number(result.source.length),' / ',number(result.count)),
              ...result.source.map(line=>h('code',{key:line.line,'data-line':line.line},'L',line.line,'  ',
                ...line.parts.map(({text,marked},i)=>marked?h('mark',{key:i},text):text)))):
              h('small',null,t('No verified pseudocode link.','Нет проверенной привязки к псевдокоду.'))))
  }

  return function Operation({item,path,detail,edge,ops}){
    const [opened,show]=useState(null),restore=useRef(null),id=useId()
    useLayoutEffect(()=>{
      if(!opened&&restore.current){
        restore.current()
        restore.current=null
      }
    },[opened])
    const close=()=>{
      restore.current=opened?.restore
      show(null)
    }
    const parameter=n=>name('parameter')+' '+number(n+1)
    const bytes=n=>number(n)+t(' B',' Б')
    const offset=n=>'+'+bytes(n)
    const via=key=>{
      const op=ops.get(key)
      return {operation:key,opcode:op.opcode,address:op.address,block:op.block}
    }
    function link(site,row=detail?.function,mnemonic){
      const key=[path,row.module,row.rva,row.address,site.address,site.operation].join('|')
      const active=opened?.key===key&&opened.item===item
      const text=[mnemonic,site.opcode,site.address].filter(Boolean).join(' · ')
      return h('div',{key,className:'dpa-operation-point'},
        button(text,e=>active?close():show({key,item,restore:bookmark(e.currentTarget)}),
          tag('observation-site',{className:'dpa-link','data-operation':site.operation,
            'data-module':row.module,'data-rva':row.rva,'data-address':site.address,title:site.operation,
            'aria-expanded':active,'aria-controls':active?id:undefined,
            'aria-label':[t('Show instruction','Показать инструкцию'),symbolNames(row).display||row.rva,text,site.operation].join(' · ')})),
        active&&h(Peek,{path,row,site,detail,close,id,key}))
    }
    if(item.kind==='forwarded-subrange'){
      const {source,target}=edge
      return h('article',{className:'dpa-fact dpa-operation','data-observation':item.kind,'data-delta':item.delta},
        h('strong',null,name(item.kind),' · ',bits(item.bits)),
        h('p',null,symbolNames(source).display||source.rva,' · ',parameter(item.caller_parameter),' ',offset(item.delta),
          ' → ',symbolNames(target).display||target.rva,' · ',parameter(item.callee_parameter)),
        h('small',null,t('This is address arithmetic in the operation model. The object layout and source types remain unknown.',
          'В модели операций виден расчёт адреса. Устройство объекта и исходные типы не установлены.')),
        item.cast&&h('small',null,t('The address passes through a cast.','В расчёте адреса есть приведение типа.')),
        ...item.via.map(site=>link(site,source)),link({...item.call,target:item.target},source),
        h('strong',null,t('Reads in the destination','Чтение в целевой функции')),
        ...item.sites.map(site=>h('div',{key:site.operation,className:'dpa-subrange',
          'data-caller-offset':site.caller_offset,'data-offset':site.offset},
          h('p',null,t('Source','Источник'),' ',offset(site.caller_offset),' → ',t('Destination','Цель'),' ',offset(site.offset),
            ' · ',size(site.size_bytes)),link(site,target))))
    }
    const {site,terminal}=item
    const field=detail.body.facts.fields.find(f=>f.operation===site.operation)
    const different=typeof field.signed==='boolean'&&field.signed!==(item.extension==='sign')
    const extra=[...new Set([...item.address_path.slice(1).reverse(),...terminal?.via||[]])].filter(key=>key!==site.operation)
    return h('article',{className:'dpa-fact dpa-operation','data-observation':item.kind,
      'data-extension':item.extension,'data-offset':item.offset},
      h('strong',null,name(item.kind)),
      h('p',null,parameter(item.parameter),' ',offset(item.offset),item.scale!=null&&
        (' + '+t('index','индекс')+' × '+bytes(item.scale))),
      h('p',null,name(item.extension==='sign'?'sign-extend':'zero-extend'),' · ',bits(item.read_bits),' → ',
        h('code',null,item.destination),' · ',bits(item.write_bits)),
      link(site,detail.function,item.mnemonic),
      h('small',null,t('The register write does not establish a field declaration.',
        'Запись в регистр не определяет исходный тип поля.')),
      different&&h('p',{className:'dpa-warn'},t('A later operation uses a different sign.',
        'В последующей операции знаковость отличается.')),
      terminal&&h(Fragment,null,
        h('p',null,t('The loaded value reaches a return on one path. The ABI return width is unknown.',
          'На одном пути прочитанное значение участвует в возврате. Ширина результата по ABI не установлена.')),
        terminal.zero_inputs>0&&h('small',null,t('Zero inputs to the merge','Нулевые входы слияния'),' · ',number(terminal.zero_inputs)),
        ...terminal.stores.map(s=>link(s)),link(terminal.return_site)),
      extra.length>0&&h('details',null,h('summary',null,t('Other operations','Связанные операции'),' · ',number(extra.length)),
        ...extra.map(key=>link(via(key)))),
      h(Explore,{operation:site.operation}))
  }
}
