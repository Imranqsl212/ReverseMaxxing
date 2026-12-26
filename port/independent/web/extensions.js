// SPDX-License-Identifier: MIT
import {groups,states,compareBuilds,byteDelta,parseReport,exampleReport,functionCandidates,
  reportCatalog,reportKey,maxManifestBytes,runReport} from './release-diff.js'

const tr=(en,ru)=>document.documentElement.lang==='ru'?ru:en
const display=n=>n==null?'—':typeof n==='boolean'?(n?tr('Yes','Да'):tr('No','Нет')):
  typeof n==='number'?n.toLocaleString(document.documentElement.lang):String(n)
const change=n=>n==null?'—':(n>0?'+':'')+display(n)+' B'
const titles={
  sections:['Sections','Секции'],functions:['Functions','Функции'],imports:['Imports','Импорты'],
  exports:['Exports','Экспорты'],added:['Added','Добавлены'],removed:['Removed','Удалены'],
  moved:['Moved','Перемещены'],changed:['Changed','Изменены'],unknown:['Unverified','Не проверены'],
  same:['Index match','По индексу'],size:['Bytes','Байты'],digest:['SHA-256','SHA-256'],type:['Type','Тип'],
  rva:['Relative address','Относительный адрес'],offset:['File offset','Смещение в файле'],
  memory:['Virtual size','Виртуальный размер'],flags:['Flags','Флаги'],signature:['Signature','Сигнатура'],
  body:['Function bytes','Байты функции'],
  external:['External','Внешняя'],count:['Occurrences','Совпадения имени'],kind:['Object type','Тип объекта'],
  format:['Format','Формат'],architecture:['Architecture','Архитектура'],bits:['Bits','Разрядность'],
  order:['Byte order','Порядок байтов'],entry:['Entry RVA','Точка входа (RVA)'],debug:['Debug symbols','Отладочные символы'],
  sha256:['SHA-256','SHA-256'],duplicate:['Several entries share this name. No pair was inferred.','Имя повторяется. Пара не определена.'],
  partial:['The other index is missing or truncated.','Другой индекс отсутствует или неполон.'],
  missingFields:['Function details are incomplete. Check the address, size and signature on each side.',
    'Часть данных функции отсутствует. Сверьте адрес, размер и сигнатуру с каждой стороны.'],
  missingHash:['At least one section has no content checksum. Only metadata can be compared.',
    'Нет контрольной суммы содержимого одной из секций. Доступны только метаданные.']
}
const label=id=>tr(...titles[id])
const matchesId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(id)

function reportError(field){
  if(field==='definition')return tr(
    'This file contains output. Use Export definition to save an installable report.',
    'Это файл с результатами. Для установки нужен JSON из команды «Сохранить расширение».')
  const messages={
    '4096 B':['Select a definition up to 4,096 UTF-8 bytes. Use Export definition to transfer a report.',
      'Выберите описание до 4 096 байт в UTF-8. Для переноса отчёта нажмите «Сохранить расширение».'],
    'UTF-8':['Save the file as UTF-8.','Сохраните файл в UTF-8.'],
    JSON:['Check the JSON syntax.','Проверьте синтаксис JSON.'],
    manifest:['Use format, id, title, metrics and optionally exporter. Remove other fields.',
      'Оставьте format, id, title, metrics и при необходимости exporter. Удалите остальные поля.'],
    format:['Use rmx-report-v1.','Укажите rmx-report-v1.'],
    id:['Start with a–z and use up to 48 letters, digits, dots or hyphens.',
      'Начните с a–z. До 48 строчных латинских букв, цифр, точек или дефисов.'],
    metrics:['Use 1 to 8 metrics.','Добавьте от 1 до 8 метрик.'],
    group:['Use sections, functions, imports or exports.','Укажите sections, functions, imports или exports.'],
    operation:['Use count, or bytesDelta for sections or functions.',
      'Укажите count либо bytesDelta для sections или functions.'],
    statuses:['Use distinct statuses or omit this field.','Укажите разные статусы или уберите это поле.'],
    label:['Use 1–80 characters. Labels must be unique after trimming and NFC normalization.',
      'Укажите от 1 до 80 символов. Названия не должны совпадать после обрезки пробелов и нормализации NFC.'],
    contains:['Use a literal name fragment of 1–80 characters.','Укажите часть имени длиной от 1 до 80 символов.'],
    title:['Use 1–80 characters.','Укажите от 1 до 80 символов.'],
    exporter:['Use rmx-evidence-v1 with json or html.','Укажите rmx-evidence-v1 и формат json или html.']
  }
  const key=String(field).split('.').at(-1)
  if(Object.hasOwn(messages,key)){
    const hint=key==='statuses'?' '+states.join(', '):['title','label','contains'].includes(key)?
      tr(' Some symbols count as two UTF-16 units.',' Некоторые символы занимают две единицы UTF-16.'):''
    return field+' · '+tr(...messages[key])+hint
  }
  if(/^metrics\[\d+\]$/.test(field))return field+' · '+tr('Check the metric fields.','Проверьте поля метрики.')
  return tr('Check the file and try again.','Проверьте файл и повторите попытку.')
}

export async function readReportFile(file){
  if(file.size>maxManifestBytes)throw TypeError('4096 B')
  let bytes,source
  try{bytes=await file.arrayBuffer()}catch{throw Error('read')}
  if(bytes.byteLength>maxManifestBytes)throw TypeError('4096 B')
  try{source=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}catch{throw TypeError('UTF-8')}
  try{return parseReport(source)}
  catch(e){
    // A results file embeds a valid definition. Never install it implicitly.
    if((e.message==='manifest'||e.message==='format')&&
      ['rmx-report-results-v1','rmx-build-review-v1','rmx-evidence-v1'].includes(JSON.parse(source)?.format)){
      throw TypeError('definition')
    }
    throw e
  }
}

// Keep the original text for an exact comparison before writing. A broken
// wrapper must never activate a report, including an otherwise valid exporter.
function decodeSettings(raw,start=0){
  let entries
  try{
    entries=raw===null?[]:JSON.parse(raw)
    return {state:'ready',raw,items:reportCatalog(entries)}
  }catch{
    // A malformed list can exceed the catalog limit. Inspect at most one
    // page at a time and never replace the list with a visible subset.
    const readable=[],skipped=[],total=Array.isArray(entries)?entries.length:null
    const offset=Number.isSafeInteger(start)&&start>=0&&start<total?start:0
    for(let i=offset;i<Math.min(total,offset+8);i++){
      try{
        const [{report}]=reportCatalog([{report:entries[i]?.report,enabled:false}])
        readable.push({slot:i+1,report})
      }catch{skipped.push(i+1)}
    }
    let recovery=null
    if(total<=8&&!offset&&readable.length){
      try{recovery=reportCatalog(readable.map(({report})=>({report,enabled:false})))}
      catch{/* Duplicate IDs or an oversized list require individual export. */}
    }
    return {state:'damaged',raw,items:[],readable,skipped,recovery,total,offset}
  }
}

export function readReportSettings(storage){
  try{return decodeSettings((storage??localStorage).getItem(reportKey))}
  catch{return {state:'unavailable',items:[]}}
}

export function reportRecoveryPage(previous,step){
  if(previous.state!=='damaged'||(step!==1&&step!==-1))return previous
  const offset=previous.offset+step*8
  return offset<0||offset>=previous.total?previous:decodeSettings(previous.raw,offset)
}

// Ordinary edits cannot replace a damaged or inaccessible catalog. The
// recovery UI asks for confirmation before sending either explicit action.
export function changeReportSettings(previous,action,storage){
  let next
  if(previous.state==='ready'&&Array.isArray(action))next=action
  if(previous.state==='damaged'){
    if(action==='recover')next=previous.recovery
    if(action==='reset')next=[]
  }
  if(!next)return {error:'unavailable'}
  let items
  try{items=reportCatalog(next)}
  catch(e){return {error:e.message}}
  const raw=JSON.stringify(items)
  try{
    const target=storage??localStorage
    const current=target.getItem(reportKey)
    if(current!==previous.raw)return {error:'conflict',settings:decodeSettings(current)}
    target.setItem(reportKey,raw)
    return {settings:{state:'ready',raw,items}}
  }catch{return {error:'storage'}}
}

function settingsError(code,disabling){
  if(code==='conflict')return tr('The report list changed in another window. Review the updated list and try again.',
    'Список изменился в другом окне. Сверьте обновлённый список и повторите действие.')
  if(code==='8192 B'&&disabling)return tr(
    'Turning this off requires one more byte. The report “'+disabling+'” is still enabled in this window.',
    'Для записи не хватило одного байта. Отчёт «'+disabling+'» в этом окне по-прежнему включён.')
  if(code==='8192 B')return tr('Keep the list below 8,192 UTF-8 bytes. Shorten a definition or export and remove an unused one.',
    'Список должен занимать меньше 8 192 байт в UTF-8. Сократите описание или сохраните отдельно и удалите ненужный отчёт.')
  if(code==='8')return tr('Up to eight reports can be installed.','Можно установить не больше восьми отчётов.')
  if(code==='id')return tr('Report IDs must be unique.','У отчётов должны быть разные ID.')
  return tr('Could not save the report list. Check local storage and try again.',
    'Не удалось сохранить список отчётов. Проверьте доступ к локальному хранилищу и повторите действие.')
}

export async function readBuild(api,projectId,file,signal){
  if(!matchesId(file.id)||file.project_id!==projectId||file.status!=='ready')throw Error('selection')
  const path='/binaries/'+file.id
  const [binary,functions]=await Promise.all([api(path,{signal}),api(path+'/functions',{signal})])
  if(binary?.id!==file.id||binary.project_id!==projectId||binary.status!=='ready'||!binary.metadata)throw Error('selection')
  const engine=file.metadata?.analysis_engine
  if(binary.analysis_outdated||binary.analysis_missing||binary.sha256!==file.sha256||
     (engine!=null&&binary.metadata.analysis_engine!==engine))throw Object.assign(Error('analysis'),{status:409})
  if(!Array.isArray(functions))throw Error('functions')
  return {...binary,functions}
}

const normalize=s=>s.trim().normalize('NFKC').toLowerCase()
const relative=term=>/^0x[\da-f]{1,16}$/.test(term)?'0x'+BigInt(term).toString(16):null
export function matchingRows(group,filter,query){
  const term=normalize(query),address=relative(term)
  if(!term&&filter==='all')return group.rows
  return group.rows.filter(r=>{
    if(filter!=='all'&&r.status!==filter)return false
    return !term||(address&&(r.before?.rva===address||r.after?.rva===address))||
      [r.name,r.segment,r.before?.rva,r.after?.rva,r.before?.signature,r.after?.signature]
      .some(value=>value?.normalize('NFKC').toLowerCase().includes(term))
  })
}

const candidateTitle=c=>['RVA '+(c.rva??'—'),c.size==null?'—':c.size+' B',c.signature].filter(Boolean).join(' · ')
export function visibleCandidates(items,query){
  const term=normalize(query),address=relative(term)
  if(!term)return {visible:items.slice(0,60),count:items.length}
  // Keep an exact address reachable even when it follows 60 longer RVAs
  // with the same prefix. Only the first page needs to be held in memory.
  const exact=[],other=[]
  let count=0
  for(const item of items){
    if(address&&item.rva===address){
      if(exact.length<60)exact.push(item)
    }else if(normalize(candidateTitle(item)).includes(term)){
      if(other.length<60)other.push(item)
    }else continue
    count++
  }
  return {visible:exact.concat(other).slice(0,60),count}
}

// Only an unconfigured comparison has defaults. Replacing a missing explicit
// selection with the first file in the project silently changes the review.
export function selectedBuilds(ready,choice,binaryId){
  const find=id=>ready.find(f=>f.id===id)
  if(choice?.length===2&&choice.every(Boolean))return choice.map(id=>find(id)||{id,unavailable:'missing'})
  const b=find(binaryId)||ready.at(-1)
  return [ready.find(f=>f.id!==b?.id),b]
}

// Two ready files allow exactly one unordered pair. Fetch the two indexes
// alongside the notebook, but let its saved selection determine which pair
// may be displayed, edited or exported. A larger library must wait.
export function comparisonKeys(projectId,retry,count,a,b,loading){
  if(!a||!b||a.id===b.id||(loading&&count!==2))return {request:'',visible:''}
  const sides=[a,b].map(f=>[f.id,f.sha256,f.metadata?.analysis_engine,f.unavailable]).sort()
  const request=JSON.stringify([projectId,retry,...sides])
  return {request,visible:loading?'':request}
}

// A Studio selection is a local hint, never a new review or an exported field.
// Confirm its file, engine, exact entry and original name against the fresh pair.
export function comparisonFocus(selection,pair,comparison){
  if(!selection)return null
  const pc=value=>typeof value==='string'&&/^0x[\da-f]{1,16}$/i.test(value)?BigInt(value):null
  const address=pc(selection.address)
  if(address===null||!matchesId(selection.file)||!selection.name||typeof selection.name!=='string'||
     !/^[0-9a-f]{64}$/.test(selection.sha256)||!selection.projectId||!selection.engine||
     !Array.isArray(pair)||pair.length!==2||pair[0]?.id===pair[1]?.id)return {error:'stale'}
  if(pair.some(file=>file?.project_id!==selection.projectId))return {error:'stale'}
  const side=pair.findIndex(file=>file.id===selection.file)
  if(side<0)return {error:'other'}
  const file=pair[side]
  if(file.sha256!==selection.sha256||file.status!=='ready'||file.analysis_outdated||file.analysis_missing||
     file.metadata?.analysis_engine!==selection.engine||!Array.isArray(file.functions))return {error:'stale'}
  const named=file.functions.filter(fn=>pc(fn?.address)===address)
  if(named.length!==1)return {error:named.length?'duplicate':'stale'}
  const fn=named[0]
  if(fn.external||(fn.original_name??fn.name)!==selection.name||
     selection.body!=null&&(!/^[a-f0-9]{64}$/.test(selection.body)||fn.body_sha256!==selection.body))
    return {error:'stale'}
  const rows=comparison?.groups?.functions?.rows
  const row=Array.isArray(rows)&&rows.find(r=>r.name===selection.name)
  if(!row)return {error:'unmatched'}
  const value=side?row.after:row.before
  if(!value||value.name!==selection.name)return {error:'stale'}
  if(row.reason!=='duplicate'){
    const base=pc(file.metadata.imagebase)
    if(base===null||address<base||pc(value.rva)!==address-base)return {error:'stale'}
  }
  return {row,side:side?'B':'A',address:selection.address,sha256:selection.sha256}
}

export function createExtensions(React,{api,download,notify,reviews}){
  const {createElement:h,useState,useEffect,useMemo,useRef}=React
  const btn=(name,click,extra={})=>h('button',{type:'button',onClick:click,...extra},name)
  const save=(name,value)=>Promise.resolve().then(()=>download(name,JSON.stringify(value))).catch(notify)

  function Reports({comparison,settings,onUpdate}){
    const {items}=settings
    const [error,setError]=useState('')
    const [loading,setLoading]=useState(false)
    const [confirm,ask]=useState(null)
    const picker=useRef(null)
    const results=useMemo(()=>items.map(x=>x.enabled&&comparison?runReport(x.report,comparison):null),[items,comparison])
    const tight=useMemo(()=>{
      // In compact JSON each false is one byte longer than true. Check the
      // largest switch state with the same schema used for the actual write.
      if(!items.some(x=>x.enabled))return false
      try{reportCatalog(items.map(({report})=>({report,enabled:false})));return false}
      catch(e){return e.message==='8192 B'}
    },[items])
    function update(action,disabling){
      const result=changeReportSettings(settings,action)
      ask(null)
      if(result.settings)onUpdate(result.settings)
      setError(result.error?settingsError(result.error,disabling):'')
    }
    function recovery(){
      const retry=btn(tr('Reload list','Прочитать заново'),()=>{
        ask(null);setError('');onUpdate(readReportSettings())
      },{'data-review':'reload-reports'})
      if(settings.state==='unavailable')return h('div',{className:'rx-recovery'},
        h('p',{role:'alert'},tr('Cannot read local report settings. Check storage access and reload the list.',
          'Не удалось прочитать список отчётов. Проверьте доступ к хранилищу и прочитайте список заново.')),retry)
      const {readable,skipped,total,offset}=settings
      const recover=!!settings.recovery
      return h('div',{className:'rx-recovery'},
        h('p',{role:'alert'},tr('This list contains unreadable or incompatible data. The original list is unchanged. Its reports are inactive.',
          'В списке есть нечитаемые или несовместимые данные. Исходный список сохранён без изменений. Отчёты из него сейчас не используются.')),
        total>8?h('div',{className:'rx-actions'},
          btn('←',()=>onUpdate(reportRecoveryPage(settings,-1)),{disabled:!offset,'aria-label':tr('Previous page','Назад')}),
          h('output',null,(offset+1)+'–'+Math.min(total,offset+8)+' / '+total),
          btn('→',()=>onUpdate(reportRecoveryPage(settings,1)),{disabled:offset+8>=total,'aria-label':tr('Next page','Далее')}),
          h('span',null,tr('Readable on this page','Доступно на этой странице')+' · '+readable.length)):
          total!==null&&h('p',null,tr('Readable definitions','Доступные описания')+' · '+readable.length+' / '+total),
        skipped.length>0&&h('p',null,tr('Unreadable positions','Номера нечитаемых записей')+' · '+skipped.join(', ')),
        readable.length>0&&h('ol',null,...readable.map(({slot,report})=>h('li',{key:slot,value:slot},
          h('div',{className:'rx-actions'},h('strong',null,report.title),h('code',null,report.id),
            btn(tr('Export definition','Сохранить расширение'),()=>save(report.id+'-'+slot+'.json',report),
              {'data-review':'rescue-report'}))))),
        total>8?h('p',null,tr(
          'This list has more than eight entries. Export readable reports from every page before resetting.',
          'В списке больше восьми записей. Перед сбросом сохраните доступные отчёты со всех страниц.')):
          !recover&&readable.length>0&&h('p',null,tr(
          'These definitions cannot share one list. Export them separately and check duplicate IDs and size limits.',
          'Эти описания нельзя вернуть одним списком. Сохраните их отдельно и проверьте совпадения ID и ограничения размера.')),
        confirm===settings?h('div',{className:'rx-recovery-confirm'},
          h('p',{role:'alert'},recover?tr(
            'Replace the original list? Only the readable definitions above will remain. All will start disabled.',
            'Заменить исходный список? Останутся только перечисленные выше описания. Все отчёты будут отключены.'):
            tr('Delete the original list? All stored report definitions will be lost.',
              'Удалить исходный список? Все сохранённые в нём описания отчётов будут потеряны.')),
          h('div',{className:'rx-actions'},
            btn(tr('Cancel','Отмена'),()=>ask(null),{autoFocus:true,'data-review':'cancel-recovery'}),
            btn(recover?tr('Confirm recovery','Подтвердить восстановление'):tr('Confirm reset','Подтвердить сброс'),
              ()=>update(recover?'recover':'reset'),{'data-review':'confirm-recovery'}))):
          h('div',{className:'rx-actions'},retry,
            btn(recover?tr('Recover readable reports…','Восстановить доступные отчёты…'):
              tr('Reset unreadable report list…','Сбросить нечитаемый список…'),()=>ask(settings),{'data-review':'recover-reports'})))
    }
    function add(report,enabled=false){
      if(items.some(x=>x.report.id===report.id)){
        setError(tr('That ID is already installed. Use a different ID or export the existing definition before replacing it.',
          'Такой ID уже установлен. Задайте другой ID или сохраните текущее расширение перед заменой.'))
      }else update([...items,{report,enabled}])
    }
    async function read(event){
      const input=event.currentTarget,file=input.files[0]
      input.value=''
      if(!file)return
      setLoading(true);setError('')
      try{
        const report=await readReportFile(file)
        if(input.isConnected)add(report)
      }catch(e){
        setError(e.message==='read'?tr('Could not read the file. Select it again.','Не удалось прочитать файл. Выберите его заново.'):
          tr('Invalid report','Некорректный отчёт')+' · '+reportError(e.message))
      }
      finally{setLoading(false)}
    }
    return h('section',{className:'rx-reports','data-review':'reports'},
      h('header',null,h('h2',null,tr('Report extensions','Расширения отчётов')),
        h('span',{className:'rx-dim'},settings.state==='ready'?'SDK v1 · '+items.length+' / 8':'SDK v1')),
      h('p',null,tr('Import a JSON definition up to 4 KiB. Check its metrics, then enable it. Reports use the comparison in memory. No scripts or network access.',
        'Импортируйте JSON до 4 КиБ. Проверьте метрики и включите отчёт. Расширения используют данные сравнения в памяти. Скрипты и сеть недоступны.')),
      settings.state!=='ready'?recovery():
        h('div',{className:'rx-actions'},
          h('input',{type:'file',accept:'.json,application/json',ref:picker,onChange:read,hidden:true,'data-review':'manifest'}),
          btn(tr('Import JSON','Загрузить JSON'),()=>picker.current.click(),{className:'primary',disabled:loading||items.length===8,'data-review':'import'}),
          btn(tr('Add example','Добавить пример'),()=>add(exampleReport(document.documentElement.lang==='ru'),true),
            {disabled:loading||items.length===8||items.some(x=>x.report.id==='build-health'),'data-review':'example'}),
          btn(tr('Save example','Скачать пример'),()=>save('build-health.json',exampleReport(document.documentElement.lang==='ru')))),
      items.length===8&&h('p',{role:'status'},settingsError('8')),
      tight&&h('p',{role:'status',className:'rx-warning'},tr(
        'There is too little space to save all reports as disabled. Export a definition, then remove it to free space.',
        'В списке не хватит места для отключения всех отчётов. Сохраните одно расширение отдельно, затем удалите его из списка.')),
      error&&h('p',{role:'alert'},error),
      ...items.map(({report,enabled},i)=>h('article',{key:report.id,'data-report':report.id},
        h('header',null,h('h3',null,report.title),h('code',null,report.id),
          h('label',null,h('input',{type:'checkbox',checked:enabled,disabled:loading,
            onChange:()=>update(items.map((x,j)=>i===j?{report,enabled:!enabled}:x),enabled?report.id:null)}),
            tr('Enabled','Включено'))),
        report.exporter&&h('p',null,tr('Manual export in Review','Ручной экспорт в разборе')+' · '+report.exporter.output.toUpperCase()),
        h('div',{className:'rx-cards'},...report.metrics.map((metric,k)=>{
          const result=results[i]?.metrics[k]
          const value=!result?'—':result.value==null?tr('Unavailable','Недоступно'):
            result.operation==='count'?display(result.value):change(result.value)
          return h('div',{key:k},h('span',null,metric.label),
            h('strong',null,value),
            h('small',null,[label(metric.group),metric.operation==='count'?tr('Count','Количество'):tr('Byte delta','Разница в байтах'),
              metric.statuses?metric.statuses.map(label).join(', '):tr('All statuses','Все статусы'),
              metric.contains&&tr('Name contains “'+metric.contains+'”','Имя содержит «'+metric.contains+'»')].filter(Boolean).join(' · ')),
            result?.partial&&h('small',{className:'rx-partial'},tr('Partial data','Неполные данные')))
        })),
        h('div',{className:'rx-actions'},
          btn(tr('Export definition','Сохранить расширение'),()=>save(report.id+'.json',report)),
          btn(tr('Save results','Сохранить результаты'),()=>save(report.id+'-results.json',{
            format:'rmx-report-results-v1',before:comparison.before.sha256,after:comparison.after.sha256,
            definition:report,results:results[i]}),{disabled:!results[i]}),
          btn(tr('Remove','Удалить'),()=>update(items.filter((_,j)=>j!==i)),{disabled:loading})))))
  }

  function Details({a,b,fields}){
    return h('dl',{className:'rx-details'},...fields.map(field=>
      h('div',{key:field,className:a?.[field]!==b?.[field]?'rx-different':''},
        h('dt',null,label(field)),h('dd',null,display(a?.[field])),h('dd',null,display(b?.[field])))))
  }
  function CandidatePair({pair,row,open,cancel}){
    const [choice,setChoice]=useState(['',''])
    const [query,filter]=useState(['',''])
    const candidates=useMemo(()=>pair.map((build,i)=>row[i?'after':'before']?.count?
      functionCandidates(build,row.name):null),[pair,row])
    const replace=(values,i,value)=>values.map((x,j)=>i===j?value:x)
    const ready=candidates.every((items,i)=>!items||items.some(item=>item.selectable&&item.rva===choice[i]))
    return h('div',{className:'rx-candidates','data-review':'candidates'},
      h('p',null,tr('Several functions share this name. Choose by relative address and signature. A location with no unique address cannot be opened.',
        'Имя повторяется. Выберите функцию по относительному адресу и сигнатуре. Запись без уникального адреса открыть нельзя.')),
      ...candidates.map((items,i)=>{
        if(!items)return null
        const {visible,count}=visibleCandidates(items,query[i])
        return h('div',{key:i,className:'rx-actions'},
          h('strong',null,'AB'[i]+' · '+pair[i].sha256.slice(0,12)),
          items.length>60&&h('input',{type:'search',maxLength:128,value:query[i],
            'aria-label':'AB'[i]+' · '+tr('Filter candidates','Фильтр совпадений'),
            placeholder:tr('RVA or signature','RVA или сигнатура'),onChange:e=>{
              filter(replace(query,i,e.target.value));setChoice(replace(choice,i,''))
            }}),
          h('select',{value:choice[i],autoFocus:i===candidates.findIndex(Boolean),
            'aria-label':'AB'[i]+' · '+tr('Select a function','Выберите функцию'),'data-review':'candidate-'+i,
            onChange:e=>setChoice(replace(choice,i,e.target.value))},
            h('option',{value:''},tr('Select a function','Выберите функцию')+' · '+visible.length+' / '+count),
            ...visible.map((c,k)=>h('option',{key:k,disabled:!c.selectable,value:c.rva||'!'+k},candidateTitle(c)))))
      }),
      h('div',{className:'rx-actions'},
        btn(tr('Review selected locations','Разобрать выбранные позиции'),()=>open(choice),{disabled:!ready,'data-review':'candidate-open'}),
        btn(tr('Keep unresolved','Оставить открытым вопросом'),()=>open(),{'data-review':'candidate-skip'}),
        btn(tr('Cancel','Отмена'),cancel)))
  }
  function Results({comparison,pair,openReview,selection}){
    const [tracking,track]=useState(!!selection)
    const current=useMemo(()=>tracking?comparisonFocus(selection,pair,comparison):null,[tracking,selection,pair,comparison])
    const [kind,setKind]=useState(selection?'functions':'sections')
    const [filter,setFilter]=useState('all')
    const [query,setQuery]=useState('')
    const [page,setPage]=useState(0)
    const [choosing,choose]=useState(null)
    const list=useRef(null),focus=useRef(null)
    const group=comparison.groups[kind]
    const rows=useMemo(()=>current?(current.row?[current.row]:[]):matchingRows(group,filter,query),
      [current,group,filter,query])
    const notice=useRef(null),arrived=useRef(false)
    useEffect(()=>{
      if(!current||arrived.current)return
      const node=list.current?.querySelector('summary')||notice.current
      if(!node)return
      arrived.current=true
      node.focus({preventScroll:true})
      node.scrollIntoView({block:'nearest',inline:'nearest'})
    },[current])
    const perPage=60,index=Math.min(page,Math.max(0,Math.ceil(rows.length/perPage)-1)),offset=index*perPage
    useEffect(()=>{choose(null)},[rows,index])
    useEffect(()=>{
      if(focus.current!==null){
        list.current?.querySelectorAll('summary')[focus.current]?.focus()
        focus.current=null
      }
    },[index])
    const start=(row,second,node)=>{
      if(kind!=='functions'||row.reason!=='duplicate')return openReview(kind,row,second)
      node.open=true
      choose({row,second,node})
    }
    const a=group.before,b=group.after
    const comparisonLabel=comparison.identical===null?tr('Checksum unavailable','Нет контрольной суммы'):
      comparison.identical?tr('File hashes match','Хеши файлов совпадают'):tr('File hashes differ','Хеши файлов различаются')
    const columns=[tr('Attribute','Параметр'),tr('Baseline','Исходная'),tr('Candidate','Новая')]
    return h('section',{className:'rx-results','data-review':'results'},
      h('details',{className:'rx-meta'},
        h('summary',null,h('strong',null,comparisonLabel),
          h('span',null,[comparison.before.format,comparison.before.architecture].filter(Boolean).join(' ')+' → '+
            [comparison.after.format,comparison.after.architecture].filter(Boolean).join(' ')),
          h('span',null,comparison.before.size!=null&&comparison.after.size!=null?change(comparison.after.size-comparison.before.size):'—'),
          h('span',null,tr('File details','Сведения о файлах'))),
        h('div',{className:'rx-columns'},...columns.map(v=>h('span',{key:v},v))),
        h(Details,{a:comparison.before,b:comparison.after,fields:['size','sha256','format','architecture','bits','order','kind','entry','debug']})),
      h('div',{className:'rx-tabs'},...groups.map(g=>{
        const set=comparison.groups[g]
        return btn([label(g),h('small',{key:'n'},display(set.before.total)+' → '+display(set.after.total))],
          ()=>{track(false);setKind(g);setFilter('all');setPage(0);setQuery('')},{key:g,'aria-pressed':g===kind,'data-group':g})
      })),
      (a.clipped||b.clipped)&&h('p',{className:'rx-warning'},tr(
        'An index is missing or truncated. Unmatched entries from the other build cannot be confirmed.',
        'Один индекс отсутствует или неполон. Уникальность записей другой сборки не подтверждена.')),
      (a.unnamed||b.unnamed)?h('p',null,tr('Excluded unnamed or generated entries','Исключены записи без имён и с автоименами')+
        ' · '+display(a.unnamed)+' → '+display(b.unnamed)+(kind==='functions'?' · '+display(a.unnamedSize)+' → '+display(b.unnamedSize)+' B':'')):null,
      current&&h('div',{className:'rx-selection',ref:notice,tabIndex:-1,'data-review':'selection'},
        current.error?h('p',{role:'alert'},current.error==='other'?
          tr('The selected file is outside this pair. Choose it in the build selectors.',
            'В этой паре нет открытого файла. Выберите его в списке сборок.'):
          current.error==='duplicate'?tr('Several functions share this address. Open a unique entry in Studio.',
            'По этому адресу несколько функций. Откройте однозначную запись в Studio.'):
          current.error==='unmatched'?tr('No indexed name for this function. Check the files or browse all records.',
            'Имени этой функции нет в индексе. Проверьте файлы или посмотрите все записи.'):
          tr('The Studio selection no longer matches the index. Reopen the function.',
            'Выбор в Studio больше не совпадает с индексом. Откройте функцию заново.')):
          h('div',null,h('code',{title:current.sha256},'Studio · '+current.side+' · '+current.sha256.slice(0,12)+' · '+current.address),
            h('p',null,current.row.reason==='duplicate'?label('duplicate'):
              tr('R opens the review. Check both builds before drawing conclusions.',
                'R открывает разбор. Сверьте обе сборки перед выводом.'))),
        btn(tr('All functions','Все функции'),()=>track(false),{'data-review':'all-functions'})),
      h('div',{className:'rx-filters'},
        h('select',{'aria-label':tr('Change','Изменение'),value:filter,onChange:e=>{track(false);setFilter(e.target.value);setPage(0)}},
          h('option',{value:'all'},tr('All records','Все записи')+' · '+display(group.rows.length)),
          ...states.map(id=>h('option',{key:id,value:id},label(id)+' · '+display(group.counts[id])))),
        h('input',{type:'search',maxLength:128,value:query,onChange:e=>{track(false);setQuery(e.target.value);setPage(0)},
          placeholder:tr('Name, RVA or signature','Имя, RVA или сигнатура'),'aria-label':tr('Filter by name','Фильтр по имени')}),
        h('output',null,rows.length?(offset+1)+'–'+Math.min(rows.length,offset+perPage)+' / '+display(rows.length):'0'),
        btn('←',()=>setPage(index-1),{disabled:!index,'aria-label':tr('Previous page','Назад')}),
        btn('→',()=>setPage(index+1),{disabled:offset+perPage>=rows.length,'aria-label':tr('Next page','Далее')})),
      h('p',null,kind==='sections'?tr('Checksums cover stored section bytes. Older projects and zero-fill sections may lack a checksum.',
        'Хеш учитывает сохранённые байты секции. Для старых проектов и секций без данных хеша может не быть.'):
        tr('Compares indexed names, locations, signatures and complete function bodies when available. Index matches do not establish identical behavior.',
          'Сравниваются имена, позиции, сигнатуры и, при наличии, полные тела функций. Совпадение записей не доказывает одинаковое поведение.')),
      !rows.length?h('p',{role:'status'},tr('No matching records.','Нет подходящих записей.')):
        h('div',{className:'rx-list',ref:list},...rows.slice(offset,offset+perPage).map((row,i)=>{
          const {before,after,status}=row
          const fields=['count','size','digest','memory','type','flags','offset','rva','signature','external'].filter(
            key=>before?.[key]!=null||after?.[key]!=null)
          return h('details',{key:JSON.stringify([kind,filter,query,index,row.segment,row.name]),'data-change':status,
            onKeyDown:e=>{
              if(e.target.tagName!=='SUMMARY'||e.altKey||e.ctrlKey||e.metaKey||e.nativeEvent.isComposing)return
              if(e.code==='KeyR'){e.preventDefault();start(row,e.shiftKey,e.currentTarget)}
              if(e.key==='ArrowDown'||e.key==='ArrowUp'){
                e.preventDefault()
                const down=e.key==='ArrowDown'
                const other=down?e.currentTarget.nextElementSibling:e.currentTarget.previousElementSibling
                if(other)other.querySelector('summary')?.focus()
                else if(down?offset+i+1<rows.length:index>0){
                  focus.current=down?0:perPage-1
                  setPage(index+(down?1:-1))
                }
              }
            }},
            h('summary',null,h('span',{className:'rx-badge'},label(status)),
              h('code',null,(row.segment?row.segment+' / ':'')+(row.name||tr('(unnamed)','(без имени)'))),
              h('span',{className:'rx-fields'},row.fields.map(label).join(' · ')||'—'),
              h('span',{className:'rx-amount'},change(byteDelta(row))),
              btn(tr('Review','Разобрать'),e=>{e.preventDefault();e.stopPropagation();start(row,e.shiftKey,e.currentTarget.closest('details'))},
                {'data-review':'start',title:tr('R · Review both sides. Shift+R · Second tab','R · Обе стороны. Shift+R · Вторая вкладка')})),
            choosing?.row===row?h(CandidatePair,{pair,row,
              open:choices=>{choose(null);openReview(kind,row,choosing.second,choices)},
              cancel:()=>{choose(null);choosing.node.querySelector('summary')?.focus()}}):
              row.reason&&h('p',{className:'rx-warning'},label(row.reason)),
            row.fields.includes('body')&&h('p',{className:'rx-warning'},tr(
              'The loaded function bytes differ. Address relocations can change these bytes. Check the instructions and the example.',
              'Байты загруженной функции различаются. Причиной могут быть перемещения адресов. Сверьте инструкции и пример.')),
            h('div',{className:'rx-columns'},...columns.map(v=>h('span',{key:v},v))),
            h(Details,{a:before,b:after,fields}))
        })))
  }

  return function Extensions({files,projectId,binaryId,openLibrary,addFile,selection,initialPair}){
    const ready=files.filter(f=>f.project_id===projectId&&f.status==='ready'&&matchesId(f.id))
    const [choice,setChoice]=useState(()=>initialPair||['',''])
    const [loaded,setLoaded]=useState(null)
    const [retry,setRetry]=useState(0)
    const [reports,setReports]=useState(false)
    const [settings,setSettings]=useState(()=>readReportSettings())
    useEffect(()=>{
      const refresh=event=>{
        if(event.key===reportKey||event.key===null)setSettings(readReportSettings())
      }
      window.addEventListener('storage',refresh)
      return ()=>window.removeEventListener('storage',refresh)
    },[])
    const book=reviews.useBook(projectId,setChoice)
    const ids=choice.every(Boolean)?choice:book.card?.files
    const [a,b]=selectedBuilds(ready,ids,binaryId)
    // Reversing an already loaded pair changes direction only. There is
    // no reason to fetch both files and both indexes again.
    const {request,visible:identity}=comparisonKeys(projectId,retry,ready.length,a,b,book.status==='loading')
    const current=identity&&loaded?.identity===identity?loaded:null
    const pair=useMemo(()=>current?.pair&&(current.pair[0].id===a.id?current.pair:[...current.pair].reverse()),[current,a?.id])
    const indexes=useMemo(()=>pair&&compareBuilds(...pair),[pair])
    // Keep the surviving side readable, but never export an incomplete pair
    // or report counts against an invented empty build.
    const comparison=pair?.every(file=>!file.unavailable)?indexes:null
    const openReview=(group,row,second,choices)=>book.start(pair,group,row,second,choices)
    useEffect(()=>{
      if(!request){setLoaded(null);return}
      const controller=new AbortController(),{signal}=controller
      Promise.all([a,b].map(file=>file.unavailable?file:readBuild(api,projectId,file,signal)
        .catch(e=>({id:file.id,unavailable:e.status===409?'stale':e.status===404?'missing':'partial'})))).then(pair=>{
        const error=pair.some(f=>f.unavailable==='stale')?'stale':pair.some(f=>f.unavailable==='partial')?'partial':null
        if(!signal.aborted)setLoaded({identity:request,pair,error})
      })
      return ()=>controller.abort()
    },[request])
    function picker(first){
      const item=first?a:b
      return h('label',null,first?tr('Baseline','Исходная сборка'):tr('Candidate','Новая сборка'),
        h('select',{value:item.id,onChange:e=>{
          const id=e.target.value
          setChoice(id===(first?b:a).id?[b.id,a.id]:first?[id,b.id]:[a.id,id])
        },'data-review':first?'before':'after'},
        item.unavailable&&h('option',{disabled:true,value:item.id},tr('Unavailable','Недоступно')+' · '+item.id.slice(0,8)),
        ...ready.map(file=>h('option',{key:file.id,value:file.id},file.name+' · '+file.sha256?.slice(0,8)+' · '+file.id.slice(0,5)))))
    }
    return h('section',{className:'rx-review','data-review':'workspace'},
      h('div',{className:'rx-body'},
        h('header',null,h('h1',null,tr('Build comparison','Сравнение сборок')),
          h('div',{className:'rx-actions'},
            btn(tr('Extensions','Расширения'),()=>setReports(!reports),{'aria-expanded':reports,'data-review':'extensions'}),
            btn(tr('Save comparison','Сохранить сравнение'),()=>save('build-review.json',comparison),
              {disabled:!comparison,className:'primary','data-review':'export'}))),
        reports&&h(Reports,{comparison,settings,onUpdate:setSettings}),
        ready.length<2?h('div',{className:'rx-start'},
          h('h2',null,tr('Choose two builds in one project','Выберите две сборки в одном проекте')),
          h('p',null,tr('Add two files and wait until both are ready. Return here to compare them locally.',
            'Добавьте два файла и дождитесь окончания анализа. Вернитесь сюда для локального сравнения.')),
          h('div',{className:'rx-actions'},btn(tr('Open library','Открыть библиотеку'),openLibrary),
            !!projectId&&btn(tr('Add file','Добавить файл'),addFile,{className:'primary'}))):
          h('div',{className:'rx-pair'},picker(true),
            btn('⇄',()=>setChoice([b.id,a.id]),{'aria-label':tr('Swap builds','Поменять местами'),'data-review':'swap'}),picker(false)),
        projectId&&h(reviews.Desk,{book,pair,comparison:indexes,catalog:settings.items,retry:()=>setRetry(i=>i+1),files:ready}),
        !!identity&&(comparison?h(Results,{comparison,pair,openReview,selection,key:identity}):current?.error?
          h('p',{role:'alert'},current.error==='stale'?
            tr('A selected file or its analysis changed. Run analysis again and reopen the comparison.',
              'Файл или его анализ изменился. Повторите анализ и заново откройте сравнение.'):
            tr('Could not read a selected file.','Не удалось прочесть выбранный файл.'),' ',
            btn(tr('Retry','Повторить'),()=>setRetry(retry+1))):
          current?h('p',{className:'rx-warning'},tr('A selected build is unavailable. Select its matching record to restore the pair.',
            'Одна из выбранных сборок недоступна. Для восстановления пары выберите соответствующую запись.')):
          h('p',{role:'status'},tr('Reading build indexes…','Читаем данные сборок…')))))
  }
}
