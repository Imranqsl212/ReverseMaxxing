// SPDX-License-Identifier: MIT
// Exact input belongs to the mounted form. History can keep only the
// destination and the identifiers needed to check the reopened listing.
import {canonicalRva,focusIndex,targetOf} from './deep-model.js'
import {exactLabel} from './deep-references.js'

const id=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)
const address=value=>!!value&&canonicalRva(value)===value&&!value.startsWith('-')
const integer=n=>Number.isSafeInteger(n)&&n>=0
const token=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,480}$/.test(value)
const clean=value=>typeof value==='string'&&value.length<=4096&&!/[\x00-\x1f\x7f-\x9f\ud800-\udfff\u202a-\u202e\u2066-\u2069]/u.test(value)
const requireValue=(ok,code='receipt')=>{if(!ok)throw Object.assign(Error(code),{deepProblem:code})}

export function labelRequest(label,module=null,cursor=null){
  requireValue(exactLabel(label)&&(module==null||id(module))&&(cursor==null||token(cursor)))
  return {method:'POST',cache:'no-store',body:JSON.stringify({label,...(module?{module}:{}),...(cursor?{cursor}:{})})}
}

function checkItem(row){
  requireValue(targetOf(row)&&address(row.rva)&&address(row.site)&&BigInt(row.site)>=BigInt(row.rva)&&
    id(row.digest)&&id(row.fingerprint)&&clean(row.path)&&!/^.:|\\/u.test(row.path)&&
    !row.path.split('/').some(part=>!part||part==='.'||part==='..')&&
    (row.name==null||clean(row.name))&&['checked-label','table-label'].includes(row.kind))
  const {via,record}=row
  if(via!=null)requireValue(address(via.site)&&BigInt(via.site)>BigInt(row.site)&&
    integer(via.slot)&&via.slot>=1&&via.slot<=6&&via.symbol&&clean(via.symbol)&&
    (via.kind==='direct'?address(via.target):via.kind==null&&via.target==null))
  if(row.kind==='checked-label'){requireValue(record==null);return}
  requireValue(via?.kind==='direct'&&via.slot===3&&integer(record?.count)&&record.count>=3&&record.count<=32&&
    integer(record.position)&&record.position<record.count&&integer(record.value)&&record.value<record.count&&
    Array.isArray(record.values)&&record.values.length===record.count&&record.values[record.position]===record.value&&
    record.values.every(n=>integer(n)&&n<record.count)&&new Set(record.values).size===record.count)
}

export function labelPage(data,{module,modules,scope,cursor}={}){
  requireValue(data?.partial===true&&Array.isArray(data.items)&&data.items.length<=32&&
    (data.next===null||(token(data.next)&&cursor!==data.next))&&Array.isArray(data.limits)&&
    data.limits.includes('static-only')&&data.limits.every(x=>typeof x==='string'&&/^[a-z-]{1,64}$/.test(x)))
  const {page,scope:area}=data
  requireValue(integer(area?.modules)&&integer(area.eligible)&&area.eligible<=area.modules&&
    (module==null||id(module))&&(module?area.modules===1:modules==null||area.modules===modules)&&
    (!scope||area.eligible===scope.eligible&&area.modules===scope.modules),'scope')
  requireValue(page&&['visited','checked','skipped','locations','candidates','limited'].every(k=>integer(page[k]))&&
    page.checked+page.skipped===page.visited&&page.visited<=area.modules&&page.limited<=page.visited&&
    page.checked<=area.eligible)
  const ids=new Set(),modulesSeen=new Set()
  for(const row of data.items){
    checkItem(row)
    requireValue(!module||row.module===module,'scope')
    const key=[row.module,row.rva,row.site].join(':')
    requireValue(!ids.has(key))
    ids.add(key)
    modulesSeen.add(row.module)
  }
  requireValue(modulesSeen.size<=page.checked)
  return data
}

export function labelOpen(row){
  checkItem(row)
  const {module,digest,rva,site,fingerprint}=row
  return [{id:module,name:row.path.split('/').at(-1),architecture:'x86-64',
    labelSource:{module,digest,rva,site,fingerprint}},rva,site]
}

export function labelMatches(source,preview,site){
  return !!targetOf(source)&&id(source.digest)&&id(source.fingerprint)&&address(site)&&source.site===site&&
    preview?.module===source.module&&preview.rva===source.rva&&preview.digest===source.digest&&
    preview.fingerprint===source.fingerprint&&preview.unwind===true&&preview.partial===true&&
    preview.status==='preview'&&preview.extent?.rva===source.rva&&Array.isArray(preview.instructions)&&
    preview.instructions.filter(row=>row?.rva===site).length===1
}

const caveats={
  'static-only':['Static references only. Execution and intent remain unknown.',
    'Видны только статические ссылки. Выполнение кода и назначение строки не подтверждены.'],
  unsupported:['Some modules use an unsupported format.','Формат части модулей не поддерживается.'],
  pending:['Some modules are still being indexed.','Индекс части модулей ещё не готов.'],
  decoder:['Some instructions could not be decoded.','Часть инструкций не удалось прочитать.'],
  'read-limit':['The local read limit was reached. Some matches may be missing.',
    'Достигнут предел чтения. Возможны пропущенные совпадения.'],
  'partial-index':['Some indexes are incomplete.','Часть индексов заполнена не полностью.'],
  changed:['A module changed. Reopen the project to check it again.',
    'Модуль изменился. Откройте проект заново для проверки.'],
  unresolved:['Some locations could not be tied to an instruction.',
    'Для части расположений не удалось подтвердить связь с инструкцией.']
}
const errors={
  scope:['The search scope changed. Reopen the project and repeat the search.',
    'Область поиска изменилась. Откройте проект заново и повторите поиск.'],
  receipt:['This page could not be verified. Search again from the start.',
    'Не удалось проверить страницу. Начните поиск заново.'],
  unavailable:['The local search is unavailable. Retry from the first page.',
    'Локальный поиск недоступен. Повторите его с первой страницы.']
}

export function createLabels(React,{api,t,button,tag,number,Modes}){
  const {createElement:h,Fragment,useLayoutEffect,useRef,useState}=React
  function Result({row,active,focus,jump,show}){
    const {via,record,site,path,name,rva,kind}=row
    const type=record?t('Table entry','Запись таблицы'):t('String reference','Ссылка на строку')
    const open=t('Show instruction','Показать инструкцию')
    return h('li',tag('label-result',{'data-kind':kind,'data-module':row.module,'data-rva':rva,'data-site':site}),
      h('div',{className:'dpa-label-location'},
        h('span',null,h('strong',null,type),record&&h(Fragment,null,
          ' · ',t('Row','Строка'),' ',number(record.position+1),' / ',number(record.count),
          ' · ',t('Value','Значение'),' ',h('strong',tag('label-value'),number(record.value)))),
        h('span',null,name&&h('code',{dir:'auto'},name,' · '),h('code',null,'RVA ',rva,' → ',site)),
        via&&h('small',null,t('Argument','Аргумент'),' ',number(via.slot),' · ',h('bdi',null,via.symbol)),
        h('small',{dir:'auto'},path)),
      button(t('Show','Показать'),show,tag('label-open',{tabIndex:active?0:-1,onFocus:focus,onKeyDown:jump,
        'aria-label':[open,type,name,path,'RVA '+site].filter(Boolean).join(' · ')})))
  }

  return function Labels({path,modules,scopeOption,catalog,select}){
    const [text,type]=useState(''),[module,limit]=useState(null)
    const [state,set]=useState({}),[focus,aim]=useState(0)
    const input=useRef(),list=useRef(),pending=useRef(null),restore=useRef(false)
    const bytes=exactLabel(text)
    const {data,cursor,trail=[],loading,error,stopped}=state
    const changed=data&&!module&&modules!=null&&modules!==data.scope.modules
    const problem=changed?'scope':error
    const page=!problem&&data?.page
    // Surface table rows first. Keep order within each group and preserve
    // all other references, including locations with no associated call.
    const tables=page?data.items.filter(row=>row.kind==='table-label'):[]
    const rows=page?[...tables,...data.items.filter(row=>row.kind==='checked-label')]:[]
    const canMove=page&&!loading
    function abort(){
      pending.current?.abort()
      pending.current=null
      restore.current=false
    }
    useLayoutEffect(()=>abort,[])
    function clear(){
      abort()
      aim(0)
      set({})
    }
    function cancel(){
      abort()
      set({...state,loading:false,stopped:true})
      input.current?.focus()
    }
    async function read(next=null,previous=[],move=false){
      if(!bytes||pending.current)return
      const controller=new AbortController()
      pending.current=controller
      set({...state,loading:true,error:null,stopped:false})
      try{
        const result=await api(path+'/labels',{...labelRequest(text,module,next),signal:controller.signal})
        if(controller.signal.aborted)return
        const page=labelPage(result,{module,modules,cursor:next,scope:move?data.scope:null})
        requireValue(!page.next||!previous.includes(page.next),'scope')
        restore.current=move
        aim(0)
        set({data:page,cursor:next,trail:previous})
      }catch(reason){
        if(controller.signal.aborted)return
        const error=reason?.deepProblem==='scope'||move&&[400,409].includes(reason?.status)?'scope':
          reason?.deepProblem==='receipt'?'receipt':'unavailable'
        set({error})
      }finally{
        if(pending.current===controller)pending.current=null
      }
    }
    const next=()=>canMove&&data.next&&read(data.next,[...trail.slice(-99),cursor],true)
    const previous=()=>canMove&&trail.length&&read(trail.at(-1),trail.slice(0,-1),true)
    function point(index){
      const button=list.current?.querySelectorAll('[data-deep=label-open]')[index]
      if(button)button.focus()
      else list.current?.querySelector('[data-deep=label-next]:enabled')?.focus()
    }
    useLayoutEffect(()=>{
      if(!restore.current||!canMove)return
      restore.current=false
      if(typeof document!=='undefined'&&document.activeElement?.matches('input,select,textarea,[contenteditable=true]'))return
      if(rows.length||data.next)point(0)
      else input.current?.focus()
    },[data])
    function jump(event,index){
      if(event.altKey||event.metaKey||event.shiftKey||event.ctrlKey)return
      if(event.key==='ArrowUp'&&index===0){event.preventDefault();input.current?.focus();return}
      if(event.key==='ArrowRight'&&data.next){event.preventDefault();next();return}
      if(event.key==='ArrowLeft'&&trail.length){event.preventDefault();previous();return}
      const to=focusIndex(event.key,index,rows.length)
      if(to!=null){event.preventDefault();point(to)}
    }
    return h(Fragment,null,
      h('form',{className:'dpa-question-form',role:'search',autoComplete:'off','aria-label':t('Find exact label','Найти точную метку'),
        onSubmit:event=>{event.preventDefault();read()},
        onKeyDown:event=>{if(event.key==='Escape'&&pending.current){event.preventDefault();cancel()}}},
        h(Modes,{kind:'labels',select}),
        h('div',{className:'dpa-api-query'},
          h('label',null,t('Exact text in the file','Точный текст в файле'),
            h('input',tag('label-query',{type:'text',ref:input,autoComplete:'off',spellCheck:false,
              autoCorrect:'off',autoCapitalize:'off',value:text,'aria-invalid':!!text&&!bytes,
              'aria-describedby':'dpa-label-hint',onChange:e=>{clear();type(e.target.value)},onKeyDown:e=>{
                if(e.key==='ArrowDown'&&canMove&&(rows.length||data.next)&&!e.shiftKey&&!e.metaKey&&!e.ctrlKey&&!e.altKey){
                  e.preventDefault();point(focus)
                }
              }}))),
          loading?button(t('Stop','Остановить'),cancel,tag('label-stop')):
            h('button',tag('label-submit',{type:'submit',className:'primary',disabled:!bytes}),
              t('Find references','Найти ссылки'))),
        h('div',{className:'dpa-head'},
          h('small',{id:'dpa-label-hint'},t('ELF x86-64 · Case and spaces matter. Up to 96 UTF-8 bytes. Text stays out of history.',
            'ELF x86-64 · Учитываются регистр и пробелы. До 96 байт UTF-8. Текст не сохраняется в истории.')),
          h('div',{className:'dpa-actions'},
            scopeOption&&h('select',tag('label-scope',{'aria-label':t('Search scope','Область поиска'),value:module||'',
              onChange:e=>{clear();limit(e.target.value||null)}}),
              h('option',{value:''},t('All modules','Все модули')),
              h('option',{value:scopeOption.id},scopeOption.name||scopeOption.id.slice(0,12))),
            !!text&&button(t('Clear','Очистить'),()=>{clear();type('');input.current?.focus()},
              tag('label-clear',{className:'dpa-link'})))),
        !!text&&!bytes&&h('p',{className:'dpa-warn',role:'status'},t('Use one line of up to 96 UTF-8 bytes without control characters.',
          'Введите одну строку без управляющих символов, до 96 байт UTF-8.'))),
      loading&&h('p',{role:'status'},t('Checking the local files…','Проверяем локальные файлы…')),
      stopped&&h('p',{role:'status'},t('Search stopped.','Поиск остановлен.')),
      problem&&h('p',{role:'alert',className:'dpa-warn'},t(...errors[problem])),
      canMove&&h('section',tag('label-results',{className:'dpa-label-results',ref:list,
        'data-count':rows.length,'data-partial':true,'data-visited':page.visited,'data-locations':page.locations}),
        h('div',{className:'dpa-head'},
          h('h3',null,h('span',{role:'status'},t('References on this page','Ссылки на этой странице'),' · ',number(rows.length))),
          h('small',null,t('Eligible modules in scope','Пригодные модули в области поиска'),' · ',
            number(data.scope.eligible),' / ',number(data.scope.modules))),
        h('p',{className:'dpa-dim'},t('Modules visited','Просмотрено модулей'),' ',number(page.visited),
          ' · ',t('Checked','Проверено'),' ',number(page.checked),' · ',t('Skipped','Пропущено'),' ',number(page.skipped),
          ' · ',t('Limit reached','Достигнут предел'),' ',number(page.limited),
          ' · ',t('String locations','Расположения строк'),' ',number(page.locations),
          ' · ',t('Candidates','Кандидаты'),' ',number(page.candidates)),
        h('p',{className:'dpa-warn'},t(...caveats['static-only'])),
        data.limits.length>1&&h('details',null,h('summary',null,t('Search limitations','Ограничения поиска')),
          h('ul',null,...data.limits.filter(k=>k!=='static-only').map((k,i)=>
            h('li',{key:i},Object.hasOwn(caveats,k)?t(...caveats[k]):k)))),
        !rows.length&&h('p',null,data.next?
          t('No verified reference on this page. More pages are available.',
            'На этой странице подтверждённых ссылок нет. Поиск можно продолжить.'):
          t('No verified reference on this page. Other uses may remain unrecognized.',
            'На этой странице подтверждённых ссылок нет. Другие обращения могли остаться нераспознанными.')),
        h('div',{className:'dpa-head'},
          !!rows.length&&h('small',null,t('↑ ↓ choose · Enter shows the instruction','↑ ↓ выбрать · Enter показать инструкцию')),
          (data.next||trail.length>0)&&h('div',{className:'dpa-actions'},
            button(t('Previous','Назад'),previous,tag('label-previous',{disabled:!trail.length})),
            button(t('Search further','Искать дальше'),next,tag('label-next',{disabled:!data.next})))),
        !!tables.length&&h('small',null,t('Table entries appear first. Row values do not prove what the handler received.',
          'Сначала показаны записи таблиц. Значения строк не подтверждают передачу данных обработчику.')),
        !!rows.length&&h('ol',null,...rows.map((row,i)=>h(Result,{key:[row.module,row.rva,row.site].join(':'),
          active:focus===i,focus:()=>aim(i),jump:e=>jump(e,i),show:()=>catalog(...labelOpen(row)),row})))))
  }
}
