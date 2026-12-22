// SPDX-License-Identifier: MIT
// A saved question contains the user's selection, never a cached assertion.
// Reopening it asks the local project for evidence at its current revision.
import {targetOf,sameTarget,queryURL,canonicalRva,post,symbolNames,siteAddress} from './deep-model.js'

const kinds=['path','return','rounding','field']
const titles={
  path:['Call path','Путь вызовов'],return:['Result','Результат'],
  rounding:['Rounding','Округление'],field:['Fields','Поля']
}
const prompts={
  path:['Which calls connect two functions?','Какие вызовы связывают две функции?'],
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
  same:'Выбрано одно и то же место. Наличие вызова этим не подтверждается.',
  no_path:'По статическим ссылкам установить путь вызовов не удалось.',
  chain:'Между выбранными функциями есть цепочка записанных вызовов.',
  cross:'По записанным вызовам можно перейти в другой модуль.',
  local:'Видно локальное обращение. Переход в другой модуль пока не установлен.',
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
  external:'Косвенные вызовы, недостающие модули или несколько поставщиков могут оставить разрывы.',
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
  call:'У вызова есть цель в индексе.',
  callee:'В этой позиции найдена цель вызова.'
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

export function validAnswer(data){
  if(!['observed','partial','unknown'].includes(data?.status)||
    (data.token!=null&&(typeof data.token!=='string'||!/^[a-f0-9]{64}$/.test(data.token)))||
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

const malformed=()=>Object.assign(Error('Invalid local answer'),{deepProblem:'receipt'})
const caption=row=>symbolNames(row).display
const key=row=>row.module+':'+row.rva

export function createQuestions(React,{api,t,button,tag,number,label,status,Failure,busy,useRead,Reference,Edge,unsaved,notify,factLabel=label}){
  const {createElement:h,Fragment,useEffect,useRef,useState}=React
  const title=kind=>Object.hasOwn(titles,kind)?t(...titles[kind]):label(kind)
  const role=kind=>Object.hasOwn(roles,kind)?t(...roles[kind]):label(kind)
  const prose=(key,text)=>t(text,questionText(key,text))
  const visible=row=>[caption(row),row.module_name||row.module.slice(0,10),
    caption(row)!==row.rva&&'RVA '+row.rva].filter(Boolean).join(' · ')

  function useAnswer(path,request,revision){
    const [snapshot,set]=useState({})
    const [attempt,refresh]=useState(0)
    const json=request&&JSON.stringify(request)
    const token=json?JSON.stringify([path,json,revision,attempt]):null
    const controller=useRef()
    useEffect(()=>{
      if(!token)return
      const operation=controller.current=new AbortController()
      const {signal}=operation
      async function read(){
        try{
          const data=await api(path+'/question',{method:'POST',body:json,signal})
          if(signal.aborted)return
          if(!validAnswer(data))throw malformed()
          set({token,data})
        }catch(error){
          if(!signal.aborted)set({token,error})
        }
      }
      read()
      return ()=>operation.abort()
    },[token])
    const current=snapshot.token===token?snapshot:{}
    return {...current,loading:!!token&&!current.token,retry:()=>refresh(i=>i+1),
      cancel:()=>{controller.current?.abort();set({token,cancelled:true})}}
  }

  function Saved({path,revision,choose}){
    const [trail,set]=useState([])
    const {data,error,loading,retry}=useRead(queryURL(path+'/questions',{cursor:trail.at(-1),limit:10}),{revision})
    return h('div',{className:'dpa-saved-questions'},
      loading&&busy(),h(Failure,{error,retry}),
      data&&!data.items.length&&h('p',{className:'dpa-dim'},t('No questions saved for this build.','Для этой сборки сохранённых вопросов нет.')),
      ...data?.items.map(item=>{
        const {request}=questionInput(questionDraft(item.request))
        return button(h(Fragment,null,
          h('span',null,title(item.request.kind),' · ',item.request.query||item.request.start?.rva),
          h('small',null,item.stale?t('Evidence changed · check again','Свидетельства изменились · сверить заново'):
            label(item.status),' · ',new Date(item.updated).toLocaleString(t('en-GB','ru-RU')))),
        ()=>choose(request,item.id,item.stale),tag('reopen-question',{key:item.id,className:'dpa-row',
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

  function Site({step,visit}){
    const row=step.ref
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
      h('div',{className:'dpa-evidence-role'},h('strong',null,role(step.role)),step.status&&status(step.status)),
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

  function Answer({path,session,data,pick,visit,save,saving,stored,retry,conflict}){
    const {request}=session
    const options=[...data.anchors,...data.alternatives]
    const present=ref=>options.find(row=>sameTarget(row,ref))||ref
    return h('section',tag('answer',{className:'dpa-answer','data-status':data.status,'data-kind':request.kind}),
      h('div',{className:'dpa-head'},
        h('div',{className:'dpa-actions'},status(data.status),h('strong',null,title(request.kind))),
        h('div',{className:'dpa-actions'},
          button(t('Check again','Сверить заново'),retry,tag('repeat-question',{className:'dpa-link',disabled:saving})),
          button(saving?t('Saving…','Сохраняем…'):stored?t('Saved locally','Сохранено локально'):
            session.id?t('Save reviewed result','Сохранить после проверки'):t('Save question','Сохранить вопрос'),
            save,tag('save-question',{disabled:saving||stored||conflict,'data-stored':stored})))),
      session.stale&&!stored&&h('p',{className:'dpa-warn'},t('The data changed since this question was saved. Review the new evidence before saving it again.',
        'После сохранения вопроса данные изменились. Сверьте новые основания перед повторным сохранением.')),
      h('p',{className:'dpa-question-context'},[request.query,request.start&&visible(present(request.start)),
        request.goal&&t('Destination · ','Цель · ')+visible(present(request.goal)),
        request.offset!=null&&t('Offset · ','Смещение · ')+request.offset,
        request.parameter!=null&&t('Input · ','Параметр · ')+(request.parameter+1)].filter(Boolean).join('  /  ')),
      h('h3',tag('claim',{'data-key':data.claim_key,title:data.claim}),prose(data.claim_key,data.claim)),
      h('p',{className:'dpa-dim',title:data.scope},prose(data.scope_key,data.scope)),
      !!data.limits.length&&h('div',{className:'dpa-question-limits'},
        h('strong',null,t('What remains uncertain','Что требует проверки')),
        h('ul',null,...data.limits.map((value,i)=>h('li',{key:i,title:value},prose(data.limit_keys?.[i],value))))),
      !!data.links.length&&h('div',null,
        h('h4',null,t('Links in this build','Связи в этой сборке')),
        ...data.links.map((edge,i)=>h(Edge,{key:i,edge,visit,full:true,compact:true,path}))),
      !!data.steps.length&&h('div',null,
        h('h4',null,t('Evidence by operation','Операции и их источники')),
        h('ol',{className:'dpa-steps'},...data.steps.map((step,i)=>h(Site,{key:i,step,visit})))),
      ...[['anchors',t('Matching functions','Подходящие функции')],['alternatives',t('Alternatives','Другие варианты')]]
        .map(([group,text])=>!!data[group].length&&h('div',{key:group,className:'dpa-anchors'},
          h('h4',null,text,' · ',number(data[group].length)),
          ...data[group].map((row,i)=>h(Anchor,{key:key(row)+'-'+i,row,pick,visit,kind:request.kind})))),
      h('small',null,t('Links describe the recorded code. Runtime behavior requires its own check.',
        'Связи описывают записанный код. Поведение при запуске нужно проверить отдельно.')))
  }

  function Form({draft,setDraft,current,execute,input,saving}){
    const {problem,request}=questionInput(draft)
    const change=patch=>setDraft({...draft,...patch})
    const choice=location=>{
      const row=draft[location]
      if(!row)return null
      const key=location==='start'?t('Start','Начало'):t('Destination','Цель')
      return h('div',{className:'dpa-pinned'},
        h('span',null,key,' · ',visible(row)),
        button(t('Remove','Убрать'),()=>change({[location]:null}),
          tag('remove-'+location,{className:'dpa-link','aria-label':t('Remove ','Убрать · ')+key})))
    }
    return h('form',{className:'dpa-question-form',onSubmit:e=>{
      e.preventDefault()
      if(request&&!saving)execute(request)
    }},
      h('div',{className:'dpa-tabs',role:'group','aria-label':t('Question type','Тип вопроса')},
        ...kinds.map(kind=>button(title(kind),()=>change({kind}),
          tag('ask-'+kind,{key,'aria-pressed':draft.kind===kind})))),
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

  return function Questions({view,path,go,visit,revision}){
    const session=view.question
    const request=session?.request
    const signature=JSON.stringify(request)
    const input=useRef(null),mounted=useRef(false)
    const [draft,setDraft]=useState(()=>questionDraft(request))
    const [open,expand]=useState(false)
    const [saved,update]=useState({})
    const [library,bump]=useState(0)
    const answer=useAnswer(path,request,revision)
    useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false}},[])
    useEffect(()=>{setDraft(questionDraft(request))},[signature])
    const active=saved.signature===signature?saved:{}
    const conflict=active.error?.status===409
    const retry=()=>{
      if(active.error)update({})
      answer.retry()
    }
    const choose=(next,id=null,stale=false)=>{
      expand(false)
      setDraft(questionDraft(next))
      if(id)update({})
      if(JSON.stringify(next)===signature)retry()
      if(JSON.stringify(next)!==signature||id)go({question:{request:next,id,stale}})
    }
    const pick=(row,location)=>{
      setDraft({...questionDraft(request),...draft,kind:request.kind,[location]:row})
      input.current?.focus()
    }
    async function save(){
      if(!request||!answer.data||active.saving||conflict)return
      update({signature,saving:true})
      const task=post(api,path+'/questions',questionSave(request,answer.data))
      unsaved.add(task)
      try{
        const record=await task
        if(!record?.id||typeof record.id!=='string')throw malformed()
        if(mounted.current){
          update({signature,id:record.id,token:answer.data.token})
          bump(n=>n+1)
        }
      }catch(error){
        if(mounted.current)update({signature,error})
        notify(t('Could not save the question.','Не удалось сохранить вопрос.'))
      }finally{unsaved.delete(task)}
    }
    return h('section',{className:'dpa-questions'},
      h('div',{className:'dpa-head'},
        h('h2',null,t('Explore an operation','Разобрать действие')),
        button(t('Saved questions','Сохранённые вопросы'),()=>expand(!open),tag('saved-questions',{'aria-expanded':open}))),
      open&&h(Saved,{path,revision:revision+':'+library,choose}),
      h('p',{className:'dpa-dim'},t('Search the local index and inspect the available evidence. A saved question stays in this project and runs again when reopened.',
        'Поиск работает по локальному индексу. Сохранённый вопрос останется в этом проекте. При повторном открытии Studio проверит его заново.')),
      h(Form,{draft,setDraft,current:view.selected,execute:choose,input,saving:!!active.saving}),
      answer.loading&&h('div',{className:'dpa-head'},busy(),
        button(t('Stop','Остановить'),answer.cancel,tag('cancel-question'))),
      answer.cancelled&&h('p',{role:'status'},t('Check stopped.','Проверка остановлена.')),
      h(Failure,{error:answer.error,retry:answer.retry}),
      conflict?h('p',{className:'dpa-warn',role:'alert'},t('The evidence changed before saving. Check again and review the new result.',
        'До сохранения данные успели измениться. Сверьте вопрос заново и проверьте новый результат.')):
        h(Failure,{error:active.error,retry:save}),
      answer.data&&h(Answer,{path,session,data:answer.data,pick,visit,save,retry,conflict,
        saving:!!active.saving,stored:!!(active.id&&active.token===answer.data.token||(session.id&&!session.stale))}))
  }
}
