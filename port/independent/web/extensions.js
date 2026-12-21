// SPDX-License-Identifier: MIT
import {groups,states,compareBuilds,byteDelta,parseReport,exampleReport,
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
  external:['External','Внешняя'],count:['Occurrences','Совпадения имени'],kind:['Object type','Тип объекта'],
  format:['Format','Формат'],architecture:['Architecture','Архитектура'],bits:['Bits','Разрядность'],
  order:['Byte order','Порядок байтов'],entry:['Entry RVA','Точка входа (RVA)'],debug:['Debug symbols','Отладочные символы'],
  sha256:['SHA-256','SHA-256'],duplicate:['Several entries share this name. No pair was inferred.','Имя повторяется. Пара не определена.'],
  partial:['The other index is missing or truncated.','Другой индекс отсутствует или неполон.'],
  missingHash:['At least one section has no content checksum. Only metadata can be compared.',
    'Нет контрольной суммы содержимого одной из секций. Доступны только метаданные.']
}
const label=id=>tr(...titles[id])
const matchesId=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,160}$/.test(id)

export async function readBuild(api,projectId,file,signal){
  if(!matchesId(file.id)||file.project_id!==projectId||file.status!=='ready')throw Error('selection')
  const path='/binaries/'+file.id
  const [binary,functions]=await Promise.all([api(path,{signal}),api(path+'/functions',{signal})])
  if(binary?.id!==file.id||binary.project_id!==projectId||binary.status!=='ready'||
    binary.sha256!==file.sha256||!binary.metadata)throw Error('selection')
  if(!Array.isArray(functions))throw Error('functions')
  return {...binary,functions}
}

export function createExtensions(React,{api,download,notify,reviews}){
  const {createElement:h,useState,useEffect,useMemo,useRef}=React
  const btn=(name,click,extra={})=>h('button',{type:'button',onClick:click,...extra},name)
  const save=(name,value)=>Promise.resolve().then(()=>download(name,JSON.stringify(value))).catch(notify)
  // Preference storage holds validated definitions and toggles only, never file data.
  let saved=[],restoreFailed=false
  try{
    const raw=localStorage.getItem(reportKey)
    if(raw)saved=reportCatalog(JSON.parse(raw))
  }catch{restoreFailed=true}

  function Reports({comparison,onUpdate}){
    const [items,setItems]=useState(saved)
    const [error,setError]=useState('')
    const [loading,setLoading]=useState(false)
    const picker=useRef(null)
    const results=useMemo(()=>items.map(x=>x.enabled&&comparison?runReport(x.report,comparison):null),[items,comparison])
    function update(list){
      try{
        const catalog=reportCatalog(list)
        localStorage.setItem(reportKey,JSON.stringify(catalog))
        saved=catalog
        restoreFailed=false
        setItems(catalog)
        onUpdate(catalog)
        setError('')
      }catch(e){setError(tr('Could not save the report list. Check storage, unique IDs and the 8 KiB limit.',
        'Не удалось сохранить список. Проверьте хранилище, уникальность ID и ограничение 8 КиБ.'))}
    }
    function add(report,enabled=false){
      if(items.some(x=>x.report.id===report.id)){
        setError(tr('That ID is already installed. Remove it first to replace it.',
          'Такой ID уже установлен. Сначала удалите предыдущую версию.'))
      }else update([...items,{report,enabled}])
    }
    async function read(event){
      const input=event.currentTarget,file=input.files[0]
      input.value=''
      if(!file)return
      setLoading(true)
      try{
        if(file.size>maxManifestBytes)throw Error('4096 B')
        const report=parseReport(await file.text())
        if(input.isConnected)add(report)
      }catch(e){setError(tr('Invalid report','Некорректный отчёт')+' · '+e.message)}
      finally{setLoading(false)}
    }
    return h('section',{className:'rx-reports','data-review':'reports'},
      h('header',null,h('h2',null,tr('Report extensions','Расширения отчётов')),
        h('span',{className:'rx-dim'},'SDK v1 · '+items.length+' / 8')),
      h('p',null,tr('Import a JSON definition up to 4 KiB. Check its metrics, then enable it. Reports use the comparison in memory. No scripts or network access.',
        'Импортируйте JSON до 4 КиБ. Проверьте метрики и включите отчёт. Расширения используют данные сравнения в памяти. Скрипты и сеть недоступны.')),
      restoreFailed?btn(tr('Reset unreadable report list','Сбросить нечитаемый список отчётов'),()=>update([])):
        h('div',{className:'rx-actions'},
          h('input',{type:'file',accept:'.json,application/json',ref:picker,onChange:read,hidden:true,'data-review':'manifest'}),
          btn(tr('Import JSON','Загрузить JSON'),()=>picker.current.click(),{className:'primary',disabled:loading||items.length===8,'data-review':'import'}),
          btn(tr('Add example','Добавить пример'),()=>add(exampleReport(document.documentElement.lang==='ru'),true),
            {disabled:loading||items.length===8||items.some(x=>x.report.id==='build-health'),'data-review':'example'}),
          btn(tr('Save example','Скачать пример'),()=>save('build-health.json',exampleReport()))),
      error&&h('p',{role:'alert'},error),
      ...items.map(({report,enabled},i)=>h('article',{key:report.id,'data-report':report.id},
        h('header',null,h('h3',null,report.title),h('code',null,report.id),
          h('label',null,h('input',{type:'checkbox',checked:enabled,disabled:loading,
            onChange:()=>update(items.map((x,j)=>i===j?{report,enabled:!enabled}:x))}),
            tr('Enabled','Включено'))),
        report.exporter&&h('p',null,tr('Manual export in Review','Ручной экспорт в разборе')+' · '+report.exporter.output.toUpperCase()),
        h('div',{className:'rx-cards'},...report.metrics.map((metric,k)=>{
          const result=results[i]?.metrics[k]
          return h('div',{key:k},h('span',null,metric.label),
            h('strong',null,result?(result.operation==='count'?display(result.value):change(result.value)):'—'),
            h('small',null,[label(metric.group),metric.operation==='count'?tr('Count','Количество'):tr('Byte delta','Разница в байтах'),
              ...(metric.statuses||[]).map(label),metric.contains,result?.partial&&tr('Partial','Неполные данные')].filter(Boolean).join(' · ')))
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
  function Results({comparison,openReview}){
    const [kind,setKind]=useState('sections')
    const [filter,setFilter]=useState('all')
    const [query,setQuery]=useState('')
    const [page,setPage]=useState(0)
    const group=comparison.groups[kind]
    const rows=useMemo(()=>{
      const term=query.trim().toLowerCase()
      return group.rows.filter(r=>(filter==='all'||r.status===filter)&&
        (!term||(r.name+' '+(r.segment||'')).toLowerCase().includes(term)))
    },[group,filter,query])
    const perPage=60,offset=page*perPage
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
          ()=>{setKind(g);setFilter('all');setPage(0);setQuery('')},{key:g,'aria-pressed':g===kind,'data-group':g})
      })),
      (a.clipped||b.clipped)&&h('p',{className:'rx-warning'},tr(
        'An index is missing or truncated. Unmatched entries from the other build cannot be confirmed.',
        'Один индекс отсутствует или неполон. Уникальность записей другой сборки не подтверждена.')),
      (a.unnamed||b.unnamed)?h('p',null,tr('Excluded unnamed or generated entries','Исключены записи без имён и с автоименами')+
        ' · '+display(a.unnamed)+' → '+display(b.unnamed)+(kind==='functions'?' · '+display(a.unnamedSize)+' → '+display(b.unnamedSize)+' B':'')):null,
      h('div',{className:'rx-filters'},
        h('select',{'aria-label':tr('Change','Изменение'),value:filter,onChange:e=>{setFilter(e.target.value);setPage(0)}},
          h('option',{value:'all'},tr('All records','Все записи')+' · '+display(group.rows.length)),
          ...states.map(id=>h('option',{key:id,value:id},label(id)+' · '+display(group.counts[id])))),
        h('input',{type:'search',maxLength:128,value:query,onChange:e=>{setQuery(e.target.value);setPage(0)},
          placeholder:tr('Filter by name','Фильтр по имени'),'aria-label':tr('Filter by name','Фильтр по имени')}),
        h('output',null,rows.length?(offset+1)+'–'+Math.min(rows.length,offset+perPage)+' / '+display(rows.length):'0'),
        btn('←',()=>setPage(page-1),{disabled:!page,'aria-label':tr('Previous page','Назад')}),
        btn('→',()=>setPage(page+1),{disabled:offset+perPage>=rows.length,'aria-label':tr('Next page','Далее')})),
      h('p',null,kind==='sections'?tr('Checksums cover stored section bytes. Older projects and zero-fill sections may lack a checksum.',
        'Хеш учитывает сохранённые байты секции. Для старых проектов и секций без данных хеша может не быть.'):
        tr('Compares indexed names, locations and available signatures. A match does not prove identical behavior.',
          'Сравниваются имена, расположение и доступные сигнатуры. Совпадение записей не доказывает одинаковое поведение.')),
      !rows.length?h('p',{role:'status'},tr('No matching records.','Нет подходящих записей.')):
        h('div',{className:'rx-list'},...rows.slice(offset,offset+perPage).map((row,i)=>{
          const {before,after,status}=row
          const fields=['count','size','digest','memory','type','flags','offset','rva','signature','external'].filter(
            key=>before?.[key]!=null||after?.[key]!=null)
          return h('details',{key:[kind,filter,query,page,i].join(':'),'data-change':status,
            onKeyDown:e=>{
              if(e.target.tagName!=='SUMMARY')return
              if(e.code==='KeyR'){e.preventDefault();openReview(kind,row,e.shiftKey)}
              if(e.key==='ArrowDown'||e.key==='ArrowUp'){
                e.preventDefault()
                const other=e.key==='ArrowDown'?e.currentTarget.nextElementSibling:e.currentTarget.previousElementSibling
                other?.querySelector('summary')?.focus()
              }
            }},
            h('summary',null,h('span',{className:'rx-badge'},label(status)),
              h('code',null,(row.segment?row.segment+' / ':'')+(row.name||tr('(unnamed)','(без имени)'))),
              h('span',{className:'rx-fields'},row.fields.map(label).join(' · ')||'—'),
              h('span',{className:'rx-amount'},change(byteDelta(row))),
              btn(tr('Review','Разобрать'),e=>{e.preventDefault();e.stopPropagation();openReview(kind,row,e.shiftKey)},
                {'data-review':'start',title:tr('R · Review both sides. Shift+R · Second tab','R · Обе стороны. Shift+R · Вторая вкладка')})),
            row.reason&&h('p',{className:'rx-warning'},label(row.reason)),
            h('div',{className:'rx-columns'},...columns.map(v=>h('span',{key:v},v))),
            h(Details,{a:before,b:after,fields}))
        })))
  }

  return function Extensions({files,projectId,binaryId,openLibrary,addFile}){
    const ready=files.filter(f=>f.project_id===projectId&&f.status==='ready'&&matchesId(f.id))
    const [choice,setChoice]=useState(['',''])
    const [loaded,setLoaded]=useState(null)
    const [retry,setRetry]=useState(0)
    const [reports,setReports]=useState(false)
    const [catalog,setCatalog]=useState(saved)
    const book=reviews.useBook(projectId,setChoice)
    const find=id=>ready.find(f=>f.id===id)
    const b=find(choice[1])||find(binaryId)||ready.at(-1)
    const a=ready.find(f=>f.id===choice[0]&&f.id!==b?.id)||ready.find(f=>f.id!==b?.id)
    // Reversing an already loaded pair changes direction only. There is
    // no reason to fetch both files and both indexes again.
    const identity=a&&b&&a.id!==b.id?JSON.stringify([projectId,retry,...[a,b].map(f=>[f.id,f.sha256]).sort()]):''
    const current=identity&&loaded?.identity===identity?loaded:null
    const pair=useMemo(()=>current?.pair&&(current.pair[0].id===a.id?current.pair:[...current.pair].reverse()),[current,a?.id])
    const comparison=useMemo(()=>pair&&compareBuilds(...pair),[pair])
    const openReview=(group,row,second)=>book.start(pair,group,row,second)
    useEffect(()=>{
      if(!identity){setLoaded(null);return}
      const controller=new AbortController(),{signal}=controller
      Promise.all([a,b].map(file=>readBuild(api,projectId,file,signal))).then(pair=>{
        if(!signal.aborted)setLoaded({identity,pair})
      }).catch(()=>{
        if(!signal.aborted)setLoaded({identity,error:true})
      })
      return ()=>controller.abort()
    },[identity])
    function picker(first){
      const item=first?a:b
      return h('label',null,first?tr('Baseline','Исходная сборка'):tr('Candidate','Новая сборка'),
        h('select',{value:item?.id||'',onChange:e=>{
          const id=e.target.value
          setChoice(id===(first?b:a).id?[b.id,a.id]:first?[id,b.id]:[a.id,id])
        },'data-review':first?'before':'after'},
        ...ready.map(file=>h('option',{key:file.id,value:file.id},file.name+' · '+file.sha256?.slice(0,8)+' · '+file.id.slice(0,5)))))
    }
    return h('section',{className:'rx-review','data-review':'workspace'},
      h('div',{className:'rx-body'},
        h('header',null,h('h1',null,tr('Build comparison','Сравнение сборок')),
          h('div',{className:'rx-actions'},
            btn(tr('Extensions','Расширения'),()=>setReports(!reports),{'aria-expanded':reports,'data-review':'extensions'}),
            btn(tr('Save comparison','Сохранить сравнение'),()=>save('build-review.json',comparison),
              {disabled:!comparison,className:'primary','data-review':'export'}))),
        reports&&h(Reports,{comparison,onUpdate:setCatalog}),
        ready.length<2?h('div',{className:'rx-start'},
          h('h2',null,tr('Choose two builds in one project','Выберите две сборки в одном проекте')),
          h('p',null,tr('Add two files and wait until both are ready. Return here to compare them locally.',
            'Добавьте два файла и дождитесь окончания анализа. Вернитесь сюда для локального сравнения.')),
          h('div',{className:'rx-actions'},btn(tr('Open library','Открыть библиотеку'),openLibrary),
            !!projectId&&btn(tr('Add file','Добавить файл'),addFile,{className:'primary'}))):
          h('div',{className:'rx-pair'},picker(true),
            btn('⇄',()=>setChoice([b.id,a.id]),{'aria-label':tr('Swap builds','Поменять местами'),'data-review':'swap'}),picker(false)),
        projectId&&h(reviews.Desk,{book,pair,comparison,catalog,retry:()=>setRetry(i=>i+1),files:ready}),
        !!identity&&(comparison?h(Results,{comparison,openReview,key:identity}):current?.error?
          h('p',{role:'alert'},tr('Could not read these files.','Не удалось прочесть файлы.'),' ',
            btn(tr('Retry','Повторить'),()=>setRetry(retry+1))):
          h('p',{role:'status'},tr('Reading build indexes…','Читаем данные сборок…')))))
  }
}
