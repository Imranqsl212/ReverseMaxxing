// SPDX-License-Identifier: MIT
// These paths describe bounded, static links in one image. No project note,
// navigation record or report contains the query or the decoded result.
import {canonicalRva,focusIndex,loaderImport,previewDetails,siteAddress} from './deep-model.js'

const id=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)
const address=x=>!!x&&canonicalRva(x)===x&&!x.startsWith('-')
const count=n=>Number.isSafeInteger(n)&&n>=0
const text=x=>typeof x==='string'&&x.length<=4096&&!/[\x00-\x1f\x7f-\x9f\ud800-\udfff\u202a-\u202e\u2066-\u2069]/u.test(x)
const requireValue=(ok,code='receipt')=>{if(!ok)throw Object.assign(Error(code),{deepProblem:code})}
const limits={
  'static-only':['Execution is unconfirmed.','Выполнение кода не подтверждено.'],
  'single-image':['The search stops at the image boundary.','Поиск ограничен одним образом.'],
  indirect:['Indirect destination unknown.','Цель косвенного перехода неизвестна.'],
  incomplete:['Part of the range or index is missing.','Диапазон или индекс неполон.'],
  pending:['Some ranges are still awaiting indexing.','Часть диапазонов ещё не проиндексирована.'],
  unsupported:['Some entries do not support this search.','Часть записей не поддерживает такой поиск.'],
  'provider-unresolved':['The import has no confirmed provider.','Поставщик импорта не установлен.'],
  budget:['The search reached its limit.','Достигнут предел поиска.'],
  'replay-mismatch':['The recorded instruction did not match on recheck.','При повторной проверке инструкция не совпала.'],
  'no-match':['No matching path was confirmed in the checked ranges.',
    'В проверенных диапазонах подходящий путь не подтверждён.']
}

export function frameQuery(value){
  if(typeof value!=='string'||Array.from(value).length>128||/[\p{C}\p{Z}]/u.test(value.replaceAll(' ','')))return null
  const q=value.trim()
  if(Array.from(q).length<2||/^-?0x/i.test(q)&&!canonicalRva(q))return null
  return q
}

export function frameScope({path,preview,format,architecture}){
  if(format!=='ELF'||architecture!=='x86-64'||!/^\/deep\/[0-9a-f]{32}$/.test(path)||
    !id(preview?.digest)||!id(preview.fingerprint)||preview.status!=='preview'||!preview.unwind||
    !preview.instructions?.length||!address(preview.imagebase)||!address(preview.rva)||
    preview.extent?.rva!==preview.rva||!address(preview.address)||
    BigInt(preview.address)!==BigInt(preview.imagebase)+BigInt(preview.rva))return null
  try{previewDetails(preview.module,preview.candidate,preview,true)}catch{return null}
  return {path,preview,project:path.slice(6)}
}

export function frameRequest(scope,input){
  const q=frameQuery(input)
  requireValue(scope&&q)
  const {module,rva,fingerprint}=scope.preview
  return {method:'POST',cache:'no-store',body:JSON.stringify({module,rva,fingerprint,q})}
}

function imported(step){
  const info=loaderImport(step)
  if(!info||info.symbol!==step.name||info.thunk!==step.thunk||!address(info.thunk)||!address(info.slot))return null
  const bound=info.provider&&info.provider.module!==step.module&&info.candidates.length===1
  const known=bound&&info.indexed&&step.import.target_known===true
  const declared=bound&&!info.indexed&&step.import.target_known===false&&
    step.import.candidates[0].known_function===false
  return {...info,provider:known?info.provider:null,catalog:declared?info.provider:null}
}

// The service only returns x86-64 direct calls with a signed relative operand.
// Keep the full address precision, including images above 2^53.
function instruction(step,root){
  if(!address(step.site)||!address(step.source)||!address(step.address)||!address(step.thunk??step.target)||
      siteAddress(root,step.site)!==step.address||BigInt(step.site)<BigInt(step.source)||
      !text(step.bytes)||!/^e8(?: [a-f0-9]{2}){4}$/i.test(step.bytes)||!text(step.text)||!/^call\s/i.test(step.text))return false
  const displacement=BigInt('0x'+step.bytes.split(' ').slice(1).reverse().join(''))
  return BigInt(step.site)+5n+BigInt.asIntN(32,displacement)===BigInt(step.thunk??step.target)
}

function siteMatch(step,preview){
  if(step.source!==preview.rva||step.module!==preview.module||step.fingerprint!==preview.fingerprint)return false
  const rows=preview.instructions.filter(row=>row.rva===step.site)
  const edges=preview.edges.filter(edge=>edge.source===step.source&&edge.site===step.site)
  if(rows.length!==1||edges.length!==1)return false
  const [row]=rows,[edge]=edges
  if(row.address!==step.address||row.mnemonic.toLowerCase()!=='call'||row.bytes!==step.bytes||
      row.text!==step.text||edge.origin!==step.origin)return false
  if(step.kind==='direct')return !edge.import&&edge.kind==='direct'&&edge.target===step.target&&
    (!step.name||edge.name===step.name||edge.target_origin==='Ghidra')
  const local=loaderImport(edge),info=imported(step)
  return info&&local&&['thunk','slot','symbol','library','version','status'].every(k=>info[k]===local[k])&&
    ['target_mid','target_rva'].every(k=>edge.import[k]===step.import[k])
}

export function frameResult(scope,data,q){
  const root=scope?.preview
  requireValue(root&&data?.project===scope.project&&data.q===q&&frameQuery(q)===q&&
    ['module','rva','fingerprint','digest','origin'].every(k=>root[k]===data[k]),'identity')
  const {counts,steps,gaps,status}=data
  requireValue(data.partial===true&&['found','limited','unavailable','unknown'].includes(status)&&
    ['frames','edges','imports','skipped'].every(k=>count(counts?.[k]))&&counts.frames<=256&&
    counts.edges<=4096&&counts.imports<=counts.edges&&
    Array.isArray(data.limits)&&data.limits.includes('static-only')&&data.limits.includes('single-image')&&
    data.limits.every(code=>Object.hasOwn(limits,code))&&
    Array.isArray(steps)&&steps.length<=6&&steps.length<=counts.frames&&steps.length<=counts.edges&&
    (status==='found')===!!steps.length&&Array.isArray(gaps)&&gaps.length<=5&&gaps.length<=counts.skipped)
  for(const gap of gaps){
    requireValue(gap?.module===root.module&&address(gap.rva)&&text(gap.name)&&data.limits.includes(gap.reason))
  }
  const seen=new Set()
  let next=root.rva,name=root.candidate.name||''
  for(const [i,step] of steps.entries()){
    requireValue(step?.module===root.module&&step.source===next&&!seen.has(next)&&id(step.fingerprint)&&
      step.source_name===name&&text(step.source_name)&&text(step.name)&&text(step.origin)&&step.origin&&instruction(step,root))
    seen.add(next)
    if(step.kind==='import'){
      requireValue(i===steps.length-1&&counts.imports>0&&step.target===null&&imported(step))
    }else requireValue(step.kind==='direct'&&address(step.target)&&step.thunk===null&&step.import===null)
    if(!i)requireValue(siteMatch(step,root))
    next=step.target
    name=step.name
  }
  if(steps.length){
    const exact=canonicalRva(q)
    const fold=s=>s.toUpperCase().toLowerCase()
    requireValue(exact?data.match==='address'&&exact===next:fold(name)===fold(q)?
      data.match==='name':data.match==='contains'&&fold(name).includes(fold(q)))
  }else requireValue(data.match===null)
  return data
}

// Keep results reachable only while their exact in-memory history markers
// survive. Back does not rerun a query or treat old findings as current.
const results=new WeakMap(),sites=new WeakMap()
export function frameLink(scope,data,action){
  frameResult(scope,data,data.q)
  const step=data.steps.at(-1)
  const back={}
  results.set(back,{data,action})
  if(action==='provider'||action==='catalog'){
    const info=step?.kind==='import'&&imported(step)
    requireValue(info&&info[action])
    return action==='provider'?{back,provider:info.provider}:
      {back,catalog:{id:info.catalog.module,name:info.library},rva:info.catalog.rva}
  }
  const from=/^site-[0-5]$/.test(action)&&data.steps[Number(action.at(-1))]
  requireValue(from||action==='target'&&step?.kind==='direct')
  const source={kind:'frame',module:data.module,digest:data.digest,rva:from?from.source:step.target,site:from?from.site:null}
  sites.set(source,{path:scope.path,step:from||null})
  return {back,source}
}

export function frameResume(scope,back){
  const stored=results.get(back)
  if(!stored)return null
  try{
    frameResult(scope,stored.data,stored.data.q)
    return stored
  }catch{return null}
}

export function frameMatches(path,source,preview,site){
  const expected=sites.get(source)
  if(!expected||expected.path!==path||source.site!==site||source.digest!==preview?.digest||
    source.module!==preview.module||source.rva!==preview.rva||!preview.unwind||preview.partial!==true)return false
  if(!expected.step)return true
  try{return preview.status==='preview'&&expected.step.site===site&&!!siteMatch(expected.step,preview)}
  catch{return false}
}

const titles={
  found:['Static path','Статический путь'],unknown:['Path unknown','Путь не установлен'],
  limited:['Search incomplete','Поиск неполный'],unavailable:['Search unavailable','Поиск недоступен']
}
const matches={
  name:['Full name, ignoring case','Полное имя без учёта регистра'],
  contains:['Part of a name','Часть имени'],address:['Exact RVA','Точный RVA']
}
const errors={
  receipt:['Could not verify this path. No links were opened.',
    'Не удалось проверить путь. Ссылки не открывались.'],
  identity:['This range changed. Reopen the preview to check it again.',
    'Диапазон изменился. Откройте просмотр заново.'],
  unavailable:['The local search failed. Check that the index is available.',
    'Локальный поиск не завершился. Проверьте доступность индекса.']
}

export function createFrameRoute(React,{api,t,button,tag,number,status,ImportDetails}){
  const {createElement:h,Fragment,useState,useRef,useLayoutEffect,useEffect,useMemo}=React
  const caveat=key=>t(...limits[key])
  const point=el=>{
    el?.focus({preventScroll:true})
    el?.scrollIntoView({block:'nearest'})
  }
  function RouteStep({step,index,end,show}){
    const info=step.kind==='import'?imported(step):null
    const source=step.source_name||step.source
    const target=step.name||step.target
    const see=t('Show call site','Показать место вызова')
    const inspect=t('Check target range','Сверить целевой диапазон')
    return h('li',tag('frame-step',{'data-site':step.site,'data-source':step.source,
      'data-kind':step.kind,'data-target':step.target,'data-name':step.name}),
      h('div',{className:'dpa-actions'},
        button(source+' · '+step.site,()=>show('site-'+index),tag('frame-site',{className:'dpa-link',
          'data-route-action':'site-'+index,'data-site':step.site,'aria-label':[see,source,step.site].join(' · ')})),
        h('span',{'aria-hidden':true},'→'),h('strong',{dir:'auto'},target),
        info?h(Fragment,null,
          h('small',null,[t('Import','Импорт'),info.library,info.version].filter(Boolean).join(' · ')),
          status(info.status)):
          step.name&&h('code',null,'RVA ',step.target),
        !info&&end&&button(inspect,()=>show('target'),tag('frame-target',{className:'dpa-link',
          'data-route-action':'target','data-rva':step.target,'aria-label':inspect+' · '+target}))),
      h('code',null,'VA ',step.address,'   ',step.bytes,'   ',step.text),
      info&&h('div',{className:'dpa-head'},
        h('details',null,h('summary',null,'PLT RVA ',info.thunk,' · ',t('Slot','Ячейка'),' RVA ',info.slot),
          h(ImportDetails,{info})),
        info.provider?button(t('Open provider','Открыть поставщика')+' · '+info.provider.rva,()=>show('provider'),
          tag('frame-provider',{'data-route-action':'provider','data-module':info.provider.module,
            'data-rva':info.provider.rva})):
          info.status==='linked'&&h(Fragment,null,
            info.catalog&&button(t('Check export in catalog','Сверить экспорт в каталоге')+' · '+info.catalog.rva,
              ()=>show('catalog'),tag('frame-export',{'data-route-action':'catalog',
                'data-module':info.catalog.module,'data-rva':info.catalog.rva})),
            h('small',null,t('The declared export has no verified engine record here.',
              'Для объявленного экспорта здесь нет проверенной записи движка.')))))
  }

  function Result({value,show,restored}){
    const {counts,steps,gaps,status:state,match}=value
    const other=value.limits.filter(k=>!['static-only','single-image'].includes(k))
    return h('div',tag('frame-answer',{className:'dpa-frame-answer','data-status':state,
      'data-match':match,'data-restored':restored,'data-steps':steps.length}),
      h('div',{className:'dpa-head',role:'status'},
        h('strong',null,t(...titles[state]),match&&' · ',match&&h('span',{
          className:match==='contains'?'dpa-warn':''},t(...matches[match]))),
        h('small',null,value.origin,' · ',t('Ranges','Диапазоны'),' ',number(counts.frames),
          ' · ',t('Links','Связи'),' ',number(counts.edges),' · ',t('Imports','Импорты'),' ',number(counts.imports),
          ' · ',t('Gaps','Пропуски'),' ',number(counts.skipped))),
      restored&&h('small',tag('frame-restored',{className:'dpa-warn'}),
        t('Earlier result. Run the search again to include index changes.',
          'Предыдущий результат. Повторите поиск, чтобы учесть изменения индекса.')),
        !!steps.length&&h('ol',null,...steps.map((step,index)=>h(RouteStep,{key:step.source+'|'+step.site,step,index,
        end:index===steps.length-1,show}))),
      h('small',null,caveat('static-only'),' ',caveat('single-image')),
      !!other.length&&h('small',{className:'dpa-warn'},other.map(caveat).join(' ')),
      !!gaps.length&&h('details',{open:!steps.length},
        h('summary',null,t('Examples of gaps','Примеры пропусков'),' · ',number(gaps.length)),
        h('ul',null,...gaps.map((gap,i)=>h('li',tag('frame-gap',{key:i,'data-rva':gap.rva,
          'data-reason':gap.reason}),h('code',null,gap.name&&gap.name+' · ','RVA ',gap.rva),' · ',caveat(gap.reason))))))
  }

  function Search({scope,jump,selected,route}){
    const {path,preview}=scope
    const {back}=route
    const host=useRef(),input=useRef(),toggle=useRef(),pending=useRef(null)
    const [state,set]=useState(()=>{
      const earlier=frameResume(scope,back)
      const prior=results.get(back)?.data
      const stale=prior?.project===scope.project&&prior.module===preview.module&&prior.rva===preview.rva
      return earlier?{...earlier,shown:true,q:earlier.data.q,restored:true}:
        {shown:stale,q:'',error:stale?'identity':null}
    })
    const {shown,q,loading,data,error,restored,stopped}=state
    const valid=!!frameQuery(q)
    const controls=()=>[...host.current?.querySelectorAll('[data-route-action]')||[]]
    useLayoutEffect(()=>abort,[])
    useEffect(()=>{
      if(!shown)return
      const current=typeof document!=='undefined'&&document.activeElement
      if(current&&current.matches('input,textarea,select,[contenteditable=true]'))return
      point(controls().find(el=>el.dataset.routeAction===state.action)||input.current)
    },[shown])
    function abort(){
      pending.current?.abort()
      pending.current=null
    }
    function close(){
      abort()
      results.delete(back)
      set({shown:false,q:''})
      point(toggle.current)
    }
    function edit(value){
      abort()
      results.delete(back)
      set({shown:true,q:value})
    }
    function stop(){
      abort()
      set({shown:true,q,stopped:true})
      point(input.current)
    }
    async function submit(event){
      event.preventDefault()
      if(pending.current||!valid)return
      const controller=new AbortController()
      pending.current=controller
      results.delete(back)
      const term=frameQuery(q)
      set({shown:true,q:term,loading:true})
      try{
        const response=await api(path+'/frame-route',{...frameRequest(scope,term),signal:controller.signal})
        if(pending.current!==controller)return
        const data=frameResult(scope,response,term)
        set({shown:true,q:term,data})
      }catch(problem){
        if(pending.current!==controller)return
        const error=problem?.status===409||problem?.deepProblem==='identity'?'identity':
          problem?.deepProblem==='receipt'?'receipt':'unavailable'
        set({shown:true,q:term,error})
      }finally{
        if(pending.current===controller)pending.current=null
      }
    }
    function show(action){
      if(action==='site-0'){
        jump(data.steps[0].site,true)
        return
      }
      const link=frameLink(scope,data,action)
      route.open(link,selected)
    }
    function keys(e){
      if(e.shiftKey||e.ctrlKey||e.metaKey||e.altKey)return
      if(e.key==='Escape'){
        e.preventDefault()
        e.stopPropagation()
        if(loading)stop()
        else if(e.target===input.current)close()
        else point(input.current)
        return
      }
      const list=controls()
      const index=list.indexOf(e.target)
      const next=e.target===input.current&&e.key==='ArrowDown'&&list.length?0:focusIndex(e.key,index,list.length)
      if(next!=null){e.preventDefault();point(list[next])}
    }
    return h('section',tag('frame-search',{className:'dpa-frame-search',ref:host,onKeyDown:keys,
      'aria-label':t('Path from this range','Путь из этого диапазона')}),
      h('div',{className:'dpa-actions'},
        button(shown?t('Close path search','Закрыть поиск пути'):t('Find a path from this range','Найти путь из диапазона'),
          shown?close:()=>set({shown:true,q:''}),tag('frame-open',{ref:toggle,'aria-expanded':shown})),
        shown&&h('code',null,preview.candidate.name&&preview.candidate.name+' · ','RVA ',preview.rva)),
      shown&&h(Fragment,null,
        h('form',{role:'search',className:'dpa-seek',autoComplete:'off',onSubmit:submit},
          h('label',null,t('Function or import name, or exact RVA','Имя функции, импорта или точный RVA'),
            h('input',tag('frame-query',{ref:input,type:'text',maxLength:256,autoComplete:'off',spellCheck:false,
              autoCapitalize:'off',autoCorrect:'off',value:q,onChange:e=>edit(e.target.value),
              'aria-invalid':!!q&&!valid,'aria-describedby':'dpa-frame-hint'}))),
          h('button',tag('frame-submit',{type:'submit',disabled:!valid||!!loading}),t('Find path','Найти путь')),
          loading&&button(t('Stop','Остановить'),stop,tag('frame-stop'))),
        h('small',{id:'dpa-frame-hint'},q&&!valid?
          t('Enter 2–128 printable characters or a hexadecimal address starting with 0x.',
            'Введите от 2 до 128 печатных символов или шестнадцатеричный адрес с 0x.'):
          t('Up to six direct calls in one image. The index and the search are limited. An import may end the path.',
            'До шести прямых вызовов в одном образе. Индекс и глубина поиска ограничены. Последним шагом может быть импорт.')),
        loading&&h('p',{role:'status'},t('Checking recorded calls…','Сверяем записанные вызовы…')),
        stopped&&h('p',{role:'status'},t('Search stopped.','Поиск остановлен.')),
        error&&h('p',{role:'alert',className:'dpa-warn'},t(...errors[error])),
        data&&h(Result,{value:data,show,restored:!!restored})))
  }

  return function FrameRoute(props){
    const scope=useMemo(()=>props.route&&frameScope(props),
      [props.path,props.preview,props.format,props.architecture,!!props.route])
    return scope?h(Search,{...props,scope,key:[scope.path,props.preview.module,props.preview.rva,
      props.preview.digest,props.preview.fingerprint,!!props.route.back].join(':')}):null
  }
}
