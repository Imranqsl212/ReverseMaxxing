// SPDX-License-Identifier: MIT
import {codeIndex,codeBookmark,restoreBookmark,locate,markedText,siteAddress,targetOf,sameTarget,queryURL,post,noteDraft,noteOrigin,focusIndex,symbolNames,recentViews} from './deep-model.js'
import {pointerEvidence,typeRows,sourceParts,commentStarts,tokenFacts} from './flow.js'
import {readEvidence,subrangeEvidence,createOperations,returnWidths,inputSites} from './deep-operations.js'
import {argumentSource,createArgument} from './deep-arguments.js'

const names={
  observed:['Observed use','Наблюдаемое использование'],mixed:['Mixed uses','Разные трактовки'],
  candidate:['Hypothesis','Гипотеза'],declared:['Declared','Объявлено'],unknown:['Unknown','Неизвестно'],
  engine:['Engine','Движок'],symbols:['Symbols','Символы'],manual:['Manual','Вручную'],
  imported:['Imported','Импортировано'],user:['User','Пользователь'],inferred:['Inferred','Вывод движка'],
  analysis:['Engine analysis','Анализ движка'],integer:['Integer','Целое'],address:['Address','Адрес'],
  parameter:['Parameter','Параметр'],return:['Return','Результат'],local:['Local','Локальная переменная'],
  read:['Read','Чтение'],write:['Write','Запись'],input:['Input','Вход'],cast:['Conversion','Преобразование'],
  derived:['Derived value','Производное значение'],arithmetic:['Arithmetic','Вычисление'],
  argument:['Argument','Аргумент'],flow:['Flow','Переход'],true:['True','Да'],false:['False','Нет'],
  stored:['Stored value','Записанное значение'],model:['Model suggestion','Предложение модели'],
  'sign-extend':['Sign extension','Знаковое расширение'],'zero-extend':['Zero extension','Расширение нулём'],
  divide:['Division','Деление'],remainder:['Remainder','Остаток'],
  'arithmetic-right':['Arithmetic shift right','Арифметический сдвиг вправо'],
  'logical-right':['Logical shift right','Логический сдвиг вправо'],
  truncate:['Truncation','Усечение'],slice:['Bit slice','Часть битов'],
  concatenate:['Concatenation','Объединение битов'],mask:['Mask','Маска'],
  'float-to-integer':['Float to integer','Из вещественного в целое'],
  'float-round':['Float rounding','Округление вещественного'],
  'integer-to-float':['Integer to float','Из целого в вещественное'],
  'toward-zero':['Toward zero','К нулю'],floor:['Round down','Вниз'],
  'toward-negative':['Toward −∞','К −∞'],'toward-positive':['Toward +∞','К +∞'],
  nearest:['Nearest','К ближайшему'],scalar:['Scalar','Скаляр'],pointer:['Pointer','Указатель'],
  array:['Array','Массив'],struct:['Structure','Структура'],union:['Union','Объединение'],
  alias:['Alias','Псевдоним'],enum:['Enumeration','Перечисление'],
  exact:['Exact layout','Точная разметка'],indexed:['Indexed access','Доступ по индексу'],
  relative:['Relative offset','Относительное смещение'],consistent:['Consistent','Согласуется'],
  different:['Different','Различается'],call:['Call boundary','Граница вызова'],
  merge:['Multiple inputs','Несколько источников'],overlap:['Overlapping ranges','Перекрывающиеся диапазоны'],
  'mixed-usage':['Different uses','Разные трактовки'],
  'engine-sign':['Sign differs from the engine','Знак отличается от вывода движка'],
  'declared-sign':['Sign differs from the declaration','Знак отличается от объявления'],
  'field-sign':['Sign differs from the field','Знак отличается от типа поля'],
  'field-mixed':['Different field uses','Разные трактовки поля'],
  'input-mask':['Input mask','Маска на входе'],
  'return-conversion':['Conversion before return','Преобразование перед возвратом'],
  'indexed-read':['Indexed read','Чтение по индексу'],
  'forwarded-address':['Address passed to a function','Передача адреса в функцию'],
  'read-conversion':['Extension on read','Расширение при чтении'],
  'forwarded-subrange':['Address with a fixed offset','Адрес с постоянным смещением'],
  'call-result-arithmetic':['Arithmetic on call results','Арифметика с результатами вызовов'],
  'invalid-observations':['Invalid operation data','Некорректные данные об операциях'],
  'incomplete-observations':['Incomplete operation data','Данных об операциях недостаточно'],
  'observation-limit':['Operation summary limit reached','Достигнут предел сводки операций'],
  'observation-mismatch':['A record did not match this selection','Запись не соответствует выбранному фрагменту'],
  'parameter-order-unresolved':['Uncertain parameter order','Не установлен порядок параметров'],
  'module-identity':['No matching module identity','Не подтверждено совпадение модулей'],
  'call-site-ambiguous':['Ambiguous call site','Неоднозначное место вызова'],
  'call-target-unverified':['Unverified call target','Цель вызова не подтверждена'],
  'argument-width-mismatch':['Argument counts or widths differ','Количество или ширина аргументов различается'],
  saved:['Saved locally','Сохранено локально'],pending:['Unsaved','Не сохранено'],
  saving:['Saving…','Сохраняем…'],failed:['Save failed','Сохранить не удалось'],
  conflict:['A newer revision exists','Есть более новая версия'],
  restored:['Review draft','Черновик для проверки'],
  'no-instruction-listing':['No local instruction listing.','Нет локального списка инструкций.'],
  'bad-instruction-data':['The engine flagged invalid instruction data.','Движок сообщил об ошибке в данных инструкций.'],
  'listing-partial':['Incomplete instruction listing.','Список инструкций неполный.'],
  'high-pcode-partial':['Incomplete High P-code.','Данные High P-code неполны.'],
  'call-sites-partial':['Only some call sites could be checked.','Проверена только часть мест вызова.'],
  'call-sites-unavailable':['Call site checks unavailable.','Проверка мест вызова недоступна.'],
  'pseudocode-limit':['Pseudocode reached a display limit.','Достигнуто ограничение объёма псевдокода.'],
  'prototype-only':['Only a prototype is available.','Доступен только прототип.'],
  'no-pseudocode':['Pseudocode unavailable.','Псевдокод недоступен.']
}

// Check the bounded dependency graph in each direction. The caller's input
// indices can also be checked against the displayed body. Never join nodes
// from two functions merely because their operation identifiers coincide.
function resultPath(starts,steps,ends,links,bits,flow){
  if(!Array.isArray(links)||links.length>16)return false
  if(!starts.length)return !steps.length&&!ends.length&&!links.length
  if(!ends.length)return false
  const all=[...starts,...steps,...ends]
  const nodes=new Map(all.map(row=>[row.operation,row]))
  if(nodes.size!==all.length)return false
  const uses=new Map(),seen=new Set(),visiting=new Set()
  for(const link of links){
    const source=nodes.get(link?.source),target=nodes.get(link?.target)
    if(!source||!target||source.opcode==='RETURN'||target.opcode==='CALL'||link.bits!==bits||
        !Number.isSafeInteger(link.input)||link.input<0||(target.opcode==='RETURN'&&link.input!==1)||
        (['INT_DIV','INT_REM'].includes(target.opcode)&&link.input!==0))return false
    const references=uses.get(link.target)||new Map()
    if(references.has(link.input))return false
    if(flow){
      const arg=flow.get(link.target)?.inputs?.[link.input]
      if(arg?.source!==link.source||arg.bits!==bits)return false
    }
    references.set(link.input,source)
    uses.set(link.target,references)
  }
  function visit(row){
    if(visiting.has(row))return false
    if(seen.has(row))return true
    visiting.add(row)
    const inputs=uses.get(row.operation)
    if(inputs?![...inputs.values()].every(visit):!starts.includes(row))return false
    visiting.delete(row)
    seen.add(row)
    return true
  }
  return ends.every(visit)&&seen.size===nodes.size
}

function resultObservation(item,detail,ops,validSite,recorded){
  const row=detail?.function,body=detail?.body,edges=detail?.outgoing
  const {output_bits:bits,calls,returns,sites}=item
  const locations=(rows,max)=>Array.isArray(rows)&&rows.length<=max&&rows.every(validSite)
  if(!targetOf(row)||!sameTarget(item,row)||row.status!=='ok'||body?.status!=='ok'||
      body.address!==row.address||body.rva!==row.rva||body.facts?.partial||body.flow?.version!==1||body.flow.partial||
      !Array.isArray(body.flow?.operations)||item.scope!=='operation-use-only'||![32,64].includes(bits)||
      !/^[0-9a-f]{64}$/.test(item.module_sha256)||(body.module_sha256!=null&&body.module_sha256!==item.module_sha256)||
      (body.module!=null&&body.module!==row.module)||!Array.isArray(edges)||detail.more_outgoing||
      !locations(calls,4)||calls.length<2||calls.length!==edges.length||
      !locations(sites,16)||!sites.length||!locations(returns,1)||returns[0]?.opcode!=='RETURN'||
      ![...calls,...sites,...returns].every(recorded)||![...calls,...sites].every(s=>ops.get(s.operation).width===bits))return false
  const flow=new Map(body.flow.operations.map(op=>[op?.id,op]))
  if(flow.has(undefined)||flow.size!==body.flow.operations.length)return false
  const math=['COPY','INT_ADD','INT_SUB','INT_MULT']
  if(!sites.every(s=>math.includes(s.opcode))||!resultPath(calls,sites,returns,item.path,bits,flow))return false
  const targets=new Set()
  for(const call of calls){
    const target=call.target,match=edges.find(edge=>edge?.site===call.site)
    if(call.opcode!=='CALL'||!targetOf(target)||target.module!==row.module||target.rva===row.rva||
        !match||match.status!=='linked'||match.kind!=='direct'||match.computed||match.truncated||
        match.candidates?.length||match.conflicts?.length||!sameTarget(row,match.source)||row.address!==match.source.address||
        !sameTarget(target,match.target)||target.address!==match.target.address||targets.has(target.address)||
        siteAddress(row,call.site)!==call.address||siteAddress(row,target.rva)!==target.address||
        flow.get(call.operation)?.target!==target.address||typeof call.catalog_conflict!=='boolean'||
        !locations(call.witnesses,4)||!locations(call.sites,16)||!locations(call.returns,4)||!call.returns.length||
        !call.returns.every(s=>s.opcode==='RETURN'&&typeof s.contributes==='boolean')||
        !call.sites.every(s=>math.includes(s.opcode)||s.opcode==='MULTIEQUAL')||
        !call.witnesses.every(s=>['INT_DIV','INT_REM'].includes(s.opcode)&&/^0x[0-9a-f]{1,16}$/.test(s.divisor)&&
          BigInt(s.divisor)>1n&&BigInt(s.divisor)<(1n<<BigInt(bits-1)))||
        !resultPath(call.witnesses,call.sites,call.returns.filter(s=>s.contributes),call.path,bits))return false
    targets.add(target.address)
  }
  return calls.some(call=>call.witnesses.length)
}

// Operation summaries do not change engine declarations. Bind each site to
// the displayed operation or a verified direct call in the same image.
function validObservation(item,{ops,edge,site,operation,detail}){
  const index=n=>Number.isSafeInteger(n)&&n>=0&&n<127
  const positive=n=>Number.isSafeInteger(n)&&n>0
  const validSite=s=>typeof s?.operation==='string'&&s.operation&&typeof s.opcode==='string'&&
    typeof s.address==='string'&&/^0x[0-9a-f]{1,16}$/.test(s.address)&&
    (s.mnemonic==null||typeof s.mnemonic==='string')&&
    (s.block==null||typeof s.block==='string'||Number.isSafeInteger(s.block))&&
    Array.isArray(s.lines)&&s.lines.length<=8&&s.lines.every(positive)
  const bounded=sites=>Array.isArray(sites)&&sites.length>0&&sites.length<=8&&sites.every(validSite)
  const recorded=s=>{
    const op=ops?.get(s.operation)
    return op?.address===s.address&&op.opcode===s.opcode&&op.block===s.block
  }
  if(!edge&&item?.kind==='provider-argument')return argumentSource(item,detail)
  if(!edge&&item?.kind==='call-result-arithmetic')return resultObservation(item,detail,ops,validSite,recorded)
  if(!edge&&item?.kind==='read-conversion')return readEvidence(item,{detail,ops},validSite)
  if(edge&&item?.kind==='forwarded-subrange')return subrangeEvidence(item,{edge,site,operation},validSite)
  if(!bounded(item?.sites))return false
  if(edge){
    const {source,target}=edge
    return item.kind==='forwarded-address'&&edge.kind==='direct'&&edge.status==='linked'&&!edge.computed&&
      !!targetOf(source)&&!!targetOf(target)&&source.module===target.module&&source.rva!==target.rva&&
      validSite(item.call)&&item.call.opcode==='CALL'&&site===item.call.address&&
      (operation==null||operation===item.call.operation)&&siteAddress(source,edge.site)===site&&
      item.target===target.address&&siteAddress(source,target.rva)===item.target&&item.bits===64&&
      index(item.caller_parameter)&&index(item.callee_parameter)&&item.sites.every(s=>
        Number.isSafeInteger(s.offset)&&positive(s.size_bytes)&&
        (s.access==='read'&&s.opcode==='LOAD'||s.access==='write'&&s.opcode==='STORE'))
  }
  if(!item.sites.every(recorded))return false
  const is=opcode=>item.sites.every(s=>s.opcode===opcode)
  const width=n=>[8,16,32,64].includes(n)
  if(item.kind==='indexed-read')return index(item.parameter)&&is('LOAD')&&positive(item.size_bytes)&&
    item.stride_bytes===item.size_bytes&&item.sites.every(s=>typeof s.mnemonic==='string'&&s.mnemonic)
  if(item.kind==='input-mask')return index(item.parameter)&&is('INT_AND')&&width(item.input_bits)&&
    width(item.retained_bits)&&item.retained_bits<item.input_bits
  if(item.kind!=='return-conversion'||!width(item.output_bits)||!bounded(item.returns)||
    !item.returns.every(s=>s.opcode==='RETURN'&&recorded(s)))return false
  return is('INT_AND')?width(item.retained_bits)&&item.retained_bits<item.output_bits:
    (is('INT_ZEXT')||is('INT_SEXT'))&&width(item.input_bits)&&item.input_bits<item.output_bits
}

// A verified address use justifies a question about this parameter. Calling
// conventions can also pass a by-value aggregate through temporary storage.
export function addressParameter(item,ops){
  if(item?.role!=='parameter'||!Number.isInteger(item.index)||item.index<0||item.index>=256||
    item.status!=='observed'||item.inferred?.kind!=='address'||item.inferred.basis!=='memory-access'||
    !Array.isArray(item.sites))return null
  const site=item.sites.some(row=>{
    if(row?.relation!=='address'||!['LOAD','STORE'].includes(row.opcode)||!row.address)return false
    const op=ops.get(row.operation)
    return op?.opcode===row.opcode&&op.address===row.address&&op.block===row.block
  })
  return site?{parameter:item.index}:null
}

export function operationObservations(data,context){
  if(data?.enabled!==true)return null
  if(data.version!==1||!Array.isArray(data.items)||data.items.length>16||
    !Array.isArray(data.reasons)||!data.reasons.every(code=>typeof code==='string')){
    return {items:[],partial:true,reasons:['invalid-observations']}
  }
  const items=data.items.filter(item=>!(data.partial&&['call-result-arithmetic','provider-argument'].includes(item?.kind))&&
    validObservation(item,context))
  if(items.length!==data.items.length)return {items,partial:true,reasons:[...data.reasons,'observation-mismatch']}
  return items.length||data.partial?data:null
}

// A High call at the same address cannot establish a native instruction or callee.
export function callEvidence(path,edge,data){
  const proof=data?.pcode,source=edge?.source
  const project=/^(?:\/api)?\/deep\/([0-9a-f]{32})$/.exec(path)?.[1]
  if(!project||proof?.project!==project||!source||proof.edge!==edge.id||
      !/^[a-f0-9]{64}$/.test(proof.module)||proof.module!==source.module||proof.rva!==source.rva||
      !['profile','address'].includes(proof.method)||typeof proof.partial!=='boolean'||
      (proof.method==='address'&&!proof.partial))return null
  const at=siteAddress(source,edge.site),{operation:op,instruction:row}=proof
  if(!at||at!==data.site||at!==row?.address||at!==op?.address||!['CALL','CALLIND'].includes(op.opcode)||
      typeof op.id!=='string'||!op.id.startsWith(at+':')||!/^-?\d{1,10}$/.test(op.id.slice(at.length+1))||
      typeof op.block!=='string'||!/^-?\d{1,10}$/.test(op.block)||
      !/^(?:[0-9a-fA-F]{2} ){0,14}[0-9a-fA-F]{2}$/.test(row.bytes)||
      typeof row.text!=='string'||!row.text||row.text.length>4096||
      (edge.instruction_mnemonic&&edge.instruction_mnemonic!==row.mnemonic))return null
  return proof
}

// Topology and the instruction at a source site are different claims.
// A saved Ghidra reference may predate instruction and override metadata.
export function transferEvidence(edge){
  const text=value=>typeof value==='string'?value:''
  const legacy=edge.origin==='Ghidra call instruction'||edge.recorded_origin==='Ghidra call instruction'
  const origin=legacy?'Ghidra call flow':text(edge.origin)
  const modeled=origin==='Ghidra call flow'||origin==='Ghidra computed call candidate'
  const raw=text(edge.instruction_mnemonic)
  const mnemonic=/^[\x20-\x7e]{1,96}$/.test(raw)&&raw.trim()?raw:''
  const override=/^[A-Z_]{1,48}$/.test(text(edge.flow_override))?edge.flow_override:''
  let transfer=modeled?'flow':'reference'
  if(origin==='Ghidra thunk'&&(edge.transfer==null||edge.transfer==='thunk'))transfer='thunk'
  if(modeled&&!legacy){
    if(edge.transfer==='jump'&&edge.default_flow==='jump'&&['CALL','CALL_RETURN'].includes(override)&&
        /^(?:JMPQ?|LJMP|B(?:\.[A-Z]{2})?|BR(?:A[AB]Z?)?|BX)$/i.test(mnemonic))transfer='jump'
    if(edge.transfer==='call'&&edge.default_flow==='call'&&override==='NONE'&&
        /^(?:CALL[QF]?|LCALL|BL|BLX|BLR(?:A[AB]Z?)?)$/i.test(mnemonic))transfer='call'
  }
  let reason=text(edge.reason)
  if(reason==='Direct call in this module.')reason='Static link in this module.'
  if(reason==='No identified destination for this call.')reason='No identified destination for this reference.'
  if(reason==='A computed reference does not determine a unique call.')reason='A computed reference does not determine a unique target.'
  return {transfer,origin,reason,mnemonic,override,legacy}
}

// Historical thunks can lack a listing for several reasons. Neither a namespace
// nor diagnostic pseudocode identifies an uninitialized EXTERNAL slot.
function externalPlaceholder(row,body){
  return body?.external_slot===true&&body.reason==='external-placeholder'&&body.status==='partial'&&
    row.status==='partial'&&row.reason===body.reason&&row.thunk===true&&row.size===1&&body.thunk===true&&
    row.rva===body.rva&&row.address===body.address&&(body.module==null||body.module===row.module)&&
    Array.isArray(body.instructions)&&!body.instructions.length&&!body.listing_clipped&&
    Array.isArray(body.evidence_limits)&&body.evidence_limits.includes('external-placeholder')&&
    !body.evidence_limits.includes('listing-partial')
}

const pageSize=100
export function createInspector(React,{t,api,notify,useRead,button,tag,status,label,number,size,Failure,busy,unsaved,
    previewText=text=>text}){
  const {createElement:h,useState,useMemo,useRef,useEffect,useLayoutEffect,useSyncExternalStore,Fragment}=React
  const name=value=>Object.hasOwn(names,value)?t(...names[value]):label(value)
  const bits=value=>Number.isInteger(value)?number(value)+t(' bit',' бит'):'?'
  const sign=value=>value===true?t('signed','со знаком'):value===false?t('unsigned','без знака'):t('sign unknown','знак неизвестен')
  const signed=value=>[value?.name,value?.kind&&name(value.kind),value?.bits>0&&bits(value.bits),sign(value?.signed)].filter(Boolean).join(' · ')
  const small=text=>h('p',{className:'dpa-dim'},text)
  const hint=text=>h('p',{className:'dpa-warn'},text)
  const Operation=createOperations(React,{t,button,tag,number,size,bits,name,useRead,Explore})
  const ArgumentPath=createArgument(React,{t,button,tag,bits,useRead,Fold,Reference,ObservationSite})

  function Reference({row,visit,action='reference',site=null}){
    if(!row)return null
    const ref=targetOf(row)
    const symbol=symbolNames(row)
    const caption=h(Fragment,null,
      h('span',null,symbol.display||name('unknown')),
      h('small',null,[row.module_name||row.module?.slice(0,10),row.rva&&'RVA '+row.rva].filter(Boolean).join(' · ')))
    return ref?button(caption,()=>visit(row,site),tag(action,{
      className:'dpa-ref','data-module':row.module,'data-rva':row.rva,
      title:[row.module_name,symbol.tooltip,row.rva].filter(Boolean).join(' · ')})):
      h('span',{className:'dpa-ref'},caption)
  }

  function ObservationSite({item,refRow,visit,jump}){
    const caption=[item.mnemonic,item.opcode,item.address].filter(Boolean).join(' · ')
    const point=()=>refRow?visit(refRow,null,item.address):jump('address',item.address)
    return h('div',{className:'dpa-site'},
      refRow&&item.access&&h('small',null,name(item.access),' · ',item.offset>=0?'+':'',number(item.offset),t(' B',' Б'),
        ' · ',size(item.size_bytes)),
      button(caption,point,tag('observation-site',{className:'dpa-link',title:item.operation,
        'data-address':item.address,'data-rva':refRow?.rva,'data-module':refRow?.module,'data-operation':item.operation,
        'aria-label':[t('Show operation','Показать операцию'),caption,
          refRow&&symbolNames(refRow).display,item.operation].filter(Boolean).join(' · ')})),
      item.block!=null&&h('small',null,t('Block ','Блок '),item.block),
      !!item.lines.length&&h('small',null,'L',item.lines.join(' · L')))
  }

  function ResultObservation({item,detail,visit,jump}){
    const site=(row,refRow)=>h(ObservationSite,{key:row.operation,item:row,refRow,visit,jump})
    const calls=[...item.calls].sort((a,b)=>b.witnesses.length-a.witnesses.length)
    return h('article',{className:'dpa-fact','data-observation':item.kind},
      h('strong',null,name(item.kind),' · ',bits(item.output_bits)),
      small(t('An unsigned quotient or remainder contributes on a recorded return path. The source return type and input signs remain unknown.',
        'На одном из путей в результат входит частное или остаток беззнакового деления. Исходный тип результата и знаковость входов не установлены.')),
      ...calls.map(call=>{
        const target=detail.outgoing.find(edge=>edge.site===call.site).target
        const result=call.returns.filter(row=>row.contributes)
        return h('section',tag('observation-call',{key:call.operation,className:'dpa-fact',
          'data-site':call.site,'data-rva':target.rva,'data-witnesses':call.witnesses.length,
          'data-catalog-conflict':call.catalog_conflict}),
          site(call),h(Reference,{row:target,visit,action:'observation-target'}),
          ...call.witnesses.map(row=>h('div',{key:row.operation},
            h('p',null,row.opcode==='INT_DIV'?t('Unsigned quotient','Частное беззнакового деления'):
              t('Unsigned remainder','Остаток беззнакового деления'),
              ' · ',t('Divisor','Делитель'),' ',h('code',null,row.divisor)),
            site(row,target))),
          call.catalog_conflict&&hint(t('The engine catalog and operation evidence disagree in this function.',
            'В этой функции данные каталога движка расходятся с наблюдаемыми операциями.')),
          result.length?h(Fold,{title:t('Path to the returned value','Путь к результату функции'),
            tagName:'observation-path'},()=>h(Fragment,null,
              ...call.sites.map(row=>site(row,target)),...result.map(row=>site(row,target)))):
            small(t('No unsigned quotient or remainder was established for this result.',
              'Для этого результата частное или остаток беззнакового деления не подтверждены.')))
      }),
      h(Fold,{title:t('Operations in the caller','Операции вызывающей функции'),tagName:'observation-caller'},
        ()=>h(Fragment,null,...item.sites.map(row=>site(row)),...item.returns.map(row=>site(row)))),
      h(Explore,{operation:item.sites[0].operation}))
  }

  function Observation({item,edge,detail,visit,jump}){
    if(item.kind==='call-result-arithmetic')return h(ResultObservation,{item,detail,visit,jump})
    const parameter=i=>name('parameter')+' '+number(i+1)
    const low=t('Low bits retained','Сохранено младших битов')
    const site=(row,refRow)=>h(ObservationSite,{key:(refRow?.rva||'')+row.operation,item:row,refRow,visit,jump})
    let description
    if(item.kind==='forwarded-address'){
      description=h(Fragment,null,
        h('p',null,parameter(item.caller_parameter),' → ',parameter(item.callee_parameter),' · ',bits(item.bits)),
        site(item.call,edge.source),
        h('strong',null,symbolNames(edge.target).display,' · ',item.target))
    }else if(item.kind==='indexed-read'){
      description=h(Fragment,null,
        h('p',null,parameter(item.parameter),' · ',name('read'),' ',size(item.size_bytes),' · ',
          t('Stride','Шаг'),' ',size(item.stride_bytes)),
        small(t('The stride alone does not determine the array bounds or element type.',
          'По шагу нельзя установить границы массива или тип элемента.')))
    }else if(item.kind==='input-mask'){
      description=h('p',null,parameter(item.parameter),' · ',bits(item.input_bits),' · ',low,' · ',number(item.retained_bits))
    }else{
      description=h('p',null,item.retained_bits?low+' · '+number(item.retained_bits):
        name(item.sites[0].opcode==='INT_SEXT'?'sign-extend':'zero-extend')+' · '+bits(item.input_bits),
        ' → ',bits(item.output_bits))
    }
    return h('article',{className:'dpa-fact','data-observation':item.kind},
      h('strong',null,name(item.kind)),description,
      ...item.sites.map(row=>site(row,edge?.target)),
      ...(item.kind==='return-conversion'?item.returns.map(row=>site(row)):[]),
      !edge&&h(Explore,{operation:item.sites[0].operation}))
  }

  function Observations({packet,path,edge,site,operation,ops,detail,visit,jump}){
    const result=operationObservations(packet,{edge,site,operation,ops,detail})
    if(!result)return null
    const {items,partial,reasons}=result
    const widths=!edge&&returnWidths(result,detail)
    const title=t('Operation evidence','Данные об операциях')+' · '+number(items.length)+
      (widths?t(' · Widths differ',' · Ширина различается'):'')
    const warning=partial&&hint([t('Incomplete evidence','Данные неполны'),...reasons.map(name)].join(' · '))
    if(!items.length)return warning
    return h(Fold,{title,open:items.length===1||!!widths,tagName:'observations'},()=>h(Fragment,null,
      widths?h('div',tag('return-widths',{className:'dpa-fact','data-address':widths.address}),
        h('strong',null,t('One read, two widths','Одно чтение, две разрядности'),' · ',widths.address),
        h('p',null,t('Register write','Запись в регистр'),' · ',
          h('code',null,widths.instruction,' ',widths.destination),' · ',bits(widths.written)),
        h('p',null,t('High P-code return expression','Выражение возврата в High P-code'),' · ',
          h('code',null,widths.operation),' · ',bits(widths.returned)),
        small(t('These widths describe different steps. They do not establish the original return type.',
          'У операций разная разрядность. По ней нельзя установить исходный тип результата.'))):
      small(t('Recorded operation widths alone cannot establish source types.',
        'Ширина операций сама по себе не определяет исходные типы.')),
      warning,
      ...items.map((item,i)=>item.kind==='provider-argument'?
        h(ArgumentPath,{item,path,detail,visit,jump,key:[path,item.source.module,item.call.site,item.target.module,i].join(':')}):
        item.kind==='read-conversion'||item.kind==='forwarded-subrange'?
        h(Operation,{item,path,edge,detail,ops,key:path+':'+(edge?.id??detail.function.rva)+':'+i}):
        h(Observation,{item,key:i,edge,detail,visit,jump}))))
  }

  function CompareCall({path,id,edge,visit}){
    const {data,loading,error,retry}=useRead(queryURL(path+'/call',{edge:id}))
    if(loading)return busy()
    if(error)return h(Failure,{error,retry})
    const result=data?.comparison
    const proof=callEvidence(path,edge,data)
    return h(Fragment,null,
      proof&&h('article',{className:'dpa-fact','data-high-call':proof.method},
        h('strong',null,'High P-code · ',proof.operation.opcode,' · ',
          t('block','блок'),' ',proof.operation.block),
        h('p',null,button('RVA '+edge.site,()=>visit(edge.source,edge.site),
          tag('high-site',{className:'dpa-link'})),' · ',h('code',null,proof.instruction.text)),
        small(proof.instruction.bytes+' · '+proof.operation.id),
        proof.partial&&hint(proof.method==='address'?
          t('The operation table is incomplete. This call was checked separately at its address.',
            'Таблица операций неполна. Вызов проверен отдельно по адресу.') : name('high-pcode-partial')),
        small(t('The operation and instruction share an address. The actual destination is not established by this match.',
          'Адрес операции совпадает с адресом инструкции. По этому совпадению нельзя определить фактическую цель.'))),
      h(Observations,{packet:data?.observations,path,edge,site:data?.site,operation:result?.operation,visit}),
      result?.status!=='compared'?small(t('Both bodies need matching evidence at this site.',
        'Нужны свидетельства из обеих функций для этой позиции.')):h(Fragment,null,
      small(t('Source → destination. Different widths or signs can reflect a conversion.',
        'Источник → цель. Различие в ширине или знаке может объясняться преобразованием.')),
      ...[...result.arguments,result.return].map((value,i)=>h('div',{className:'dpa-fact',key:i},
        h('strong',null,value.index!=null?name('argument')+' '+(value.index+1):name('return'),
          ' · ',name(value.status)),
        h('p',null,bits(value.caller_bits),' · ',sign(value.caller_signed),
          ' → ',bits(value.callee_bits),' · ',sign(value.callee_signed))))))
  }

  function Edge({edge,visit,full,incoming,point,path,compact=false}){
    const {source,target,site,kind,library,symbol,candidates}=edge
    const proof=transferEvidence(edge)
    const {transfer,mnemonic,override}=proof
    const origin=previewText(proof.origin),reason=previewText(proof.reason)
    const topology=kind==='direct'?t('Direct link','Прямая связь'):kind==='indirect'?
      t('Indirect link','Косвенная связь'):label(kind)
    const heading=transfer==='jump'?t('Jump','Переход'):transfer==='call'?t('Call instruction','Инструкция вызова'):
      transfer==='thunk'?t('Thunk','Переходник'):topology
    const title=[heading,mnemonic].filter(Boolean).join(' · ')
    const sourceNote=transfer==='jump'?t('Ghidra models this jump as a call.','Ghidra моделирует этот переход как вызов.'):
      transfer==='flow'?t('Ghidra models this link as a call. The instruction type is unverified.',
        'Ghidra моделирует эту связь как вызов. Вид инструкции не подтверждён.'):origin
    const metadata={'data-link':edge.status,'data-edge':edge.id,'data-site':site,'data-kind':kind,
      'data-transfer':transfer,'data-mnemonic':mnemonic||undefined,'data-override':override||undefined,
      'data-legacy':proof.legacy||undefined}
    const details=(transfer==='jump'||transfer==='call'||override||proof.legacy)&&h('p',{className:'dpa-dim'},
      [heading!==topology&&topology,override&&t('Flow override','Переопределение потока')+' · '+override,
        proof.legacy&&t('Earlier record','Прежняя запись')].filter(Boolean).join(' · '))
    const check=path&&edge.status==='linked'&&edge.id!=null&&h(Fold,{
      tagName:'compare-call',title:t('Compare data at this site','Сверить данные перехода')},
      ()=>h(CompareCall,{path,id:edge.id,edge,visit}))
    if(compact&&target&&edge.status==='linked')return h('article',{
      className:'dpa-edge dpa-hop',...metadata},
      h('div',{className:'dpa-hop-kind'},h('strong',null,title),
        site&&button('RVA '+site,()=>visit(source,site),tag('call-site',{className:'dpa-link',
          title:t('Open the source at this site','Открыть источник в этом месте')}))),
      h(Reference,{row:source,visit,site,action:'caller'}),
      h('span',{className:'dpa-hop-arrow','aria-hidden':true},'→'),
      h(Reference,{row:target,visit,action:'callee'}),
      h('details',{className:'dpa-hop-facts'},
        h('summary',{title:proof.origin},sourceNote||t('Evidence','Основания')),
        h('div',null,status(edge.status),details,reason&&small(reason),
          (library||symbol)&&h('code',null,[library,symbol].filter(Boolean).join(' · ')),
          edge.declaration&&small([edge.declaration,edge.version,edge.ordinal!=null&&'#'+edge.ordinal].filter(Boolean).join(' · ')),
          check)))
    return h('article',{className:'dpa-edge',...metadata},
      h('div',{className:'dpa-head'},h('span',null,title),status(edge.status)),
      (full||incoming)&&h(Reference,{row:source,visit,site,action:'caller'}),
      (full||!incoming)&&(target?h(Reference,{row:target,visit,action:'callee'}):
        h('p',{className:'dpa-warn'},symbol||t('Target unavailable','Цель неизвестна'))),
      !!(library||symbol&&target)&&h('code',null,[library,symbol].filter(Boolean).join(' · ')),
      h('div',{className:'dpa-provenance'},
        site&&(point?button('RVA '+site,()=>point(site),tag('call-site',{className:'dpa-link'})):h('code',null,'RVA ',site)),
        sourceNote&&h('span',{title:proof.origin},sourceNote)),
      details,
      edge.declaration&&small([edge.declaration,edge.version,edge.ordinal!=null&&'#'+edge.ordinal].filter(Boolean).join(' · ')),
      reason&&(edge.status==='linked'?small(reason):hint(reason)),
      edge.truncated&&hint(t('Only the first alternatives are shown.','Показана часть вариантов.')),
      !!edge.conflicts?.length&&h('details',null,
        h('summary',null,t('Rejected candidates','Отклонённые варианты'),' · ',number(edge.conflicts.length)),
        ...edge.conflicts.map((row,i)=>h('p',{key:i},[row.library||row.name,row.symbol,row.version,
          row.mismatches?.join(', ')].filter(Boolean).join(' · ')))),
      check,
      !!candidates?.length&&h('details',null,
        h('summary',null,t('Candidates','Кандидаты'),' · ',number(candidates.length)),
        ...candidates.map((row,i)=>h(Reference,{row,visit,key:i,action:'candidate'}))))
  }

  function Edges({path,detail,visit,jump,refine,view,go,graphRevision}){
    const row=detail.function,previous=view.edgeView
    const owned=sameTarget(row,previous)&&row.module_sha256===previous?.digest
    const direction=owned&&previous.direction==='in'?'in':'out'
    const first=dir=>dir==='in'?detail.more_incoming:detail.more_outgoing
    // Check the snapshot before starting any read with a restored cursor.
    const stale=!!previous?.trail.length&&(!owned||previous.revision!==graphRevision||
      !first(direction)||previous.first!==first(direction))
    const trail=owned&&!stale?previous.trail:[]
    const remember=(trail,dir=direction)=>go({edgeView:{...targetOf(row),digest:row.module_sha256,
      direction:dir,trail,first:first(dir),revision:graphRevision}},'replace')
    const incoming=direction==='in',cursor=trail.at(-1)
    const {data,loading,error,retry}=useRead(cursor&&queryURL(path+'/edges',{
      ...targetOf(detail.function),direction,cursor,limit:30
    }))
    const page=cursor?data:{items:incoming?detail.incoming:detail.outgoing,next:incoming?detail.more_incoming:detail.more_outgoing}
    return h(Fragment,null,
      h('div',{className:'dpa-tabs',role:'group','aria-label':t('Link direction','Направление связей')},
        ...['out','in'].map(dir=>button(dir==='in'?t('Incoming','Входящие'):t('Outgoing','Исходящие'),
          ()=>remember([],dir),tag('edges-'+dir,{key:dir,'aria-pressed':direction===dir})))),
      stale&&h('small',tag('edge-page-changed',{className:'dpa-warn',role:'status'}),
        t('The index changed. Showing the first page of links.','Индекс изменился. Показана первая страница связей.')),
      loading&&busy(),h(Failure,{error,retry}),
      page&&!page.items?.length&&small(t('No links of this kind in the current index.','В готовой части индекса таких связей нет.')),
      ...page?.items?.map((edge,i)=>h(Edge,{edge,visit,incoming,key:direction+'-'+(edge.id??i),path:refine?path:'',
        point:incoming?null:
        site=>jump('address',siteAddress(detail.function,site))}))||[],
      (trail.length>0||page?.next)&&h('div',{className:'dpa-actions'},
        button(t('Previous','Назад'),()=>remember(trail.slice(0,-1)),{disabled:!trail.length}),
        button(t('Next','Далее'),()=>remember([...trail,page.next]),{disabled:!page?.next})))
  }

  function Fold({title,children,open=false,tagName}){
    const [shown,set]=useState(open)
    return h('details',{className:'dpa-fold',open:shown,'data-deep':tagName,onToggle:e=>set(e.currentTarget.open)},
      h('summary',null,title),shown&&children())
  }

  function Rows({items,render,limit=25}){
    const [position,list]=useState(0)
    const start=position>=items.length?0:position,end=Math.min(start+limit,items.length)
    return h(Fragment,null,
      ...items.slice(start,end).map((row,i)=>h(Fragment,{key:start+i},render(row,start+i))),
      items.length>limit&&h('div',{className:'dpa-head'},
        button(t('Previous','Назад'),()=>list(start-limit),{disabled:start===0}),
        h('span',null,number(start+1),'–',number(end),' / ',number(items.length)),
        button(t('Next','Далее'),()=>list(end),{disabled:end===items.length})))
  }

  function Source({index,i,links,comments}){
    const text=index.source[i]
    const ranges=links.lines.get(i)
    if(ranges?.length)return markedText(text,ranges).map(({text,marked},k)=>
      marked?h('mark',{key:k},text):text)
    return sourceParts(text,index.spans.get(i+1),comments[i]).parts.map((part,k)=>
      part.kind?h('span',{key:k,'data-kind':part.kind},part.text):part.text)
  }

  function Listing({index,side,links,jump,comments}){
    const source=side==='source'
    const caption=source?t('Engine pseudocode','Псевдокод движка'):t('Instructions','Инструкции')
    const rows=source?index.source:index.listing
    const selected=source?links.lines:links.instructions
    const [focus,at]=useState(0),host=useRef(),byKey=useRef(false)
    const start=Math.floor(focus/pageSize)*pageSize,end=Math.min(start+pageSize,rows.length)
    useLayoutEffect(()=>{
      if(selected.size)at(selected.keys().next().value)
    },[selected])
    useLayoutEffect(()=>{
      const box=host.current
      if(!box)return
      const row=box.children[focus-start]
      if(!row)return
      if(byKey.current){row.focus({preventScroll:true});byKey.current=false}
      if(row.offsetTop<box.scrollTop||row.offsetTop+row.offsetHeight>box.scrollTop+box.clientHeight){
        box.scrollTop=Math.max(0,row.offsetTop-box.clientHeight*.35)
      }
    },[focus,start,selected])
    function keyboard(e,i){
      if(e.altKey||e.metaKey||e.ctrlKey)return
      if(e.key==='Enter'||e.key===' '){e.preventDefault();jump(side,i);return}
      const next=focusIndex(e.key,i,rows.length,pageSize)
      if(next==null)return
      e.preventDefault()
      byKey.current=next!==focus
      at(next)
    }
    const title=h('h4',null,caption)
    if(!rows.length)return h('section',{className:'dpa-empty'},title,
      small(t('Unavailable for this function.','Для этой функции данных нет.')))
    return h('section',{className:'dpa-listing'},
      h('div',{className:'dpa-head'},title,
        selected.size>1&&button(t('Next match','Дальше')+' · '+number(selected.size),()=>{
          const keys=[...selected.keys()]
          at(keys[(keys.indexOf(focus)+1)%keys.length])
        },{className:'dpa-link'}),
        rows.length>pageSize&&h('div',{className:'dpa-actions'},
          button('‹',()=>at(start-pageSize),{'aria-label':t('Previous page','Предыдущая страница'),disabled:start===0}),
          h('small',null,number(start+1),'–',number(end),' / ',number(rows.length)),
          button('›',()=>at(end),{'aria-label':t('Next page','Следующая страница'),disabled:end===rows.length}))),
      h('div',{ref:host,role:'listbox','aria-multiselectable':true,'aria-label':caption,className:'dpa-code',...tag(side)},
        ...rows.slice(start,end).map((row,offset)=>{
          const i=start+offset
          const line=source?String(i+1):row.address
          return h('div',{key:i,role:'option',tabIndex:focus===i?0:-1,'aria-selected':selected.has(i),
            'aria-posinset':i+1,'aria-setsize':rows.length,'data-address':source?undefined:line,
            'data-line':source?line:undefined,onClick:()=>{at(i);jump(side,i)},onKeyDown:e=>keyboard(e,i),
            title:source?undefined:row.bytes},
            h('span',null,line),h('code',null,source?h(Source,{index,i,links,comments}):row.text))
        })))
  }

  function Code({index,links,jump,point,body,changed,placeholder}){
    const [mode,change]=useState('both')
    const comments=useMemo(()=>commentStarts(index.source,index.spans),[index])
    useEffect(()=>{if(point?.side==='address')change('both')},[point])
    const linked=links.instructions.size&&links.lines.size
    const note=placeholder?t('Diagnostic pseudocode only. No local instructions to match.',
      'Это диагностический псевдокод. Локальных инструкций для сверки нет.'):
      linked?t('Lines · ','Строки · ')+number(links.lines.size)+'  ↔  '+
      t('Instructions · ','Инструкции · ')+number(links.instructions.size):
      !point?t('Choose a line or instruction to see its matches.','Выберите строку или инструкцию, чтобы увидеть соответствия.'):
        point.side==='address'&&!links.instructions.size?t('This address is outside the available listing.','Этот адрес отсутствует в доступном листинге.'):
          t('No exact mapping at this location.','Для этой позиции нет точной привязки.')
    return h('section',{className:'dpa-code-view','data-mode':mode},
      h('div',{className:'dpa-head'},
        h('div',{className:'dpa-tabs',role:'group','aria-label':t('Code view','Отображение кода')},
          ...[['both',t('Both','Оба')],['source',t('Code','Код')],['listing','ASM']].map(([key,title])=>
            button(title,()=>change(key),tag('view-'+key,{key,'aria-pressed':mode===key})))),
        changed?h('small',tag('code-position-changed',{className:'dpa-warn',role:'status'}),
          t('The saved selection no longer matches this code. Select a line again.',
            'Сохранённая позиция не совпадает с текущим кодом. Выберите строку заново.')):
          h('small',{role:'status'},note)),
      mode!=='listing'&&h(Listing,{key:'source',side:'source',index,links,jump,comments}),
      mode!=='source'&&h(Listing,{key:'listing',side:'listing',index,links,jump}),
      !!(index.unmapped||body.skipped_lines||body.clipped||body.listing_clipped||body.evidence_limits?.length)&&
        h('details',{className:'dpa-warn'},
          h('summary',null,t('Evidence limits','Ограничения данных')),
          h('p',null,t('Unverified mappings','Неподтверждённые привязки'),' · ',number(index.unmapped),
            ' / ',t('Skipped lines','Пропущено строк'),' · ',number(body.skipped_lines||0)),
          body.clipped&&h('p',null,t('Pseudocode truncated.','Псевдокод сокращён.')),
          body.listing_clipped&&h('p',null,t('Listing truncated.','Листинг сокращён.')),
          ...(Array.isArray(body.evidence_limits)?body.evidence_limits:[]).map((reason,i)=>h('p',{key:i},reason))))
  }

  function Site({row,jump,ops}){
    const label=[row.opcode,row.address].filter(Boolean).join(' · ')
    return h('div',{className:'dpa-site'},
      row.address?button(label,()=>jump('address',row.address),tag('site',{className:'dpa-link','data-address':row.address})):
        h('code',null,label),
      row.block!=null&&h('small',null,t('Block','Блок'),' ',row.block),
      !!row.lines?.length&&h('small',null,'L',row.lines.join(' · L')),
      !!row.via?.length&&h('div',null,...row.via.map((id,i)=>{
        const operation=ops.get(id)
        return operation?button(operation.opcode+' · '+operation.address,()=>jump('address',operation.address),
          {key:i,className:'dpa-link'}):h('small',{key:i},id)
      })))
  }

  const TraceAction=React.createContext(null)
  function Explore({parameter,operation}){
    const trace=React.useContext(TraceAction)
    if(!trace||parameter==null&&!operation)return null
    return button(t('Trace value','Проследить значение'),
      e=>trace({query:operation?{operation}:{parameter},trigger:e.currentTarget}),
      tag('trace-value',{className:'dpa-link','data-operation':operation,'data-parameter':parameter}))
  }

  function Value({item,jump,ops,ask,operand}){
    const evidence=item.status==='observed'||item.status==='candidate'
    const access=addressParameter(item,ops)
    const input=item.role==='parameter'&&item.status==='observed'&&item.inferred?.basis==='input'
    return h('article',{className:'dpa-fact','data-result':item.status},
      h('div',{className:'dpa-head'},h('strong',null,name(item.role),item.index>=0?' '+number(item.index+1):'',
        item.name?' · '+item.name:''),h('span',null,name(item.status))),
      h('p',null,name(item.source),' · ',signed(item.baseline)),
      evidence&&h('p',{className:item.status==='candidate'?'dpa-warn':input?'':'dpa-good'},
        input?t('High P-code input','Вход High P-code'):t('Use','Использование'),' · ',signed(item.inferred)),
      input&&small(t('Width and sign apply to this operation. The original parameter may be narrower or contain several fields.',
        'Разрядность и знак относятся к операции. В исходном коде параметр мог занимать меньше бит или содержать несколько полей.')),
      input&&operand&&button('High · '+operand.opcode+' → '+operand.address,()=>jump('address',operand.address),
        tag('operand-scope',{className:'dpa-link','data-parameter':item.index,'data-address':operand.address,
          'data-operation':operand.operation,'data-input':operand.input,
          title:t('Show the instruction mapped to this High P-code operation','Открыть инструкцию, связанную с этой операцией High P-code')})),
      input&&!operand&&hint(t('No verified link to the input in this listing.',
        'В этом листинге нет проверенной привязки к операнду.')),
      access&&small(t(
        'The code uses this parameter as an address. A structure passed by value can also be accessed this way. The original declaration remains uncertain.',
        'Код использует параметр как адрес. Так же может выглядеть доступ к структуре, переданной по значению. Исходное объявление остаётся неизвестным.')),
      access&&button(t('Find reads and writes','Найти чтения и записи'),()=>ask('field',access),
        tag('ask-accesses',{className:'dpa-link','data-parameter':item.index})),
      item.index>=0&&h(Explore,{parameter:item.index}),
      item.index>=0&&item.index<256&&button(t('Check contribution to result','Проверить влияние на результат'),
        ()=>ask('return',{parameter:item.index}),tag('ask-input',{className:'dpa-link','data-parameter':item.index})),
      item.status==='mixed'&&hint(t('These uses disagree. Check each conversion.','Трактовки расходятся. Сверьте каждое преобразование.')),
      !!item.sites?.length&&h(Fold,{title:t('Uses','Использования')+' · '+number(item.sites.length),open:item.sites.length<=2},()=>
        h(Rows,{items:item.sites,render:row=>h('div',null,
          h(Site,{row,jump,ops}),
          h('small',null,name(row.relation),' · ',bits(row.bits),' · ',sign(row.signed)))})))
  }

  function Transformation({row,jump,ops,ask}){
    return h('article',{className:'dpa-fact'},
      h('strong',null,name(row.effect)),
      h('p',null,'High P-code · ',bits(row.input_bits),' → ',bits(row.output_bits),row.signed!=null&&' · '+sign(row.signed)),
      row.rounding&&h('p',{className:'dpa-good'},t('Rounding','Округление'),' · ',name(row.rounding)),
      row.rounding&&button(t('Check rounding in this function','Проверить округление в функции'),
        ()=>ask('rounding'),tag('ask-conversion',{className:'dpa-link'})),
      row.range&&h('code',null,'[',row.range[0],', ',row.range[1],']'),
      row.constant!=null&&h('p',null,t('Constant','Константа'),' · ',h('code',null,row.constant)),
      row.distance!=null&&h('p',null,t('Shift','Сдвиг'),' · ',bits(row.distance)),
      row.bit_offset!=null&&h('p',null,t('Offset','Смещение'),' · ',bits(row.bit_offset)),
      row.low_bits!=null&&h('p',null,t('Low bits','Младшие биты'),' · ',number(row.low_bits)),
      h(Site,{row,jump,ops}),
      ...row.operands?.map((arg,i)=>h(Argument,{key:i,arg,jump,ops}))||[],
      ...row.consumers?.map(({target},i)=>{
        const op=ops.get(target)
        return op&&button('→ '+op.opcode+' · '+op.address,()=>jump('address',op.address),
          {key:'use-'+i,className:'dpa-link'})
      })||[],
      h(Explore,{operation:row.operation}))
  }

  function MemoryField({row,jump,ops,ask}){
    return h('article',{className:'dpa-fact'},
      h('strong',null,name(row.kind),' · ',name('parameter'),' ',number(row.parameter+1),' + ',number(row.offset)),
      h('p',null,'High P-code · ',size(row.size),row.scale!=null&&
        t(' · stride ',' · шаг ')+size(row.scale)),
      row.kind==='read'&&small(row.signed==null?
        t('Subsequent uses leave the sign open.','По дальнейшему использованию знак неизвестен.'):
        t('Subsequent use · ','Дальнейшее использование · ')+sign(row.signed)),
      row.overlap&&hint(t('This access overlaps a different range.','Участок пересекается с другим диапазоном.')),
      row.layout&&h('div',null,
        h('p',null,name(row.layout.status),' · ',name(row.layout.source)),
        h('code',null,...row.layout.path?.map(entry=>entry.kind==='member'?'.'+entry.name:
          '['+(entry.dynamic?'?':entry.index)+']')||[]),
        row.layout.reason&&hint(row.layout.reason)),
      row.read_write&&small(t('Both read and written here.','Обнаружены чтение и запись по тому же смещению.')),
      h(Site,{row,jump,ops}),
      ...row.uses?.map((use,i)=>h(Site,{key:i,row:use,jump,ops}))||[],
      row.written&&h(Argument,{arg:row.written,ops,jump}),
      Number.isInteger(row.offset)&&row.offset>=-2147483648&&row.offset<=2147483647&&
        Number.isInteger(row.parameter)&&row.parameter>=0&&row.parameter<256&&
        button(t('Check this field','Проверить это поле'),()=>ask('field',{offset:row.offset,parameter:row.parameter}),
          tag('ask-memory',{className:'dpa-link','data-parameter':row.parameter,'data-offset':row.offset})),
      h(Explore,{operation:row.operation}))
  }

  function Argument({arg,jump,ops}){
    const source=ops.get(arg.source)
    return h('div',{className:'dpa-arg'},
      arg.index!=null&&h('span',null,'#',arg.index+1,' · '),
      bits(arg.bits),' · ',arg.parameter!=null?name('parameter')+' '+number(arg.parameter+1):
        source?button(source.opcode+' · '+source.address,()=>jump('address',source.address),{className:'dpa-link'}):
        arg.raw||name('unknown'),
      arg.cast&&h('span',null,' · ',name('cast')))
  }

  function Calls({row,jump,ops}){
    return h('article',{className:'dpa-fact'},
      h('strong',null,t('High P-code call','Вызов в High P-code')),
      h(Site,{row,jump,ops}),
      ...row.arguments.map((arg,i)=>h(Argument,{key:i,arg,jump,ops})),
      row.output_bits&&h('p',null,name('return'),' · ',bits(row.output_bits)),
      ...row.uses?.map((use,i)=>h(Site,{key:i,row:use,jump,ops}))||[],
      h(Explore,{operation:row.operation}))
  }

  function Declaration({item,info}){
    const type=info.types[item.ref]
    const qualifiers=pointerEvidence(info,item)
    const detail=type&&[type.name,name(type.kind),type.size>=0&&size(type.size),
      type.signed!=null&&sign(type.signed)].filter(Boolean).join(' · ')
    const fields=typeRows(type)
    return h('article',{className:'dpa-fact'},
      h('strong',null,item.name||name(item.role)),small(name(item.role)+' · '+name(item.source)),
      h('p',null,detail||name('unknown')),
      !!qualifiers&&small(qualifiers.marks.join(' · ')),
      !!fields.length&&h(Fold,{title:t('Fields and gaps','Поля и пропуски')+' · '+number(fields.length)},
        ()=>h(Rows,{items:fields,render:({field,gap,offset})=>h('div',null,h('code',null,'+',offset,' '),
          gap?t('Unknown range','Неизвестный участок'):field.name||info.types[field.ref]?.name||name('unknown'),
          ' · ',size((field||gap).size))})))
  }

  function Declarations({info}){
    const [query,search]=useState('')
    const rows=info?.variables||[]
    const term=query.toLocaleLowerCase()
    const found=term?rows.filter(row=>[row.name,row.role,info.types[row.ref]?.name].join(' ').toLocaleLowerCase().includes(term)):rows
    return h(Fragment,null,
      info?.partial&&hint(t('The type catalog is incomplete.','Каталог типов неполный.')),
      !rows.length?small(t('No recovered declarations.','Восстановленных объявлений нет.')):
        h(Fragment,null,h('label',null,t('Variable or type','Переменная или тип'),
          h('input',tag('type-search',{type:'search',value:query,onChange:e=>search(e.target.value)}))),
        small(t('Matches','Совпадений')+' · '+number(found.length)),
        h(Rows,{items:found,render:item=>h(Declaration,{item,info})})))
  }

  function Conflict({row,jump,ops}){
    return h('article',{className:'dpa-fact'},
      h('strong',null,name(row.kind)),
      h('p',null,row.index<0?name('return'):name('parameter')+' '+number(row.index+1),
        row.offset!=null&&' + '+number(row.offset)),
      (row.baseline!=null||row.observed!=null)&&h('p',null,sign(row.baseline),' → ',sign(row.observed)),
      small(t('Review the conversion before changing a declaration.',
        'Сверьте преобразование перед изменением объявления.')),
      h(Site,{row:{...row,via:row.operations?.filter(id=>id!==row.operation)},jump,ops}))
  }

  function ValuePreview({path,row,body,selection,jump}){
    const [inputs,edit]=useState({}),[result,show]=useState(null),[error,fail]=useState(''),[pending,wait]=useState(false)
    const request=useRef(0)
    useEffect(()=>()=>{request.current++},[])
    useEffect(()=>{
      request.current++;wait(false);show(null);fail('')
    },[selection])
    const parameters=(body?.parameters||[]).filter(p=>Number.isInteger(p.index)&&[1,2,4,8].includes(p.size)).slice(0,32)
    async function calculate(event){
      event.preventDefault()
      const id=++request.current
      wait(true);fail('');show(null)
      try{
        const values=Object.fromEntries(Object.entries(inputs).filter(([,v])=>v.trim()).map(([k,v])=>[k,v.trim()]))
        const data=await post(api,path+'/value-preview',{...targetOf(row),...selection,inputs:values})
        if(id===request.current)show(data)
      }catch(e){if(id===request.current)fail(e.message)}
      finally{if(id===request.current)wait(false)}
    }
    function change(index,value){
      request.current++;wait(false);show(null);fail('')
      edit(old=>({...old,[index]:value}))
    }
    const reason={
      'input-required':t('A parameter needs a value.','Укажите значение параметра.'),
      'unsupported-operation':t('Operation is not supported.','Операция не поддерживается.'),
      'unsupported-width':t('Width is not supported.','Разрядность не поддерживается.'),
      'operand-width':t('Operand widths could not be matched.','Разрядности операндов не совпали.'),
      'undefined-division':t('Division is undefined for these inputs.','Деление для этих входов не определено.'),
      'trace-limit':t('The calculation reached its limit.','Достигнут предел расчёта.'),
      'cycle':t('The value depends on a cycle.','Значение зависит от цикла.'),
      'definition-unavailable':t('The definition is unavailable.','Определение недоступно.'),
      'parameter-unavailable':t('The parameter is unavailable.','Параметр недоступен.')
    }
    const formats=value=>h('dl',{className:'dpa-counts'},
      ...[['Decimal',value.decimal],['Hex',value.hex],['Binary',value.binary],
        [t('Signed decimal','Знаковое десятичное'),value.signed]].map(([label,text])=>
        h('div',{key:label},h('dt',null,label),h('dd',null,h('code',null,text)))))
    return h('section',{className:'dpa-value-preview'},
      h('h4',null,t('Integer preview','Проверка целого значения')),
      small(t('Inputs are hypothetical. Results use recorded High P-code and fixed-width integers. Calls, memory and merges remain unknown.',
        'Входы задаются для примера. Расчёт использует записанный High P-code и целые фиксированной разрядности. Вызовы, память и слияния остаются неизвестными.')),
      h('form',{onSubmit:calculate},
        ...parameters.map(p=>h('label',{key:p.index},(p.name||('p'+p.index))+' · '+bits(p.size*8),
          h('input',{type:'text',value:inputs[p.index]||'',maxLength:70,placeholder:'0 / 0x0 / 0b0',
            onChange:e=>change(p.index,e.target.value)}))),
        (body?.parameters?.length||0)>32&&small(t('Only the first 32 parameters are shown.','Показаны первые 32 параметра.')),
        h('button',{type:'submit',disabled:pending},t('Calculate','Рассчитать'))),
      error&&h('p',{role:'alert',className:'dpa-warn'},error),
      result&&h(Fragment,null,
        result.value?formats(result.value):hint(t('No result for these inputs.','Для этих входов результат неизвестен.')),
        result.partial&&small(t('Evidence is incomplete. ','Данные неполны. '),
          ...result.reasons.map(r=>reason[r]||r).join(' · ')),
        !!result.steps.length&&h(Fold,{title:t('Calculation steps','Шаги расчёта'),open:true},()=>
          h(Rows,{items:result.steps,render:step=>h('div',{className:'dpa-fact'},
            button(step.opcode+' · '+step.address,()=>jump('address',step.address),{className:'dpa-link'}),
            h('p',null,step.inputs.map(v=>v.hex).join(' · '),' → ',step.value.hex))}))))
  }

  function ValueTrace({path,row,body,query,jump,close}){
    const [direction,show]=useState('both')
    const [selection,selectValue]=useState(query)
    const {data,error,loading,retry}=useRead(queryURL(path+'/trace',{...targetOf(row),...query,direction}))
    const head=useRef()
    useLayoutEffect(()=>{head.current?.focus()},[])
    const nodes=new Map(data?.nodes?.map(n=>[n.operation,{...n,links:[],bounds:[]}]))
    for(const link of data?.links||[])nodes.get(link.source)?.links.push(link)
    for(const boundary of data?.boundaries||[])nodes.get(boundary.operation)?.bounds.push(boundary.reason)
    function render(item){
      return h('article',{className:'dpa-fact'},
        item.address?button(item.opcode+' · '+item.address,()=>jump('address',item.address),
          tag('trace-site',{className:'dpa-link','data-address':item.address})):
          h('strong',null,item.parameter!=null?name('parameter')+' '+(item.parameter+1):item.opcode),
        h('small',null,[item.width&&bits(item.width),item.block!=null&&t('Block ','Блок ')+item.block,
          item.lines?.length?'L'+item.lines.join(' · L'):''].filter(Boolean).join(' · ')),
        item.width&&item.width<=64&&button(t('Inspect value','Проверить значение'),
          ()=>selectValue(item.parameter!=null?{parameter:item.parameter}:{operation:item.operation}),
          {className:'dpa-link'}),
        ...item.links.map((link,i)=>{
          const next=nodes.get(link.target)
          if(!next)return null
          return button('→ '+next.opcode+' · '+bits(link.bits)+(next.address?' · '+next.address:''),
            ()=>jump('address',next.address),{key:i,className:'dpa-link',disabled:!next.address})
        }),...item.bounds.map((reason,i)=>h('p',{className:'dpa-warn',key:'b'+i},name(reason))))
    }
    return h('section',{className:'dpa-value-trace'},
      h('div',{className:'dpa-head'},
        h('h4',{tabIndex:-1,ref:head},t('Value flow','Путь значения')),
        button(t('Back to types','К типам'),close,tag('close-trace'))),
      h('code',null,query.operation||name('parameter')+' '+number(query.parameter+1)),
      h('div',{className:'dpa-tabs',role:'group','aria-label':t('Flow direction','Направление')},
        ...[['backward',t('Inputs','Истоки')],['both',t('Both','Оба')],['forward',t('Uses','Применение')]].map(([id,title])=>
          button(title,()=>show(id),tag('trace-'+id,{key:id,'aria-pressed':id===direction})))),
      small(t('High P-code tracks values inside this function. A value can be wider than the register written at the linked address. Calls and merges can interrupt the trace.',
        'High P-code показывает значения внутри функции. Значение может быть шире регистра, в который пишет инструкция по ссылке. Вызовы и слияния могут прервать цепочку.')),
      loading&&busy(),h(Failure,{error,retry}),
      data?.partial&&hint(t('Incomplete trace. ','Неполный путь. ')+data.reasons.join(' · ')),
      data&&!nodes.size&&small(t('No verified dependencies in this direction.','В этом направлении подтверждённых зависимостей нет.')),
      h(Rows,{items:[...nodes.values()],render}),
      h(ValuePreview,{path,row,body,selection,jump}))
  }

  function Uses({body,jump,ops,refine,toggle,path,row,ask,detail,visit,index}){
    const [trace,explore]=useState(null)
    const origin=useRef(null)
    useLayoutEffect(()=>{
      if(trace)origin.current=trace.trigger
      else if(origin.current?.isConnected)origin.current.focus()
    },[trace])
    const {facts,type_info:info}=body||{}
    const enabled=refine&&facts?.enabled
    const operands=useMemo(()=>enabled?inputSites(row,body,index,ops):null,[enabled,row,body,index,ops])
    const groups=[
      ['transforms',t('Conversions and rounding','Преобразования и округление'),Transformation],
      ['fields',t('Reads and writes','Чтение и запись'),MemoryField],
      ['conflicts',t('Differences to review','Расхождения для проверки'),Conflict],
      ['calls',t('Call arguments','Аргументы вызовов'),Calls]
    ]
    return h(TraceAction.Provider,{value:explore},
      trace&&h(ValueTrace,{path,row,body,query:trace.query,jump,close:()=>explore(null)}),
      h('div',{className:'dpa-uses',hidden:!!trace},
      h('label',{className:'dpa-check'},
        h('input',tag('refine',{type:'checkbox',checked:refine,onChange:e=>toggle(e.target.checked)})),
        t('Show usage evidence','Показать факты использования')),
      refine&&h(Observations,{packet:body?.observations,path,ops,jump,detail,visit}),
      enabled?h(Fragment,null,
        small(t('High P-code describes how values are used. Expression widths can differ from machine writes. Original declarations can remain unknown.',
          'High P-code показывает, как используются значения. Ширина выражения может отличаться от ширины записи инструкции. Исходное объявление может оставаться неизвестным.')),
        facts.partial&&hint(t('Evidence is incomplete. ','Данные неполны. ')+facts.reasons.join(' · ')),
        ...groups.map(([key,title,Component])=>facts[key]?.length?
          h(Fold,{key,title:title+' · '+number(facts[key].length),tagName:key},()=>h(Fragment,null,
            key==='fields'&&small(t(
              'One High P-code access can combine several instructions. The instruction at the linked address may access a different number of bytes.',
              'Декомпилятор может объединить несколько инструкций в одно обращение High P-code. Инструкция по ссылке может читать или записывать другое число байтов.')),
            h(Rows,{items:facts[key],render:row=>h(Component,{row,jump,ops,ask})}))):null),
        facts.unresolved>0&&hint(t('Unresolved accesses','Неустановленные обращения')+' · '+number(facts.unresolved)),
        !!facts.values?.length&&h(Rows,{items:facts.values,render:item=>h(Value,{item,jump,ops,ask,operand:operands.get(item)})})):
        small(refine?t('Usage evidence is unavailable for this body.','Для этого тела нет сведений об использовании.'):
          t('Only the engine catalog is shown.','Показан только каталог движка.')),
      h(Fold,{title:t('Engine declarations','Объявления движка'),open:!enabled,key:enabled?'plus':'engine',tagName:'declarations'},
        ()=>h(Declarations,{info}))))
  }

  function Blocks({body,links,index,jump}){
    const blocks=useMemo(()=>{
      const items=body?.cfg?.nodes||[],nodes=new Map(items.map(row=>[row.id,{...row,targets:[]}]))
      for(const edge of body?.cfg?.edges||[])nodes.get(edge.source)?.targets.push(edge)
      return nodes
    },[body?.cfg])
    const focus=new Set([...links.instructions].map(i=>index.listing[i]?.address))
    const rows=[],rest=[]
    for(const row of blocks.values()){
      if(row.instructions?.some(address=>focus.has(address)))rows.push(row)
      else rest.push(row)
    }
    if(!blocks.size)return small(t('No blocks recorded.','Блоки не найдены.'))
    return h(Fragment,null,
      small(t('Blocks with a selected instruction appear first.','Сначала показаны блоки с выделенной инструкцией.')),
      h(Rows,{key:rows[0]?.id||'all',items:[...rows,...rest],render:(row,i)=>
        h('article',{className:'dpa-fact','data-current':i<rows.length},
          h('strong',null,t('Block','Блок'),' ',row.id),
          button(row.address+' – '+row.end,()=>jump('address',row.address),{className:'dpa-link'}),
          ...row.targets.map(({target,label},k)=>{
            const next=blocks.get(target)
            return button(name(label)+' → '+target,()=>jump('address',next.address),{
              key:k,disabled:!next,className:'dpa-link'})
          }))}))
  }

  const drafts=new Map(),watchers=new Set(),confirmed=recentViews(24)
  let failed=[],noteVersion=0
  const observe=fn=>{watchers.add(fn);return ()=>watchers.delete(fn)}
  const getFailures=()=>failed
  const version=()=>noteVersion
  const useNoteChanges=()=>useSyncExternalStore(observe,version,version)
  function editNote(path,row,note){
    const key=path+':'+row.module+':'+row.rva
    if(drafts.has(key))return drafts.get(key).draft
    // A save can finish while the notes tab is unmounted. A slow detail
    // response must not replace that newer receipt when the user returns.
    const recent=confirmed.get(key)
    let revision=note?.revision||0
    if(recent&&recent.get().revision>revision)return recent
    const target=targetOf(row)
    const record={path,row:{...target,name:row.name,module_name:row.module_name}}
    const draft=noteDraft(note,change=>post(api,path+'/note',{...target,...change}),state=>{
      const advanced=state.status==='saved'&&state.revision>revision
      if(state.status==='saved'){
        drafts.delete(key)
        unsaved.delete(key)
        if(advanced){
          confirmed.set(key,record.draft)
          revision=state.revision
          noteVersion++
        }
      }else{
        drafts.set(key,record)
        unsaved.add(key)
      }
      const report=['failed','conflict','restored'].includes(state.status)
      const prior=record.status
      record.status=state.status
      if(advanced||report!==failed.includes(record)||report&&prior!==state.status){
        failed=failed.filter(r=>r!==record)
        if(report)failed.push(record)
        for(const fn of watchers)fn()
        if(report&&state.status!=='restored')notify(name(state.status)+' · '+row.name+' · '+row.rva)
      }
    })
    record.draft=draft
    return draft
  }

  function FailedNotes({path,visit,open,editing}){
    const all=useSyncExternalStore(observe,getFailures,getFailures)
    const items=all.filter(item=>item.status!=='restored'||item.path!==path||
      item.row.module!==editing?.module||item.row.rva!==editing?.rva)
    if(!items.length)return null
    return h('div',{className:'dpa-error'+(items.every(item=>item.status==='restored')?' dpa-warn':'')},
      h('span',{role:'status'},t('Check unsaved notes','Проверьте несохранённые заметки'),' · ',number(items.length)),
      ...items.slice(0,3).map(({row,path:source})=>{
        const id=source.split('/').at(-1)
        return button([source!==path&&id.slice(0,8),row.name,row.rva].filter(Boolean).join(' · '),
          ()=>source===path?visit(row):open(id,row),{key:id+row.module+row.rva,title:row.module_name})
      }))
  }

  function History({path,row,state,draft}){
    const [trail,set]=useState([])
    const cursor=trail.at(-1)
    const {data,error,loading,retry}=useRead(queryURL(path+'/history',{...targetOf(row),cursor,limit:8}))
    return h('div',{className:'dpa-history'},
      loading&&busy(),h(Failure,{error,retry}),
      data&&!data.items.length&&small(t('No archived revisions for this function.','Для этой функции предыдущих версий нет.')),
      data?.items.map(item=>h('details',{key:item.revision,'data-revision':item.revision},
        h('summary',null,t('Revision ','Версия '),number(item.revision),
          item.updated&&' · '+new Date(item.updated).toLocaleString(t('en-GB','ru-RU'))),
        item.inherited&&hint(t('Carried over from an identical module.','Перенесено из идентичного модуля.')),
        h('pre',null,item.text||'—'),
        h('p',null,t('Subsystem','Подсистема'),' · ',item.group||'—'),
        button(t('Restore to draft','Вернуть в черновик'),()=>draft.restore(item),
          tag('restore-note',{'data-revision':item.revision,disabled:state.status!=='saved'||
            item.revision>=state.revision||(item.text===state.text&&item.group===state.group)})))),
      (trail.length>0||data?.next)&&h('div',{className:'dpa-actions'},
        button(t('Newer revisions','Более новые'),()=>set(trail.slice(0,-1)),{disabled:!trail.length}),
        button(t('Older revisions','Более ранние'),()=>set([...trail,data.next]),{disabled:!data?.next})))
  }

  function Notes({path,row,note,refresh,reviewNote}){
    const draft=useMemo(()=>editNote(path,row,note),[path,row.module,row.rva])
    const state=useSyncExternalStore(draft.subscribe,draft.get,draft.get)
    const input=useRef()
    useEffect(()=>{draft.receive(note)},[draft,note])
    useEffect(()=>()=>{if(draft.get().status==='pending')draft.write()},[draft])
    useEffect(()=>{
      if(state.status==='conflict'&&!state.remote)refresh()
    },[state.status,state.revision])
    useEffect(()=>{if(state.manual)input.current?.focus()},[state.restoredFrom])
    const origin=noteOrigin(path,note,state)
    return h('div',{className:'dpa-note'},
      state.inherited&&!state.manual&&hint(t('Copied from an identical module in a previous build. Review the surrounding links.',
        'Скопировано из идентичного модуля прошлой сборки. Сверьте связи с другими модулями.')),
      origin&&reviewNote?.(origin),
      !origin&&state.inherited&&state.status==='saved'&&small(t('The source of this revision could not be verified.',
        'Не удалось подтвердить исходную сборку для этой версии заметки.')),
      state.inherited&&state.status==='saved'&&button(t('Mark as reviewed for this build','Подтвердить для этой сборки'),
        draft.acknowledge,tag('review-note')),
      state.manual&&hint(t('Restored revision ','Восстановлена версия ')+number(state.restoredFrom)+
        t('. Autosave is off for this draft. Choose Save to create a new revision.',
          '. Автосохранение для этого черновика отключено. Нажмите «Сохранить», чтобы создать новую версию.')),
      h('label',null,t('Local note','Локальная заметка'),
        h('textarea',tag('note',{ref:input,rows:6,maxLength:16000,value:state.text,onChange:e=>draft.change({text:e.target.value})}))),
      h('label',null,t('Assign to a subsystem','Назначить подсистему'),
        h('input',tag('group-name',{maxLength:120,value:state.group,onChange:e=>draft.change({group:e.target.value})}))),
      small(t('Leave the subsystem blank to use automatic grouping. This note belongs to the current build and function.',
        'Оставьте поле пустым для автоматической группировки. Заметка относится к этой сборке и функции.')),
      h('div',{className:'dpa-head'},
        h('span',{role:'status','data-note-state':state.status,'data-revision':state.revision},
          name(state.status),' · ',t('Rev. ','Версия '),number(state.revision)),
        state.manual&&state.status!=='conflict'&&button(t('Discard draft','Отменить восстановление'),draft.discard,
          tag('discard-restore',{disabled:state.status==='saving'})),
        button(state.status==='failed'?t('Retry','Повторить'):t('Save','Сохранить'),draft.write,
          tag('save-note',{disabled:!['pending','failed','restored'].includes(state.status)}))),
      state.status==='failed'&&h(Failure,{error:state.error}),
      state.status==='conflict'&&(state.remote?
        h('div',{role:'alert',className:'dpa-conflict'},
          h('h4',null,t('Newer saved note','Более новая запись')),
          h('pre',null,state.remote.text||'—'),h('p',null,state.remote.group||'—'),
          small(t('Check both versions before replacing one. You can edit your text above.',
            'Сверьте обе версии перед заменой. Свой текст можно отредактировать выше.')),
          button(t('Use saved version','Принять сохранённую'),()=>draft.resolve(false)),
          button(t('Replace with my edit','Заменить моей правкой'),()=>draft.resolve(true))):
        button(t('Load newer note','Загрузить новую запись'),refresh)),
      h(Fold,{tagName:'note-history',title:t('Earlier revisions','Предыдущие версии')},
        ()=>h(History,{key:state.revision,path,row,state,draft})))
  }

  function SelectionFacts({body,index,links,jump}){
    const tokens=[]
    for(const line of links.lines.keys()){
      for(const token of index.spans.get(line+1)||[]){
        const fact=tokenFacts(token,body.type_info)
        const type=body.type_info?.types?.[fact.index]
        const detail=[type?.name,fact.offset!=null&&'+'+fact.offset,
          fact.scalar?.raw,fact.scalar&&bits(fact.scalar.bits),fact.decimal].filter(Boolean)
        if(detail.length)tokens.push({token,text:detail.join(' · '),mismatch:fact.mismatch})
      }
    }
    if(!tokens.length)return null
    return h(Fold,{title:t('Selected expression','Выбранное выражение'),open:true},
      ()=>h(Rows,{items:tokens,render:({token,text,mismatch})=>h('div',{className:'dpa-fact'},
        token.address?button(token.text,()=>jump('address',token.address),{className:'dpa-link'}):h('code',null,token.text),
        h('p',null,text),
        mismatch&&hint(t('The printed value disagrees with the recorded bits.','Выведенное значение расходится с записанными битами.')))}))
  }

  function SymbolOrigin({row,symbol}){
    const evidence=row.symbol_evidence
    if(!evidence&&!symbol.originals.some(value=>value!==symbol.display))return null
    const parts=value=>(Array.isArray(value)?value:[value]).filter(item=>typeof item==='string'&&item.length)
    const source=[...parts(evidence?.origin),...parts(evidence?.kind),...parts(evidence?.qualification),
      ...parts(evidence?.qualifiers)]
    const limits=parts(evidence?.limits)
    return h('details',tag('symbol-evidence',{className:'dpa-symbol'}),
      h('summary',null,t('Original symbol and source','Исходный символ и источник')),
      ...symbol.originals.map(value=>h('div',{key:value},
        h('small',null,value===row.raw_name?t('Raw symbol','Исходный символ'):t('Index name','Имя в индексе')),
        h('code',tag('symbol-original',{tabIndex:0,dir:'ltr'}),value))),
      !!source.length&&small(source.join(' · ')),!!limits.length&&hint(limits.join(' · ')))
  }

  function FunctionView({path,detail,refine,toggle,view,go,visit,refresh,declarations,reviewNote,graphRevision}){
    const {function:row,note,body}=detail
    const placeholder=externalPlaceholder(row,body)
    const symbol=symbolNames(row)
    const ask=(kind,choices={})=>go({panel:'questions',question:{
      request:{kind,query:'',start:targetOf(row),...choices},
      anchors:[{...targetOf(row),name:symbol.display,module_name:row.module_name}]
    }})
    const {index,frame}=useMemo(()=>({index:codeIndex(body),frame:{}}),[body])
    const ops=useMemo(()=>new Map((body?.high_operations||[]).map(op=>[op.id,op])),[body])
    // Keep a transient selection usable even for an incomplete listing. Only a
    // bounded and verifiable mark can travel to a different render of the body.
    const [local,focus]=useState(null)
    function jump(side,value){
      const codeMark=codeBookmark(row,index,side,value)
      focus(codeMark?null:{frame,selected:view.selected,point:{side,value}})
      go({codeMark,address:null,absolute:null},'replace')
    }
    const point=useMemo(()=>{
      if(view.codeMark)return restoreBookmark(row,index,view.codeMark)
      if(view.absolute)return {side:'address',value:view.absolute}
      if(view.address)return {side:'address',value:siteAddress(row,view.address)}
      return local?.frame===frame&&local.selected===view.selected?local.point:null
    },[row,index,frame,view.codeMark,view.address,view.absolute,view.selected,local])
    const links=useMemo(()=>locate(index,point?.side||'source',point?.value??-1),[point,index])
    const panels=[
      ['links',t('Links','Связи')],['uses',t('Types & uses','Типы и данные')],
      ['blocks',t('Blocks','Блоки')],['notes',t('Notes','Заметки')]
    ]
    const tab=view.inspector
    return h('section',{className:'dpa-function','data-module':row.module,'data-rva':row.rva,
      'data-status':row.status,'data-thunk':!!row.thunk,'data-external':row.namespace==='<EXTERNAL>',
      'data-quality':body?.quality_flags?.join(' '),'data-instructions':index.listing.length},
      h('header',null,
        h('div',{className:'dpa-head'},
          h('h2',{tabIndex:-1,title:symbol.tooltip},symbol.display),status(row.status),
          button(t('Check result','Проверить результат'),()=>ask('return'),tag('ask-result')),
          button(t('Trace links','Проследить связи'),()=>go({panel:'route'}),tag('trace'))),
        h('p',{className:'dpa-info'},...[
          row.module_name||row.module.slice(0,10),row.namespace,'RVA '+row.rva,row.address,size(row.size),
          row.exported&&label('export'),row.thunk&&t('Thunk','Переходник'),row.group
        ].filter(Boolean).map((text,i)=>h('span',{key:i},text))),
        row.signature&&h('div',{className:'dpa-signature'},
          h('small',null,t('Index signature','Сигнатура в индексе')),h('code',null,row.signature),
          /\bundefined\d*\b/.test(row.signature)&&h('small',null,
            t('Unresolved type. Pseudocode may infer a different signature.',
              'Тип не установлен. Псевдокод может содержать другую оценку сигнатуры.'))),
        h(SymbolOrigin,{row,symbol}),
        detail.implementation&&h('div',tag('import-body',{className:'dpa-head'}),
          button(t('Open library implementation','Открыть реализацию в библиотеке'),
            ()=>visit(detail.implementation),tag('visit-implementation',{className:'dpa-link'})),
          h('code',{title:detail.implementation.module_sha256},
            detail.implementation.module_name+' · '+detail.implementation.name+
            ' · RVA '+detail.implementation.rva+' · '+detail.implementation.module_sha256.slice(0,12)),
          small(t('One declared supplier. This body belongs to a different module.',
            'Установлен один поставщик. Тело функции находится в другом модуле.'))),
        placeholder?h('p',tag('external-placeholder',{className:'dpa-warn','data-reason':'external-placeholder'}),
          t('Ghidra recorded a reference to an external function in its uninitialized EXTERNAL block. This entry has no implementation. Check the target under Links.',
            'Это служебная запись Ghidra в неинициализированном блоке EXTERNAL. Здесь нет реализации внешней функции. Сверьте цель в разделе «Связи».')):
        body&&row.thunk&&!index.listing.length&&hint(t('No local instructions for this thunk. Pseudocode may be a placeholder. Check the target in Links.',
          'У этого переходника нет локальных инструкций. Псевдокод может быть заглушкой. Сверьте цель в разделе «Связи».')),
        [...new Set([row.reason,body?.reason,...body?.quality_flags||[]].filter(reason=>reason&&reason!=='external-placeholder'))]
          .map(reason=>h('small',{className:'dpa-warn',key:reason,'data-reason':reason},name(reason)))),
      h('div',{className:'dpa-function-grid'},
        body?h(Code,{index,links,jump,point,body,placeholder,changed:!!view.codeMark&&!point}):
          h('div',{className:'dpa-empty'},
            h('h3',null,row.status==='pending'?t('Body in queue','Тело в очереди'):t('No body available','Тело недоступно')),
            small(row.status==='pending'?t('Opening a function gives it priority when analysis runs. You can inspect the available links now.',
              'При открытии функция получает приоритет в очереди. Найденные связи уже можно изучать.'):
              t('The index retains the available links and metadata.','Доступные связи и данные о функции сохраняются в индексе.')),
            button(t('Check again','Проверить снова'),refresh,tag('refresh-function'))),
        h('aside',{className:'dpa-inspector','aria-label':t('Function details','Сведения о функции')},
          h('div',{className:'dpa-tabs',role:'group','aria-label':t('Evidence','Свидетельства')},
            ...panels.map(([key,title])=>button(title,()=>go({inspector:key},'replace'),
              tag('inspect-'+key,{key,'aria-pressed':tab===key})))),
          h('div',{className:'dpa-inspect-scroll',tabIndex:0,key:tab},
            tab==='links'&&h(Edges,{path,detail,visit,jump,refine,view,go,graphRevision}),
            tab==='uses'&&h(Fragment,null,
              declarations&&button(t('Module declarations','Объявления модуля'),
                ()=>declarations({id:row.module,name:row.module_name},row.name),tag('inspect-declarations',{className:'dpa-link'})),
              body&&h(SelectionFacts,{body,index,links,jump}),
              h(Uses,{body,jump,ops,refine,toggle,path,row,ask,detail,visit,index})),
            tab==='blocks'&&h(Blocks,{body,index,links,jump}),
            tab==='notes'&&h(Notes,{path,row,note,refresh,reviewNote})))))
  }

  return {Code,FunctionView,ValuePreview,Edge,Reference,FailedNotes,factLabel:name,useNoteChanges}
}
