// SPDX-License-Identifier: MIT
import {prepareFiles,importDeep,queryURL,projectURL,post,firstView,timeline,move,verifyReport,
  selections,targetOf,sameTarget,focusIndex,recentViews,catalogURL,catalogCoverage,previewDetails} from './deep-model.js'
import {createInspector} from './deep-inspector.js'

const unsaved=new Set()
export const pendingDeep=()=>unsaved.size

const states={
  uploading:['Importing','Импорт'],queued:['Queued','В очереди'],running:['Running','Идёт анализ'],
  paused:['Paused','Приостановлено'],partial:['Partial','Частично'],complete:['Pass finished','Проход завершён'],
  cancelled:['Stopped','Остановлено'],error:['Error','Ошибка'],pending:['Waiting','Ожидает'],
  ok:['Analyzed','Разобрано'],skipped:['Skipped','Пропущено'],unknown:['Unknown','Неизвестно'],
  linked:['Linked','Связь найдена'],ambiguous:['Ambiguous','Неоднозначно'],
  possible:['Possible','Предположение'],unresolved:['Unresolved','Не установлено'],
  direct:['Direct call','Прямой вызов'],indirect:['Indirect call','Косвенный вызов'],
  import:['Import','Импорт'],export:['Export','Экспорт'],
  component:['Connected component','Компонента связности'],group:['Subsystem','Подсистема'],
  shared:['Shared utility','Общая функция'],manual:['Manual','Вручную'],
  stable:['Consistent','Согласуется'],review:['Review','Проверить'],changed:['Changed','Изменилось'],
  inventory:['Inventory','Опись'],index:['Function index','Индекс функций'],links:['Links','Связи'],
  functions:['Functions','Функции'],bodies:['Function bodies','Тела функций'],types:['Types','Типы'],
  summary:['Summary','Сводка'],modules:['Modules','Модули'],groups:['Groups','Группы'],
  starts:['Possible starts','Возможные начала функций'],exports:['Exports','Экспорт'],
  imports:['Imports','Импорт'],dependencies:['Dependencies','Зависимости'],
  open:['Opening modules','Открытие модулей'],edges:['Calls','Вызовы'],
  link:['Linking modules','Связывание модулей'],finish:['Finishing','Завершение'],
  stored:['Stored','Сохранено'],unsupported:['Unsupported','Не поддерживается'],
  managed:['Managed code','Управляемый код'],container:['Container','Контейнер'],empty:['Empty','Пустой'],
  script:['Script','Сценарий'],resource:['Resource','Ресурс'],waiting:['Waiting','Ожидание'],
  copying:['Copying','Копирование'],catalog:['Loader catalog','Каталог загрузчика'],
  files:['Files','Файлы'],ready:['Ready','Готово'],loaded:['Loaded','Загружено']
}
const problems={
  empty:['The selected files are all empty.','Все выбранные файлы пусты.'],
  report:['Choose a nonempty JSON report up to 16 MiB.','Выберите непустой отчёт JSON до 16 МиБ.'],
  count:['Choose up to 100,000 files.','Выберите от 1 до 100 000 файлов.'],
  path:['Each path must be relative, with at most 2,048 characters.','Нужны относительные пути длиной до 2048 символов.'],
  duplicate:['Two names coincide. Choose their parent folder to keep both paths.',
    'Имена совпадают. Выберите общую папку, чтобы сохранить оба пути.'],
  size:['The selection exceeds the exact byte counter.','Не удалось точно вычислить размер выбранных файлов.'],
  name:['Enter a project name of up to 120 characters.','Введите название проекта длиной до 120 символов.'],
  manifest:['The file list exceeds 16 MiB. Choose a smaller folder.','Список файлов больше 16 МиБ. Выберите папку поменьше.'],
  file:['The file changed while Studio was reading it. Choose the file again.',
    'Во время чтения файл изменился. Выберите его заново.'],
  cancelled:['Import stopped. You can start a new copy.','Импорт остановлен. Можно создать новую копию.'],
  receipt:['Studio could not verify the saved data.','Не удалось проверить сохранённые данные.'],
  identity:['The reply belongs to a different location. Reopen the project.',
    'Ответ относится к другой позиции. Откройте проект заново.']
}
const active=status=>status==='queued'||status==='running'
const running=status=>active(status)||status==='uploading'

// Keep an in-flight transfer mounted logically across ordinary navigation.
// A failed or cancelled transfer never reuses its partially written project.
function transfer(api){
  const listeners=new Set()
  let snapshot={},controller
  const publish=next=>{snapshot=next;for(const cb of listeners)cb()}
  return {
    get:()=>snapshot,
    subscribe(cb){listeners.add(cb);return ()=>listeners.delete(cb)},
    clear(){if(!controller)publish({})},
    cancel(){
      if(!controller)return
      controller.abort()
      publish({...snapshot,stopping:true})
    },
    async begin(plan,title,base){
      if(controller)return
      controller=new AbortController()
      unsaved.add(controller)
      publish({plan,title,base,running:true})
      let tick=0
      try{
        const result=await importDeep({api,plan,title,base,signal:controller.signal,update:progress=>{
          const time=performance.now()
          if(time-tick>=120||!snapshot.progress||progress.index===plan.files.length){
            tick=time
            publish({...snapshot,progress})
          }
        }})
        publish({done:result.id})
      }catch(error){publish({plan,title,base,error})}
      finally{unsaved.delete(controller);controller=null}
    }
  }
}

export function createDeep(React,{api,download,notify,uiText:t}){
  const {createElement:h,Fragment,useState,useMemo,useRef,useEffect,useLayoutEffect,useSyncExternalStore}=React
  const button=(name,onClick,attrs)=>h('button',{type:'button',onClick,...attrs},name)
  const tag=(key,props)=>({'data-deep':key,...props})
  const label=state=>Object.hasOwn(states,state)?t(...states[state]):String(state||'—')
  const number=n=>Number.isFinite(n)?n.toLocaleString(t('en-GB','ru-RU')):'—'
  const exact=bytes=>number(bytes)+t(' B',' Б')
  const size=bytes=>{
    if(!Number.isFinite(bytes))return '—'
    const power=Math.min(4,Math.max(0,Math.floor(Math.log2(Math.max(1,bytes))/10)))
    const value=bytes/(1024**power)
    const units=t(['B','KiB','MiB','GiB','TiB'],['Б','КиБ','МиБ','ГиБ','ТиБ'])
    return number(Number(value.toFixed(power?1:0)))+' '+units[power]
  }
  const tone=value=>['ok','linked','ready','stable'].includes(value)?'good':
    ['error','failed'].includes(value)?'bad':
    ['skipped','partial','unknown','review','possible','ambiguous','unresolved','changed'].includes(value)?'warn':''
  const status=value=>h('span',{className:'dpa-state','data-tone':tone(value)},label(value))
  const select=selections(api),upload=transfer(api),historyCache=recentViews()
  function problem(error){
    return error?.deepProblem&&Object.hasOwn(problems,error.deepProblem)?t(...problems[error.deepProblem]):
      error?.message||t('No reply from the local service.','Локальная служба не отвечает.')
  }
  function Failure({error,retry}){
    if(!error)return null
    return h('div',{className:'dpa-error',role:'alert'},
      h('span',null,problem(error)),retry&&button(t('Retry','Повторить'),retry))
  }
  const busy=()=>h('p',{role:'status',className:'dpa-dim'},t('Reading the index…','Читаем индекс…'))
  const option=(value,name)=>h('option',{value,key:value},name)
  const nameOf=item=>item.name+' · '+item.id.slice(0,8)

  // GETs never overlap. Changing project, query, selection or snapshot
  // suppresses stale replies even if the local request could not be aborted.
  function useRead(url,{revision='',poll,first}={}){
    const [result,set]=useState({})
    const [attempt,reload]=useState(0)
    const callbacks=useRef()
    callbacks.current={poll,first}
    useEffect(()=>{
      if(!url)return
      const controller=new AbortController(),{signal}=controller
      let timer
      async function read(initial){
        try{
          const prefetched=initial&&callbacks.current.first?await callbacks.current.first():null
          if(signal.aborted)return
          const data=prefetched||await api(url,{signal})
          if(signal.aborted)return
          if(!data)throw Object.assign(Error(),{deepProblem:'receipt'})
          set({url,data})
          const delay=callbacks.current.poll?.(data)
          if(delay)timer=setTimeout(()=>read(false),delay)
        }catch(error){
          if(!signal.aborted)set(old=>({url,error,data:old.url===url?old.data:null}))
        }
      }
      read(true)
      return ()=>{controller.abort();clearTimeout(timer)}
    },[url,revision,attempt])
    const current=url&&result.url===url?result:{}
    return {...current,loading:!!url&&!current.data&&!current.error,retry:()=>reload(n=>n+1)}
  }

  function Meter({name,done,total,bytes,unknown}){
    const percent=total>0&&Number.isFinite(done)?100*done/total:null
    const format=bytes?size:number
    return h('div',{className:'dpa-meter',title:bytes?exact(done)+' / '+exact(total):undefined},
      h('div',null,h('span',null,name),h('strong',null,format(done),' / ',format(total),unknown?' + ?':'')),
      percent==null?h('span',{className:'dpa-empty-meter'}):h('progress',{'aria-label':name,max:total,value:done}),
      h('small',null,percent==null?t('No denominator yet','Пока нет данных'):
        number(percent<100?Math.floor(percent*10)/10:100)+' %'+(unknown?t(' of known entries',' от известных'):'')))
  }

  function Picker({projects,base='',onDone,onClose,open,task}){
    const input=useRef(),directory=useRef()
    const [plan,choose]=useState(task.plan)
    const [title,rename]=useState(task.title||'')
    const previous=projects.filter(p=>p.ready??!['uploading','cancelled'].includes(p.status))
    const [source,compare]=useState(task.base||previous.find(p=>p.id===base)?.id||'')
    const [error,fail]=useState()
    const [show,more]=useState(8)
    const files=event=>{
      if(!event.target.files?.length)return
      upload.clear()
      more(8)
      try{
        const selection=prepareFiles(event.target.files)
        choose(selection)
        rename(selection.name)
        fail(null)
      }catch(e){fail(e);choose(null)}
      // Each change has its own visible file list. A retry can select the
      // same paths again without reusing stale File handles.
      event.target.value=''
    }
    useEffect(()=>{if(task.done)onDone(task.done)},[task.done])
    const problemView=h(Fragment,null,h(Failure,{error:error||task.error}),task.error?.cancelError&&
      h('div',{role:'alert',className:'dpa-error'},t('Stop was not confirmed. Check the project.','Остановка не подтверждена. Проверьте проект.'),
        button(t('Open project','Открыть проект'),()=>open(task.error.project))))
    if(task.running||task.done){
      const progress=task.progress
      return h('section',{className:'dpa-pick dpa-transfer'},
        h('h1',null,t('Importing a local copy','Импорт локальной копии')),
        h('p',null,task.title),
        progress&&h(Fragment,null,
          h(Meter,{name:t('Files checked','Проверено файлов'),done:progress.index,total:task.plan.files.length}),
          h(Meter,{name:t('Inventory progress','Составление описи'),done:progress.processed,total:task.plan.bytes,bytes:true}),
          h('p',{className:'dpa-dim'},t('Bytes transferred','Передано'),' · ',size(progress.received),
            '   /   ',t('Free before import','Свободно до импорта'),' · ',size(progress.free)),
          Number.isFinite(progress.estimate)&&h('p',{className:'dpa-dim'},
            t('Estimated space with working copies','Оценка места с рабочими копиями'),' · ',size(progress.estimate),
            '   /   ',t('Reserve','Резерв'),' · ',size(progress.reserve))),
        h('p',{role:'status'},task.stopping?t('Finishing the current write…','Завершаем запись…'):
          !progress?t('Checking available space…','Проверяем свободное место…'):
            task.plan.entries[progress.index]?.path||t('Starting analysis…','Запускаем анализ…')),
        button(t('Stop import','Остановить импорт'),upload.cancel,tag('cancel-import',{disabled:task.stopping||!!task.done})))
    }
    return h('div',{className:'dpa-welcome'},
      h('section',{className:'dpa-pick'},
        h('div',{className:'dpa-head'},h('h1',null,t('Deep Analysis','Глубокий анализ')),
          onClose&&button(t('Return to project','Вернуться к проекту'),onClose,tag('close-import'))),
        h('p',null,t('Choose a program and its libraries. Studio reads local copies and indexes the functions it finds.',
          'Выберите программу вместе с библиотеками. Studio работает с локальными копиями и составляет индекс найденных функций.')),
        h('div',{className:'dpa-actions'},
          button(t('Choose files','Выбрать файлы'),()=>input.current.click(),tag('choose-files',{className:plan?'':'primary'})),
          button(t('Choose folder','Выбрать папку'),()=>directory.current.click(),tag('choose-folder')),
          h('input',tag('files',{ref:input,type:'file',hidden:true,multiple:true,onChange:files})),
          h('input',tag('folder',{ref:directory,type:'file',hidden:true,multiple:true,webkitdirectory:'',onChange:files}))),
        !plan&&h('p',{className:'dpa-dim'},t('PE, ELF, Mach-O and application folders. Resources can appear in the inventory without a code analysis.',
          'PE, ELF, Mach-O и папки приложений. Ресурсы могут войти в опись без разбора кода.')),
        problemView,
        plan&&h('form',{className:'dpa-form',onSubmit:e=>{e.preventDefault();upload.begin(plan,title,source)}},
          h('label',null,t('Project name','Имя проекта'),
            h('input',tag('name',{required:true,value:title,onChange:e=>rename(e.target.value)}))),
          !!previous.length&&h('label',null,t('Previous build','Предыдущая сборка'),
            h('select',tag('base',{value:source,onChange:e=>compare(e.target.value)}),
              option('',t('Independent project','Отдельный проект')),...previous.map(p=>option(p.id,nameOf(p))))),
          source&&h('p',{className:'dpa-dim'},t('Notes from identical modules are copied and marked for review.',
            'Заметки из идентичных модулей будут скопированы и отмечены для проверки.')),
          h('details',null,h('summary',null,t('Files','Файлы'),' · ',number(plan.files.length),' · ',size(plan.bytes),
            plan.bytes>=1024&&' · '+exact(plan.bytes)),
            h('div',{className:'dpa-manifest'},...plan.entries.slice(0,show).map(({path,size:n})=>
              h('div',{key:path},h('span',null,path),h('code',null,size(n)))),
            show<plan.entries.length&&button(t('Show more','Показать ещё'),()=>more(n=>n+50)))),
          h('p',{className:'dpa-dim'},t('The original files stay unchanged. Each build has its own index and notes.',
            'Исходные файлы останутся без изменений. Для каждой сборки сохраняются отдельный индекс и заметки.')),
          h('div',{className:'dpa-actions'},
            h('button',tag('start',{type:'submit',className:'primary',disabled:!title.trim()}),t('Deep Analysis','Глубокий анализ')),
            button(t('Clear selection','Очистить выбор'),()=>{choose(null);upload.clear();fail(null)},tag('clear'))))),
      !!projects.length&&h('section',{className:'dpa-recent'},
        h('h2',null,t('Saved here','Сохранено на устройстве')),
        ...projects.map(project=>button(h(Fragment,null,h('span',null,project.name),
          h('small',null,label(project.status),' · ',project.id.slice(0,8))),()=>open(project.id),
          {key:project.id,className:'dpa-row','data-project':project.id}))))
  }

  function Counts({data}){
    const values=[
      [t('Known functions','Найдено функций'),data.known,!data.indexed],
      [t('Bodies analyzed','Разобрано тел'),data.successful],
      [t('Partial','Частично'),data.partial],
      [t('Errors','Ошибки'),data.errors],
      [t('Skipped','Пропущено'),data.skipped],
      [t('Remaining','Осталось'),data.remaining,!data.indexed],
      [t('Links','Связи'),data.links],
      [t('Unresolved','Не разрешено'),data.unresolved]
    ]
    return h('dl',{className:'dpa-counts'},...values.map(([name,n,open])=>h('div',{key:name},
      h('dt',null,name),h('dd',null,number(n),open?' + ?':''))))
  }

  function Coverage({data}){
    return h('div',{className:'dpa-coverage'},
      h(Meter,{name:t('Successful bodies','Успешно разобранные тела'),done:data.successful,total:data.known,unknown:!data.indexed}),
      h(Meter,{name:t('Executable bytes assigned','Байты кода в функциях'),done:data.covered,total:data.executable,bytes:true,unknown:!data.indexed}))
  }

  function Verification({id}){
    const input=useRef(),request=useRef()
    const [state,publish]=useState({})
    useEffect(()=>()=>request.current?.abort(),[])
    async function inspect(event){
      const file=event.currentTarget.files[0]
      if(!file)return
      event.currentTarget.value=''
      request.current?.abort()
      const controller=request.current=new AbortController()
      publish({loading:true})
      try{
        const data=await verifyReport(api,id,file,controller.signal)
        if(!controller.signal.aborted)publish({data})
      }catch(error){
        if(!controller.signal.aborted)publish({error})
      }
    }
    const data=state.data
    return h('div',{className:'dpa-verify'},
      h('h3',null,t('Check a saved report','Проверить сохранённый отчёт')),
      h('p',{className:'dpa-dim'},t('Compare module identities and the analysis profile with a local JSON report. This check leaves your project unchanged.',
        'Сверьте модули и профиль анализа с локальным отчётом JSON. Проверка сохранит проект без изменений.')),
      button(t('Choose report','Выбрать отчёт'),()=>input.current.click(),tag('choose-report')),
      h('input',tag('verify',{type:'file',hidden:true,ref:input,accept:'.json',onChange:inspect})),
      state.loading&&busy(),h(Failure,{error:state.error}),
      data&&h('div',tag('verification',{role:'status','data-matches':data.matches,'data-profile':data.profile_matches}),
        h('strong',{className:data.matches&&data.profile_matches?'dpa-good':'dpa-warn'},
          data.matches?t('Modules match','Модули совпадают'):t('Module sets differ','Наборы модулей различаются')),
        h('p',null,t('Matching modules','Совпавшие модули'),' · ',number(data.matched),' / ',number(data.modules)),
        !data.profile_matches&&h('p',{className:'dpa-warn'},t('Analysis profile differs.','Профиль анализа отличается.')),
        ...[['missing',t('Missing modules','Отсутствующие модули')],['extra',t('Additional modules','Дополнительные модули')]].map(([key,title])=>
          !!data[key].length&&h('details',{key},h('summary',null,title,' · ',number(data[key].length)),
            ...data[key].slice(0,32).map((value,i)=>h('code',{key:i},value)),
            data[key].length>32&&h('p',null,t('Showing the first 32.','Показаны первые 32.'))))))
  }

  function Overview({data,scope}){
    return h('section',{className:'dpa-overview'},
      h('h2',null,t('Analysis coverage','Охват анализа')),
      h('p',{className:'dpa-dim'},t('Input','На входе'),' · ',size(data.bytes),
        '  /  ',label('files'),' · ',number(data.files),'  /  ',
        t('Modules loaded','Загружено модулей'),' · ',number(data.loaded),' / ',number(data.modules),
        '  /  ',t('Reused','Использовано повторно'),' · ',number(data.reused)),
      data.blocked>0&&h('p',{className:'dpa-warn'},t('Blocked modules','Модули с остановленным анализом'),' · ',number(data.blocked)),
      h(Coverage,{data}),h(Counts,{data}),
      !data.indexed&&h('p',{className:'dpa-warn'},
        t('The index is incomplete. Totals can grow as more modules are processed.',
          'Индекс ещё неполный. Итоговое число функций и объём работы пока неизвестны.')),
      h('p',{className:'dpa-dim'},t('These counts cover detected functions. Byte coverage measures the union of their executable ranges. It cannot measure how much behavior we understand.',
        'Подсчёт охватывает найденные функции. В покрытии байтов пересекающиеся участки учитываются один раз. Эта доля не показывает, насколько понятно поведение программы.')),
      h('div',{className:'dpa-head'},
        h('h3',null,t('Largest unexplained ranges','Крупнейшие неразобранные диапазоны')),
        h('span',{className:'dpa-dim'},t('Gaps','Пропуски'),' · ',number(data.gap_count),' / ',size(data.unknown),
          '   ·   ',t('Overlap','Перекрытие'),' · ',size(data.overlap))),
      data.gaps?.length?h('div',{className:'dpa-gaps'},...data.gaps.slice(0,3).map((gap,i)=>
        h('div',{key:i},
          button(gap.name||gap.module?.slice(0,10),()=>scope(gap.module,gap.name),{className:'dpa-link'}),
          h('code',null,'RVA ',gap.rva),h('span',null,size(gap.size)),gap.reason&&h('small',null,gap.reason)))):
        h('p',{className:'dpa-dim'},t('No gaps reported in the available ranges.','В доступных диапазонах пропуски не отмечены.')),
      h('p',{className:'dpa-dim'},t('An unexplained range can hold data, alignment or code outside a detected function.',
        'В таком участке могут находиться данные, выравнивание или код за пределами найденной функции.')),
      h('h3',null,t('Follow a call across modules','Как проследить вызов между модулями')),
      h('p',null,t('Find a function by name, signature or address. Open it to raise its priority, then use Trace to choose the destination. Unresolved links keep their candidates.',
        'Найдите функцию по имени, сигнатуре или адресу. Откройте её для внеочередного разбора и выберите цель в разделе «Маршрут». При неоднозначной связи сохраняются доступные варианты.')),
      h(Verification,{id:data.id}))
  }

  function Pager({page,trail=[],go,start,allowJump=false,prefix=''}){
    const [input,type]=useState('')
    const current={cursor:page.start_cursor||start.cursor||'',start:start.start||1}
    const begin=page.start||current.start,end=begin+page.items.length-1
    function previous(){
      if(trail.length)go({...trail.at(-1),trail:trail.slice(0,-1)})
      else go({cursor:'',start:Math.max(1,begin-60),trail:[]})
    }
    return h('div',tag(prefix+'pager',{className:'dpa-pagination','data-start':begin,'data-total':page.total}),
      h('div',{className:'dpa-head'},
        button(t('Previous','Назад'),previous,tag(prefix+'previous',{disabled:!trail.length&&(!allowJump||begin<=1)})),
        h('span',{'aria-live':'polite'},page.items.length?number(begin)+'–'+number(end):'0',
          Number.isFinite(page.total)?' / '+number(page.total):''),
        button(t('Next','Далее'),()=>go({cursor:page.next,start:end+1,trail:[...trail.slice(-99),current]}),
          tag(prefix+'next',{disabled:!page.next}))),
      allowJump&&h('form',{onSubmit:e=>{
        e.preventDefault()
        const n=Number(input)
        if(Number.isSafeInteger(n)&&n>0){go({cursor:'',start:n,trail:[]});type('')}
      }},h('label',null,t('Row','Строка'),
        h('input',tag(prefix+'row',{type:'number',inputMode:'numeric',min:1,max:Number.MAX_SAFE_INTEGER,step:1,required:true,
          value:input,onChange:e=>type(e.target.value)}))),
        h('button',tag(prefix+'jump',{type:'submit',disabled:!input}),t('Go','Перейти'))))
  }

  function ModuleRow({item,scope,catalog}){
    return h('div',{className:'dpa-module'},
      button(h(Fragment,null,h('span',null,item.name),
        h('small',null,[item.format,item.architecture,size(item.size)].filter(Boolean).join(' · ')),
        h('small',null,t('Bodies','Тела'),' ',number(item.successful),' / ',number(item.known),!item.indexed?' + ?':'',
          '   ·   ',label(item.status))),()=>scope(item.id,item.name),
        tag('module',{className:'dpa-row','data-module':item.id})),
      button(t('Loader catalog','Каталог загрузчика'),()=>catalog(item),tag('catalog',{
        className:'dpa-link','data-module':item.id})),
      h('details',null,h('summary',null,t('Coverage and identity','Охват и данные модуля')),
        h(Counts,{data:item}),h(Coverage,{data:item}),
        item.reason&&h('p',{className:'dpa-warn'},item.reason),
        item.reused&&h('p',{className:'dpa-good'},t('Existing index reused','Повторно использован готовый индекс')),
        h('p',null,[item.language,item.imagebase,item.install_name,exact(item.size)].filter(Boolean).join(' · ')),
        item.sha256&&h('code',null,'SHA-256 ',item.sha256),
        !!item.aliases?.length&&h('div',{className:'dpa-dim'},t('Paths','Пути'),
          ...item.aliases.map((name,i)=>h('div',{key:i},name))),
        item.aliases_clipped&&h('p',{className:'dpa-warn'},t('Additional paths in Files.','Остальные пути в разделе «Файлы».'))))
  }

  function GroupRow({item,view,go,visit}){
    return h('div',{className:'dpa-group','data-kind':item.kind},
      button(h(Fragment,null,h('span',null,item.name||item.id),
        h('small',null,label(item.kind),' · ',number(item.size))),
      ()=>go({table:'functions',group:item.id,groupName:item.name,module:'',moduleName:'',status:'',query:'',
        cursor:'',start:1,trail:[],position:0}),tag('group',{className:'dpa-row','aria-pressed':view.group===item.id})),
      item.reason&&h('p',{className:'dpa-dim'},item.reason),
      ...item.anchors?.map((row,i)=>button(row.name||row.rva,()=>visit(row),{
        className:'dpa-link',key:i,title:row.module_name+' · '+row.rva}))||[])
  }

  function Explorer({path,summary,view,go,visit,scope,list,version,catalog,snapshot}){
    const {table,query,status:filter,module,cursor,start=1,group}=view
    const [draft,type]=useState(query)
    const [focus,aim]=useState(null)
    const lastPage=useRef('')
    const functions=table==='functions'
    const url=queryURL(path+'/'+table,{cursor,limit:60,...(functions?{
      module,group,status:filter,q:query,start:cursor?'':start
    }:{})})
    const phase=active(summary.status)?'working':summary.status
    const {data,error,loading,retry}=useRead(url,{
      revision:version+':'+phase,
      poll:data=>active(summary.status)&&!data.items.length&&!cursor&&!query&&!filter&&start===1?1800:null
    })
    const [published,setPublished]=useState(null)
    useEffect(()=>{type(query)},[query,table])
    useLayoutEffect(()=>{
      snapshot.current=data?.start_cursor||''
      if(!data)return
      setPublished(summary.known)
      if(list.current&&lastPage.current!==url)list.current.scrollTop=view.position
      lastPage.current=url
    },[url,data])
    const change=patch=>go({cursor:'',start:1,position:0,trail:[],...patch})
    const reset=next=>change({table:next,module:'',moduleName:'',group:'',groupName:'',query:'',status:''})
    const scanned=functions?data?.items||[]:[]
    const focused=scanned.findIndex(item=>sameTarget(item,focus))
    const current=focused>=0?focused:Math.max(0,scanned.findIndex(item=>sameTarget(item,view.selected)))
    function jumpTo(e,index){
      if(e.shiftKey||e.ctrlKey||e.metaKey||e.altKey)return
      const target=focusIndex(e.key,index,scanned.length)
      if(target==null)return
      e.preventDefault()
      list.current?.querySelectorAll('[data-deep=function]')[target]?.focus()
    }
    const render=(item,i)=>{
      if(table==='modules')return h(ModuleRow,{item,scope,catalog})
      if(table==='groups')return h(GroupRow,{item,view,go,visit})
      if(table==='files')return h('div',{className:'dpa-file'},
        h('span',null,item.path),h('small',null,[item.kind&&label(item.kind),label(item.status),size(item.size)].filter(Boolean).join(' · ')),
        item.reason&&h('small',{className:'dpa-warn'},item.reason))
      return button(h(Fragment,null,h('span',null,item.name||item.rva),
        h('small',null,item.module_name||item.module.slice(0,10)),
        h('small',null,h('code',null,'RVA ',item.rva),'  ·  ',status(item.status))),
      ()=>visit(item),tag('function',{className:'dpa-row','data-module':item.module,'data-rva':item.rva,
        'data-status':item.status,
        tabIndex:i===current?0:-1,onFocus:()=>aim(targetOf(item)),onKeyDown:e=>jumpTo(e,i),
        title:[item.signature||item.name,item.address,item.module_name].filter(Boolean).join(' · '),
        'aria-current':sameTarget(view.selected,item)?'location':undefined}))
    }
    return h('aside',{className:'dpa-explorer','aria-label':t('Project index','Индекс проекта')},
      h('div',{className:'dpa-tabs',role:'group','aria-label':t('Browse','Раздел индекса')},
        ...['functions','modules','groups','files'].map(name=>button(label(name),
          ()=>reset(name),tag('browse-'+name,{key:name,'aria-pressed':name===table})))),
      functions&&h('form',{className:'dpa-search',role:'search',onSubmit:e=>{
        e.preventDefault()
        if(draft.trim()===query&&!cursor&&start===1)retry()
        else change({query:draft.trim()})
      }},
        h('label',null,t('Name, type or hex address','Имя, тип или адрес в hex'),
          h('input',tag('search',{type:'search',maxLength:200,spellCheck:false,value:draft,
            onChange:e=>type(e.target.value),placeholder:t('Search functions','Поиск функций'),
            onKeyDown:e=>{
              if(e.key==='ArrowDown'&&scanned.length&&draft.trim()===query){
                e.preventDefault()
                list.current?.querySelector('[data-deep=function][tabindex="0"]')?.focus()
              }
            }}))),
        h('div',{className:'dpa-head'},
          h('select',tag('filter',{'aria-label':t('Body status','Статус тела'),value:filter,
            onChange:e=>change({status:e.target.value,query:draft.trim()})}),
            option('',t('All statuses','Все статусы')),...['pending','ok','partial','error','skipped'].map(k=>option(k,label(k)))),
          h('button',tag('submit-search',{type:'submit'}),t('Find','Найти'))),
        !!(module||group||filter||query)&&button(t('Clear','Сбросить')+' · '+
          [view.moduleName||module.slice(0,10),view.groupName||group,label(filter||'')!=='—'?label(filter):'',query].filter(Boolean).join(' · '),
          ()=>{type('');reset('functions')},{className:'dpa-link'})),
      !!(published!=null&&data&&functions&&summary.known!==published)&&
        button(t('Index changed · refresh','Индекс обновился · показать'),()=>{change({});retry()},{className:'dpa-link'}),
      h('div',{className:'dpa-list',ref:list,tabIndex:scanned.length?-1:0,role:'region',
        'aria-label':label(table),'aria-busy':loading},
        loading&&busy(),h(Failure,{error,retry}),
        error&&cursor&&button(t('Start a new page sequence','Обновить с первой страницы'),()=>change({})),
        data&&!data.items.length&&h('p',{className:'dpa-empty'},active(summary.status)?
          t('No matches in the available index yet.','В готовой части индекса совпадений пока нет.'):
          t('No matches in this index.','В этом индексе совпадений нет.')),
        ...data?.items.map((item,i)=>h(Fragment,{key:item.id||item.path||item.module+'-'+item.rva},render(item,i)))||[]),
      data&&h(Pager,{page:data,start:view,trail:view.trail,allowJump:functions,
        go:patch=>go({...patch,position:0})}))
  }

  const {FunctionView,Edge,Reference,FailedNotes}=createInspector(React,{
    t,api,notify,useRead,button,tag,status,label,number,size,Failure,busy,unsaved
  })

  function CandidatePreview({module,candidate,path}){
    const {data,error,loading,retry}=useRead(queryURL(path+'/preview',{module,rva:candidate.rva}))
    if(error)return h(Failure,{error,retry})
    if(loading)return busy()
    let preview
    try{preview=previewDetails(module,candidate,data)}
    catch(problem){return h(Failure,{error:problem,retry})}
    return h('section',tag('preview-pane',{className:'dpa-preview','data-rva':candidate.rva,'data-module':module,
      'data-status':preview.status,'data-partial':preview.partial,id:'dpa-preview'}),
      h('div',{className:'dpa-head'},
        h('h3',null,t('Candidate preview','Просмотр кандидата'),' · RVA ',candidate.rva),
        h('span',{className:'dpa-warn',role:'status'},preview.status==='preview'?
          t('Partial listing','Фрагмент инструкций'):t('Preview unavailable','Просмотр недоступен'))),
      h('p',null,t('This decoder uses the preferred image base. The function boundaries and calls still need review. Preview rows do not count toward coverage.',
        'Декодер использует предпочтительную базу образа. Границы функции и вызовы ещё требуют проверки. Этот фрагмент не входит в охват анализа.')),
      h('p',{className:'dpa-dim'},[preview.origin,preview.imagebase&&t('Base ','База ')+preview.imagebase,
        preview.address&&t('Start ','Начало ')+preview.address].filter(Boolean).join(' · ')),
      preview.reason&&h('p',{className:'dpa-warn'},preview.reason),
      !!preview.instructions.length&&h('div',tag('preview-code',{className:'dpa-preview-code',tabIndex:0,role:'region',
        'aria-label':t('Preview instructions','Предварительные инструкции')}),
        ...preview.instructions.map((row,i)=>h('div',{key:i,'data-address':row.address,'data-rva':row.rva},
          h('code',null,row.address),h('code',null,row.bytes),h('code',null,row.text||row.mnemonic)))),
      !!preview.edges.length&&h('div',{className:'dpa-preview-edges'},
        h('h4',null,t('Possible transfers','Возможные переходы')),
        ...preview.edges.map((edge,i)=>h('div',tag('preview-edge',{key:i,'data-site':edge.site}),
          h('code',null,'RVA ',edge.site,' → ',edge.target?'RVA '+edge.target:t('unknown','неизвестно')),
          h('small',null,[edge.kind,edge.origin].filter(Boolean).join(' · '))))),
      !!preview.limits.length&&h('ul',{className:'dpa-dim'},
        ...preview.limits.map((limit,i)=>h('li',{key:i},limit))))
  }

  function Catalog({path,view,go,visit,scope,revision,working}){
    const {catalog:module,catalogKind:kind,catalogPage:page}=view
    const url=catalogURL(path,module.id,kind,page)
    const {data,error,loading,retry}=useRead(url,{revision,
      poll:data=>working&&data.metadata?.status==='queued'?2400:null
    })
    const [where,check]=useState(null)
    const wanted=where?.url===url?where.rva:''
    const match=useRead(wanted&&queryURL(path+'/functions',{module:module.id,q:wanted,limit:60}),{revision})
    const meta=data?.metadata
    const coverage=catalogCoverage(data,kind)
    const change=catalogPage=>{check(null);go({catalogPage,catalogPreview:null})}
    const found=match.data?.items?.find(row=>row.module===module.id&&row.rva===wanted)
    const kinds=['starts','exports','imports','dependencies']
    function entry(item,i){
      const heading=item.name||item.symbol||(item.ordinal!=null?'#'+item.ordinal:item.library||item.rva)
      const address=item.address_kind==='import-slot'?t('Import slot','Ячейка импорта')+' · ':''
      const source=item.origins?.join(' · ')||item.origin
      const details=[item.library!==heading&&item.library,item.version,item.versions?.join(', '),
        item.ordinal!=null&&item.symbol&&'#'+item.ordinal,item.rva&&address+'RVA '+item.rva,
        item.address,item.size!=null&&size(item.size)].filter(Boolean)
      const candidate=kind==='starts'&&item.status==='candidate'&&item.rva
      const expanded=!!candidate&&view.catalogPreview===item.rva
      return h('div',{className:'dpa-catalog-row',key:kind+'-'+i+'-'+item.rva,'data-rva':item.rva,'data-kind':kind},
        h('div',null,h('strong',null,heading),
          !!details.length&&h('p',null,details.join(' · ')),h('small',null,source),
          item.size_conflict&&h('p',{className:'dpa-warn'},t('Declared sizes disagree.','В источниках указаны разные размеры.'))),
        item.rva&&(kind==='starts'||kind==='exports')&&h('div',{className:'dpa-actions'},
          candidate&&button(expanded?t('Hide preview','Скрыть фрагмент'):t('Preview','Просмотреть'),
            ()=>go({catalogPreview:expanded?null:item.rva},expanded?'replace':'push'),
            tag('catalog-preview',{'aria-expanded':expanded,'data-rva':item.rva})),
          wanted===item.rva&&found?
            button(t('Open function','Открыть функцию'),()=>visit(found),tag('catalog-open',{className:'primary'})):
            button(t('Check index','Сверить с индексом'),()=>wanted===item.rva?match.retry():check({url,rva:item.rva}),
              tag('catalog-check',{'data-rva':item.rva,disabled:wanted===item.rva&&match.loading})),
          wanted===item.rva&&!found&&h(Fragment,null,match.loading&&busy(),h(Failure,{error:match.error}),
            match.data&&h('p',{className:'dpa-warn'},t('No indexed function here yet.','Здесь пока нет функции в индексе.')))),
        expanded&&h(CandidatePreview,{path,module:module.id,candidate:item}))
    }
    return h('section',{className:'dpa-catalog'},
      h('div',{className:'dpa-head'},h('h2',null,module.name),
        button(t('Browse functions','Открыть функции'),()=>scope(module.id,module.name),tag('catalog-functions'))),
      h('p',{className:'dpa-dim'},t('The loader declares names, possible starts and dependencies. A declaration alone cannot establish a call or a successfully analyzed function.',
        'Каталог загрузчика содержит имена, возможные начала функций и зависимости. Записи недостаточно, чтобы подтвердить вызов или успешный разбор функции.')),
      meta&&h('div',null,h('p',null,[meta.format,meta.architecture||module.architecture,meta.install_name,
        meta.install_version,meta.imagebase&&t('Preferred base ','База ')+meta.imagebase].filter(Boolean).join(' · ')),
        meta.partial&&h('p',{className:'dpa-warn'},t('Incomplete catalog. ','Каталог неполный. '),meta.reasons?.join(' · '))),
      h('div',{className:'dpa-tabs',role:'group','aria-label':t('Catalog sections','Разделы каталога')},
        ...kinds.map(key=>button(label(key)+(meta?.counts?.[key]!=null?' · '+number(meta.counts[key]):''),
          ()=>{check(null);go({catalogKind:key,catalogPage:{},catalogPreview:null})},tag('catalog-'+key,{key,'aria-pressed':key===kind})))),
      loading&&busy(),h(Failure,{error,retry}),
      data&&h(Fragment,null,
        h('div',{className:'dpa-head'},
          h('span',tag('catalog-counts',{'data-parsed':coverage.parsed,'data-indexed':coverage.indexed,
            'data-visible':coverage.visible,'data-status':meta?.status}),
            label(kind),' · ',t('Indexed','В индексе'),' ',number(coverage.indexed),' / ',number(coverage.parsed),
            coverage.queued?' · '+label('queued'):''),
          coverage.more&&button(t('Show newly indexed entries','Показать новые записи'),
            ()=>change({start:page.start||1}),tag('catalog-refresh',{className:'dpa-link'}))),
        h(Pager,{prefix:'catalog-',page:data,start:page,trail:page.trail,allowJump:true,go:change}),
        !data.items.length&&h('p',null,coverage.queued?
          t('No entries available here yet.','Здесь пока нет доступных записей.'):
          page.start>1?t('This row is outside the current catalog.','Этой строки в текущем каталоге нет.'):
          t('No declarations in this section.','В этом разделе нет записей.')),
        h('div',null,...data.items.map(entry))))
  }

  function Trace({view,path,go,visit,revision}){
    const {selected,destination}=view
    const [query,ask]=useState(''),[term,search]=useState('')
    const [page,setPage]=useState({})
    const results=useRead(term&&queryURL(path+'/functions',{q:term,cursor:page.cursor,limit:60}))
    const {data,loading,error,retry}=useRead(selected&&queryURL(path+'/route',{
      ...selected,to_module:destination?.module,to_rva:destination?.rva
    }),{revision})
    return h('section',{className:'dpa-trace'},
      h('h2',null,t('Trace calls','Маршрут вызовов')),
      !selected?h('p',null,t('Open a starting function in the index.','Откройте начальную функцию в индексе.')):
        h(Fragment,null,
          h('p',{className:'dpa-dim'},t('Follow calls from the selected function. A link describes a possible path through code. Runtime execution can differ.',
            'Проследите вызовы от выбранной функции. Связи показывают путь в коде. При запуске программа может пойти по другой ветке.')),
          h('form',{className:'dpa-find',role:'search',onSubmit:e=>{
            e.preventDefault();search(query.trim());setPage({})
          }},h('label',null,t('Destination name or address','Имя или адрес целевой функции'),
            h('input',tag('destination',{type:'search',value:query,onChange:e=>ask(e.target.value),maxLength:200}))),
          h('button',tag('find-destination',{type:'submit',disabled:!query.trim()}),t('Find destination','Найти цель'))),
          term&&h('div',{className:'dpa-matches'},
            h('div',{className:'dpa-head'},h('h3',null,term),button(t('Close matches','Закрыть список'),()=>search(''))),
            results.loading&&busy(),h(Failure,{error:results.error,retry:results.retry}),
            results.data&&!results.data.items.length&&h('p',null,t('No match. Try another name or address.','Совпадений нет. Уточните имя или адрес.')),
            ...results.data?.items.map(row=>h(Reference,{key:row.module+row.rva,row,
              action:'destination-match',visit:()=>{go({destination:{...targetOf(row),name:row.name,module_name:row.module_name}});search('')}}))||[],
            results.data&&(page.cursor||results.data.next)&&h(Pager,{prefix:'trace-',page:results.data,start:page,trail:page.trail,go:setPage})),
          destination&&h('div',{className:'dpa-head'},
            h(Reference,{row:destination,visit}),button(t('Clear destination','Убрать цель'),()=>go({destination:null}))),
          loading&&busy(),h(Failure,{error,retry}),
          data&&h(Fragment,null,
            h('div',{className:'dpa-head'},h('h3',null,t('Path in this build','Путь в этой сборке')),
              status(data.status),button(t('Check again','Проверить снова'),retry,tag('refresh-trace'))),
            h(Reference,{row:data.start||selected,visit,action:'origin'}),
            data.reason&&h('p',{className:'dpa-warn'},data.reason),
            h('ol',{className:'dpa-path','data-status':data.status},...data.steps.map((edge,i)=>
              h('li',{key:i},h(Edge,{edge,visit,full:true,path})))),
            !data.steps.length&&h('p',{className:'dpa-dim'},
              t('No steps are established between these points.','Между этими точками пока нет установленных переходов.')),
            data.goal&&h(Reference,{row:data.goal,visit,action:'goal'}),
            !!data.alternatives?.length&&h('div',null,h('h3',null,t('Other candidates','Другие варианты')),
              ...data.alternatives.map((edge,i)=>h(Edge,{edge,visit,full:true,key:i}))),
            h('p',{className:'dpa-dim'},t('Visited','Просмотрено'),' · ',number(data.visited),
              data.limited&&t(' · Search limit reached',' · Достигнут предел поиска')))))
  }

  const differenceNames={
    types:['Recovered types','Восстановленные типы'],roles:['Input roles','Роли входных данных'],
    conversions:['Conversions','Преобразования'],branches:['Branches','Ветвления'],
    returns:['Return values','Возвращаемые значения'],fields:['Memory accesses','Обращения к полям'],
    stores:['Writes','Запись'],calls:['Call arguments','Аргументы вызовов']
  }
  const evidenceRU={
    symbol:'Сохранившийся символ совпадает.',
    'parameter-roles':'Один из аргументов используется сходным образом.',
    'field-pattern':'Совпадают смещение, ширина, шаг и направление доступа.',
    conversion:'Совпадают ширина и трактовка преобразования или вычисления.',
    'caller-context':'В окружении обеих функций есть независимо сопоставленный сосед.',
    'unsigned-scale':'Беззнаковое деление на степень двойки и логический сдвиг дают одинаковое локальное частное.',
    'observed-agreement':'Все результаты совпали на проверенных входах.',
    'observed-difference':'На одном из проверенных входов получены разные результаты.',
    'finite-scope':'Согласие относится только к записанным операциям и проверенным случаям.',
    'correlated-engine':'Дополнительная сборка разобрана тем же методом. Её выводы зависимы.',
    'unresolved-pair':'Свидетельств недостаточно для однозначного соответствия.',
    'ambiguous-pair':'Возможны другие соответствия, встраивание, разбиение или объединение функций.',
    'missing-body':'Нет одного из тел или его таблицы операндов.',
    partial:'Часть зависимостей обрезана или не определена.',
    indirect:'Вызов или обращение к памяти оставляет часть потока данных неизвестной.',
    'same-image':'Повторные измерения одной сборки не доказывают межверсионное изменение.',
    'replay-rejected':'Формат или идентификаторы парных наблюдений не совпали.',
    'expression-limit':'Удалось охватить только часть зависимостей выражения.',
    'limited-examples':'Показано несколько первых различий.'
  }
  const reasons=(text=[],keys=[])=>text.map((item,i)=>
    t(item,Object.hasOwn(evidenceRU,keys[i])?evidenceRU[keys[i]]:item)).join(' ')
  const difference=k=>Object.hasOwn(differenceNames,k)?t(...differenceNames[k]):label(k)

  function MatchDetail({path,before,other,support,visit,openOther,revision}){
    const {data,error,loading,retry}=useRead(queryURL(path+'/compare',{other,support,...targetOf(before)}),{revision})
    if(loading)return busy()
    if(error)return h(Failure,{error,retry})
    if(!sameTarget(data?.before,before))return h(Failure,{error:{deepProblem:'identity'},retry})
    function cell(side,item){
      const left=side==='before'
      const target=left?before:data.after
      return h('div',null,
        h('small',null,left?t('Current','Текущая'):t('Other','Вторая'),' · ',number(item[side+'_count'])),
        ...item[side].map((sample,i)=>h('div',{key:i},
          h('code',null,sample.value),sample.count>1&&h('small',null,' × ',number(sample.count)),
          sample.address&&target&&button(sample.address,()=>left?
            visit(target,null,sample.address):openOther(other,target,sample.address),
            tag('difference-'+side,{className:'dpa-link'})))))
    }
    return h('div',{className:'dpa-match-detail'},
      h('div',{className:'dpa-head'},
        h('strong',null,t('Recorded differences','Наблюдаемые различия')),status(data.status)),
      !!data.evidence?.length&&h('p',null,reasons(data.evidence,data.evidence_keys)),
      data.differences?.length?data.differences.map(item=>h('section',{key:item.kind},
        h('h4',null,difference(item.kind)),h('div',null,cell('before',item),cell('after',item)))):
        h('p',{className:'dpa-dim'},t('No examples of differences are available.','Примеров различий нет.')),
      data.support&&h('div',null,
        h('strong',null,t('Additional build','Дополнительная сборка'),' · ',status(data.support.status)),
        ...Object.entries(data.support.agrees_with||{}).map(([key,side])=>h('p',{key},
          difference(key),' · ',side==='before'?t('Agrees with current','Согласуется с текущей'):
            side==='after'?t('Agrees with other','Согласуется со второй'):label('unknown')))),
      !!data.limits?.length&&h('p',{className:'dpa-dim'},reasons(data.limits,data.limit_keys)),
      data.suggestion&&h('p',null,t('Next check','Следующая проверка'),' · ',
        t(data.suggestion,data.differences?.some(d=>['conversions','branches','returns'].includes(d.kind))?
          'Сравните результаты обеих сборок на одинаковых входах по обе стороны замеченной границы.':
          'Запишите вход и выход одной операции и сверьте вызывающую функцию в обеих сборках.')))
  }

  function Compare({view,path,go,visit,otherProjects,openOther,revision}){
    const {comparison:other,comparisonPage:page={},support='',match}=view
    const {data,loading,error,retry}=useRead(other&&queryURL(path+'/compare',{other,cursor:page.cursor,limit:30}),{revision})
    return h('section',{className:'dpa-compare'},
      h('h2',null,t('Compare two builds','Сравнение двух сборок')),
      h('p',{className:'dpa-dim'},t('The current project is on the left. Review the matching evidence before carrying an observation over to another build.',
        'Текущий проект слева. Проверьте основания сопоставления, прежде чем переносить вывод на другую сборку.')),
      otherProjects.length?h('label',null,t('Other build','Вторая сборка'),
        h('select',tag('other',{value:other,onChange:e=>go({comparison:e.target.value,comparisonPage:{},support:'',match:null})}),
          option('',t('Choose another build','Выберите вторую сборку')),
          ...otherProjects.map(p=>option(p.id,nameOf(p))))):
        h('p',null,t('Use New build to add another version.','Добавьте ещё одну версию кнопкой «Новая сборка».')),
      other&&otherProjects.length>1&&h('label',null,
        t('Additional build for detailed checks','Дополнительная сборка для детальной сверки'),
        h('select',tag('support',{value:support,onChange:e=>go({support:e.target.value})}),
          option('',t('Compare only these two','Только эти две')),
          ...otherProjects.filter(p=>p.id!==other).map(p=>option(p.id,nameOf(p))))),
      loading&&busy(),h(Failure,{error,retry}),
      data&&h(Fragment,null,
        h('div',{className:'dpa-head'},h('h3',null,t('Function matches','Соответствия функций')),
          button(t('Refresh','Обновить'),retry)),
        !data.items.length&&h('p',null,t('No matches in the available indexes.','В доступных индексах совпадений нет.')),
        ...data.items.map(({before,after,status:state,evidence,evidence_keys,conflicts,alternatives},i)=>
          h('article',{key:before?before.module+before.rva:i,className:'dpa-match'},
            status(state),
            h('div',null,before&&h(Reference,{row:before,visit,action:'before'}),
              after?h(Reference,{row:after,visit:row=>openOther(other,row),action:'after'}):
                h('span',{className:'dpa-warn'},t('No unique match','Нет однозначного соответствия'))),
            !!evidence?.length&&h('p',null,reasons(evidence,evidence_keys)),
            !!conflicts?.length&&h('p',{className:'dpa-warn'},conflicts.join(' · ')),
            !!alternatives?.length&&h('details',null,h('summary',null,t('Alternatives','Варианты')),
              ...alternatives.map((row,j)=>h(Reference,{row,key:j,visit:item=>openOther(other,item)}))),
            before&&button(sameTarget(match,before)?t('Hide evidence','Скрыть основания'):
              t('Inspect evidence','Сверить основания'),()=>go({match:sameTarget(match,before)?null:targetOf(before)},'replace'),
              tag('match-detail',{className:'dpa-link','aria-expanded':sameTarget(match,before)})),
            before&&sameTarget(match,before)&&h(MatchDetail,{path,before,other,support,visit,openOther,revision}))),
        h(Pager,{prefix:'compare-',page:data,start:page,trail:page.trail,go:comparisonPage=>go({comparisonPage,match:null})})))
  }

  function Toolbar({summary,projects,open,add,back,refresh}){
    const [action,run]=useState(''),[error,fail]=useState()
    const path=projectURL(summary.id)
    async function command(name){
      if(action)return
      run(name);fail(null)
      try{
        if(name==='report'){
          const json=await api(path+'/report',{},true)
          if(!json)throw Object.assign(Error(),{deepProblem:'receipt'})
          await download('Deep-'+summary.id.slice(0,8)+'.json',json)
        }else{
          await post(api,path+'/'+name)
          refresh()
        }
      }catch(error){fail(error)}
      finally{run('')}
    }
    const control=(name,caption,attrs)=>button(caption,()=>command(name),tag(name,{disabled:!!action,...attrs}))
    return h('header',{className:'dpa-bar','data-status':summary.status,'data-phase':summary.phase,
      'data-project':summary.id},
      h('div',{className:'dpa-actions'},
        h('h1',null,t('Deep Analysis','Глубокий анализ')),
        back&&button(t('Back to comparison','К сравнению'),back,tag('return-to-comparison')),
        h('select',tag('project',{'aria-label':t('Deep Analysis project','Проект глубокого анализа'),value:summary.id,
          onChange:e=>open(e.target.value)}),
          !projects.some(p=>p.id===summary.id)&&option(summary.id,nameOf(summary)),
          ...projects.map(p=>option(p.id,nameOf(p)))),
        h('div',{className:'dpa-run',role:'status'},status(summary.status),
          summary.phase&&summary.phase!==summary.status&&h('span',null,label(summary.phase))),
        active(summary.status)&&control('pause',t('Pause','Пауза')),
        !running(summary.status)&&summary.ready&&summary.resumable&&control('resume',t('Continue','Продолжить'),{className:'primary'}),
        running(summary.status)&&control('cancel',t('Stop','Остановить')),
        button(t('New build','Новая сборка'),add,tag('new')),
        control('report',t('Export report','Сохранить отчёт'),{
          title:t('Local JSON report without the binaries, code or private notes.',
            'Локальный отчёт JSON без бинарных файлов, кода и личных заметок.')})),
      h('div',{className:'dpa-summary','data-known':summary.known,'data-successful':summary.successful,
        'data-modules':summary.modules,'data-remaining':summary.remaining,'data-indexed':summary.indexed},
        h('span',null,label('modules'),' ',number(summary.loaded),' / ',number(summary.modules)),
        h('span',null,t('Bodies','Тела'),' ',number(summary.successful),' / ',number(summary.known),!summary.indexed?' + ?':''),
        h('span',null,label('links'),' ',number(summary.links),' · ',label('unresolved'),' ',number(summary.unresolved)),
        h('span',null,label('partial'),' ',number(summary.partial),' · ',t('Errors','Ошибки'),' ',number(summary.errors)),
        button(t('Refresh','Обновить'),refresh,tag('refresh',{className:'dpa-link'}))),
      summary.reason&&h('p',{className:'dpa-warn'},summary.reason),
      !summary.ready&&summary.status==='cancelled'&&h('p',{className:'dpa-warn'},
        t('The input was incomplete. Choose the files again in a new build.',
          'Импорт прерван. Выберите файлы заново в новой сборке.')),
      h(Failure,{error}))
  }

  function savePosition(id,where){
    const promise=select(id,where)
    unsaved.add(promise)
    promise.then(()=>unsaved.delete(promise),error=>{
      unsaved.delete(promise)
      notify(t('Could not save the location. ','Не удалось сохранить позицию. ')+problem(error))
    })
    return promise
  }

  function Viewer({summary,projects,open,add,back,refresh,revision}){
    const {id}=summary,path=projectURL(id)
    const [history,show]=useState(()=>historyCache.get(id)||timeline(firstView(summary.selection)))
    const [refine,toggle]=useState(true)
    const [notes,update]=useState(0)
    const [narrow,focusing]=useState(!!history.current.selected)
    const [collapsed,collapse]=useState(false)
    const list=useRef(),main=useRef(),opening=useRef(),snapshot=useRef(),focusAfter=useRef(false)
    const view=history.current,{selected,panel}=view
    const changed=revision+':'+notes+':'+summary.phase+':'+(active(summary.status)?'working':summary.status)
    const detail=useRead(selected&&panel==='function'&&queryURL(path+'/function',{...selected,refine:refine?'':false}),{
      revision:changed,
      first(){
        if(!sameTarget(opening.current?.where,selected)||!refine)return null
        const {promise}=opening.current
        opening.current=null
        return promise
      },
      poll:data=>data.function?.status==='pending'&&active(summary.status)?1300:null
    })
    const otherProjects=useMemo(()=>projects.filter(p=>p.id!==id),[projects,id])
    function go(change,mode='push'){
      const next=move(history,{mode,change,position:list.current?.scrollTop,snapshot:snapshot.current})
      const to=next.current
      if(!sameTarget(to.selected,selected)||(!to.selected&&to.module!==view.module)){
        const where=to.selected||(to.module?{module:to.module,rva:null}:null)
        if(where)opening.current={where,promise:savePosition(id,where)}
      }
      historyCache.set(id,next)
      show(next)
      if(mode==='back'||mode==='forward'||to.panel!==panel||!sameTarget(to.selected,selected)){
        focusing(to.panel!=='overview')
        if(main.current)main.current.scrollTop=0
      }
    }
    function visit(row,site=null,absolute=null){
      const target=targetOf(row)
      if(!target)return notify(t(...problems.identity))
      focusAfter.current=document.activeElement?.matches(':focus-visible')||matchMedia('(max-width:1040px)').matches
      go({selected:target,panel:'function',inspector:'links',address:site,absolute,destination:null})
      focusing(true)
      if(matchMedia('(max-width:1040px)').matches)collapse(true)
    }
    function scope(module,name){
      go({table:'functions',module,moduleName:name,selected:null,panel:'overview',
        cursor:'',start:1,trail:[],group:'',position:0,status:'',query:''})
      focusing(false);collapse(false)
    }
    const catalog=item=>{
      go({panel:'catalog',catalog:{id:item.id,name:item.name,architecture:item.architecture},
        catalogKind:'starts',catalogPage:{},catalogPreview:null})
      focusing(true)
    }
    const tabs=[
      ['overview',t('Coverage','Охват')],['function',t('Function','Функция')],
      ['route',t('Trace','Маршрут')],['compare',t('Compare','Сравнение')]
    ]
    if(view.catalog)tabs.push(['catalog',t('Catalog','Каталог')])
    const ready=detail.data&&sameTarget(detail.data.function,selected)
    useLayoutEffect(()=>{
      if(focusAfter.current&&ready&&panel==='function'){
        main.current?.querySelector('.dpa-function h2')?.focus({preventScroll:true})
        focusAfter.current=false
      }
    },[ready,panel,selected])
    return h(Fragment,null,
      h(Toolbar,{summary,projects,add,back,refresh,open}),
      h(FailedNotes,{path,open:(id,row)=>open(id,row,undefined,null,'notes'),visit:row=>{
        go({selected:targetOf(row),panel:'function',inspector:'notes',address:null,destination:null})
        focusing(true)
      }}),
      h('div',{className:'dpa-work','data-focus':narrow?'detail':'index','data-collapsed':collapsed},
        h(Explorer,{path,summary,view,go,visit,scope,list,catalog,snapshot,version:revision+':'+notes}),
        h('div',{className:'dpa-content'},
          h('div',{className:'dpa-viewbar'},
            button(collapsed?t('Show index','Показать индекс'):t('Hide index','Скрыть индекс'),
              ()=>collapse(!collapsed),tag('toggle-index',{className:'dpa-wide-switch','aria-expanded':!collapsed})),
            button(narrow?t('Browse index','Открыть индекс'):t('Show detail','Открыть сведения'),
              ()=>focusing(!narrow),tag('switch-pane',{className:'dpa-collapse'})),
            button('←',()=>go({},'back'),tag('back',{disabled:!history.back.length,'aria-label':t('Back','Назад')})),
            button('→',()=>go({},'forward'),tag('forward',{disabled:!history.forward.length,'aria-label':t('Forward','Вперёд')})),
            ...tabs.map(([key,name])=>button(name,()=>{if(panel!==key)go({panel:key});focusing(true)},
              tag('show-'+key,{key,'aria-pressed':key===panel,disabled:key==='function'&&!selected})))),
          h('div',{className:'dpa-reader',ref:main,tabIndex:0,'data-panel':panel},
            panel==='overview'&&h(Overview,{data:summary,scope}),
            panel==='catalog'&&h(Catalog,{key:view.catalog.id,path,view,go,visit,scope,revision:changed,working:active(summary.status)}),
            panel==='route'&&h(Trace,{view,path,go,visit,revision:changed}),
            panel==='compare'&&h(Compare,{view,path,go,visit,otherProjects,
              openOther:(other,row,absolute)=>open(other,row,id,absolute),revision:changed}),
            panel==='function'&&h(Fragment,null,
              detail.loading&&busy(),h(Failure,{error:detail.error,retry:detail.retry}),
              detail.data&&!ready&&h(Failure,{error:{deepProblem:'identity'},retry:detail.retry}),
              ready&&h(FunctionView,{key:selected.module+selected.rva,path,detail:detail.data,
                refine,toggle,view,go,visit,refresh:detail.retry,changed:()=>update(n=>n+1)}))))))
  }

  function Project({id,projects,open,add,back}){
    const [revision,update]=useState(0)
    const {data,error,loading,retry}=useRead(projectURL(id),{
      revision,poll:row=>running(row.status)?1400:null
    })
    const refresh=()=>update(n=>n+1)
    if(loading)return busy()
    if(data?.id!==id)return h('div',{className:'dpa-pick'},
      h(Failure,{error:error||{deepProblem:'identity'},retry}),button(t('Open another build','Открыть другую сборку'),add))
    return h(Fragment,null,h(Failure,{error,retry}),
      h(Viewer,{summary:data,projects,open,add,back,refresh,revision}))
  }

  return function Deep(){
    const library=useRead('/deep')
    const [destination,set]=useState({})
    const [creating,create]=useState(false)
    const task=useSyncExternalStore(upload.subscribe,upload.get,upload.get)
    const projects=library.data?.projects||[]
    const id=destination.id||library.data?.active
    function open(id,row,from,absolute=null,inspector='links'){
      const where=targetOf(row)
      if(where){
        const trail=historyCache.get(id)||timeline(firstView())
        historyCache.set(id,move(trail,{change:{selected:where,panel:'function',inspector,address:null,absolute,destination:null}}))
      }
      savePosition(id,where)
      upload.clear()
      create(false)
      set({id,from})
    }
    const startNew=()=>create(true)
    const stopNew=()=>{upload.clear();create(false)}
    const imported=id=>{open(id);library.retry()}
    const root=creating||!id||task.running||task.error||task.done
    return h('div',{className:'dpa',...tag('workspace')},
      h(Failure,{error:library.error,retry:library.retry}),
      library.loading&&!id?busy():root?
        h(Picker,{projects,task,open,onClose:id?stopNew:null,onDone:imported,base:id}):
        h(Project,{key:id,id,projects,open,add:startNew,back:destination.from?()=>open(destination.from):null}))
  }
}
