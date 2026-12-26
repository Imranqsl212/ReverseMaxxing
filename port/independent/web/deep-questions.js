// SPDX-License-Identifier: MIT
// A saved question contains the user's selection, never a cached assertion.
// Reopening it asks the local project for evidence at its current revision.
import {targetOf,sameTarget,queryURL,canonicalRva,post,symbolNames,siteAddress,loaderImport,focusIndex} from './deep-model.js'
import {createLabels} from './deep-labels.js'
import {createCallContext} from './deep-call-context.js'
import {createCallChecks} from './deep-call-checks.js'
import {createActionPicker} from './deep-action-picker.js'

const kinds=['path','return','rounding','field']
const titles={
  action:['By action','По действию'],
  path:['Static path','Статический путь'],return:['Result','Результат'],
  rounding:['Rounding','Округление'],field:['Fields','Поля'],api:['API calls','Вызовы API'],
  labels:['Find exact label','Найти точную метку']
}
const prompts={
  path:['Which static links connect two functions?','Какие статические связи соединяют две функции?'],
  return:['What contributes to the return value?','От чего зависит возвращаемое значение?'],
  rounding:['Where does the computation lose precision?','На каком шаге теряется точность?'],
  field:['Where is the field read or written?','Где читают или изменяют поле?']
}
const messages={
  query:['Choose a function or enter an action.','Выберите функцию или введите действие.'],
  length:['Use a single line of up to 500 characters.','Введите до 500 символов в одной строке.'],
  offset:['Enter a signed 32-bit byte offset in decimal or hexadecimal.','Введите 32-битное смещение со знаком в десятичном или шестнадцатеричном виде.'],
  parameter:['Choose an input number from 1 to 256.','Укажите номер параметра от 1 до 256.'],
  identity:['This location is unavailable.','Эта позиция недоступна.']
}
const roles={
  read:['Read','Чтение'],write:['Write','Запись'],use:['Use','Использование'],
  input:['Input','Вход'],parameter:['Parameter','Параметр'],return:['Return','Возврат'],
  transform:['Transform','Преобразование'],conversion:['Conversion','Преобразование'],
  rounding:['Rounding','Округление'],call:['Call','Вызов'],caller:['Caller','Вызывающая функция'],
  callee:['Callee','Вызываемая функция'],field:['Field','Поле'],branch:['Branch','Ветвление'],
  observed:['Recorded','Зафиксировано'],candidate:['Candidate','Кандидат'],
  'toward-zero':['Toward zero','К нулю'],floor:['Round down','Вниз'],
  'toward-negative':['Toward −∞','К −∞'],'toward-positive':['Toward +∞','К +∞'],
  nearest:['Nearest','К ближайшему']
}

const russian={
  no_match:'В доступном индексе пока нет подходящей функции.',
  several:'Найдено несколько подходящих мест. Выберите функцию, которую хотите проверить.',
  pending:'Здесь ещё нет доступного для проверки тела функции.',
  same:'Выбрано одно и то же место. Связь этим не подтверждается.',
  no_path:'Установить статический путь не удалось.',
  chain:'Между выбранными функциями есть цепочка статических связей.',
  cross:'Статические связи ведут в другой модуль.',
  local:'Видна локальная ссылка. Переход в другой модуль пока не установлен.',
  returns:'Эти операнды участвуют в формировании возвращаемого значения.',
  rounds:'В этих операциях возможны округление или потеря части данных.',
  access:'Эти операции обращаются к памяти по адресу, зависящему от параметра.',
  no_return:'Не удалось связать возвращаемое значение с запрошенными операндами.',
  no_rounding:'Не удалось подтвердить операцию округления или сужения из числа поддерживаемых.',
  no_field:'Не удалось подтвердить подходящее чтение или запись.',
  names:'Поиск в этом проекте по имени, сигнатуре, модулю или адресу. По одному совпадению нельзя судить о назначении.',
  path:'Проверены статические ссылки в этой сборке. Фактический путь исполнения и переданные значения неизвестны.',
  return:'Проверены явные операнды возврата одной функции и только записанные зависимости данных.',
  rounding:'Проверены операции одной функции. По одной операции нельзя установить, что два входа дали одинаковый результат.',
  field:'Проверены адреса в одной функции. Совпадения смещения недостаточно, чтобы установить общий исходный тип.',
  search:'Попробуйте другое написание или выберите место в списке функций.',
  short:'Выберите функцию или сократите поисковую фразу до 384 символов.',
  choose:'Одно имя или адрес могут встречаться в нескольких модулях.',
  partial_index:'Анализ или связывание ещё не завершены. Позже могут появиться новые данные.',
  missing_body:'Откройте функцию для внеочередного анализа. Для части функций пригодного представления нет.',
  external:'Косвенные ссылки, недостающие модули или несколько поставщиков могут оставить разрывы.',
  unchosen:'Показан первый доступный статический путь. Возможны другие варианты.',
  bounds:'Достигнут предел поиска. Показана доступная часть.',
  boundaries:'Прослеживание прерывается на вызове или зависит от памяти, косвенных эффектов или объединения ветвей.',
  incomplete:'Сведения движка или данные об операндах неполны.',
  insufficient:'Отсутствующие, оптимизированные или нераспознанные операции могут скрывать связь.',
  literal:'Текст вопроса служит меткой. Область этой проверки задают выбранные позиции.',
  parameter:'Вход используется в записанном операнде.',
  read:'Чтение по адресу, полученному из выбранного параметра.',
  write:'Запись по адресу, полученному из выбранного параметра.',
  operation:'Явный операнд связывает эту операцию с результатом.',
  result:'В этом месте функция возвращает явное значение.',
  round:'Сверьте локальное преобразование, деление или сдвиг с его операндами.',
  call:'У ссылки есть цель в индексе.',
  callee:'В этой позиции найдена цель ссылки.'
}
export const questionText=(key,text)=>Object.hasOwn(russian,key)?russian[key]:text

export function questionDraft(request={}){
  const {query='',kind='path',start=null,goal=null,offset,parameter}=request
  return {query,kind,start,goal,offset:offset==null?'':String(offset),parameter:parameter==null?'':String(parameter+1)}
}

// Keep module IDs and RVAs together. Human-facing parameter numbers start
// at 1. The service uses zero-based indices and signed 32-bit byte offsets.
export function questionInput(draft){
  const {kind}=draft
  const query=typeof draft.query==='string'?draft.query.trim():''
  if(!kinds.includes(kind))return {problem:'identity'}
  if(Array.from(query).length>500||/[\x00-\x1f]/.test(query))return {problem:'length'}
  const request={kind,query}
  if(draft.start){
    if(!targetOf(draft.start))return {problem:'identity'}
    request.start=targetOf(draft.start)
  }
  if(!query&&!request.start)return {problem:'query'}
  if(kind==='path'&&draft.goal){
    if(!targetOf(draft.goal))return {problem:'identity'}
    request.goal=targetOf(draft.goal)
  }
  if(kind==='field'&&draft.offset.trim()){
    const raw=draft.offset.trim()
    if(!/^-?(0x[0-9a-f]{1,8}|[0-9]{1,10})$/i.test(raw))return {problem:'offset'}
    const n=Number(raw.replace(/^-/,''))
    request.offset=raw.startsWith('-')?-n:n
    if(request.offset< -2147483648||request.offset>2147483647)return {problem:'offset'}
  }
  if(kind!=='path'&&draft.parameter.trim()){
    const raw=draft.parameter.trim()
    if(!/^[0-9]{1,3}$/.test(raw)||Number(raw)<1||Number(raw)>256)return {problem:'parameter'}
    request.parameter=Number(raw)-1
  }
  return {request}
}

const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)

export function validAnswer(data){
  if(!['observed','partial','unknown'].includes(data?.status)||
    (data.token!=null&&!digest(data.token))||
    typeof data.claim!=='string'||typeof data.scope!=='string'||
    !['anchors','steps','links','alternatives','limits'].every(key=>Array.isArray(data[key])))return false
  if(!data.anchors.every(targetOf)||!data.alternatives.every(targetOf)||!data.limits.every(s=>typeof s==='string'))return false
  for(const step of data.steps){
    if(!targetOf(step?.ref)||typeof step.role!=='string'||
      (step.address!=null&&(!canonicalRva(step.address)||step.address.startsWith('-'))))return false
    if(step.address&&step.rva&&step.ref.address&&siteAddress(step.ref,step.rva)!==canonicalRva(step.address))return false
  }
  return data.links.every(edge=>targetOf(edge?.source)&&(edge.status!=='linked'||targetOf(edge.target)))
}

// The local service rejects an out-of-date snapshot on save. Older builds
// that did not issue a token still accept the original selection.
export function questionSave(request,answer){
  if(!validAnswer(answer))throw malformed()
  return answer.token?{...request,expected:answer.token}:request
}

export function questionReceipt(session,data,record){
  return digest(record?.id)&&(!session.id||session.id===record.id)&&record.stale===false&&
    record.status===data.status&&record.token===data.token&&digest(data.token)
}

export function questionStored(session,active,data){
  // A local save supersedes the receipt that opened this history entry.
  const record=active.id?active:session
  if(!digest(record.id)||record.stale||session.id&&record.id!==session.id)return false
  return digest(data.token)&&record.token===data.token
}

// A body can finish without changing the project phase or revision. These
// counters flag possible changes, never prove that a specific answer changed.
export function questionProgress(summary){
  return JSON.stringify([summary.known,summary.successful,summary.partial,summary.errors,
    summary.skipped,summary.links,summary.unresolved,summary.linked,summary.grouped])
}

// A write can finish after navigation, including after a second question
// finished saving. Keep pending writes separate from the bounded history.
export function questionWrites(){
  const pending=new Map(),recent=new Map(),listeners=new Set()
  // Match the service's question identity across the editor, saved list and
  // history, including equivalent spellings of a hexadecimal address.
  const point=ref=>ref?[ref.module,canonicalRva(ref.rva)]:null
  const key=(path,q)=>JSON.stringify([path,q?.kind,(q?.query||'').trim(),
    point(q?.start),point(q?.goal),q?.offset,q?.parameter])
  const signal=(path,saved=false)=>{for(const entry of listeners)if(entry.path===path)entry.notify(saved)}
  return {
    watch(path,notify){
      const entry={path,notify}
      listeners.add(entry)
      return ()=>listeners.delete(entry)
    },
    current(path,request){
      const id=key(path,request)
      return pending.get(id)||recent.get(id)||{}
    },
    forget(path,request){
      if(recent.delete(key(path,request)))signal(path)
    },
    begin(path,request){
      const id=key(path,request)
      if(pending.has(id))return null
      const operation={saving:true}
      pending.set(id,operation)
      recent.delete(id)
      signal(path)
      return receipt=>{
        if(pending.get(id)!==operation)return
        pending.delete(id)
        recent.set(id,receipt)
        if(recent.size>50)recent.delete(recent.keys().next().value)
        signal(path,!!receipt.id)
      }
    },
    changed:path=>signal(path,true)
  }
}

const malformed=()=>Object.assign(Error('Invalid local answer'),{deepProblem:'receipt'})
const callLimit=24
export function callLookup(query,scope=null){
  return {query:query.trim(),scope,trail:[],cursor:'',focus:''}
}

export function callURL(path,{query,scope,cursor}){
  if(Array.from(query).length>256||/[\x00-\x1f]/.test(query)||
      (scope&&!targetOf({module:scope.id,rva:'0x0'})))return null
  return queryURL(path+'/api-calls',{q:query,module:scope?.id,cursor,limit:callLimit})
}

// A page stores navigation keys only. Capture the first page's own cursor
// before leaving, since more modules can be committed during an inspection.
export function callPage(lookup,data,action,focus=''){
  const {trail}=lookup
  const cursor=data.start_cursor||lookup.cursor
  if(action==='focus')return {...lookup,cursor,focus,focusFirst:false}
  if(action==='next'&&data.next)return {...lookup,cursor:data.next,focus:'',focusFirst:true,
    trail:[...trail.slice(-99),{cursor,focus:focus||lookup.focus}]}
  if(action==='previous'&&trail.length)return {...lookup,...trail.at(-1),focusFirst:!trail.at(-1).focus,trail:trail.slice(0,-1)}
  return lookup
}

export function callRows(page,scope=null){
  if(!Array.isArray(page?.items)||page.items.length>callLimit||page.partial!==true||
    !['pending','indexed','partial','unavailable'].includes(page.status)||
    ![page.total,page.start,page.processed,page.modules].every(n=>Number.isSafeInteger(n)&&n>=0)||
    page.processed>page.modules||page.total<page.items.length||
    (page.items.length&&(page.start<1||page.start+page.items.length-1>page.total))||
    ![page.next,page.start_cursor].every(value=>value==null||typeof value==='string')||
    !Array.isArray(page.limits)||!page.limits.every(text=>typeof text==='string'))throw malformed()
  const seen=new Set()
  return page.items.map(row=>{
    const info=loaderImport({kind:'import',target:null,import:row?.import})
    const start=siteAddress({rva:row?.site,address:row?.address},row?.source)
    if(!info||!targetOf({module:row?.module,rva:row?.source})||!start||row.address.startsWith('-')||BigInt(start)>BigInt(row.address)||
      ![row.module_name,row.text,row.bytes,row.origin].every(text=>typeof text==='string'))throw malformed()
    if(scope&&scope.id!==row.module)throw Object.assign(Error(),{deepProblem:'identity'})
    const key=row.module+':'+canonicalRva(row.source)+':'+canonicalRva(row.site)
    if(seen.has(key))throw malformed()
    seen.add(key)
    const indexed=row.import.target_known??row.target_known
    if(typeof indexed==='boolean')info.indexed=!!info.provider&&indexed
    return {...row,key,info}
  })
}

const caption=row=>symbolNames(row).display
const key=row=>row.module+':'+row.rva

export function questionTarget(row,anchors=[]){
  if(!targetOf(row))return '—'
  const point=anchors.find(item=>sameTarget(item,row)&&(item.name||item.display_name||item.raw_name))||row
  const name=caption(point)
  return [name!==point.rva&&name,point.module_name||row.module_name||point.module.slice(0,10),
    'RVA '+point.rva].filter(Boolean).join(' · ')
}

export function createQuestions(React,{api,t,button,tag,number,label,status,Failure,busy,useRead,Reference,Edge,unsaved,notify,
    factLabel=label,previewText=text=>text,ImportDetails,renderSave}){
  const {createElement:h,Fragment,useEffect,useLayoutEffect,useRef,useState}=React
  const title=kind=>Object.hasOwn(titles,kind)?t(...titles[kind]):label(kind)
  const role=kind=>Object.hasOwn(roles,kind)?t(...roles[kind]):label(kind)
  const prose=(key,text)=>t(text,questionText(key,text))
  const CallContext=createCallContext(React,{api,t,button,tag,number,status})
  const writes=questionWrites()
  const {Save,Checks,Reopen}=createCallChecks(React,{api,t,button,tag,Failure,busy,unsaved,notify,useRead,CallContext,callRows})
  const Labels=createLabels(React,{api,t,button,tag,number,Modes})
  const ActionPicker=createActionPicker(React,{api,t,button,tag,number,status,Failure,Modes,callRows,CallContext,previewText})
  const scopeFor=view=>view.module?{id:view.module,name:view.moduleName}:
    view.selected?{id:view.selected.module}:view.catalog

  function useAnswer(path,request,revision,progress){
    const [snapshot,set]=useState({})
    const [attempt,refresh]=useState(0)
    const json=request&&JSON.stringify(request)
    const token=json?JSON.stringify([path,json,revision,attempt]):null
    const controller=useRef()
    // Capture progress at dispatch. Don't abort a long search or repeat a
    // cancelled one just because another batch completed while we were reading.
    useEffect(()=>{
      if(!token)return
      const operation=controller.current=new AbortController()
      const {signal}=operation
      async function read(){
        try{
          const data=await api(path+'/question',{method:'POST',body:json,signal})
          if(signal.aborted)return
          if(!validAnswer(data))throw malformed()
          set({token,data,progress})
        }catch(error){
          if(!signal.aborted)set({token,error})
        }
      }
      read()
      return ()=>operation.abort()
    },[token])
    const current=snapshot.token===token?snapshot:{}
    return {...current,behind:!!current.data&&current.progress!==progress,
      loading:!!token&&!current.token,retry:()=>refresh(i=>i+1),
      cancel:()=>{controller.current?.abort();set({token,cancelled:true})}}
  }

  function Saved({path,revision,choose,anchors=[]}){
    const [trail,set]=useState([])
    const {data,error,loading,retry}=useRead(queryURL(path+'/questions',{cursor:trail.at(-1),limit:10}),{revision})
    return h('div',{className:'dpa-saved-questions'},
      loading&&busy(),h(Failure,{error,retry}),
      data&&!data.items.length&&h('p',{className:'dpa-dim'},t('No function questions saved for this build.',
        'Для этой сборки нет сохранённых вопросов о функциях.')),
      ...data?.items.map(item=>{
        const {request}=questionInput(questionDraft(item.request))
        const refs=[...(item.anchors||[]),...anchors]
        const where=[item.request.start,item.request.goal].filter(Boolean)
          .map(ref=>questionTarget(ref,refs)).join(' → ')
        return button(h(Fragment,null,
          h('span',null,title(item.request.kind),' · ',item.request.query||where),
          item.request.query&&where&&h('small',null,where),
          h('small',null,item.stale?t('Evidence changed · check again','Свидетельства изменились · сверить заново'):
            label(item.status),' · ',new Date(item.updated).toLocaleString(t('en-GB','ru-RU')))),
        ()=>choose(request,item.id,item.stale,item.anchors||[],item.token),tag('reopen-question',{key:item.id,className:'dpa-row',
          'data-question':item.id,'data-stale':item.stale,disabled:!request}))
      })||[],
      (trail.length>0||data?.next)&&h('div',{className:'dpa-actions'},
        button(t('Previous','Назад'),()=>set(trail.slice(0,-1)),{disabled:!trail.length}),
        button(t('Next','Далее'),()=>set([...trail,data.next]),{disabled:!data?.next})))
  }

  function Anchor({row,pick,kind,visit}){
    return h('div',{className:'dpa-anchor'},
      h(Reference,{row,visit,action:'question-anchor'}),
      h('div',{className:'dpa-actions'},
        button(t('Use as start','Начать здесь'),()=>pick(row,'start'),tag('question-start',{'data-module':row.module,'data-rva':row.rva})),
        kind==='path'&&button(t('Set destination','Назначить целью'),()=>pick(row,'goal'),tag('question-goal',{'data-module':row.module,'data-rva':row.rva}))))
  }

  function Site({step,visit,pathStep}){
    const row=step.ref
    const heading=pathStep&&step.role==='call'?t('Reference','Ссылка'):
      pathStep&&step.role==='callee'?t('Destination','Цель'):role(step.role)
    const details=[
      Number.isInteger(step.parameter)&&step.parameter>=0&&t('Parameter ','Параметр ')+number(step.parameter+1),
      step.effect&&factLabel(step.effect),
      step.input_bits!=null&&step.output_bits!=null&&number(step.input_bits)+' → '+number(step.output_bits)+t(' bit',' бит'),
      step.width>0&&number(step.width)+t(' bit',' бит'),
      step.offset!=null&&t('Offset ','Смещение ')+number(step.offset)+t(' B',' Б'),
      step.size!=null&&t('Size ','Размер ')+number(step.size)+t(' B',' Б'),
      step.scale!=null&&t('Stride ','Шаг ')+number(step.scale)+t(' B',' Б'),
      step.rounding&&role(step.rounding),step.constant!=null&&t('Constant ','Константа ')+step.constant,
      step.distance!=null&&t('Shift ','Сдвиг ')+number(step.distance)+t(' bit',' бит')
    ].filter(Boolean)
    return h('li',tag('question-step',{'data-role':step.role,'data-status':step.status,'data-address':step.address}),
      h('div',{className:'dpa-evidence-role'},h('strong',null,heading),step.status&&status(step.status)),
      h('div',null,
        h('p',null,step.opcode&&h('code',null,step.opcode),' ',prose(step.reason_key,step.reason)),
        !!details.length&&h('p',null,details.join(' · ')),
        !!step.literals?.length&&h('code',null,step.literals.map(item=>
          '#'+number(item.input+1)+' · '+item.raw+' ('+number(item.bits)+t(' bit',' бит')+')').join('  /  ')),
        h('small',null,[step.operation&&'#'+step.operation,step.rva&&'RVA '+step.rva,
          step.lines?.length&&'L'+step.lines.join(', '),row.group,row.module_name||row.module.slice(0,10)].filter(Boolean).join(' · '))),
      button(h(Fragment,null,h('span',null,caption(row)),h('small',null,step.address||'RVA '+row.rva)),
        ()=>visit(row,null,step.address||null),tag('answer-site',{className:'dpa-ref',
          'data-rva':row.rva,'data-module':row.module,'data-address':step.address})))
  }

  function Answer({path,session,data,pick,visit,save,saving,stored,retry,conflict,review,behind}){
    const {request}=session
    const options=[...data.anchors,...data.alternatives]
    return h('section',tag('answer',{className:'dpa-answer','data-status':data.status,'data-kind':request.kind}),
      h('div',{className:'dpa-head'},
        h('div',{className:'dpa-actions'},status(data.status),h('strong',null,title(request.kind))),
        h('div',{className:'dpa-actions'},
          button(t('Check again','Сверить заново'),retry,tag('repeat-question',{className:'dpa-link',disabled:saving})),
          button(saving?t('Saving…','Сохраняем…'):behind&&stored?t('Saved snapshot','Снимок сохранён'):
            stored?t('Saved locally','Сохранено локально'):
            behind?t('Save if still current','Сохранить, если данные актуальны'):
            review?t('Save reviewed result','Сохранить после проверки'):t('Save question','Сохранить вопрос'),
            save,tag('save-question',{disabled:saving||stored||conflict||behind&&!digest(data.token),
              'data-stored':stored&&!behind})))),
      behind&&h('p',tag('question-progress',{className:'dpa-warn',role:'status'}),t(
        'The index changed. This answer reflects an earlier snapshot. Check again to see whether the evidence changed.',
        'Индекс изменился. Ответ относится к предыдущему снимку. Нажмите «Сверить заново», чтобы проверить, изменились ли свидетельства.')),
      review&&!stored&&h('p',{className:'dpa-warn'},t('This answer is not verified against the saved result. Review the evidence before saving it again.',
        'Совпадение с сохранённым результатом не подтверждено. Сверьте данные перед повторным сохранением.')),
      h('p',{className:'dpa-question-context'},[request.query,request.start&&questionTarget(request.start,options),
        request.goal&&t('Destination · ','Цель · ')+questionTarget(request.goal,options),
        request.offset!=null&&t('Offset · ','Смещение · ')+request.offset,
        request.parameter!=null&&t('Input · ','Параметр · ')+(request.parameter+1)].filter(Boolean).join('  /  ')),
      h('h3',tag('claim',{'data-key':data.claim_key,title:data.claim}),prose(data.claim_key,data.claim)),
      h('p',{className:'dpa-dim',title:data.scope},prose(data.scope_key,data.scope)),
      request.kind==='field'&&data.steps.length>0&&h('p',{className:'dpa-dim'},t(
        'Access sizes come from High P-code. Several machine instructions may contribute to one access. The address links to one of them.',
        'Размер обращения взят из High P-code. Одно обращение может объединять несколько инструкций. Ссылка ведёт к одной из них.')),
      (request.kind==='return'||request.kind==='rounding')&&data.steps.length>0&&h('p',{className:'dpa-dim'},t(
        'Widths refer to High P-code values. Check the linked instructions for register writes and memory accesses.',
        'Ширина относится к значениям High P-code. Сверьте запись в регистр и обращение к памяти по ссылкам на инструкции.')),
      !!data.limits.length&&h('div',{className:'dpa-question-limits'},
        h('strong',null,t('What remains uncertain','Что требует проверки')),
        h('ul',null,...data.limits.map((value,i)=>h('li',{key:i,title:value},prose(data.limit_keys?.[i],value))))),
      !!data.links.length&&h('div',null,
        h('h4',null,t('Links in this build','Связи в этой сборке')),
        ...data.links.map((edge,i)=>h(Edge,{key:i,edge,visit,full:true,compact:true,path}))),
      !!data.steps.length&&h('div',null,
        h('h4',null,t('Evidence by operation','Операции и их источники')),
        h('ol',{className:'dpa-steps'},...data.steps.map((step,i)=>h(Site,{key:i,step,visit,pathStep:request.kind==='path'})))),
      ...[['anchors',t('Matching functions','Подходящие функции')],['alternatives',t('Alternatives','Другие варианты')]]
        .map(([group,text])=>!!data[group].length&&h('div',{key:group,className:'dpa-anchors'},
          h('h4',null,text,' · ',number(data[group].length)),
          ...data[group].map((row,i)=>h(Anchor,{key:key(row)+'-'+i,row,pick,visit,kind:request.kind})))),
      h('small',null,t('Links describe the recorded code. Runtime behavior requires its own check.',
        'Связи описывают записанный код. Поведение при запуске нужно проверить отдельно.')))
  }

  function Modes({kind,select}){
    return h('div',{className:'dpa-tabs',role:'group','aria-label':t('Question type','Тип вопроса')},
      ...['action',...kinds,'api','labels'].map(key=>button(title(key),()=>select(key),
        tag('ask-'+key,{key,'aria-pressed':kind===key}))))
  }

  function Form({draft,setDraft,current,execute,input,saving,browse,labels,anchors,action}){
    const {problem,request}=questionInput(draft)
    const change=patch=>setDraft({...draft,...patch})
    const choice=location=>{
      const row=draft[location]
      if(!row)return null
      const key=location==='start'?t('Start','Начало'):t('Destination','Цель')
      return h('div',{className:'dpa-pinned'},
        h('span',tag('question-'+location+'-label',{'data-module':row.module,'data-rva':row.rva}),
          key,' · ',questionTarget(row,anchors)),
        button(t('Remove','Убрать'),()=>change({[location]:null}),
          tag('remove-'+location,{className:'dpa-link','aria-label':t('Remove ','Убрать · ')+key})))
    }
    return h('form',{className:'dpa-question-form',onSubmit:e=>{
      e.preventDefault()
      if(request&&!saving)execute(request)
    }},
      h(Modes,{kind:draft.kind,select:kind=>kind==='action'?action(draft.query):
        kind==='api'?browse(draft.query):kind==='labels'?labels():change({kind})}),
      h('label',null,t(...prompts[draft.kind]),
        h('input',tag('question-query',{type:'search',ref:input,maxLength:500,spellCheck:false,
          placeholder:draft.start?t('Optional label for this question','Подпись для вопроса, если нужна'):
            t('Function, module, signature or address','Функция, модуль, сигнатура или адрес'),
          value:draft.query,onChange:e=>change({query:e.target.value})}))),
      choice('start'),draft.kind==='path'&&choice('goal'),
      h('div',{className:'dpa-parameters'},
        draft.kind==='field'&&h('label',null,t('Byte offset, optional','Смещение в байтах, если известно'),
          h('input',tag('question-offset',{type:'text',maxLength:12,spellCheck:false,placeholder:'0x…',
            value:draft.offset,onChange:e=>change({offset:e.target.value}),'aria-invalid':problem==='offset'}))),
        draft.kind!=='path'&&h('label',null,t('Parameter number, optional','Номер параметра, если известен'),
          h('input',tag('question-parameter',{type:'number',min:1,max:256,step:1,
            value:draft.parameter,onChange:e=>change({parameter:e.target.value}),'aria-invalid':problem==='parameter'})))),
      h('div',{className:'dpa-head'},
        h('div',{className:'dpa-actions'},
          current&&!sameTarget(current,draft.start)&&button(t('Use selected function','От выбранной функции'),
            ()=>change({start:current}),tag('use-current')),
          problem&&h('small',{className:problem==='query'?'dpa-dim':'dpa-warn',role:'status'},t(...messages[problem]))),
        h('button',tag('ask',{type:'submit',className:'primary',disabled:saving||!request}),t('Check evidence','Проверить по коду'))))
  }

  function CallRow({row,index,active,focus,jump,capture,catalog,visit,path,context,onSave,generation}){
    const {module,module_name,site,source,info}=row
    const {library,symbol,version,provider,indexed}=info
    const caller=()=>catalog({id:module,name:module_name},source,site,capture())
    const supplier=()=>indexed?visit(provider,null,null,capture()):
      catalog({id:provider.module,name:library},provider.rva,null,capture())
    const location=active?0:-1
    return h('li',tag('api-call',{className:'dpa-api-call','data-module':module,'data-rva':source,'data-site':site,
      'data-symbol':symbol,'data-library':library,'data-version':version,'data-status':info.status,
      onFocus:focus,onKeyDown:e=>jump(e,index)}),
      h('div',{className:'dpa-api-line'},
        button(h(Fragment,null,
          h('span',null,h('code',null,symbol),version&&h('small',null,version),library&&h('span',null,library)),
          h('small',null,module_name,' · RVA ',source,' → ',t('Call','Вызов'),' ',site)),
          caller,tag('api-site',{className:'dpa-api-site',tabIndex:location,
            title:t('Show the call instruction','Показать инструкцию вызова')})),
        h('div',{className:'dpa-actions'},status(info.status),
          provider&&button(indexed?t('Open provider','Открыть поставщика'):t('View export','Показать экспорт'),
            supplier,tag('api-provider',{tabIndex:location,'data-module':provider.module,'data-rva':provider.rva,
              'data-indexed':indexed,title:library+' · RVA '+provider.rva})))),
      h(CallContext,{path,row,active,activate:focus,context,capture,catalog,renderSave:onSave,generation}),
      h('details',tag('api-evidence'),
        h('summary',{tabIndex:location},t('Instruction and import','Инструкция и импорт'),' · PLT ',info.thunk),
        h('p',null,row.origin,' · ',t('Address','Адрес'),' ',row.address,' · RVA ',row.site),
        h('code',null,[row.bytes,row.text].filter(Boolean).join('   ')),
        h('p',{title:info.reason||null},info.reason?previewText(info.reason):
          t('Supplier identity needs review.','Поставщика нужно уточнить.')),
        h(ImportDetails,{info})))
  }

  function ApiCalls({lookup,path,view,working,go,catalog,visit,onSave,action,generation}){
    const {scope,query,trail}=lookup
    const [draft,type]=useState(query)
    const [focus,aim]=useState(lookup.focus)
    const list=useRef(),input=useRef(),restore=useRef(lookup.focus)
    const url=callURL(path,lookup)
    const scopeOption=scope||scopeFor(view)
    const {data,error,loading,retry}=useRead(url,{
      poll:page=>working&&!lookup.cursor&&page.status==='pending'&&!page.items?.length?2200:null
    })
    let rows=[],problem=error
    if(data&&!error){
      try{rows=callRows(data,scope)}
      catch(reason){problem=reason}
    }
    const position=rows.findIndex(row=>row.key===focus)
    const current=Math.max(0,position)
    const hasNext=!!data?.next
    const onPage=next=>go({question:{lookup:next}})
    const open=(text,where=scope)=>{
      const next=callLookup(text,where)
      if(callURL(path,next)===url)retry()
      else onPage(next)
    }
    const previous=()=>onPage(callPage(lookup,data,'previous'))
    const next=()=>onPage(callPage(lookup,data,'next',focus))
    function moveTo(i){
      list.current?.querySelectorAll('[data-deep=api-site]')[i]?.focus()
    }
    function jump(e,i){
      if(e.shiftKey||e.metaKey||e.ctrlKey||e.altKey)return
      if(e.key==='ArrowLeft'&&trail.length){e.preventDefault();previous();return}
      if(e.key==='ArrowRight'&&hasNext){e.preventDefault();next();return}
      if(e.key==='ArrowUp'&&i===0){e.preventDefault();input.current?.focus();return}
      const target=focusIndex(e.key,i,rows.length)
      if(target==null)return
      e.preventDefault()
      moveTo(target)
    }
    useLayoutEffect(()=>{
      type(query)
      aim(lookup.focus)
      restore.current=lookup.focus||(lookup.focusFirst?true:null)
    },[url])
    useLayoutEffect(()=>{
      if(!restore.current||!data||problem)return
      const index=restore.current===true&&rows.length?0:rows.findIndex(row=>row.key===restore.current)
      restore.current=null
      if(typeof document!=='undefined'&&document.activeElement?.matches('input,select,textarea,[contenteditable=true]'))return
      if(index>=0)moveTo(index)
      else input.current?.focus()
    },[data,url])
    const invalid=!callURL(path,callLookup(draft,scope))
    const changed=draft.trim()!==query
    const end=data?.start+rows.length-1
    return h(Fragment,null,
      h('form',{className:'dpa-question-form',role:'search',onSubmit:e=>{
        e.preventDefault()
        if(!invalid)open(draft)
      }},
        h(Modes,{kind:'api',select:kind=>{
          if(kind==='action')action(draft)
          else if(kind==='labels')go({question:{labels:true}})
          else if(kind!=='api')go({question:{draft:{kind,query:draft}}})
        }}),
        h('p',{className:'dpa-dim'},t('Search imported calls in ELF x86-64 images while the function analysis runs.',
          'В ELF x86-64 можно искать вызовы импортированных функций ещё до завершения разбора.')),
        h('div',{className:'dpa-api-query'},
          h('label',null,t('Imported symbol, version or declared library','Импортируемый символ, версия или заявленная библиотека'),
            h('input',tag('api-query',{type:'search',maxLength:256,spellCheck:false,ref:input,value:draft,
              placeholder:t('Leave empty for all recorded sites','Оставьте пустым для всех мест вызова'),
              'aria-invalid':invalid,onChange:e=>type(e.target.value),onKeyDown:e=>{
                if(e.key==='ArrowDown'&&!e.shiftKey&&!e.metaKey&&!e.ctrlKey&&!e.altKey&&!changed&&rows.length){
                  e.preventDefault();moveTo(current)
                }
              }}))),
          h('button',tag('api-submit',{type:'submit',className:'primary',disabled:invalid}),t('Find calls','Найти вызовы'))),
        invalid&&h('p',{className:'dpa-warn',role:'status'},t('Use up to 256 characters on one line.',
          'Введите до 256 символов в одной строке.')),
        h('div',{className:'dpa-head'},
          h('div',{className:'dpa-actions'},
            h('small',null,scope?t('Search in','Область поиска'):t('All modules','Все модули'),
              scope&&' · '+(scope.name||scope.id.slice(0,12))),
            scopeOption&&button(scope?t('All modules','Все модули'):
              t('Limit to ','Только ')+(scopeOption.name||scopeOption.id.slice(0,12)),
              ()=>open(draft,scope?null:scopeOption),tag('api-scope',{className:'dpa-link',disabled:invalid}))),
          button(t('Refresh from first page','Обновить с первой страницы'),()=>open(query),
            tag('api-refresh',{className:'dpa-link',disabled:loading||!url})))),
      loading&&busy(),h(Failure,{error:problem,retry}),
      data&&!problem&&h('section',tag('api-results',{className:'dpa-api-results','data-status':data.status,
        'data-partial':data.partial,'data-start':data.start,'data-total':data.total,'data-processed':data.processed}),
        h('div',{className:'dpa-head'},
          h('h3',null,t('Call sites','Места вызова'),' · ',number(data.total),query&&' · '+query),
          h('span',{role:'status'},status(data.status),' · ',t('Modules','Модули'),' ',number(data.processed),' / ',number(data.modules))),
        h('p',{className:'dpa-warn'},t('Partial static listing. The status of each supplier reflects matching declarations. Execution and runtime loading remain unknown.',
          'Частичный статический разбор. Статус поставщика отражает совпадение объявлений. Исполнение кода и загрузка библиотек не подтверждены.')),
        data.reason&&h('p',{title:data.reason},previewText(data.reason)),
        data.limits.some(reason=>reason!==data.reason)&&h('details',null,
          h('summary',null,t('Scope and limitations','Область и ограничения')),
          h('ul',{className:'dpa-dim'},...data.limits.map((reason,i)=>reason!==data.reason&&
            h('li',{key:i,title:reason},previewText(reason))))),
        !rows.length?h('p',{role:'status'},data.status==='pending'?
          t('The local call index is still being built.','Индекс вызовов ещё заполняется.'):
          data.status==='unavailable'?t('No supported call observations are available for this scope.',
            'В этой области нет доступных наблюдений для поддерживаемого формата.'):
            t('No recorded sites match. Unrecognized or indirect calls can remain outside this index.',
              'Среди записанных вызовов совпадений нет. Нераспознанные или косвенные вызовы могут не попасть в индекс.')):
          h(Fragment,null,
            h('div',{className:'dpa-head'},
              h('small',null,t('↑ ↓ choose a site · Enter opens the instruction','↑ ↓ выбрать место · Enter открыть инструкцию'),
                (hasNext||trail.length>0)&&t(' · ← → pages',' · ← → страницы')),
              (hasNext||trail.length>0)&&h('div',{className:'dpa-actions'},
                button(t('Previous','Назад'),previous,tag('api-previous',{disabled:!trail.length})),
                h('span',null,number(data.start),'–',number(end),' / ',number(data.total)),
                button(t('Next','Далее'),next,tag('api-next',{disabled:!hasNext})))),
            h('ol',{ref:list},...rows.map((row,i)=>h(CallRow,{key:row.key,row,index:i,active:i===current,path,onSave,generation,context:lookup.context,
              focus:()=>aim(row.key),jump,catalog,visit,capture:()=>({question:{lookup:callPage(lookup,data,'focus',row.key)}})}))))))
  }

  return function Questions({view,path,go,visit,revision,catalog,working,modules,callRevision=revision,progress}){
    const session=view.question
    const request=session?.request
    const lookup=session?.lookup
    const initial=session?.draft||request
    const signature=JSON.stringify(request)
    const input=useRef(null)
    const actionSeed=useRef('')
    const action=query=>{actionSeed.current=query;go({question:{action:{}}})}
    const [draft,setDraft]=useState(()=>questionDraft(initial))
    const [open,expand]=useState(false)
    const [,update]=useState(0)
    const [library,bump]=useState(0)
    const [reviewed,review]=useState(0)
    const checksRevision=JSON.stringify([callRevision,revision,library])
    const onSave=renderSave||(({request,data})=>h(Save,{key:data.token,path,request,data,changed:()=>writes.changed(path)}))
    const answer=useAnswer(path,request,revision,progress)
    const anchors=[...(answer.data?.anchors||[]),...(answer.data?.alternatives||[]),...(session?.anchors||[])]
    useEffect(()=>writes.watch(path,saved=>{
      update(n=>n+1)
      if(saved)bump(n=>n+1)
    }),[path])
    useEffect(()=>{setDraft(questionDraft(initial))},[JSON.stringify(initial)])
    const active=writes.current(path,request)
    const conflict=active.error?.status===409
    const retry=()=>{
      if(active.error)writes.forget(path,request)
      if(open)review(n=>n+1)
      answer.retry()
    }
    const returnToEditor=action=>()=>{
      // Both Check again and Stop unmount their trigger. Move focus before
      // dispatch and respect subsequent keyboard navigation while waiting.
      input.current?.focus()
      action()
    }
    const choose=(next,id=null,stale=false,anchors=[],token)=>{
      expand(false)
      setDraft(questionDraft(next))
      if(id)writes.forget(path,next)
      if(JSON.stringify(next)===signature)retry()
      if(JSON.stringify(next)!==signature||id)go({question:{request:next,id,stale,anchors,token}})
    }
    const pick=(row,location)=>{
      setDraft({...questionDraft(request),...draft,kind:request.kind,[location]:row})
      input.current?.focus()
    }
    async function save(){
      if(!request||!answer.data||active.saving||conflict||answer.behind&&!digest(answer.data.token))return
      const finish=writes.begin(path,request)
      if(!finish)return
      let task
      try{
        task=post(api,path+'/questions',questionSave(request,answer.data))
        unsaved.add(task)
        const record=await task
        if(!questionReceipt(session,answer.data,record))throw malformed()
        finish({id:record.id,token:record.token})
      }catch(error){
        finish({error})
        notify(t('Could not save the question.','Не удалось сохранить вопрос.'))
      }finally{if(task)unsaved.delete(task)}
    }
    return h('section',{className:'dpa-questions'},
      h('div',{className:'dpa-head'},
        h('h2',null,t('Explore an operation','Разобрать действие')),
        button(t('Saved questions','Сохранённые вопросы'),()=>expand(!open),tag('saved-questions',{'aria-expanded':open}))),
      open&&h(Fragment,null,
        h(Checks,{key:path,path,revision:checksRevision,
          open:(id,expected)=>{
            expand(false)
            const repeat=session?.check===id
            go({question:{check:id,expected,opening:repeat?(session.opening||0)+1:1}},repeat?'replace':'push')
          }}),
        h(Saved,{path,revision:JSON.stringify([revision,library,reviewed,progress]),choose,anchors})),
      session?.check?h(Reopen,{key:path+':'+session.check+':'+(session.opening||0),path,id:session.check,
        revision:checksRevision,expected:session.expected,returned:lookup?.context,
        catalog,renderSave:onSave,leave:()=>go({question:{lookup:callLookup('')}})}):
      session?.action?h(ActionPicker,{key:path+':'+(session.action.cursor||''),path,scopeOption:scopeFor(view),generation:callRevision,
        initial:actionSeed.current,saved:session.action,returned:lookup?.context,catalog,onSave,select:kind=>{
          if(kind==='labels')go({question:{labels:true}})
          else if(kind==='api')go({question:{lookup:callLookup('')}})
          else if(kinds.includes(kind))go({question:{draft:{kind}}})
        }}):
      session?.labels?h(Labels,{key:path+':'+(scopeFor(view)?.id||''),path,scopeOption:scopeFor(view),modules,catalog,
        select:kind=>{
          if(kind==='action')action('')
          else if(kind==='api')go({question:{lookup:callLookup('')}})
          else if(kind!=='labels')go({question:{draft:{kind}}})
        }}):
      lookup?h(ApiCalls,{lookup,path,go,visit,catalog,working,view,onSave,action,generation:callRevision}):h(Fragment,null,
      !answer.data&&h('p',{className:'dpa-dim'},t('Questions stay in this project. Studio rechecks a function question when you open it. For a saved path, choose “Check these calls”.',
        'Вопросы хранятся в этом проекте. При открытии вопроса о функции Studio повторяет проверку. Для сохранённого пути нажмите «Проверить вызовы».')),
      h(Form,{draft,setDraft,current:view.selected,execute:choose,input,saving:!!active.saving,anchors,action,
        browse:query=>go({question:{lookup:callLookup(query)}}),labels:()=>go({question:{labels:true}})}),
      answer.loading&&h('div',{className:'dpa-head'},busy(),
        button(t('Stop','Остановить'),returnToEditor(answer.cancel),tag('cancel-question'))),
      answer.cancelled&&h('p',{role:'status'},t('Check stopped.','Проверка остановлена.')),
      h(Failure,{error:answer.error,retry:answer.retry}),
      conflict?h('p',{className:'dpa-warn',role:'alert'},t('The evidence changed before saving. Check again and review the new result.',
        'До сохранения данные успели измениться. Сверьте вопрос заново и проверьте новый результат.')):
        h(Failure,{error:active.error,retry:save}),
      answer.data&&h(Answer,{path,session,data:answer.data,pick,visit,save,retry:returnToEditor(retry),conflict,behind:answer.behind,
        saving:!!active.saving,review:!!(session.id||active.id),stored:questionStored(session,active,answer.data)})))
  }
}
