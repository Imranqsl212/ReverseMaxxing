// SPDX-License-Identifier: MIT
// Read-only views over saved declarations. Only an explicit action advances
// the derived index. No row, byte array or function body enters navigation.
import {focusIndex,queryURL,targetOf} from './deep-model.js'

const sections={
  functions:['Functions','Функции'],types:['Types','Типы'],
  uses:['Occurrences','Упоминания'],fields:['Memory accesses','Доступ к памяти']
}
const normal=n=>Number.isSafeInteger(n)&&n>=0
const optional=n=>n==null||normal(n)
const text=n=>typeof n==='string'
const list=(rows,max)=>Array.isArray(rows)&&rows.length<=max
const id=value=>text(value)&&/^[0-9a-f]{64}$/.test(value)
const address=value=>text(value)&&/^0x[0-9a-f]{1,16}$/i.test(value)
const token=value=>text(value)&&/^[a-zA-Z0-9_-]{1,512}$/.test(value)
const validPath=path=>text(path)&&/^\/deep\/[0-9a-f]{32}$/.test(path)
const requireValue=ok=>{if(!ok)throw Object.assign(Error('Declaration mismatch'),{deepProblem:'receipt'})}
const profile='declarations/1',pageSize=32
const query=value=>text(value)&&Array.from(value).length<=128&&!/[\p{C}\p{Z}]/u.test(value.replaceAll(' ',''))
const scopeOf=view=>view.all?null:view.scope?.id??null
const first={cursor:null,snapshot:null,anchor:null}

export function declarationView(scope=null,q=''){
  requireValue(!scope||id(scope.id))
  return {scope:scope?{id:scope.id,name:scope.name}:null,all:!scope,kind:'functions',
    q:query(q)?q:'',focus:null,trail:[],...first}
}

export function declarationFilter(view,changes){
  const next={...view,...changes,...first,trail:[]}
  if(next.kind==='functions'||next.all!==view.all)next.focus=null
  return next
}

export function declarationURL(path,view){
  const {kind,q,focus,cursor}=view
  const module=scopeOf(view)
  requireValue(validPath(path)&&Object.hasOwn(sections,kind)&&query(q)&&(view.all||id(module))&&
    (!focus||kind!=='functions'&&id(focus.key)&&id(focus.module)&&(!module||focus.module===module))&&
    (!cursor||token(cursor)&&id(view.snapshot)))
  return queryURL(path+'/declarations',{kind,module,q,type_key:focus?.key,cursor,limit:pageSize,enabled:true})
}

export function declarationTurn(view,page,forward){
  const {trail,cursor,snapshot}=view
  const next=forward?page.next:trail.at(-1)?.cursor
  if(forward?!next:!trail.length)return null
  return {...view,cursor:next,snapshot:next?page.snapshot:null,anchor:null,
    trail:forward?[...trail.slice(-63),{cursor,snapshot}]:trail.slice(0,-1)}
}

function validProgress(p){
  return p&&['known','available','indexed','partial','skipped','remaining','pending','bytes'].every(k=>normal(p[k]))&&
    p.available+p.pending===p.known&&p.indexed+p.remaining===p.available&&p.skipped<=p.partial&&p.partial<=p.indexed&&
    typeof p.complete==='boolean'&&(!p.complete||!p.pending&&!p.remaining)
}

const typeKey=value=>value==null||id(value)
const origins=['engine','imported','symbols','manual','model','unknown']
const roles=['parameter','return','local','member','target','prototype-return','prototype-parameter']

function validUse(row){
  return row&&origins.includes(row.origin)&&roles.includes(row.role)&&text(row.name)&&text(row.type_name)&&
    text(row.type_kind)&&optional(row.size)&&optional(row.index)&&optional(row.offset)&&
    typeKey(row.owner_key)&&(row.owner_name==null||text(row.owner_name))&&
    typeKey(row.type_key)&&(!row.type_key||['body','shape'].includes(row.scope))
}

function validType(row){
  return id(row.type_key)&&row.origin==='engine'&&['shape','body'].includes(row.scope)&&
    text(row.type_kind)&&optional(row.size)&&optional(row.count)&&optional(row.element_size)&&
    typeKey(row.target_key)&&typeKey(row.return_key)&&list(row.members,12)&&
    row.members.every(m=>m&&text(m.name)&&typeKey(m.type_key)&&normal(m.offset)&&normal(m.size)&&
      (row.size==null||m.size+m.offset<=row.size)&&optional(m.bits)&&optional(m.bit_offset))&&
    (row.arguments==null||list(row.arguments,12)&&row.arguments.every(a=>a&&typeKey(a.type_key)&&text(a.name)))&&
    (row.values==null||list(row.values,12)&&row.values.every(v=>text(v?.name)&&text(v.value)&&/^-?\d{1,21}$/.test(v.value)))
}

function validLayout(layout){
  return layout==null||['exact','indexed','relative'].includes(layout.status)&&
    ['manual','imported','symbols'].includes(layout.source)&&text(layout.root)&&list(layout.path,13)&&
    layout.path.every(part=>part?.kind==='member'?text(part.name)&&normal(part.offset)&&normal(part.size):
      part?.kind==='element'&&normal(part.index)&&normal(part.stride)&&typeof part.dynamic==='boolean')
}

function validRow(row,view){
  const {ref,kind}=row||{},module=scopeOf(view)
  if(!targetOf(ref)||!address(ref.address)||!text(ref.name)||!text(ref.module_name)||module&&module!==ref.module||
      !['ok','partial','error','skipped'].includes(ref.status)||
      kind!==view.kind||typeof row.partial!=='boolean'||!text(row.name)||!typeKey(row.type_key)||
      view.focus&&(row.type_key!==view.focus.key||ref.module!==view.focus.module))return false
  if(kind==='types')return validType(row)
  if(kind==='uses')return validUse(row)
  if(kind==='fields')return row.origin==='operation'&&address(row.address)&&text(row.operation)&&!!row.operation&&
    (row.access==='read'&&row.opcode==='LOAD'||row.access==='write'&&row.opcode==='STORE')&&
    normal(row.parameter)&&normal(row.offset)&&row.offset<=16777216&&normal(row.size)&&row.size>0&&row.size<=4096&&
    (row.scale==null||normal(row.scale)&&row.scale>0&&row.scale<=65536)&&text(row.type_name)&&validLayout(row.layout)&&
    list(row.lines,8)&&row.lines.every(n=>normal(n)&&n>0)
  return kind==='functions'&&row.origin==='engine'&&row.type_key===null&&text(row.signature)&&
    optional(row.parameter_count)&&optional(row.locals_count)&&list(row.reasons,32)&&row.reasons.every(text)&&
    (!row.return||validUse(row.return)&&row.return.role==='return')&&list(row.parameters,16)&&
    row.parameters.every(p=>validUse(p)&&p.role==='parameter')
}

export function declarationPage(page,view){
  requireValue(page?.profile===profile&&page.kind===view.kind&&validProgress(page.progress)&&
    list(page.items,pageSize)&&normal(page.scanned)&&page.scanned>=page.items.length&&typeof page.limited==='boolean')
  if(page.status==='disabled'){
    requireValue(page.enabled===false&&!page.items.length&&page.next===null)
    return page
  }
  requireValue(page.status==='ready'&&page.enabled===true&&id(page.snapshot)&&
    (!view.cursor||page.snapshot===view.snapshot)&&(page.next===null||token(page.next)&&page.next!==view.cursor)&&
    page.items.every(row=>validRow(row,view)))
  return page
}

const halted=['disabled','busy','cancelled','stale','stalled','low-space','limit']
const pause=()=>new Promise(resolve=>setTimeout(resolve,0))

export async function indexDeclarations({api,path,module,progress,signal,publish,yieldStep=pause}){
  requireValue(validPath(path)&&(module===null||id(module))&&validProgress(progress))
  if(!progress.remaining)return 'caught-up'
  const body=JSON.stringify({module,limit:32,enabled:true})
  let empty=0,scanned=0
  while(!signal.aborted){
    let step
    try{
      step=await api(path+'/declarations',{method:'POST',signal,cache:'no-store',body})
    }catch(error){
      if(signal.aborted)return 'cancelled'
      throw error
    }
    if(signal.aborted)return 'cancelled'
    requireValue(step?.profile===profile&&validProgress(step.progress)&&normal(step.scanned)&&
      normal(step.written)&&step.written<=32&&step.written<=step.scanned&&
      step.enabled===(step.status!=='disabled')&&(step.module===null||id(step.module))&&
      (!module||step.module===module))
    if(halted.includes(step.status))return step.status
    const next=step.progress
    requireValue(step.status===(next.remaining?'advanced':'caught-up'))
    publish(step)
    if(!next.remaining)return 'caught-up'
    // A sparse result can require several scans over pending functions.
    // Do not mistake a scan without a publication for a stalled source.
    if(next.indexed<=progress.indexed){
      scanned+=step.scanned
      empty=step.scanned?0:empty+1
      if(empty>=2||scanned>2*Math.max(next.known,256))return 'stalled'
    }else empty=scanned=0
    progress=next
    if(!signal.aborted)await yieldStep()
  }
  return 'cancelled'
}

const labels={
  engine:['Engine','Движок'],imported:['Imported','Импорт'],symbols:['Debug symbols','Отладочные символы'],
  manual:['Manual','Вручную'],model:['Model suggestion','Предположение модели'],operation:['Operation','Операция'],
  unknown:['Unknown','Неизвестно'],return:['Return','Результат'],parameter:['Parameter','Параметр'],
  local:['Local','Локальная переменная'],member:['Member','Поле'],target:['Referenced type','Связанный тип'],
  'prototype-return':['Prototype return','Результат прототипа'],
  'prototype-parameter':['Prototype parameter','Параметр прототипа'],
  struct:['Structure','Структура'],union:['Union','Объединение'],alias:['Alias','Псевдоним'],
  function:['Function type','Тип функции'],enum:['Enumeration','Перечисление'],array:['Array','Массив'],
  scalar:['Scalar','Скаляр'],pointer:['Pointer','Указатель'],read:['Read','Чтение'],write:['Write','Запись'],
  shape:['Shape in this image','Форма в этом образе'],body:['Only this body','Только в этом теле'],
  'body-partial':['Incomplete body','Неполное тело'], 'label-limit':['Name or signature clipped','Имя или сигнатура сокращены'],
  'body-limit':['Record limit reached','Достигнут предел записей'], 'missing-return':['Return unknown','Результат неизвестен'],
  'catalog-partial':['Incomplete type catalog','Каталог типов неполон'],
  'catalog-unavailable':['No type catalog','Нет каталога типов'],
  'parameter-order':['Parameter order unknown','Порядок параметров неизвестен'],
  'parameter-limit':['Some parameters omitted','Включены не все параметры'],
  'accesses-unavailable':['No access records','Нет записей об обращениях'],
  'accesses-partial':['Some accesses unresolved','Не все обращения разобраны'],
  'body-unavailable':['Body unavailable','Тело недоступно']
}
const messages={
  running:['Indexing saved bodies… Leaving this view stops new batches.',
    'Индексируем сохранённые тела… При выходе из раздела новые шаги не запустятся.'],
  'caught-up':['Processed the available records.','Доступные записи обработаны.'],
  cancelled:['Stopped. The last batch may have completed.','Остановлено. Последний шаг мог завершиться.'],
  busy:['The local index is busy. Try again later.','Локальный индекс занят. Попробуйте позже.'],
  stale:['The source changed. Check the latest records.','Источник изменился. Обновите список.'],
  stalled:['No further progress. Check the saved records.','Не удалось продвинуться дальше. Проверьте сохранённые данные.'],
  limit:['The index reached its limit. Some records may be missing.',
    'Достигнут предел индекса. Часть записей может отсутствовать.'],
  'low-space':['Insufficient disk space for the next step.','Для следующего шага не хватает места на диске.'],
  disabled:['Declaration indexing is disabled.','Индексация объявлений отключена.'],
  mismatch:['These records could not be verified. Refresh from the start.',
    'Не удалось сверить записи. Обновите список с начала.'],
  failed:['Could not confirm the last step. Refresh to check the saved results.',
    'Последний шаг не подтверждён. Обновите список для проверки результатов.']
}
const identity=row=>[row.ref.module,row.ref.rva,row.kind,row.type_key,row.role,row.owner_key,
  row.operation,row.index,row.catalog_index,row.name].join('|')

export function createDeclarations(React,{api,t,button,tag,number,size,status,useRead,Failure,busy}){
  const {createElement:h,Fragment,useState,useRef,useMemo,useLayoutEffect}=React
  const label=k=>Object.hasOwn(labels,k)?t(...labels[k]):String(k||'—')
  const bytes=n=>normal(n)?number(n)+t(' B',' Б'):'—'
  const line=(...values)=>h('small',null,values.filter(v=>v!==null&&v!==false&&v!==undefined&&v!=='').join(' · '))
  const ordinal=row=>label(row.role)+(normal(row.index)?' '+number(row.index+1):
    row.role==='parameter'?t(' (position unknown)',' (позиция неизвестна)'):'')
  const typeName=row=>row.type_name||t('Unknown type','Неизвестный тип')

  function IndexStatus({enabled,progress,state,begin,stop,stopping}){
    const {known,available,indexed,remaining,pending,partial,skipped,complete}=progress
    const running=state==='running',message=enabled?state:'disabled'
    return h('section',tag('declaration-progress',{className:'dpa-declaration-progress',
      'data-indexed':indexed,'data-available':available,'data-pending':pending,'data-remaining':remaining,
      'data-complete':complete,'aria-label':t('Declaration index','Индекс объявлений')}),
      h('div',{className:'dpa-head'},
        h('strong',null,t('Processed','Обработано'),' · ',number(indexed),' / ',number(available)),
        h('span',null,t('Left to index','Осталось обработать'),' · ',number(remaining)),
        h('span',null,t('Waiting for the engine','Ожидают движок'),' · ',number(pending)),
        enabled&&(running||remaining>0)&&button(stopping?t('Stopping…','Остановка…'):running?t('Stop','Остановить'):
          indexed?t('Continue indexing','Продолжить индексацию'):t('Build index','Создать индекс'),running?stop:begin,
          tag('declaration-run',{'aria-describedby':'dpa-index-note','data-running':running,disabled:!!stopping}))),
      h('small',{id:'dpa-index-note'},t('Uses saved results only. It does not start the engine.',
        'Используются сохранённые результаты. Движок не запускается.'),
        !complete&&!remaining&&!pending&&' '+t('The function inventory is still incomplete.',
          'Список функций пока неполный.')),
      h('div',{className:'dpa-head'},line(t('Known','Известно')+' '+number(known),
        t('Partial','Частично')+' '+number(partial),t('Bodies skipped','Пропущено тел')+' '+number(skipped),
        t('Logical index size','Расчётный объём индекса')+' '+size(progress.bytes)),
        h('small',tag('declaration-state',{role:'status','data-state':message,
          className:message&&!['running','caught-up'].includes(message)?'dpa-warn':''}),
          message&&t(...messages[message]))))
  }

  function Record({row,open,follow,navigate}){
    const {ref,kind,origin,type_key:key}=row
    const field=kind==='fields'
    const scope=ref.module_name||ref.module.slice(0,12)
    const action=(kind,key,name,caption,action)=>key?button(caption,()=>follow(kind,key,name,action),
      tag('declaration-'+kind,{className:'dpa-link',title:key,'data-key':key,'data-action':action,
        'aria-label':[caption,name,key.slice(0,12)].filter(Boolean).join(' · ')})):null
    const typeLink=(key,name,role,caption)=>action('types',key,name,
      caption||name||key?.slice(0,12),role)||h('span',null,caption||name||t('Unknown type','Неизвестный тип'))
    function variable(value,i){
      const tag='value-'+i
      return h('div',{key:tag,className:'dpa-actions'},
        h('span',null,ordinal(value),value.name?' · '+value.name:''),
        typeLink(value.type_key,value.type_name,tag),
        line(label(value.origin),value.scope&&label(value.scope),value.partial&&t('Partial','Частично')),
        action('uses',value.type_key,value.type_name,t('Occurrences','Упоминания'),tag+'-uses'))
    }
    function signature(){
      const count=value=>value==null?t('Unknown','Неизвестно'):number(value)
      const conflict=row.parameter_count>0&&/^[^()]*\(\s*void\s*\)\s*$/.test(row.signature)
      return h(Fragment,null,
        row.signature?h('div',{className:'dpa-signature'},
          line(t('Index signature','Сигнатура в индексе')),h('code',{dir:'ltr'},row.signature),
          /\bundefined\d*\b/.test(row.signature)&&line(t('Unresolved type','Тип не установлен'))):
          line(t('Signature unavailable','Нет сигнатуры')),
        conflict&&h('small',tag('declaration-conflict',{className:'dpa-warn'}),
          t('The index shows (void), but the body analysis found parameters. The original declaration is unknown.',
            'В индексе указано (void), но при анализе тела найдены параметры. Исходное объявление неизвестно.')),
        !!row.reasons.length&&h('small',{className:'dpa-warn'},row.reasons.map(label).join(' · ')),
        h('details',null,h('summary',null,t('Body analysis','По данным тела'),' · ',
          t('Parameters','Параметры'),' · ',count(row.parameter_count),
          '   /   ',t('Locals','Локальные переменные'),' · ',count(row.locals_count)),
          row.return?variable(row.return,-1):line(t('Return type unknown','Тип результата неизвестен')),
          ...row.parameters.map(variable)))
    }
    function definition(){
      const complex=['enum','struct','union','function'].includes(row.type_kind)
      return h(Fragment,null,
        h('div',{className:'dpa-actions'},h('strong',null,row.name||'—'),
          line(label(row.type_kind),bytes(row.size),label(row.scope),row.signed===true?t('Signed','Со знаком'):
            row.signed===false?t('Unsigned','Без знака'):'',row.type_kind==='array'&&
              (number(row.count)+' × '+bytes(row.element_size))),
          action('uses',key,row.name,t('Occurrences','Упоминания'),'uses'),
          action('fields',key,row.name,t('Access via parameter','Доступ через параметр'),'accesses')),
        row.debug&&line(t('Engine category hint','Метка категории движка'),row.debug,
          t('Symbol source unverified','Источник символа не проверен')),
        row.target_key&&h('div',{className:'dpa-actions'},label('target'),
          typeLink(row.target_key,'','target')),
        complex&&h('details',null,h('summary',null,
          row.type_kind==='enum'?t('Values','Значения'):row.type_kind==='function'?t('Prototype','Прототип'):
            t('Members','Поля'),' · ',number(row.count)),
          ...row.members.map((member,i)=>h('div',{className:'dpa-actions',key:i},
            h('code',null,'+',String(member.offset)),h('span',null,member.name||'—'),
            line(bytes(member.size),normal(member.bits)&&
              (t('Bits','Биты')+' '+number(member.bits)+' · +'+number(member.bit_offset))),
            typeLink(member.type_key,'','member-'+i))),
          ...(row.values||[]).map((value,i)=>h('code',{key:i,dir:'ltr'},value.name,' = ',value.value)),
          row.type_kind==='function'&&h(Fragment,null,
            h('div',{className:'dpa-actions'},label('return'),typeLink(row.return_key,'','return')),
            ...(row.arguments||[]).map((arg,i)=>h('div',{className:'dpa-actions',key:i},
              label('parameter')+' '+number(i+1),arg.name,typeLink(arg.type_key,'','arg-'+i))),
            row.variadic===true&&line(t('Variable argument list','Переменное число аргументов')))))
    }
    function occurrence(){
      return h(Fragment,null,
        h('div',{className:'dpa-actions'},
          h('strong',null,ordinal(row),row.name?' · '+row.name:''),
          typeLink(key,row.type_name,'type',typeName(row)),
          line(label(row.type_kind),bytes(row.size),row.scope&&label(row.scope)),
          action('uses',key,row.type_name,t('All occurrences','Все упоминания'),'uses')),
        row.owner_key&&h('div',{className:'dpa-actions'},t('In type','В типе'),
          typeLink(row.owner_key,row.owner_name,'owner'),normal(row.offset)&&h('code',null,'+',String(row.offset))))
    }
    function operation(){
      const layout=row.layout
      const path=layout&&layout.root+layout.path.map(part=>part.kind==='member'?'.'+(part.name||'?'):
        '['+part.index+(part.dynamic?' + i':'')+']').join('')
      return h(Fragment,null,
        h('div',{className:'dpa-actions'},h('strong',null,label(row.access),' · ',bytes(row.size)),
          h('code',null,label('parameter'),' ',number(row.parameter+1),' + ',String(row.offset),
            row.scale?' + i × '+row.scale:''),typeLink(key,row.type_name,'type',typeName(row)),
          action('uses',key,row.type_name,t('Occurrences','Упоминания'),'uses')),
        layout?h('div',{className:'dpa-actions'},h('code',null,path),line(label(layout.source),
          layout.status!=='exact'&&t('Index bounds unknown','Границы индекса не установлены'))):
          line(t('No verified member path','Привязка к полю не установлена')),
        line(row.operation,row.lines.map(n=>'L'+n).join(', '),
          row.read_write&&t('Read and write at this offset','Чтение и запись по смещению'),
          row.overlap&&t('Overlapping ranges','Пересекающиеся диапазоны')))
    }
    const title=field?row.opcode+' · '+row.address:ref.name||ref.rva
    return h('article',{role:'listitem','data-row':identity(row),'data-kind':kind,'data-module':ref.module,
      'data-rva':ref.rva,'data-origin':origin,'data-key':key,'data-address':field?row.address:undefined,
      onKeyDown:navigate},
      h('div',{className:'dpa-head'},h('div',{className:'dpa-actions'},
        button(title,open,tag('declaration-ref',{className:'dpa-link','data-action':'open',
          'aria-label':[field?t('Show instruction','Показать инструкцию'):t('Open function','Открыть функцию'),
            scope,field&&ref.name,title,ref.rva].filter(Boolean).join(' · ')})),
        line(field&&ref.name,scope,'RVA '+ref.rva,field?'High P-code':label(origin)),
        ref.status!=='ok'&&h('small',null,t('Function','Функция'),' · ',status(ref.status)),
        row.partial&&h('small',{className:'dpa-warn'},t('Incomplete record','Неполная запись')))),
      kind==='functions'?signature():kind==='types'?definition():kind==='uses'?occurrence():operation())
  }

// Progress is scoped to one project and module. A late POST may already
  // have published its batch, but it cannot trigger navigation or another job.
  function useIndex(path,module,refresh,visible){
    const owner=path+'|'+(module||'')
    const active=useRef(null)
    const [result,set]=useState({})
    useLayoutEffect(()=>()=>{
      active.current?.abort()
      active.current=null
    },[owner])
    function stop(){
      if(!active.current)return
      set(old=>({...old,stopping:true}))
      active.current.abort()
    }
    async function start(progress){
      if(active.current||!progress.remaining)return
      const task=new AbortController()
      active.current=task
      set({owner,state:'running',progress})
      let lastRead=null,lastTick=null,latest=progress
      const publish=step=>{
        if(task.signal.aborted||task!==active.current)return
        latest=step.progress
        const now=performance.now()
        if(lastTick===null||now-lastTick>=125){
          set({owner,state:'running',progress:step.progress})
          lastTick=now
        }
        if(lastRead===null||now-lastRead>=1400){
          refresh()
          lastRead=now
        }
      }
      let state
      try{
        state=await indexDeclarations({api,path,module,progress,signal:task.signal,publish})
      }catch(error){
        state=error?.deepProblem==='receipt'?'mismatch':error?.status===409?'stale':'failed'
      }
      if(active.current!==task)return
      active.current=null
      // Until the next read arrives, do not replace a confirmed result
      // with the stale counters that were visible when the POST finished.
      set({owner,state,progress:latest,until:visible.current})
      refresh()
    }
    return {...(result.owner===owner?result:{}),start,stop}
  }

  return function Declarations({path,view,go,visit,working,revision}){
    const {kind,q,focus,cursor,scope,all}=view
    const module=scopeOf(view)
    const title=useRef(),grid=useRef(),search=useRef(),handled=useRef(),requested=useRef(null)
    const [draft,type]=useState(q)
    const [attempt,tick]=useState(0)
    const renew=()=>tick(n=>n+1)
    const visible=useRef()
    const job=useIndex(path,module,renew,visible)
    const running=job.state==='running'
    const read=useRead(declarationURL(path,view),{revision:revision+':'+attempt,
      poll:data=>working&&!cursor&&!running&&data?.enabled&&!data.progress?.complete?3600:null})
    visible.current=read.data
    const page=useMemo(()=>{
      if(!read.data||read.error)return null
      try{return declarationPage(read.data,view)}catch{return null}
    },[read.data,read.error,view])
    const invalid=!!read.data&&!page&&!read.error
    const inputError=!query(draft)
    useLayoutEffect(()=>{
      if((read.error||invalid||page?.enabled===false)&&running)job.stop()
    },[read.error,invalid,page?.enabled,running])
    const rows=()=>[...grid.current?.querySelectorAll('[data-row]')||[]]
    const refOf=node=>node?.querySelector('[data-action=open]')
    const point=node=>{
      node?.focus({preventScroll:true})
      node?.scrollIntoView({block:'nearest'})
    }
    useLayoutEffect(()=>{type(q)},[view])
    useLayoutEffect(()=>{
      if(!page||handled.current===view)return
      handled.current=view
      const {anchor}=view
      const intent=requested.current
      requested.current=null
      const active=typeof document!=='undefined'&&document.activeElement
      if(active&&active.matches('input,textarea,select,[contenteditable=true]')&&
         (active!==search.current||!intent||draft!==q))return
      if(anchor){
        const row=rows().find(node=>node.dataset.row===anchor.id)
        const control=[...row?.querySelectorAll('[data-action]')||[]].find(el=>el.dataset.action===anchor.action)
        const details=control?.closest('details')
        if(details)details.open=true
        point(control||refOf(row)||search.current)
      }else if(intent==='first'||intent==='last'){
        point(refOf(rows().at(intent==='last'?-1:0))||search.current)
      }else if(intent==='search')point(search.current)
      else if(!intent)point(title.current)
    },[page,view])
    function capture(row,action){
      return {declarations:{...view,anchor:{id:identity(row),action}}}
    }
    function change(next,intent='search',origin){
      requested.current=intent
      go({declarations:next},'push',origin)
    }
    function filter(patch,intent,origin){
      change(declarationFilter(view,patch),intent,origin)
    }
    function refresh(){
      if(cursor)filter({})
      else renew()
    }
    function turn(forward){
      if(!page)return false
      const next=declarationTurn(view,page,forward)
      if(!next)return false
      change(next,forward?'first':'last')
      return true
    }
    function keys(e,index){
      if(e.shiftKey||e.ctrlKey||e.metaKey||e.altKey)return
      if(e.key==='Escape'){e.preventDefault();point(search.current);return}
      if(e.key==='ArrowLeft'||e.key==='ArrowRight'){
        if(turn(e.key==='ArrowRight'))e.preventDefault()
        return
      }
      const next=focusIndex(e.key,index,page.items.length)
      if(next==null)return
      e.preventDefault()
      point(refOf(rows()[next]))
    }
    function record(row,i){
      const open=()=>visit(row.ref,null,row.kind==='fields'?row.address:null,capture(row,'open'))
      const follow=(kind,key,name,action)=>filter({kind,q:'',focus:{module:row.ref.module,key,name:name||''}},
        'first',capture(row,action))
      return h(Record,{key:identity(row)+'|'+i,row,open,follow,navigate:e=>keys(e,i)})
    }
    const progress=running||page&&job.until===read.data?job.progress:page?.progress
    const missing=view.anchor&&page&&!page.items.some(row=>identity(row)===view.anchor.id)
    const notice={
      functions:t('Signatures come from the engine. The recorded source of each value is shown separately.',
        'Сигнатуры получены от движка. Для каждого значения отдельно указан источник.'),
      types:t('A matching type key describes a recorded shape in one image. It cannot establish the original source type.',
        'Ключ связывает записи об устройстве типа в одном образе. Тип в исходном коде может отличаться.'),
      uses:t('Occurrences link a type to recorded declarations. Model suggestions are unconfirmed.',
        'Здесь собраны упоминания типа в сохранённых объявлениях. Предположения модели не подтверждены.'),
      fields:t('Offsets are in bytes. One High P-code access can combine several instructions. Its size alone cannot identify a field. The type filter selects the base parameter.',
        'Смещения в байтах. Одно обращение High P-code может объединять несколько инструкций. Размера обращения недостаточно для подтверждения поля. Фильтр типа относится к базовому параметру.')
    }
    return h('section',tag('declarations',{className:'dpa-declarations','data-kind':kind,'data-module':module||'',
      'aria-labelledby':'dpa-declarations-title'}),
      h('div',{className:'dpa-head'},
        h('h2',{id:'dpa-declarations-title',tabIndex:-1,ref:title},t('Declarations','Объявления')),
        h('div',{className:'dpa-actions'},
          h('strong',null,module?scope.name||module.slice(0,12):t('All modules','Все модули')),
          scope&&button(all?t('Only ','Только ')+(scope.name||scope.id.slice(0,12)):t('All modules','Все модули'),
            ()=>filter({all:!all}),tag('declaration-scope',{className:'dpa-link',disabled:running}))),
        button(cursor?t('Refresh from start','Обновить с начала'):t('Refresh','Обновить'),refresh,
          tag('declaration-refresh',{disabled:read.loading}))),
      progress&&h(IndexStatus,{state:job.state,progress,enabled:running||page?.enabled,
        begin:()=>job.start(progress),stop:job.stop,stopping:job.stopping}),
      h('div',{className:'dpa-tabs',role:'group','aria-label':t('Declaration views','Разделы объявлений')},
        ...Object.entries(sections).map(([value,words])=>button(t(...words),
          ()=>{if(kind!==value)filter({kind:value},'keep')},
          tag('declarations-'+value,{key:value,'aria-pressed':kind===value})))),
      h('form',{className:'dpa-seek',role:'search',onSubmit:e=>{
        e.preventDefault()
        if(!inputError)filter({q:draft.trim()},'first')
      }},
        h('label',null,t('Find a name, type or signature','Поиск по имени, типу или сигнатуре'),
          h('input',tag('declaration-query',{ref:search,value:draft,spellCheck:false,autoComplete:'off',
            type:'search',maxLength:256,onChange:e=>type(e.target.value),'aria-invalid':inputError,
            onKeyDown:e=>{
              if(e.key==='ArrowDown'&&!e.shiftKey&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&draft===q&&page?.items.length){
                e.preventDefault()
                point(refOf(rows()[0]))
              }
            }}))),
        h('button',tag('declaration-search',{type:'submit',disabled:inputError}),t('Find','Найти')),
        (draft||q)&&button(t('Clear','Очистить'),()=>filter({q:''}),tag('declaration-clear',{className:'dpa-link'})),
        inputError&&h('small',{className:'dpa-warn',role:'status'},
          t('Use up to 128 printable characters.','До 128 печатных символов.'))),
      focus&&h('div',tag('declaration-filter',{className:'dpa-actions','data-key':focus.key,'data-module':focus.module}),
        h('strong',null,t('Type','Тип'),' · ',focus.name||focus.key.slice(0,12)),
        h('code',{title:focus.key},focus.key.slice(0,12)),
        button(t('Remove type filter','Снять фильтр типа'),()=>filter({focus:null}),{className:'dpa-link'})),
      h('small',null,notice[kind]),
      read.loading&&busy(),h(Failure,{error:read.error,retry:refresh}),
      invalid&&h('p',{role:'alert',className:'dpa-warn'},t(...messages.mismatch)),
      missing&&h('p',{role:'status',className:'dpa-warn'},t('The previous record is no longer on this page.',
        'Прежняя запись больше не видна на этой странице.')),
      page?.enabled&&h(Fragment,null,
        h('div',{className:'dpa-head'},
          button(t('Previous','Назад'),()=>turn(false),tag('declaration-prev',{disabled:!view.trail.length})),
          h('span',{role:'status'},t('On this page','На странице'),' · ',number(page.items.length),
            page.limited&&' · '+t('Scan limited','Просмотр ограничен')),
          button(page.items.length?t('Next','Далее'):t('Keep searching','Искать дальше'),()=>turn(true),
            tag('declaration-next',{disabled:!page.next}))),
        !page.items.length&&h('p',{className:'dpa-dim'},page.next||cursor?
          t('No matches on this page.','На этой странице совпадений нет.'):page.progress.indexed?
          t('No matches in the available records.','В доступных записях совпадений нет.'):progress.remaining?
          t('Build the index to browse saved declarations.','Создайте индекс, чтобы просмотреть сохранённые объявления.'):
          t('No saved results here yet.','Сохранённых результатов пока нет.')),
        cursor&&line(t('This page uses an earlier snapshot. Refresh from the start to include new results.',
          'Страница открыта по снимку. Обновите список с начала, чтобы увидеть новые записи.')),
        page.items.length>1&&line(t('↑ ↓ rows · ← → pages · Escape returns to search',
          '↑ ↓ строки · ← → страницы · Escape к поиску')),
        h('div',{ref:grid,role:'list','aria-label':t(...sections[kind])},...page.items.map(record))))
  }
}
