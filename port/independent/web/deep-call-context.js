// SPDX-License-Identifier: MIT
// Check exact import names on one bounded static path. Suggestions are names
// only. An example site in the picker may differ from the site on that path.
import {queryURL} from './deep-model.js'
import {createScaleGroup,pathCalculations} from './deep-calculations.js'
const id=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)
const address=value=>typeof value==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]{0,15})$/.test(value)
const symbol=value=>typeof value==='string'&&/^[a-zA-Z0-9_$][a-zA-Z0-9_.$+@~-]{0,159}$/.test(value)
const list=(values,max)=>Array.isArray(values)&&values.length<=max
const count=value=>Number.isSafeInteger(value)&&value>=0
const requireValue=(ok,code='receipt')=>{if(!ok)throw Object.assign(Error(code),{deepProblem:code})}
const limits=['static-path-only','branch-feasibility-unknown','runtime-provider-unknown','call-returns-unverified']
const states=['linked','possible','ambiguous','unresolved']
const sameExport=(x,y)=>['module','rva','library','version','symbol'].every(key=>x?.[key]===y?.[key])
const distinct=items=>new Set(items).size===items.length
const matches=(x,y)=>Array.isArray(x)&&x.length===y.length&&x.every((k,i)=>y[i]===k)
const within=(owner,site)=>address(owner)&&address(site)&&BigInt(site)>=BigInt(owner)
const names=(scope,anchors)=>list(anchors,6)&&anchors.length>=2&&anchors.every(symbol)&&distinct([scope.symbol,...anchors])

// Compare a recorded ELF x86-64 import with its exact local stub. Keep
// addresses as strings until comparisons, including those above 2^53.
function call(site,bytes,thunk){
  if(!address(site)||!address(thunk)||typeof bytes!=='string'||!/^e8(?: [a-f0-9]{2}){4}$/i.test(bytes))return false
  const delta=BigInt('0x'+bytes.split(' ').slice(1).reverse().join(''))
  return BigInt(site)+5n+BigInt.asIntN(32,delta)===BigInt(thunk)
}

export function contextScope(path,row){
  if(typeof path!=='string'||!/^\/deep\/[a-f0-9]{32}$/.test(path)||!id(row?.module)||!id(row.digest)||
      !within(row.source,row.site)||!symbol(row.info?.symbol)||!call(row.site,row.bytes,row.info.thunk))return null
  const {module,digest,source:owner,site,info,bytes,module_name}=row
  const project=path.slice(6),selection={owner,site,thunk:info.thunk}
  // The return marker identifies one choice, never the previous answer.
  const key=[project,module,digest,owner,site,info.thunk,info.symbol].join(':')
  return {path,project,module,digest,selection,symbol:info.symbol,key,bytes,info,module_name}
}

export function contextRequest(scope,anchors){
  requireValue(scope&&list(anchors,6)&&(!anchors.length||names(scope,anchors)))
  const {module,symbol,selection}=scope
  return {method:'POST',cache:'no-store',body:JSON.stringify({module,symbol,anchors,selection})}
}

export function contextReturn(scope,context){
  return scope&&context?.key===scope.key&&names(scope,context.anchors)?[...context.anchors]:[]
}

export function contextSaved(path,row,record){
  const scope=contextScope(path,row),request=record?.request
  if(!scope||record?.project!==scope.project||record.digest!==scope.digest||
    request?.module!==scope.module||request.symbol!==scope.symbol||!names(scope,request.anchors)||
    !['owner','site','thunk'].every(key=>request.selection?.[key]===scope.selection[key]))return null
  return {key:scope.key,anchors:[...request.anchors]}
}

function checkInventory(inventory,coverage){
  requireValue(inventory?.scope==='input-inventory'&&(
    inventory.status==='supported'&&inventory.reason==='only-static-images'&&inventory.value?.reason==='no-run-record'&&
    count(inventory.files)&&inventory.files>0&&inventory.files<=4096||
    inventory.status==='unknown'&&inventory.reason==='inventory-incomplete'&&inventory.value===null))
  requireValue(coverage&&typeof coverage==='object'&&!Array.isArray(coverage))
  if(!Object.keys(coverage).length)return
  requireValue(['running','indexed','partial','unavailable'].includes(coverage.status)&&
    ['available','partial','unavailable'].includes(coverage.imports)&&
    ['limited','omitted','clipped','skipped'].every(key=>count(coverage[key]))&&
    ['neighbors_clipped','options_clipped'].every(key=>typeof coverage[key]==='boolean'))
}

function checkCall(scope,row,bindings){
  const provider=row?.provider
  requireValue(within(row?.owner,row?.site)&&call(row.site,row.bytes,row.target)&&
    ['possible','linked'].includes(row.binding)&&bindings[row.symbol]===row.binding&&
    provider?.symbol===row.symbol&&id(provider.module)&&provider.module!==scope.module&&address(provider.rva)&&
    [provider.library,provider.version].every(value=>value===''||symbol(value))&&
    (row.binding!=='linked'||provider.library&&provider.version))
  if(row.focus){
    const {info,selection}=scope
    requireValue(row.site===selection.site&&row.owner===selection.owner&&row.bytes===scope.bytes&&
      row.target===selection.thunk&&row.symbol===scope.symbol&&row.binding===info.status&&
      (!info.library||info.library===provider.library)&&(!info.version||info.version===provider.version)&&
      info.candidates?.some(candidate=>sameExport(candidate,provider))&&!info.truncated&&
      (row.binding!=='linked'||info.provider?.module===provider.module&&info.provider.rva===provider.rva),'identity')
  }
}

function checkedPath(scope,data,wanted,owners){
  const {path,witnesses,role,provider,candidates,limits:notes,reason}=data.result
  requireValue(reason==='single-static-context'&&role?.emitter===scope.module&&role.site===scope.selection.site&&
    role.role==='selected'&&role.symbol===scope.symbol&&matches(candidates,[role.site])&&
    notes?.length===limits.length&&limits.every(code=>notes.includes(code))&&
    witnesses.length===wanted.length&&wanted.every(name=>witnesses.some(item=>item?.symbol===name))&&
    distinct(witnesses.map(w=>w.site))&&path.length>=witnesses.length&&data.coverage.status)
  const bySite=new Map()
  for(const witness of witnesses){
    requireValue(witness.focus===(witness.symbol===scope.symbol))
    checkCall(scope,witness,data.bindings)
    if(witness.focus)requireValue(sameExport(witness.provider,provider))
    bySite.set(witness.site,witness)
  }
  // Rebuild only the displayed path. Every witness must be the terminating
  // call of its segment, in path order. At most one local frame can follow
  // the selected import, through a separate direct call.
  const links=[],ranges=[]
  let owner=scope.selection.owner,start=owner,focus=false,crossed=false,seen=0
  for(const [index,step] of path.entries()){
    const tail=index===path.length-1
    requireValue(step?.owner===owner&&owners.has(owner)&&step.start===start&&
      within(owner,start)&&within(start,step.end)&&['call','if','jump'].includes(step.kind)&&
      (tail?step.next===null:address(step.next)))
    ranges.push([BigInt(start),BigInt(step.end)])
    const witness=bySite.get(step.end)
    if(witness){
      requireValue(step.kind==='call'&&witness.owner===owner&&witness===witnesses[seen++])
      if(witness.focus)focus=true
      links.push({index,witness})
    }
    if(tail){requireValue(witness);break}
    const next=path[index+1]?.owner
    if(next!==owner){
      requireValue(!crossed&&focus&&!witness&&step.kind==='call'&&next===step.next&&owners.has(next))
      crossed=true
      links.push({index,transfer:step})
      owner=next
    }else if(step.kind==='call')requireValue(BigInt(step.next)===BigInt(step.end)+5n)
    start=step.next
  }
  ranges.sort(([a],[b])=>a<b?-1:a>b?1:0)
  requireValue(focus&&seen===wanted.length&&ranges.every(([at],i)=>!i||at>ranges[i-1][1]))
  return links
}

export function contextAnswer(scope,anchors,data){
  requireValue(scope&&list(anchors,6)&&(!anchors.length||names(scope,anchors))&&data?.project===scope.project&&
    data.module===scope.module&&data.digest===scope.digest&&data.symbol===scope.symbol&&
    data.selection_only===true&&data.global_unique===null&&matches(data.anchors,anchors)&&
    ['owner','site','thunk'].every(k=>data.selection?.[k]===scope.selection[k]),'identity')
  const {options,result,bindings,verified,coverage,inventory}=data
  requireValue((data.token===undefined||id(data.token))&&data.partial===true&&result?.scope==='static-path'&&result.partial===true&&
    ['unknown','candidate','ambiguous','supported'].includes(result.status)&&
    typeof result.reason==='string'&&/^[a-z][a-z-]{0,79}$/.test(result.reason)&&
    list(result.candidates,1)&&result.candidates.every(site=>site===scope.selection.site)&&
    list(result.witnesses,7)&&list(result.path,512)&&list(verified,48)&&list(options,128)&&
    (result.limits===undefined||list(result.limits,4)&&result.limits.every(k=>limits.includes(k)))&&
    bindings&&typeof bindings==='object'&&!Array.isArray(bindings))
  checkInventory(inventory,coverage)
  const wanted=[scope.symbol,...anchors]
  requireValue(Object.entries(bindings).every(([key,value])=>wanted.includes(key)&&states.includes(value)))
  const owners=new Set()
  for(const source of verified){
    requireValue(address(source?.owner)&&!owners.has(source.owner)&&id(source.fingerprint)&&
      typeof source.origin==='string'&&/^Capstone [A-Za-z0-9._+-]{1,64}$/.test(source.origin))
    owners.add(source.owner)
  }
  const choosing=result.reason==='select-anchors'
  requireValue(choosing?!anchors.length&&coverage.status:!options.length)
  if(!anchors.length)requireValue(result.status==='unknown'&&!verified.length&&
    !Object.keys(bindings).length&&!result.candidates.length)
  requireValue(options.every(o=>symbol(o?.symbol)&&o.symbol!==scope.symbol&&
    within(o.owner,o.site)&&typeof o.exported==='boolean')&&distinct(options.map(o=>o.symbol)))
  if(result.status!=='supported'){
    requireValue(!result.path.length&&!result.witnesses.length&&result.provider===null&&
      result.role===null&&result.reason!=='single-static-context')
    return {data,links:[]}
  }
  requireValue(anchors.length>=2)
  return {data,links:checkedPath(scope,data,wanted,owners)}
}

export function contextChoices(scope,options,anchors,query){
  const lower=query.toLowerCase()
  const items=options.filter(row=>!anchors.includes(row.symbol)&&row.symbol.toLowerCase().includes(lower))
  const problem=anchors.length===6?'maximum':!query?'':!symbol(query)?'format':
    query===scope.symbol||anchors.includes(query)?'duplicate':''
  return {items,problem,manual:!!query&&!problem&&!items.some(row=>row.symbol===query)}
}

const reasons={
  'unsupported-image':['This check needs ELF x86-64.','Для такой проверки нужен ELF x86-64.'],
  'pending-catalog':['The loader catalog is incomplete.','Каталог загрузчика ещё не готов.'],
  'missing-index':['There is no local call index.','Нет локального индекса вызовов.'],
  'input-limit':['Too many references or exports for one check.','Для одной проверки слишком много ссылок или экспортов.'],
  'unsupported-name':['An import or library name is unsupported.','Не удалось обработать имя импорта или библиотеки.'],
  'frame-limit':['The range or image budget was reached.','Достигнут предел по диапазонам или размеру образов.'],
  'site-limit':['Too many candidate sites.','Слишком много возможных мест вызова.'],
  'conflicting-observation':['The recorded sites disagree.','Сведения о месте вызова расходятся.'],
  'conflicting-thunk':['The import stub has conflicting declarations.','Для переходника есть противоречивые объявления.'],
  'missing-reference':['The selected reference is missing.','Выбранная ссылка не найдена.'],
  'missing-frame':['A required range could not be checked.','Не удалось сверить нужный диапазон.'],
  'partial-reference':['An import reference is incomplete.','Сведения о ссылке на импорт неполны.'],
  'unconfirmed-call':['The call instruction did not match.','Инструкция вызова не совпала.'],
  'missing-provider':['No matching export was found.','Подходящий экспорт не найден.'],
  'partial-provider':['A supplier catalog is incomplete.','Каталог одного из поставщиков неполон.'],
  'missing-provider-metadata':['The library name or version is missing.','Не хватает имени библиотеки или версии.'],
  'provider-conflict':['The library or version does not match.','Библиотека или версия не совпадает.'],
  'ambiguous-provider':['More than one export fits.','Подходят несколько экспортов.'],
  'incomplete-coverage':['The index or supplier check is incomplete.','Индекс или проверка поставщиков неполны.'],
  'missing-anchor':['At least one exact name is missing from the checked sites.',
    'Среди проверенных вызовов есть не все указанные имена.'],
  'state-limit':['The search budget was reached.','Достигнут предел поиска.'],
  'non-simple-or-long-path':['A repeated site or length limit prevented verification.',
    'Проверке помешал повтор участка или предел длины пути.'],
  'multiple-static-paths':['Several paths fit the selection.','Выбору соответствуют несколько путей.'],
  'no-static-path':['No single path through all these calls was confirmed.',
    'Единый путь через все эти вызовы не подтверждён.']
}
const errors={
  identity:['This call or its project changed. Refresh the call list.',
    'Вызов или проект изменился. Обновите список вызовов.'],
  receipt:['The evidence could not be verified. Links are hidden.',
    'Свидетельства не удалось сверить. Ссылки скрыты.'],
  unavailable:['The local service could not finish this check.',
    'Локальная служба не смогла завершить проверку.']
}
const problems={
  maximum:['Six names selected. Remove one to add another.',
    'Выбрано шесть имён. Удалите одно, чтобы добавить другое.'],
  format:['Use an exact symbol of 1–160 characters. Check spaces and punctuation.',
    'Введите точное имя длиной до 160 символов. Проверьте пробелы и знаки.'],
  duplicate:['This name is already included.','Это имя уже есть в проверке.']
}
const segmentLabels={
  if:['Branch','Условие'],jump:['Jump','Переход'],call:['Call','Вызов']
}
const countLabels={
  limited:['Partial ranges','Неполные диапазоны'],skipped:['Skipped ranges','Пропущенные диапазоны'],
  omitted:['Omitted declarations','Пропущенные объявления'],clipped:['Omitted sites','Неучтённые места вызова']
}

export function createCallContext(React,{api,t,button,tag,number,status}){
  const {createElement:h,Fragment,useState,useRef,useLayoutEffect}=React
  const ScaleGroup=createScaleGroup(React,{t,button,tag,number,status})
  const marker=(name,props)=>tag('context-'+name,props)
  const show=element=>{
    element?.focus({preventScroll:true})
    element?.scrollIntoView?.({block:'nearest'})
  }
  function Coverage({data}){
    const {coverage:c,inventory}=data
    const notes=[]
    if(c.status&&c.status!=='indexed')notes.push(t('The range index is incomplete.','Индекс диапазонов неполон.'))
    if(c.imports&&c.imports!=='available')notes.push(t('Some imports are unavailable.','Часть импортов недоступна.'))
    for(const [key,titles] of Object.entries(countLabels)){
      if(c[key])notes.push(t(...titles)+' · '+number(c[key]))
    }
    if(c.neighbors_clipped)notes.push(t('Only the first 24 adjacent calls were checked.',
      'Учтены только первые 24 соседних вызова.'))
    if(c.options_clipped)notes.push(t('Suggestions limited to 128 names.','В подсказках не более 128 имён.'))
    if(inventory.status==='unknown')notes.push(t('Input inventory incomplete.','Опись входных файлов неполна.'))
    return notes.length?h('small',marker('gaps',{className:'dpa-warn'}),notes.join('  ·  ')):null
  }

  function Steps({path,visit}){
    const [page,set]=useState(null)
    const size=24
    return h('details',marker('steps',{onToggle:e=>set(e.currentTarget.open?0:null)}),
      h('summary',null,t('All path segments','Все участки пути'),' · ',number(path.length)),
      page!=null&&h(Fragment,null,
        path.length>size&&h('div',{className:'dpa-actions'},
          button(t('Previous','Назад'),()=>set(page-size),marker('previous',{disabled:page===0})),
          h('small',{role:'status'},number(page+1),'–',number(Math.min(page+size,path.length)),' / ',number(path.length)),
          button(t('Next','Далее'),()=>set(page+size),marker('next',{disabled:page+size>=path.length}))),
        h('ol',{start:page+1},...path.slice(page,page+size).map(({owner,start,end,kind,next})=>
          h('li',{key:start},h('code',null,owner,' · ',start,'–'),
            button(end,()=>visit(owner,end),marker('segment',{className:'dpa-link','data-site':end,'data-rva':owner,
              'aria-label':t('Open instruction','Открыть инструкцию')+' · '+owner+' · '+end})),
            t(...segmentLabels[kind]),next&&h('code',null,' → ',next))))))
  }

  function PathLink({link,visit,openExport}){
    if(link.transfer){
      const {owner,end,next}=link.transfer
      return h('li',marker('transfer',{'data-rva':owner,'data-site':end,'data-target':next}),
        h('div',{className:'dpa-actions'},
          h('strong',null,t('Direct call into another range','Прямой вызов другого диапазона')),
          button(owner+' · '+end,()=>visit(owner,end),marker('from',{className:'dpa-link',
            'aria-label':t('Show the direct call','Показать прямой вызов')+' · '+end})),
          '→',button(next,()=>visit(next,next),marker('to',{className:'dpa-link',
            'aria-label':t('Open the called range','Открыть вызванный диапазон')+' · '+next}))))
    }
    const {symbol,focus,owner,site,target,bytes,binding,provider:p}=link.witness
    const destination=binding==='linked'?t('Matching export','Совпадение по объявлению'):
      t('Possible export','Возможный экспорт')
    const title=[destination,p.library||p.module.slice(0,12),p.version,'RVA '+p.rva].filter(Boolean).join(' · ')
    return h('li',marker('witness',{'data-focus':focus,'data-rva':owner,'data-site':site,'data-thunk':target,
      'data-step':link.index+1,'data-symbol':symbol,'data-binding':binding}),
      h('div',{className:'dpa-actions'},
        button(symbol+' · '+site,()=>visit(owner,site),marker('site',{className:'dpa-link','data-site':site,
          'data-rva':owner,'aria-label':[t('Show call','Показать вызов'),symbol,owner,site].join(' · ')})),
        focus&&h('strong',null,t('Selected call','Выбранный вызов')),
        h('small',null,t('Range','Диапазон'),' ',owner,' · PLT ',target),
        h('code',null,bytes)),
      button(title,()=>openExport(p),marker('export',{className:'dpa-link','data-module':p.module,
        'data-rva':p.rva,'data-binding':binding,'aria-label':symbol+' · '+title})))
  }

  function ScaleCheck({value,inspect,cancel,visit}){
    const state=value?.state,reading=state==='loading'
    const note=state==='found'?t(
      'Conversion to float32 and multiplication can both round. The final conversion truncates toward zero within int32. Runtime inputs and rounding mode are unknown.',
      'Преобразование в float32 и умножение могут округлить результат каждый раз. В пределах int32 дробная часть отбрасывается к нулю. Вход и режим округления при выполнении неизвестны.'):
      state==='loading'?t('Rechecking instructions…','Повторная сверка инструкций…'):
      state==='stopped'?t('Calculation check stopped.','Сверка расчётов остановлена.'):
      state==='error'?t('The listing could not be verified against this path. Check the path again.',
        'Не удалось сверить листинг с этим путём. Повторите проверку пути.'):
      state==='empty'?t('No matching scale and truncation sequence was verified at these calls. Other calculations may exist.',
        'У выбранных вызовов не подтверждена цепочка умножения с усечением. Другие расчёты возможны.'):
      t('Check for a stack value multiplied by a float32 constant before a selected call.',
        'Проверьте, умножается ли значение из стека на константу float32 перед выбранным вызовом.')
    return h('div',{className:'dpa-calculations'},
      h('div',{className:'dpa-actions'},
        button(reading?t('Cancel check','Отменить проверку'):t('Check argument calculations','Проверить расчёт аргументов'),
          reading?cancel:inspect,marker(reading?'scale-cancel':'check-scale',{className:'dpa-link'}))),
      h('small',marker('scale-state',{role:'status','data-status':state||'idle','aria-live':'polite'}),note),
      ...(value?.groups||[]).map(group=>h(ScaleGroup,{key:group.owner+':'+group.key,group,
        jump:site=>visit(group.owner,site)})),
      state==='found'&&h('small',null,t('This local check is separate from the saved path. Repeat it after reopening.',
        'Расчёт не входит в сохранённый путь. После открытия выполните проверку снова.')))
  }

  function Result({answer,visit,openExport,scale,inspect,cancel}){
    const {data,links}=answer
    const {result,inventory,verified}=data
    const supported=result.status==='supported'
    const label=supported?t('One static path through the selected calls','Один статический путь через выбранные вызовы'):
      result.status==='ambiguous'?t('More than one match','Несколько совпадений'):
        t('Path unknown','Путь не установлен')
    return h('div',marker('answer',{className:'dpa-context-result','data-status':result.status,
      'data-reason':result.reason,'data-partial':true,'data-scope':result.scope}),
      h('div',{className:'dpa-head',role:'status'},
        h('strong',null,label),
        h('small',null,t('Partial · selected site only','Частично · только выбранное место'))),
      !supported&&h('p',{className:'dpa-warn'},Object.hasOwn(reasons,result.reason)?
        t(...reasons[result.reason]):t('Insufficient evidence.','Недостаточно сведений.'),
        ' ',h('code',null,result.reason)),
      supported&&h('ol',null,...links.map(link=>h(PathLink,{key:link.index,link,visit,openExport}))),
      supported&&h('small',marker('argument-limit',{className:'dpa-warn'}),
        t('The path shows call order. It does not establish which argument values pass between calls.',
          'Путь показывает порядок вызовов. Какие значения аргументов передаются между вызовами, пока неизвестно.')),
      h('small',{className:'dpa-warn'},t('Branch feasibility, returns from calls and the library loaded at runtime are unknown.',
        'Неизвестно, выполнимы ли условия ветвей, вернут ли вызовы управление и какая библиотека загрузится.')),
      supported&&h(ScaleCheck,{value:scale,inspect,cancel,visit}),
      h(Coverage,{data}),
      supported&&h(Steps,{path:result.path,visit}),
      h('details',null,h('summary',null,t('Sources and limits','Источники и ограничения')),
        h('p',null,t('This checks one site, with at most one direct call into a second range. Other sites with the same name were not compared.',
          'Проверено одно место и не более одного прямого вызова другого диапазона. Другие места с тем же именем не сравнивались.')),
        inventory.status==='supported'&&h('p',null,t('Imported images without a run record','Образы в описи без записи о запуске'),' · ',number(inventory.files)),
        h('code',null,'SHA-256 ',data.digest),
        ...verified.map(frame=>h('p',{key:frame.owner},frame.origin,' · RVA ',frame.owner,' · ',
          t('Fingerprint','Отпечаток'),' ',h('code',null,frame.fingerprint)))))
  }

  function Check({scope,active,activate,context,capture,catalog,renderSave,prepared,guide,generation}){
    const {path,module,module_name}=scope
    const host=useRef(),toggle=useRef(),input=useRef(),pending=useRef(null)
    const panelId='dpa-context-'+module+'-'+scope.selection.site
    const listId=panelId+'-options'
    const empty={expanded:false,anchors:[],draft:'',index:-1,exported:false,generation}
    const [snapshot,set]=useState(()=>{
      const earlier=active?contextReturn(scope,context):[]
      if(earlier.length)return {...empty,expanded:true,anchors:earlier,restored:true}
      if(!active||!prepared)return empty
      // The action picker may have requested suggestions already. Check their
      // scope again here and start with no names selected and no path claim.
      try{
        const first=contextAnswer(scope,[],prepared)
        return first.data.result.reason==='select-anchors'?{...empty,expanded:true,options:first.data}:
          {...empty,expanded:true,answer:first}
      }catch{return {...empty,expanded:true,error:'identity'}}
    })
    // Retire the path and its links in the same render as the revision change.
    // An open editor may keep its draft and suggestions. Only a new explicit
    // check can promote the selected names to evidence again.
    const expired=snapshot.generation!==generation&&!!(snapshot.answer||snapshot.loading)
    const state=expired?{...empty,expanded:true,anchors:snapshot.anchors,
      restored:names(scope,snapshot.anchors),stopped:true,changed:true}:snapshot
    const {anchors,draft,index,exported,answer,error,stopped,restored,options,loading}=state
    const expanded=active&&state.expanded
    const editing=!!(options&&!loading&&!answer&&!error&&!stopped)
    const source=options?.options||[]
    const tips=guide?.(source)
    const choices=tips?[...source].sort((a,b)=>tips.get(a.symbol).rank-tips.get(b.symbol).rank):source
    const {items,problem,manual}=contextChoices(scope,exported?choices.filter(o=>o.exported):choices,anchors,draft)
    const current=items[index]
    const addable=anchors.length<6&&(!!current||!!draft&&!problem)
    const valid=names(scope,anchors)
    function abort(){
      pending.current?.abort()
      pending.current=null
    }
    useLayoutEffect(()=>abort,[generation])
    useLayoutEffect(()=>{if(expired)set(state)},[generation])
    useLayoutEffect(()=>{
      if(!active&&state.expanded){abort();set(empty)}
    },[active])
    useLayoutEffect(()=>{
      if(!expanded||restored&&!loading&&!error&&!stopped)return
      const focused=typeof document!=='undefined'&&document.activeElement
      if(focused&&focused!==document.body&&!host.current?.contains(focused))return
      show(editing?input.current:host.current?.querySelector('[data-context-focus]'))
    },[expanded,editing,loading,answer,error,stopped])
    useLayoutEffect(()=>{
      if(editing&&current)host.current?.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'})
    },[index,editing])
    function close(){
      abort()
      set(empty)
      show(toggle.current)
    }
    function stop(){
      abort()
      set({...state,loading:null,stopped:true})
    }
    function edit(patch={}){
      abort()
      set({...state,answer:null,scale:null,error:null,stopped:false,restored:false,index:-1,...patch})
    }
    function cancelScale(){
      abort()
      set({...state,scale:{state:'stopped'}})
    }
    async function inspect(){
      if(pending.current||answer?.data.result.status!=='supported')return
      const controller=new AbortController()
      pending.current=controller
      set({...state,scale:{state:'loading'}})
      try{
        const {data}=answer
        const owners=new Set(data.result.witnesses.map(w=>w.owner))
        requireValue(owners.size>0&&owners.size<=2)
        const groups=[]
        for(const owner of owners){
          const preview=await api(queryURL(path+'/preview',{module,rva:owner,unwind:true}),{signal:controller.signal})
          if(pending.current!==controller)return
          groups.push(...pathCalculations(data,owner,preview))
        }
        const order=data.result.witnesses.map(w=>w.site)
        groups.sort((a,b)=>order.indexOf(a.via.site)-order.indexOf(b.via.site))
        set({...state,scale:{state:groups.length?'found':'empty',groups}})
      }catch{
        if(pending.current===controller)set({...state,scale:{state:'error'}})
      }finally{
        if(pending.current===controller)pending.current=null
      }
    }
    function choose(name){
      if(!symbol(name)||anchors.length>=6||name===scope.symbol||anchors.includes(name))return
      edit({anchors:[...anchors,name],draft:''})
      show(input.current)
    }
    async function run(check){
      if(pending.current||check&&!valid)return
      const controller=new AbortController()
      pending.current=controller
      const base={...empty,expanded:true,anchors,checking:check}
      const request=async names=>{
        const data=await api(path+'/call-context',{...contextRequest(scope,names),signal:controller.signal})
        return pending.current===controller?contextAnswer(scope,names,data):null
      }
      let suggestions=check?options:null
      try{
        if(!suggestions){
          set({...base,loading:'options'})
          const first=await request([])
          if(!first||pending.current!==controller)return
          if(first.data.result.reason!=='select-anchors'){
            set({...base,answer:first})
            return
          }
          suggestions=first.data
        }
        if(check){
          set({...base,options:suggestions,loading:'selected'})
          const reply=await request(anchors)
          if(reply&&pending.current===controller)set({...base,options:suggestions,answer:reply})
        }else set({...base,options:suggestions})
      }catch(reason){
        if(pending.current!==controller)return
        const code=reason?.status===409||reason?.deepProblem==='identity'?'identity':
          reason?.deepProblem==='receipt'?'receipt':'unavailable'
        set({...base,error:code,options:code==='identity'?null:suggestions})
      }finally{
        if(pending.current===controller)pending.current=null
      }
    }
    function back(){
      const point=capture(),question=point.question
      return {...point,question:{...question,lookup:{...question.lookup,context:{key:scope.key,anchors:[...anchors]}}}}
    }
    const visit=(owner,site)=>catalog({id:module,name:module_name},owner,site,back())
    const openExport=p=>catalog({id:p.module,name:p.library||p.module.slice(0,12)},p.rva,null,back())
    function keys(e){
      if(e.isComposing||e.nativeEvent?.isComposing||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey)return
      e.stopPropagation()
      if(e.key==='Escape'){
        e.preventDefault()
        if(loading)stop()
        else if(state.scale?.state==='loading')cancelScale()
        else if(editing&&draft){edit({draft:''});show(input.current)}
        else close()
        return
      }
      if(e.target!==input.current||!editing||!items.length)return
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        e.preventDefault()
        const n=e.key==='ArrowDown'?Math.min(index+1,items.length-1):index<0?items.length-1:Math.max(index-1,0)
        set({...state,index:n})
      }
    }
    const title=t('Check path','Сверить путь')
    const add=t('Add name','Добавить имя')
    const pick=t('Check these calls','Проверить вызовы')
    const retry=t('Retry','Повторить')
    const selected=!!anchors.length&&h('div',{className:'dpa-actions'},
      ...anchors.map(name=>editing?button(name+' ×',()=>{
        edit({anchors:anchors.filter(item=>item!==name)})
        show(input.current)
      },marker('remove',{key:name,'data-symbol':name,'aria-label':t('Remove','Удалить')+' '+name})):
        h('code',{key:name},name)))
    function open(){
      if(expanded)return close()
      if(!active){
        if(activate)activate()
        else toggle.current?.focus()
      }
      return run(false)
    }
    return h('div',{ref:host,className:'dpa-context','data-open':expanded},
      button(expanded?t('Close path check','Закрыть проверку'):title,open,
        marker('open',{ref:toggle,className:'dpa-link',tabIndex:active?0:-1,
          'aria-expanded':expanded,'aria-controls':expanded?panelId:undefined,
          'aria-label':[expanded?t('Close path check','Закрыть проверку'):title,scope.symbol,scope.selection.site].join(' · ')})),
      expanded&&h('section',marker('panel',{className:'dpa-context-panel',id:panelId,onKeyDown:keys,
        'aria-label':title+' · '+scope.symbol,'data-site':scope.selection.site}),
        loading&&h('div',{className:'dpa-head'},
          h('span',{role:'status'},loading==='options'?t('Reading nearby names…','Ищем соседние имена…'):
            t('Checking one path…','Сверяем путь…')),
          button(t('Cancel','Отменить'),stop,marker('cancel',{'data-context-focus':true}))),
        !loading&&!answer&&selected,
        (error||stopped||restored)&&h('div',{className:'dpa-head'},
          error?h('span',marker('error',{role:'alert',className:'dpa-warn','data-cause':error}),t(...errors[error])):
            h('span',{role:'status'},state.changed?t('The index changed. Check again for current evidence.',
              'Индекс изменился. Повторите проверку для актуальных данных.'):
              restored?t('Names restored. Check again for current evidence.',
              'Имена восстановлены. Повторите проверку для актуальных данных.'):
              t('Check cancelled.','Проверка отменена.')),
          h('div',{className:'dpa-actions'},
            valid&&button(t('Edit names','Изменить имена'),()=>options?edit():run(false),marker('edit')),
            button(restored?pick:retry,()=>run(!!(restored||state.checking)),
              marker('retry',{'data-context-focus':true})))),
        editing&&h(Fragment,null,
          h('div',{className:'dpa-head'},
            h('span',null,t('Choose 2–6 other exact names on the same path.',
              'Выберите ещё 2–6 точных имён на одном пути.')),
            h('strong',{role:'status'},t('Selected','Выбрано'),' · ',anchors.length,' / 6')),
          h('form',marker('entry',{className:'dpa-context-filter',onSubmit:e=>{
            e.preventDefault()
            if(addable)choose(current?.symbol||draft)
          }}),
            h('label',null,t('Filter or enter an exact name','Фильтр или точное имя'),
              h('input',marker('filter',{ref:input,role:'combobox',autoComplete:'off',autoCapitalize:'none',
                spellCheck:false,type:'text',maxLength:512,value:draft,onChange:e=>edit({draft:e.target.value}),
                'aria-expanded':!!items.length,'aria-autocomplete':'list','aria-controls':listId,
                'aria-describedby':listId+'-help','aria-activedescendant':current?listId+'-'+index:undefined}))),
            h('button',marker('add',{type:'submit',disabled:!addable}),add)),
          h('div',{className:'dpa-head'},
            h('label',{className:'dpa-check'},h('input',marker('exported',{type:'checkbox',checked:exported,
              onChange:e=>edit({exported:e.target.checked})})),t('Only names also found in exports','Только имена из экспортов')),
            h('small',{role:'status'},t('Suggestions','Подсказки'),' · ',number(items.length),' / ',number(choices.length))),
          h('small',{id:listId+'-help',className:problem&&!current?'dpa-warn':undefined},
            problem&&!current?t(...problems[problem]):manual&&!current?
              t('Enter adds exactly what you typed, including case. Use ↑ ↓ for a suggestion.',
                'Enter добавит имя с учётом регистра. Для выбора подсказки используйте ↑ ↓.'):
              t('↑ ↓ choose a suggestion · Enter adds it · Escape clears or closes',
                '↑ ↓ выбор подсказки · Enter добавить · Escape очистить или закрыть')),
          h('ul',marker('options',{role:'listbox',id:listId,hidden:!items.length,
            'aria-label':t('Names near this call','Имена рядом с вызовом')}),
            ...items.map((item,i)=>h('li',marker('option',{key:item.symbol,id:listId+'-'+i,role:'option',
              'aria-selected':i===index,'aria-disabled':anchors.length===6,'data-symbol':item.symbol,
              onMouseDown:e=>e.preventDefault(),onClick:()=>choose(item.symbol)}),
              tips?.get(item.symbol)?.label?h('span',{className:'dpa-action-name'},
                h('code',null,item.symbol),h('small',null,tips.get(item.symbol).label)):h('code',null,item.symbol),
              h('small',null,item.exported?t('Name in exports','Имя в экспортах'):t('Import','Импорт'))))),
          h('small',null,t('Suggestions do not establish a path. You can also enter a name missing from this list.',
            'Подсказки не подтверждают общий путь. Можно ввести имя, которого нет в списке.')),
          h(Coverage,{data:options}),
          h('div',{className:'dpa-head'},
            button(t('Refresh suggestions','Обновить подсказки'),()=>run(false),marker('refresh',{className:'dpa-link'})),
            button(pick,()=>run(true),marker('check',{className:'primary',disabled:!valid})))),
        answer&&h(Fragment,null,
          h('div',{className:'dpa-head'},
            options&&button(t('Edit names','Изменить имена'),()=>edit(),marker('edit')),
            button(t('Check again','Сверить снова'),()=>run(!!state.checking),
              marker('again',{'data-context-focus':true,disabled:state.scale?.state==='loading'}))),
          answer.data.result.status!=='supported'&&selected,
          h(Result,{answer,visit,openExport,scale:state.scale,inspect,cancel:cancelScale}),
          state.checking&&valid&&renderSave?.({request:JSON.parse(contextRequest(scope,anchors).body),data:answer.data}))))
  }

  return function CallContext({path,row,...props}){
    const scope=contextScope(path,row)
    // Keep legacy call rows usable even when the old index has no image digest.
    if(!scope)return null
    const {status,candidates,truncated}=scope.info
    return h(Check,{...props,scope,key:JSON.stringify([scope.key,status,candidates,truncated])})
  }
}
