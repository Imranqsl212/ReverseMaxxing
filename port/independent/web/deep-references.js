// SPDX-License-Identifier: MIT
import {canonicalRva,loaderImport,sameTarget,siteAddress,targetOf} from './deep-model.js'

const digest=key=>typeof key==='string'&&/^[0-9a-f]{64}$/.test(key)
const hex=value=>!!canonicalRva(value)&&value===canonicalRva(value)
const wrong=code=>{throw Object.assign(Error(code),{deepProblem:code})}
const slots=['rdi','rsi','rdx','rcx','r8','r9']

// Do not trim or normalize exact file bytes. Keep the input out of local
// navigation history, query strings, browser autocomplete and exports.
export function exactLabel(input){
  if(typeof input!=='string'||!input||input.length>96||/[\p{C}\p{Z}]/u.test(input.replaceAll(' ','')))return null
  const bytes=new TextEncoder().encode(input).length
  return bytes<=96?bytes:null
}

export function referenceScope({path,format,architecture,preview}){
  if(typeof path!=='string'||!/^\/deep\/[0-9a-f]{32}$/.test(path)||format!=='ELF'||architecture!=='x86-64'||
      !targetOf(preview)||preview.unwind!==true||preview.status!=='preview'||preview.partial!==true||
      !preview.extent||preview.extent.rva!==preview.rva||!digest(preview.digest)||!digest(preview.fingerprint)||
      !Array.isArray(preview.references))return null
  return [path,preview.module,preview.rva,preview.digest,preview.fingerprint].join(':')
}

export function previewSites(preview){
  const listing=new Map(),edges=new Map()
  for(const row of preview.instructions){
    if(!hex(row?.rva)||!hex(row.address)||!row.bytes||listing.has(row.rva)||
        siteAddress(preview,row.rva)!==row.address)wrong('identity')
    listing.set(row.rva,row)
  }
  for(const edge of preview.edges){
    const imported=loaderImport(edge)
    if(!imported||edge.source!==preview.rva||!listing.has(edge.site))continue
    edges.set(edge.site,edges.has(edge.site)?null:imported)
  }
  return {listing,edges}
}

// A table label is not addressed by a direct LEA. Verify the base, count,
// row arithmetic and handler against the original listing before grouping.
function checkedRecord(preview,reply,ref,listing,counts){
  const data=ref.record
  const bounded=(n,lo,hi)=>Number.isSafeInteger(n)&&n>=lo&&n<=hi
  const location=x=>hex(x)&&!x.startsWith('-')
  const lea=(site,code,target)=>{
    const row=listing.get(site)
    if(row?.mnemonic!=='lea'||typeof row.bytes!=='string'||!row.bytes.startsWith(code)||
        !/^[a-f0-9]{2}( [a-f0-9]{2}){6}$/.test(row.bytes))return false
    const delta=BigInt('0x'+row.bytes.split(' ').slice(3).reverse().join(''))
    return BigInt(site)+7n+BigInt.asIntN(32,delta)===BigInt(target)
  }
  if(!data||!bounded(data.count,3,32)||!bounded(data.position,0,data.count-1)||
      !bounded(data.stride,16,256)||data.stride%8||!bounded(data.offset,8,data.stride-4)||data.offset%4||
      !Array.isArray(data.values)||data.values.length!==data.count||
      !data.values.every(n=>bounded(n,0,data.count-1))||new Set(data.values).size!==data.count||
      data.values[data.position]!==data.value||ref.via?.kind!=='direct'||ref.via.slot!==3||
      ref.register!=='rdx'||ref.origin!=='ELF RELRO · R_X86_64_RELATIVE'||
      ![data.target,data.file_offset,data.relocation_offset,data.slot,data.count_site,data.callback_site,
        data.callback,ref.rva,ref.site,ref.via.site].every(location)||
      data.file_offset!==ref.file_offset||BigInt(data.slot)!==BigInt(ref.rva)+BigInt(data.position*data.stride)||
      BigInt(data.count_site)>=BigInt(ref.site)||BigInt(data.callback_site)>=BigInt(ref.via.site))return false
  const count=listing.get(data.count_site)
  if(count?.mnemonic!=='mov'||count.bytes!=='b9 '+data.count.toString(16).padStart(2,'0')+' 00 00 00'||
      !lea(ref.site,'48 8d 15 ',ref.rva)||!lea(data.callback_site,'4c 8d 05 ',data.callback))return false
  const handler=row=>row?.kind==='code-address'&&row.register==='r8'&&row.rva===data.callback&&
    row.site===data.callback_site&&row.via?.slot===5&&row.via.kind==='direct'&&
    row.via.site===ref.via.site&&row.via.target===ref.via.target&&row.via.symbol===ref.via.symbol&&
    row.address===listing.get(row.site)?.address&&row.bytes===listing.get(row.site)?.bytes
  return counts.get(data.callback_site)===1&&preview.references.some(handler)&&reply.references.some(handler)
}

// Bind every displayed transfer to its exact recorded instruction and, where
// present, the matching import in the same partial listing. Data pointers
// never become code links. A label is returned only for an explicit check.
export function referenceGroups(preview,reply=preview,label=null){
  if(!targetOf(preview)||!sameTarget(preview,reply)||!hex(preview.address)||reply.address!==preview.address||
      !digest(preview.digest)||!digest(preview.fingerprint)||reply.digest!==preview.digest||
      reply.fingerprint!==preview.fingerprint||reply.imagebase!==preview.imagebase||
      reply.extent?.rva!==preview.extent?.rva||reply.extent?.end!==preview.extent?.end||
      reply.status!=='preview'||reply.partial!==true||reply.unwind!==true)wrong('identity')
  if(!Array.isArray(reply.references)||!Array.isArray(reply.instructions)||!Array.isArray(preview.references)||
      !Array.isArray(preview.edges)||!Array.isArray(reply.limits)||(label!==null&&!exactLabel(label)))wrong('receipt')
  const {listing,edges}=previewSites(preview)
  const local=new Map()
  for(const edge of preview.edges){
    if(edge.kind!=='direct'||edge.source!==preview.rva||!hex(edge.target)||edge.import||
        !['Ghidra','candidate'].includes(edge.target_origin)||edges.has(edge.site))continue
    local.set(edge.site,local.has(edge.site)?null:edge)
  }
  const matchesCall=via=>{
    if(typeof via.symbol!=='string'||!via.symbol)return false
    if(via.kind==='direct'){
      const edge=local.get(via.site)
      return !!edge&&via.target===edge.target&&via.symbol===(edge.name||edge.target)
    }
    return via.kind==null&&via.target==null&&edges.get(via.site)?.symbol===via.symbol
  }
  if(reply!==preview){
    if(reply.instructions.length!==listing.size)wrong('identity')
    for(const [i,row] of reply.instructions.entries()){
      const original=preview.instructions[i]
      if(original.rva!==row?.rva||original.address!==row.address||original.bytes!==row.bytes)wrong('identity')
    }
  }
  const grouped=new Map(),counts=new Map()
  for(const ref of reply.references)counts.set(ref?.site,(counts.get(ref?.site)||0)+1)
  let matches=0,rejected=0
  for(const ref of reply.references){
    const at=listing.get(ref?.site)
    const register=typeof ref?.register==='string'?ref.register.toLowerCase():''
    const via=ref?.via
    const table=ref?.kind==='table-label'
    const checked=ref?.kind==='checked-label'||table
    if(!at||at.address!==ref.address||at.bytes!==ref.bytes||counts.get(ref.site)!==1||!hex(ref.rva)||ref.rva.startsWith('-')||
        !register||!ref.origin||typeof ref.origin!=='string'||
        (table?!checkedRecord(preview,reply,ref,listing,counts):ref.record!=null)||
        (checked?(label===null||ref.label!==label):ref.kind!=='code-address'||
          !preview.references.some(row=>row?.kind===ref.kind&&row.site===ref.site&&row.rva===ref.rva&&row.register===ref.register))||
        (via!=null&&(!Number.isSafeInteger(via.slot)||slots[via.slot-1]!==register||
          listing.get(via.site)?.mnemonic!=='call'||BigInt(via.site)<=BigInt(ref.site)||
          !matchesCall(via)))){
      rejected++
      continue
    }
    const key=via?.site||'other'
    const id=[ref.site,ref.rva,ref.kind,register,key].join(':')
    if(!grouped.has(key))grouped.set(key,{key,via,provider:edges.get(key)?.status,items:[],matched:false})
    const group=grouped.get(key)
    if(checked){matches++;group.matched=true}
    group.items.push({id,site:ref.site,address:at.address,bytes:at.bytes,text:at.text,rva:ref.rva,
      register,via,origin:ref.origin,checked,label:checked?label:null,
      module:preview.module,digest:preview.digest,record:table?ref.record:null,
      fileOffset:checked&&hex(ref.file_offset)?ref.file_offset:null})
  }
  const groups=[...grouped.values()].sort((a,b)=>Number(b.matched)-Number(a.matched))
  for(const group of groups)group.items.sort((a,b)=>Number(b.checked)-Number(a.checked))
  const separate=matches>0&&groups.some(group=>group.items.some(row=>!row.checked))&&
    !groups.some(group=>group.via&&group.matched&&group.items.some(row=>!row.checked))
  const clipped=reply.limits.some(item=>item==='Too many copies of this label. Additional matches were not examined.'||
    item==='Additional address observations were omitted.')
  return {groups,matches,rejected,separate,clipped}
}

export function createReferences(React,{api,t,number,tag,button,status}){
  const {createElement:h,useEffect,useMemo,useRef,useState}=React
  const errors={
    identity:['The snapshot changed. Reopen this range to check it again.',
      'Снимок изменился. Откройте диапазон заново для повторной проверки.'],
    busy:['The local service is busy. Try again.','Локальная служба занята. Повторите попытку.'],
    unavailable:['The label could not be checked in this range.','Проверка метки в этом диапазоне недоступна.'],
    receipt:['Could not verify these references.','Не удалось сверить ссылки.']
  }
  function Item({item,jump,follow}){
    const {site,register,via,rva,checked}=item
    const address='RVA '+rva
    const field=item.record
    return h('li',tag('reference-item',{className:'dpa-reference','data-kind':field?'table-label':checked?'checked-label':'code-address',
      'data-site':site,'data-rva':rva,'data-register':register,'data-via':via?.site,'data-slot':via?.slot}),
      h('div',{className:'dpa-reference-line'},
        h('span',null,via&&t('Argument ','Аргумент '),via&&number(via.slot),via&&' · ',h('code',null,register)),
        checked?h('span',null,h('code',{dir:'auto'},item.label),' · ',field?t('Table','Таблица'):t('Data','Данные'),' ',address):
          button(t('Open code','Открыть код')+' · '+address,()=>follow(rva,site),
            tag('reference-target',{className:'dpa-link','data-rva':rva,
              'aria-label':[t('Open code','Открыть код'),address,register,via?.symbol].filter(Boolean).join(' · ')})),
        button(t('Instruction','Инструкция')+' · RVA '+site,()=>jump(site,true),
          tag('reference-site',{className:'dpa-link','data-site':site}))),
      field&&h('div',tag('reference-field',{'data-value':field.value,'data-position':field.position}),
        h('p',null,t('Row','Строка'),' ',number(field.position+1),' / ',number(field.count),
          ' · ',t('32-bit value','32-битное значение'),' ',h('strong',null,number(field.value)),
          ' · ',t('Field offset','Смещение поля'),' +',number(field.offset)),
        h('p',null,t('Possible record layout. A matching number in the handler does not prove it received this field.',
          'Возможная структура записи. Совпадение числа в обработчике не подтверждает передачу поля.')),
        button(t('Check in handler','Сверить в обработчике')+' · '+number(field.value),
          ()=>follow(field.callback,site,{module:item.module,digest:item.digest,rva:field.callback,
            count:field.count,value:field.value}),
          tag('reference-compare',{className:'dpa-link','data-rva':field.callback})),
        button(t('Count','Число записей')+' · '+field.count_site,()=>jump(field.count_site,true),
          tag('reference-count',{className:'dpa-link'}))),
      h('details',null,
        h('summary',null,field?t('Relocated string pointer','Указатель на строку с релокацией'):checked?
          t('Exact read-only string','Точная строка из области только для чтения'):
          t('Code address','Адрес кода'),' · ',item.origin),
        h('p',null,h('code',null,item.address,'   ',item.bytes,'   ',item.text)),
        field&&h('p',null,t('Row stride','Шаг записей'),' ',number(field.stride),' · ',
           t('Slot','Ячейка'),' ',field.slot,' → ',field.target,' · ',t('Relocation offset','Смещение релокации'),' ',
           field.relocation_offset,' · ',h('code',null,field.values.join(', '))),
        item.fileOffset&&h('p',null,t('File offset','Смещение в файле'),' · ',h('code',null,item.fileOffset))))
  }

  function Group({group,jump,follow}){
    const {via,items}=group
    const [limit,more]=useState(6)
    return h('section',tag('reference-group',{className:'dpa-reference-group','data-site':via?.site}),
      h('div',{className:'dpa-head'},
        h('h4',null,via?via.symbol:t('No linked call','Без установленного вызова')),
        via&&(via.kind==='direct'?h('small',null,t('Same module','Тот же модуль'),' · RVA ',via.target):
          h('small',null,t('Supplier','Поставщик'),' · ',status(group.provider))),
        via&&button(t('Call','Вызов')+' · RVA '+via.site,()=>jump(via.site,true),
          tag('reference-call',{className:'dpa-link','data-site':via.site}))),
      h('ul',null,...items.slice(0,limit).map(item=>h(Item,{item,jump,follow,key:item.id}))),
      items.length>limit&&button(t('More addresses','Ещё адреса'),()=>more(limit+6),
        tag('reference-items',{className:'dpa-link'})))
  }

  function Panel({path,preview,jump,follow}){
    const input=useRef(),pending=useRef(null)
    const [draft,type]=useState('')
    const [state,set]=useState({})
    const [limit,more]=useState(4)
    useEffect(()=>()=>pending.current?.abort(),[])
    const initial=useMemo(()=>{
      try{return referenceGroups(preview)}
      catch{return {error:'receipt'}}
    },[preview])
    const result=state.result||initial
    const bytes=exactLabel(draft),invalid=!!draft&&!bytes
    const fault=state.error||result.error
    function edit(text){
      pending.current?.abort()
      pending.current=null
      set({})
      more(4)
      type(text)
    }
    async function check(event){
      event.preventDefault()
      if(!bytes||pending.current)return
      const controller=new AbortController()
      pending.current=controller
      set({busy:true})
      try{
        const data=await api(path+'/label',{method:'POST',cache:'no-store',signal:controller.signal,
          body:JSON.stringify({...targetOf(preview),label:draft})})
        if(controller.signal.aborted)return
        const result=referenceGroups(preview,data,draft)
        more(4)
        set({result})
      }catch(error){
        if(!controller.signal.aborted)set({error:error?.status===409?'busy':error?.status===422?'unavailable':
          error?.deepProblem==='identity'?'identity':'receipt'})
      }finally{
        if(pending.current===controller)pending.current=null
      }
    }
    return h('section',tag('references',{className:'dpa-references','data-rva':preview.rva}),
      h('div',{className:'dpa-head'},h('h4',null,t('Address references','Ссылки на адреса')),
        h('small',null,t('Argument slots follow System V AMD64 along one instruction sequence. A possible handler may never be called.',
          'Аргументы указаны по System V AMD64 для одной цепочки инструкций. Выполнение возможного обработчика не подтверждено.'))),
      h('form',{className:'dpa-check-label',onSubmit:check,autoComplete:'off'},
        h('label',null,t('Exact label · local check · up to 96 UTF-8 bytes','Точная метка · локальная проверка · до 96 байтов UTF-8'),
          h('input',tag('reference-label',{ref:input,autoComplete:'off',spellCheck:false,autoCorrect:'off',autoCapitalize:'off',
            value:draft,onChange:event=>edit(event.target.value),'aria-invalid':invalid}))),
        h('button',tag('reference-check',{type:'submit',disabled:!bytes,'aria-busy':!!state.busy,'aria-disabled':!!state.busy}),
          t('Check label','Сверить метку')),
        draft&&button(t('Clear','Очистить'),()=>{edit('');input.current?.focus()},tag('reference-clear',{className:'dpa-link'}))),
      invalid&&h('p',{className:'dpa-warn',role:'status'},t('Use one line without control characters, up to 96 bytes.',
        'Введите одну строку без управляющих символов, до 96 байтов.')),
      state.busy&&h('p',{role:'status'},t('Checking locally…','Локальная проверка…')),
      fault&&h('p',{role:'alert',className:'dpa-warn'},t(...errors[fault])),
      !!result.rejected&&h('p',{className:'dpa-warn'},t('References without matching evidence were hidden.',
        'Скрыты ссылки, для которых не удалось сверить основания.'),' · ',number(result.rejected)),
      result.clipped&&h('p',{className:'dpa-warn'},t('The local check reached its limit. Additional matches may be missing.',
        'Достигнут предел локальной проверки. Возможны пропущенные совпадения.')),
      state.result&&h('p',tag('reference-matches',{role:'status','data-count':result.matches}),
        result.matches?t('Exact matches in this range','Точные совпадения в диапазоне')+' · '+number(result.matches):
          t('No match established in this partial range. Other locations remain unchecked.',
            'В этом частичном диапазоне совпадение не установлено. Остальные места не проверены.')),
      result.separate&&h('p',{className:'dpa-warn'},t('The label and code addresses were not tied to the same call. Check the control flow.',
        'Общий вызов для метки и адресов кода не установлен. Сверьте ветви переходов.')),
      result.groups?.slice(0,limit).map(group=>h(Group,{group,jump,follow,key:group.key})),
      result.groups?.length>limit&&button(t('Show more references','Показать ещё ссылки'),()=>more(limit+4),
        tag('reference-more',{className:'dpa-link'})))
  }

  return function References(input){
    const key=referenceScope(input)
    return key?h(Panel,{...input,key}):null
  }
}
