// SPDX-License-Identifier: MIT
import {canonicalRva} from './deep-model.js'
import {previewSites,referenceScope} from './deep-references.js'

const int32=value=>Number.isInteger(value)&&value>=-2147483648&&value<=2147483647
const decimal=value=>Object.is(value,-0)?'-0':String(value)
const stack=offset=>'[rsp'+(offset===0?'':offset>0?' + '+offset:' - '+(-offset))+']'
const registers=['edi','esi','edx','ecx','r8d','r9d']

export function checkedFactor(bits,value){
  if(typeof bits!=='string'||!/^0x[0-9a-f]{1,8}$/i.test(bits)||!Number.isFinite(value))return false
  const view=new DataView(new ArrayBuffer(4))
  view.setUint32(0,Number(bits))
  return Object.is(view.getFloat32(0),value)
}

// An illustrative local calculation under explicit rounding assumptions.
// Both binary32 significands have at most 24 bits. Their exact product fits
// in binary64 before the second rounding. No execution or input observation.
export function checkScale(text,factor){
  if(!Number.isFinite(factor)||!Object.is(Math.fround(factor),factor))return {error:'factor'}
  if(typeof text!=='string'||!/^[+-]?[0-9]+$/.test(text)||!int32(Number(text)))return {error:'input'}
  return evaluate(Number(text)||0,factor)
}

function evaluate(input,factor){
  const converted=Math.fround(input),multiplied=Math.fround(converted*factor)
  const result=Math.trunc(multiplied)
  return int32(result)?{input,converted,multiplied,result:result||0}:{input,converted,multiplied,error:'range'}
}

// The two round-to-nearest operations and truncation are monotone for a
// fixed finite factor (nonincreasing if negative). The inputs giving one
// valid result form a single interval. Search each side of a known member,
// treating overflow as outside. Never coerce a midpoint to a signed word.
export function scaleSpan(text,factor){
  const row=checkScale(text,factor)
  if(row.error)return row
  const min=-2147483648,max=2147483647
  function boundary(start,inside){
    while(start!==inside){
      const mid=start+Math.trunc((inside-start)/2)
      if(evaluate(mid,factor).result===row.result)inside=mid
      else start=mid+(start<inside?1:-1)
    }
    return inside
  }
  const first=boundary(min,row.input),last=boundary(max,row.input)
  return {...row,first,last,before:first>min?evaluate(first-1,factor):null,
    after:last<max?evaluate(last+1,factor):null}
}

export function calculations(preview){
  const {listing,edges}=previewSites(preview)
  const mnemonic=(rva,allowed)=>allowed.includes(listing.get(rva)?.mnemonic)
  const call=at=>at&&mnemonic(at.site,['call'])&&typeof at.symbol==='string'&&!!at.symbol&&
    edges.get(at.site)?.symbol===at.symbol&&Number.isSafeInteger(at.slot)&&at.slot>=1&&at.slot<=6
  const validEarlier=(earlier,input)=>{
    if(!earlier)return true
    if(!call(earlier)||!mnemonic(earlier.pointer,['lea','mov'])||!Array.isArray(earlier.branches)||
       !Array.isArray(earlier.calls)||BigInt(earlier.pointer)>=BigInt(earlier.site)||BigInt(earlier.site)>=BigInt(input))return false
    const between=site=>listing.has(site)&&BigInt(site)>BigInt(earlier.site)&&BigInt(site)<BigInt(input)
    return earlier.branches.every(site=>between(site)&&/^j[a-z]+$/.test(listing.get(site).mnemonic))&&
      earlier.calls.every(site=>between(site)&&mnemonic(site,['call']))
  }
  const all=new Map(),counts=new Map(),literals=new Map()
  let rejected=0
  const items=preview.calculations
  const key=row=>row?.via?.site+':'+row?.via?.slot
  for(const row of items){
    counts.set(key(row),(counts.get(key(row))||0)+1)
    if(row?.kind!=='scale-f32')continue
    const previous=literals.get(row.data_rva)
    literals.set(row.data_rva,previous===undefined||previous===row.bits?row.bits:null)
  }
  for(const row of items){
    if(row?.kind!=='scale-f32'||counts.get(key(row))!==1||!call(row.via)||registers[row.via.slot-1]!==row.register||
        !checkedFactor(row.bits,row.factor)||literals.get(row.data_rva)!==row.bits||Math.abs(row.factor)<2**-126||
        !row.data_rva||canonicalRva(row.data_rva)!==row.data_rva||row.data_rva.startsWith('-')||
        !int32(row.stack_offset)||row.stack_offset<0||row.stack_offset>4096||
        !mnemonic(row.load,['movss'])||!mnemonic(row.input,['cvtsi2ss'])||
        !mnemonic(row.multiply,['mulss'])||!mnemonic(row.truncate,['cvttss2si'])||
        BigInt(row.load)>=BigInt(row.multiply)||BigInt(row.input)>=BigInt(row.multiply)||
        BigInt(row.multiply)>=BigInt(row.truncate)||BigInt(row.truncate)>=BigInt(row.via.site)||
        !validEarlier(row.earlier,row.input)){
      rejected++
      continue
    }
    const {load,bits,factor,data_rva,via}=row
    const name=[via.site,load,bits,data_rva].join(':')
    if(!all.has(name))all.set(name,{key:name,load,bits,factor,data_rva,via,provider:edges.get(via.site).status,items:[]})
    const earlier=row.earlier&&samePointer(row.earlier,row.stack_offset,listing)?row.earlier:null
    all.get(name).items.push({...row,earlier,earlierStatus:earlier?edges.get(earlier.site).status:null})
  }
  for(const group of all.values())group.items.sort((a,b)=>a.via.slot-b.via.slot)
  return {groups:[...all.values()],rejected}
}

const requireMatch=ok=>{
  if(!ok)throw Object.assign(Error('identity'),{deepProblem:'identity'})
}
const within=(site,step)=>BigInt(step.start)<=BigInt(site)&&BigInt(site)<BigInt(step.end)
const sameSites=(left,right)=>left.length===right.length&&left.every((site,i)=>site===right[i])
const literalBytes=row=>{
  requireMatch(typeof row?.bytes==='string'&&/^[0-9a-f]{2}( [0-9a-f]{2}){0,14}$/.test(row.bytes))
  return row.bytes.split(' ').map(x=>parseInt(x,16))
}
const displacement=bytes=>BigInt.asIntN(bytes.length*8,
  bytes.reduceRight((v,b)=>v*256n+BigInt(b),0n))

function samePointer(earlier,offset,listing){
  const row=listing.get(earlier.pointer),raw=literalBytes(row)
  const slot=[7,6,2,1][earlier.slot-1]
  if(raw[0]!==0x48||slot===undefined)return false
  if(row.mnemonic==='mov')return raw.length===3&&raw[1]===0x89&&raw[2]===(0xe0|slot)&&offset===0
  return row.mnemonic==='lea'&&raw[1]===0x8d&&(raw[2]&7)===4&&raw[3]===0x24&&
    ((raw[2]>>3)&7)===slot&&raw.length===[4,5,8][raw[2]>>6]&&displacement(raw.slice(4))===BigInt(offset)
}

// Replay transfer boundaries from the current listing. A locally valid
// instruction address alone is insufficient to establish a branch target.
function checkSegments(steps,owner,listing){
  const seen=new Set()
  const hex=n=>'0x'+n.toString(16)
  for(const [i,step] of steps.entries()){
    if(step.owner!==owner)continue
    let at=step.start
    for(;;){
      const row=listing.get(at)
      requireMatch(row&&!seen.has(at))
      seen.add(at)
      const raw=literalBytes(row),op=row.mnemonic
      const next=BigInt(at)+BigInt(raw.length)
      if(at!==step.end){
        requireMatch(next<=BigInt(step.end)&&!/^(?:j|call|ret|loop|int|sys|ud|hlt)/.test(op))
        at=hex(next)
        continue
      }
      const dest=n=>hex(next+displacement(raw.slice(-n)))
      const following=steps[i+1]
      requireMatch(step.next===(following?.start??null))
      if(step.kind==='call'){
        requireMatch(op==='call'&&raw.length===5&&raw[0]===0xe8&&
          (!following||step.next===(following.owner===owner?hex(next):dest(4))))
      }else if(step.kind==='jump'){
        requireMatch(op==='jmp'&&((raw.length===2&&raw[0]===0xeb)||(raw.length===5&&raw[0]===0xe9))&&
          step.next===dest(raw.length-1))
      }else{
        const short=raw.length===2&&((raw[0]&0xf0)===0x70||(raw[0]&0xfc)===0xe0)
        const long=raw.length===6&&raw[0]===0x0f&&(raw[1]&0xf0)===0x80
        requireMatch(step.kind==='if'&&/^(?:j|loop)/.test(op)&&op!=='jmp'&&(short||long)&&
          (step.next===hex(next)||step.next===dest(short?1:4)))
      }
      break
    }
  }
}

// Cross-check the key operands before joining an on-demand listing to a
// previously checked call path. Never treat an address as an observed value.
function operands(row,listing){
  const load=literalBytes(listing.get(row.load)),read=literalBytes(listing.get(row.input))
  const mul=literalBytes(listing.get(row.multiply)),cut=literalBytes(listing.get(row.truncate))
  const sse=(code,op)=>code[0]===0xf3&&code[1]===0x0f&&code[2]===op
  const dest=code=>(code[3]>>3)&7
  requireMatch(load.length===8&&sse(load,0x10)&&(load[3]&0xc7)===5&&
    BigInt(row.load)+8n+displacement(load.slice(4))===BigInt(row.data_rva))
  const mode=read[3]>>6
  requireMatch(sse(read,0x2a)&&(read[3]&7)===4&&read[4]===0x24&&read.length===[5,6,9][mode]&&
    displacement(read.slice(5))===BigInt(row.stack_offset)&&dest(read)!==dest(load))
  requireMatch(mul.length===4&&sse(mul,0x59)&&mul[3]>=0xc0&&dest(mul)===dest(read)&&
    (mul[3]&7)===dest(load)&&cut.length===4&&sse(cut,0x2c)&&cut[3]>=0xc0&&
    (cut[3]&7)===dest(mul)&&[7,6,2,1][row.via.slot-1]===dest(cut))
}

function sameTrail(earlier,steps,end,witnesses,owner){
  if(!earlier)return false
  const from=steps.findIndex(s=>s.owner===owner&&s.kind==='call'&&s.end===earlier.site)
  if(from<0||from>=end||!within(earlier.pointer,steps[from])||
    !witnesses.some(w=>w.site===earlier.site&&w.owner===owner&&w.symbol===earlier.symbol))return false
  const trail=steps.slice(from+1,end)
  return trail.every(s=>s.owner===owner)&&
    sameSites(earlier.branches,trail.filter(s=>s.kind!=='call').map(s=>s.end))&&
    sameSites(earlier.calls,trail.filter(s=>s.kind==='call').map(s=>s.end))
}

// The service checks call context only for x86-64 ELF. The view is a fresh
// replay of one range. Only show chains leading to a call on this exact path.
export function pathCalculations(data,owner,preview){
  const checked=data.verified?.find(frame=>frame.owner===owner)
  requireMatch(data.result?.status==='supported'&&checked&&preview?.fragmentable===true&&
    preview.module===data.module&&preview.digest===data.digest&&preview.rva===owner&&
    preview.fingerprint===checked.fingerprint&&preview.origin===checked.origin&&
    referenceScope({path:'/deep/'+data.project,preview,format:'ELF',architecture:'x86-64'})&&
    Array.isArray(preview.calculations)&&preview.calculations.length<=16)
  const {path:steps,witnesses}=data.result
  const {listing,edges}=previewSites(preview)
  checkSegments(steps,owner,listing)
  const selected=witnesses.filter(w=>w.owner===owner)
  requireMatch(selected.length)
  for(const w of selected){
    const row=listing.get(w.site),info=edges.get(w.site)
    requireMatch(row?.mnemonic==='call'&&row.bytes===w.bytes&&info?.thunk===w.target&&
      info.symbol===w.symbol&&info.status===w.binding&&!info.truncated&&info.candidates.length===1&&
      ['module','rva','library','version','symbol'].every(k=>info.candidates[0][k]===w.provider[k]))
  }
  const result=calculations(preview)
  requireMatch(!result.rejected)
  const visible=[]
  for(const group of result.groups){
    const {site,symbol}=group.via
    if(!selected.some(w=>w.site===site&&w.symbol===symbol))continue
    const end=steps.findIndex(s=>s.owner===owner&&s.kind==='call'&&s.end===site)
    requireMatch(end>=0)
    const step=steps[end]
    if(!within(group.load,step))continue
    const items=group.items.map(row=>{
      requireMatch(BigInt(row.load)<BigInt(row.input)&&[row.input,row.multiply,row.truncate].every(p=>within(p,step)))
      operands(row,listing)
      return sameTrail(row.earlier,steps,end,witnesses,owner)?row:{...row,earlier:null,earlierStatus:null}
    })
    visible.push({...group,owner,items})
  }
  return visible
}

export function createScaleGroup(React,{t,number,status,button,tag}){
  const {createElement:h,useState,useId}=React
  function Bounds({row}){
    const {first,last,before,after,result}=row
    const adjacent=[before,after].filter(Boolean)
    return h('div',tag('scale-span',{'data-first':first,'data-last':last,'data-output':result}),
      h('p',null,first===last?
        t('Only one int32 input gives ','Только одно значение int32 даёт '):
        t('All int32 inputs that give ','Все входы int32 с результатом '),
        h('strong',null,result),' · ',h('code',null,first,first===last?'':' … '+last)),
      !!adjacent.length&&h('small',null,t('Just outside','За границами интервала'),' · ',
        ...adjacent.map((v,i)=>h('code',tag('scale-neighbor',{key:v.input,'data-value':v.input,
          'data-output':v.result,'data-error':v.error}),i?'  ·  ':'',v.input,' → ',
          v.error?t('outside int32','вне int32'):v.result))))
  }
  function Check({factor,items=[],jump}){
    const id=useId()
    const [inputs,type]=useState(['',''])
    const [rows,show]=useState([])
    const edit=(index,value)=>{show([]);type(inputs.map((item,i)=>i===index?value:item))}
    const valid=rows.length>0&&!rows.some(row=>row.error)
    const same=valid&&rows.length===2&&rows[0].input!==rows[1].input&&rows[0].result===rows[1].result
    const stage=!same?null:rows[0].converted===rows[1].converted?'input':
      rows[0].multiplied===rows[1].multiplied?'multiply':'truncate'
    const run=e=>{
      e.preventDefault()
      show((inputs[1]===''?inputs.slice(0,1):inputs).map(value=>scaleSpan(value,factor)))
    }
    return h('form',tag('scale-form',{className:'dpa-scale-form',onSubmit:run,autoComplete:'off',noValidate:true}),
      h('p',{id},t('A and B are your examples for one formula. Both float32 operations round to nearest, ties to even. The last step truncates toward zero. The application was not run.',
        'A и B — ваши примеры для одной формулы без запуска программы. Обе операции float32 округляются к ближайшему, при равенстве к чётному, затем результат усекается к нулю.')),
      h('div',{className:'dpa-scale-inputs'},
        ...inputs.map((value,i)=>h('label',{key:i},i?t('Compare with (optional)','Сравнить с числом (необязательно)'):t('Integer · int32','Целое · int32'),
          h('input',tag(i?'scale-second':'scale-first',{value,onChange:e=>edit(i,e.target.value),required:i===0,
            autoComplete:'off',spellCheck:false,'aria-describedby':id,'aria-invalid':rows[i]?.error==='input'})))),
        h('button',tag('scale-check',{type:'submit'}),t('Check number','Проверить число'))),
      h('div',tag('scale-results',{role:'status','aria-atomic':'true','aria-live':'polite','data-same':same}),
        ...rows.map((row,i)=>h('p',tag('scale-result',{key:i,'data-error':row.error,'data-output':row.result}),
          rows.length>1?(i?'B · ':'A · '):'',
          row.error==='input'?t('Enter a whole number from -2147483648 to 2147483647.',
            'Введите целое число от -2147483648 до 2147483647.'):
          row.error==='factor'?t('The multiplier is unavailable.','Коэффициент недоступен.'):
          h('code',null,row.input,' → ',decimal(row.converted),' × ',decimal(factor),' → ',decimal(row.multiplied),' → ',
            row.error?t('outside int32','вне int32'):h('strong',null,row.result)))),
        same&&h('p',tag('scale-cause',{'data-stage':stage}),
          stage==='input'?t('The two integers already coincide after conversion to float32.',
            'Значения совпали уже при переводе целых чисел в float32.'):
          stage==='multiply'?t('Rounding the products to float32 gives the first match.',
            'Значения впервые совпали при округлении произведений до float32.'):
          t('The products differ. They give the same integer only after truncation toward zero.',
            'Произведения разные. Они дают одно и то же целое только после усечения к нулю.')),
        valid&&rows.map((row,i)=>i&&row.result===rows[0].result?null:h(Bounds,{row,key:i}))),
      same&&items.length>0&&h('div',{className:'dpa-actions'},
        h('small',null,t('Step where the values coincide','Шаг, на котором значения совпали')),
        ...items.map(item=>button(t('Argument ','Аргумент ')+number(item.via.slot)+' · '+item[stage],
          ()=>jump(item[stage],true),tag('scale-cause-site',{key:item.via.slot,type:'button',className:'dpa-link',
            'data-site':item[stage],'data-slot':item.via.slot,'data-stage':stage})))))
  }

  function Site({rva,name,role,jump}){
    return button(name+' · '+rva,()=>jump(rva,true),tag('calculation-'+role,{
      className:'dpa-link','data-site':rva,'aria-label':name+' · RVA '+rva}))
  }

  function Input({row,jump}){
    const {via,register,earlier}=row
    const link=(role,rva,name)=>h(Site,{role,rva,name,jump,key:role+rva})
    const slot=stack(row.stack_offset)
    return h('div',tag('calculation-input',{className:'dpa-calculation-input','data-slot':via.slot,
        'data-register':register,'data-offset':row.stack_offset}),
      h('div',{className:'dpa-actions'},
        h('strong',null,t('Argument ','Аргумент '),number(via.slot),' · ',register),
        link('read',row.input,'int32 '+slot+' → float32'),
        link('multiply',row.multiply,'× float32'),
        link('truncate',row.truncate,t('Truncate to int32','Усечь до int32'))),
      earlier&&h('details',tag('calculation-earlier'),
        h('summary',null,t('Earlier address passed to ','Ранее адрес передан в '),earlier.symbol,' · ',slot),
        h('p',{className:'dpa-warn'},t('One possible path keeps the same stack offset. It does not establish a write or that the value survived the intervening steps.',
          'На одном возможном пути смещение в стеке совпадает. Запись в ячейку и сохранность значения не подтверждены.')),
        h('div',{className:'dpa-actions'},
          link('pointer',earlier.pointer,t('Address','Адрес')+' '+slot),
          link('earlier-call',earlier.site,earlier.symbol+' · '+t('argument ','аргумент ')+number(earlier.slot)),
          h('small',null,t('Supplier','Поставщик'),' · ',status(row.earlierStatus))),
        h('div',{className:'dpa-actions'},
          ...earlier.branches.map(site=>link('branch',site,t('Branch','Ветвь'))),
          ...earlier.calls.map(site=>link('intervening',site,t('Intervening call','Промежуточный вызов'))))))
  }

  return function Group({group,jump}){
    const {via,factor}=group
    return h('section',tag('calculation-group',{className:'dpa-calculation-group','data-site':via.site,
        'data-factor':decimal(factor),'data-bits':group.bits}),
      h('div',{className:'dpa-head'},
        h(Site,{rva:via.site,name:via.symbol,role:'call',jump}),
        h('small',null,t('Supplier','Поставщик'),' · ',status(group.provider))),
      h('div',{className:'dpa-actions'},
        h(Site,{rva:group.load,name:t('Load multiplier','Загрузка коэффициента'),role:'load',jump}),
        h('code',null,decimal(factor),' · ',group.bits,' · ',t('Data','Данные'),' RVA ',group.data_rva)),
      ...group.items.map(row=>h(Input,{row,jump,key:row.via.slot})),
      h('details',tag('scale-experiment'),
        h('summary',null,t('Check number','Проверить число'),' · × ',decimal(factor)),
        h(Check,{factor,items:group.items,jump,key:group.key})))
  }

}

export function createCalculations(React,ui){
  const {createElement:h,useMemo}=React,{t,tag,number}=ui
  const Group=createScaleGroup(React,ui)
  return function Calculations(input){
    const {preview,jump}=input
    const result=useMemo(()=>{
      if(!referenceScope(input)||!Array.isArray(preview.calculations)||!preview.calculations.length)return null
      try{return calculations(preview)}
      catch{return {groups:[],rejected:preview.calculations.length}}
    },[input.path,input.format,input.architecture,preview])
    if(!result)return null
    return h('section',tag('calculations',{className:'dpa-calculations'}),
      h('h4',null,t('Argument calculations','Расчёт аргументов')),
      h('small',null,t('The int32 conversion to float32 and the multiplication can each round. The last step truncates toward zero within int32. The input and rounding mode at runtime are unknown.',
        'Преобразование int32 в float32 и умножение могут округлить результат на каждом шаге. В конце дробная часть отбрасывается в пределах int32. Вход и режим округления при выполнении неизвестны.')),
      result.rejected>0&&h('p',{className:'dpa-warn'},t('Some calculations lacked matching evidence.',
        'Часть расчётов скрыта из-за несовпадения данных.'),' · ',number(result.rejected)),
      ...result.groups.map(group=>h(Group,{key:preview.fingerprint+':'+group.key,group,jump})))
  }
}
