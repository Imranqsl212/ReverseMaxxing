// Native-sized shell for ReverseMaxxing. All navigation goes through the project store.
const paths = {
  search:'M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0M16 16l6 6',
  tools:'M4 4h6v6H4z M17 3l4 4-4 4-4-4z M10 17a3 3 0 1 1-6 0 3 3 0 1 1 6 0M14 14h6v6h-6z',
  down:'M6 9l6 6 6-6',
  expand:'M9 6l-6 6 6 6m6-12 6 6-6 6',
  collapse:'M3 6l6 6-6 6m18-12-6 6 6 6',
  chip:'M5 5h14v14H5z M9 9h6v6H9z M9 2v3M15 2v3M9 19v3M15 19v3 M2 9h3M2 15h3 M19 9h3M19 15h3',
  bytes:'M3 5h6v6H3z M15 13h6v6h-6z M14 5h2 M20 5h1 M14 10h6 M3 15h2 M8 15h1 M3 19h6',
  home:'M3 4h7v7H3z M14 4h7v4h-7z M3 15h7v5H3z M14 12h7v8h-7z',
  workspace:'M8 6l-6 6 6 6 M16 6l6 6-6 6 M14 3l-4 18',
  projects:'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z M3 11h18',
  copilot:'M14 2l2.2 6.8L23 11l-6.8 2.2L14 20l-2.2-6.8L5 11l6.8-2.2Z M5 15v6m-3-3h6 M5 3v3M3.5 4.5h3',
  debug:'M8 5h8v4H8z M7 9h10v6a5 5 0 0 1-10 0z M3 9l4 2 M3 15h4 M17 11l4-2 M17 15h4 M12 12v7',
  translate:'M3 6h17l-4-4 M21 18H4l4 4 M10 10l-2 2 2 2 M14 10l2 2-2 2',
  emulate:'M6 3l14 9-14 9z',
  deep:'M12 2l10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5',
  extensions:'M3 4h7v16H3z M14 4h7v16h-7z M5 8h3m8 0h3M5 12h3m8 4h3',
  playground:'M2 9l10-5 10 5-10 5z M6 11v5q6 6 12 0v-5 M22 9v7',
  pad:'M3 5h18v14H3z M7 9l3 3-3 3 M13 15h4',
  notes:'M19 6V3H5l8 9-8 9h14v-3',
  engines:'M5 5h14v14H5z M9 9h6v6H9z M9 2v3M15 2v3M9 19v3M15 19v3 M2 9h3M2 15h3 M19 9h3M19 15h3',
  display:'M3 6h4m4 0h10M3 12h10m4 0h4M3 18h4m4 0h10 M7 4h4v4H7z M13 10h4v4h-4z M7 16h4v4H7z',
  arrow:'M5 12h14M13 6l6 6-6 6',
  external:'M6 18L18 6M6 6h12v12',
  play:'M7 4v16l13-8Z',
  add:'M12 5v14M5 12h14',
  sidebar:'M3 4h18v16H3z M9 4v16',
  layers:'M12 2l10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5'
}

// Menu labels are independent of user content.
const russianLabels = Object.freeze({
  'Start':'Главная',
  'Library':'Проекты',
  'Studio':'Studio',
  'Assistant':'Помощник',
  'Playground':'Практика',
  'Reading guide':'Справочник',
  'Script editor':'Редактор кода',
  'Data pipeline':'Байты',
  'Components':'Компоненты',
  'Assembly to C':'Ассемблер и C',
  'Emulation & analysis':'Пошаговый разбор',
  'Debug session':'Отладка',
  'Deep Analysis':'Глубокий анализ',
  'Index a program or folder and follow calls across modules':'Индекс программы или папки и вызовы между модулями',
  'Build comparison':'Сравнение сборок',
  'Compare files and run report extensions':'Сравнение файлов и расширения отчётов',
  'Write and run code locally':'Запуск кода на этом компьютере',
  'Convert, preview and export bytes':'Просмотр, преобразования и экспорт',
  'Read arithmetic as C':'Арифметика на языке C',
  'Trace register arithmetic':'Расчёт по шагам',
  'Step through a program in LLDB':'Учебный пример в LLDB',
  'Look up ARM64 and x86 instructions':'Инструкции ARM64 и x86',
  'Installed libraries and licenses':'Проверка комплекта и лицензии',
  'Main navigation':'Разделы приложения',
  'ReverseMaxxing home':'Главная ReverseMaxxing',
  'Architecture map':'Карта программы',
  'Map':'Карта',
  'Tools':'Инструменты',
  'Find or run':'Команды и поиск',
  'Search functions, addresses and commands':'Поиск функций, адресов и команд',
  'New project':'Новый проект',
  'Show tab labels':'Показать названия',
  'Hide tab labels':'Скрыть названия',
  'Display settings':'Внешний вид',
  'Binary analysis':'Анализ бинарных файлов',
  'Binary analysis for macOS':'Анализ бинарных файлов на Mac',
  'Choose file':'Выбрать файл',
  'Open a program':'Открыть программу',
  'Recent projects':'Недавние проекты',
  'Pixel Lab':'Лаборатория цвета',
  'Inspect binaries locally, follow calls between functions and annotate addresses.':'Анализируйте файлы локально, отслеживайте вызовы функций и оставляйте заметки по адресам.',
  'Explore two filters, then save your findings':'Разберите два фильтра и сохраните выводы',
  'Try a lesson and check your answer':'Учебные задачи с проверкой ответа',
  'Filter projects':'Поиск по проектам',
  'Project name or ID':'Название или ID проекта',
  'No matching projects.':'Подходящих проектов нет.',
  'Show all':'Показать все',
  'Open project':'Открыть проект',
  'Review notes':'Сверить заметки',
  'Search notes':'Поиск заметок',
  'Receipt map':'Карта чека',
  'See how a receipt total is calculated':'Карта и объяснения на примере чека',
  'Retry':'Повторить',
  'Could not load projects':'Не удалось открыть проекты',
  'Loading projects…':'Загружаем проекты…',
  'No recent projects':'Пока нет проектов',
  'Examples':'Примеры',
  'Museum tickets':'Билеты в музей',
  'Mac demo':'Пример для Mac',
  'Byte map':'Карта байтов',
  'Callers':'Вызовы функций',
  'Opening…':'Открываем…',
  'Opening files…':'Получаем файлы…',
  'No files yet':'Нет файлов',
  'Add a program to start analysing this project.':'Выберите программу или перетащите её в окно проекта.',
  'Add file':'Добавить файл',
  'Select a project':'Выберите проект',
  'Filter binaries':'Поиск по файлам',
  'Name, format or SHA-256':'Имя, формат или SHA-256',
  'No matching files.':'Подходящих файлов нет.',
  'Opening library…':'Открываем проекты…',
  'Your library is empty':'Начните с проекта',
  'Create a project or drop a binary anywhere in this window.':'Создайте проект или перетащите программу в окно.',
  'Create a project':'Создать проект',
  'Projects':'Проекты',
  'Local files, annotations and conversations':'Файлы, заметки и переписка на этом компьютере',
  'Opening project…':'Открываем проект…',
  'Restore from file':'Из файла проекта',
  'Open portable project file':'Открыть переносимый проект',
  'File':'Файл',
  'Format':'Формат',
  'Size':'Размер',
  'Analysis':'Анализ',
  'Import file':'Добавить файл',
  'Receipt demo':'Пример с чеком',
  'Provider settings':'Параметры модели',
  'Debug session · LLDB':'Отладка · LLDB',
  'Manifest':'Манифест',
  'Export':'Экспорт',
  'Import':'Импорт',
  'ready':'Готово',
  'analyzing':'Анализ',
  'importing':'Импорт',
  'imported':'Добавлен',
  'interrupted':'Прерван',
  'partial':'Частично',
  'error':'Ошибка',
  'queued':'В очереди',
  'running':'В работе'
})
const russianNumbers = new Intl.PluralRules('ru')

export function createInterface(React,store,display,invoke,api,canMove,guide) {
  const {createElement:h, useState, useRef, useEffect} = React
  const ru=()=>display.getState().navigation!=='en'
  const label=text=>ru()&&Object.hasOwn(russianLabels,text)?russianLabels[text]:text
  function fileCount(n) {
    const unit=ru()?({one:'файл',few:'файла',many:'файлов'}[russianNumbers.select(n)]||'файла'):
      n===1?'file':'files'
    return n+' '+unit
  }
  const to = view => store.getState().set({view})
  const button = (contents,onClick,props={}) => h('button',{type:'button',onClick,...props},contents)
  function glyph(id,size=18) {
    return h('svg',{viewBox:'0 0 24 24',width:size,height:size,fill:'none',stroke:'currentColor',
      strokeWidth:1.75,strokeLinecap:'round',strokeLinejoin:'round','aria-hidden':true,key:id},
      h('path',{d:paths[id]}))
  }
  function Mark({state='idle',size=38}) {
    return h('span',{className:'rm-mark rm-'+state,'aria-hidden':true,style:{width:size,height:size}},
      h('img',{src:'/mark.svg',alt:'',draggable:false}))
  }
  function Insignia(){return h('div',{className:'rm-badge','aria-hidden':true},h(Mark,{size:35}))}
  const pages = {
    deep:'Deep Analysis',
    extensions:'Build comparison',
    home:'Start', projects:'Library', workspace:'Studio', copilot:'Assistant',
    playground:'Playground',pad:'Reading guide',notes:'Script editor',bytes:'Data pipeline',engines:'Components',
    translate:'Assembly to C',emulate:'Emulation & analysis',debug:'Debug session'
  }
  const descriptions = {
    deep:'Index a program or folder and follow calls across modules',
    extensions:'Compare files and run report extensions',
    playground:'Try a lesson and check your answer',notes:'Write and run code locally',bytes:'Convert, preview and export bytes',
    translate:'Read arithmetic as C',emulate:'Trace register arithmetic',
    debug:'Step through a program in LLDB',pad:'Look up ARM64 and x86 instructions',
    engines:'Installed libraries and licenses'
  }
  function Navigation({view,hasFile,display:options,create,busy}) {
    const [compact,shrink]=useState(false)
    const tools=useRef(null)
    useEffect(()=>{
      function dismiss(e){
        if(!tools.current?.open)return
        if(e.key==='Escape'){
          tools.current.open=false
          tools.current.querySelector('summary').focus()
        }else if(!e.key&&!tools.current.contains(e.target))tools.current.open=false
      }
      const events=['pointerdown','focusin','keydown']
      events.forEach(key=>window.addEventListener(key,dismiss))
      return ()=>events.forEach(key=>window.removeEventListener(key,dismiss))
    },[])
    const tab=id=>{
      if(id==='debug'&&window.rmxDesktop)return null
      const name=label(pages[id]),help=label(descriptions[id])
      const go=()=>{
        tools.current.open=false
        to(id==='workspace'&&!hasFile?'projects':id)
      }
      return button([glyph(id,help?19:17),h('span',{key:0},name,help&&h('small',null,help))],
        go,{className:'rm-tab',key:id,'data-page':id,'data-command':pages[id],title:help||name,'aria-label':name,'aria-current':view===id?'page':undefined})
    }
    const action=(icon,name,click)=>button(glyph(icon,18),click,{'aria-label':name,title:name,className:'rm-action rm-'+icon})
    return h('nav',{className:'rm-nav'+(compact?' compact':''),'data-lang':ru()?'ru':'en','aria-label':label('Main navigation')},
      button(h(Mark,{size:41,state:busy?'working':'idle'}),()=>to('home'),{className:'rm-brand','aria-label':label('ReverseMaxxing home'),title:'ReverseMaxxing · ⌘1'}),
      h('div',{className:'rm-tabs'},['home','projects','workspace','copilot'].map(tab),
        button([glyph('layers',17),h('span',{key:0},label('Map'))],()=>guide.showMap(false),
          {className:'rm-tab rm-atlas-open',title:label(hasFile?'Architecture map':'Receipt map'), 'aria-label':label('Architecture map')}),
        h('details',{ref:tools,className:'rm-tools'},
          h('summary',{'aria-label':label('Tools'),className:'rm-tab',title:label('Tools'),'aria-current':descriptions[view]?'page':undefined},
            glyph('tools',17),h('span',null,label('Tools')),glyph('down',13)),
          h('div',{className:'rm-popup'},h('div',{className:'rm-pop-title'},label('Tools')),Object.keys(descriptions).map(tab)))),
      button([glyph('search',16),h('span',{key:0},label('Find or run')),h('kbd',{key:1},'⌘K')],
        ()=>store.getState().set({palette:true}),{className:'rm-find',title:label('Search functions, addresses and commands')+' · ⌘K','aria-label':label('Search functions, addresses and commands')}),
      action('add',label('New project'),create),
      action(compact?'expand':'collapse',compact?label('Show tab labels'):label('Hide tab labels'),()=>shrink(!compact)),
      action('display',label('Display settings'),options))
  }

  function Home({projects,project,recentDeep,onCreate,onPair,restore,error,retry,reading,returnToPixel}) {
    const restoreInput=useRef(null)
    const current=store(s=>s.binaryId)
    const [loading,setLoading]=useState('')
    const active=useRef(true)
    useEffect(()=>{active.current=true;return()=>{active.current=false}},[])
    const open=async p=>{
      if(loading) return
      if(p.id===project?.id&&current){to('workspace');return}
      setLoading(p.id)
      try {
        const info=await api('/projects/'+p.id+'?compact=true')
        if(!active.current)return
        const resume=reading?.resume(info)
        const first=info.binaries.at(-1)
        if(!resume&&info.binaries.length!==1){
          store.getState().set({projectId:p.id,view:'projects'})
          return
        }
        store.getState().set({projectId:p.id,guideOpen:false,guideMode:'file'})
        store.getState().selectBinary(resume?.file||first.id)
      }catch(e){if(active.current)store.getState().set({notice:e.message})}
      finally{if(active.current)setLoading('')}
    }
    const recent=p=>{
      const last=reading?.get(p.id)
      return button([
      h('span',{key:0,className:'rm-tile'},glyph('projects',19)),
      h('span',{key:1,className:'rm-line'},h('strong',null,p.name),
        h('small',null,loading===p.id?label('Opening…'):last?
          (ru()?'Продолжить':'Resume')+' · '+last.tab+' · '+last.address:fileCount(p.binary_count))),
      h('span',{key:2,className:'rm-date'},new Date(p.created*1000).toLocaleDateString(ru()?'ru-RU':'en-GB',{day:'numeric',month:'short'})),
      glyph('arrow',15)],()=>open(p),{className:'rm-row',key:p.id,title:p.name,disabled:!!loading,
        'data-resume':last?.address})
    }
    const resumeDeep=recentDeep&&button([
      h('span',{key:0,className:'rm-tile'},glyph('deep',19)),
      h('span',{key:1,className:'rm-line'},h('strong',null,recentDeep.name),
        h('small',null,[ru()?'Продолжить':'Resume',label(pages.deep),
          recentDeep.selection?.rva&&'RVA '+recentDeep.selection.rva].filter(Boolean).join(' · '))),
      h('span',{key:2,className:'rm-date'},new Date(recentDeep.updated).toLocaleDateString(ru()?'ru-RU':'en-GB',{day:'numeric',month:'short'})),
      glyph('arrow',15)],()=>to('deep'),{className:'rm-row',key:'deep-'+recentDeep.id,
        'data-deep':'resume',title:recentDeep.name,disabled:!!loading})
    const sample=(id,name,format,hotkey)=>button([
      h('span',{key:0,className:'rm-file'},glyph(id==='mac'?'chip':'bytes',23)),
      h('span',{key:1,className:'rm-line'},h('strong',null,label(name)),h('small',null,format)),
      glyph('external',16)],()=>invoke(({mac:'macDemo',elf:'example',bytes:'byteMap',calls:'callers'})[id]),{
        'data-example':id,title:label(name)+' · '+hotkey,className:'rm-sample'})
    return h('div',{className:'rm-home scroll-pane'},
      h('div',{className:'rm-spread'},
        h('div',{className:'rm-desk'},
          h('section',{className:'rm-headline'},
            h('div',{className:'rm-kicker'},h('i',null),label(globalThis.rmxDesktop?'Binary analysis':'Binary analysis for macOS')),
            h('h1',null,'Reverse',h('span',null,'Maxxing')),
            h('p',null,label('Inspect binaries locally, follow calls between functions and annotate addresses.'))),
          h('section',{className:'rm-open','aria-label':label('Open a program')},
            h('div',{className:'rm-ctas'},
              h(guide.OpenButton,{primary:true,label:label('Choose file')}),
              button([glyph('deep',18),label(pages.deep)],()=>to('deep'),
                {className:'rm-deep','data-deep':'open',title:label(descriptions.deep)}),
              onPair&&button([glyph('extensions',18),ru()?'Сравнить сборки':'Compare builds'],onPair,
                {className:'rm-compare','data-action':'compare-builds'})),
            h('div',{className:'rm-learn'},
              button([glyph('chip',18),label('Pixel Lab')],()=>to('pixel'),
                {className:'rm-pixel',autoFocus:returnToPixel,title:label('Explore two filters, then save your findings'),'data-action':'pixel'}),
              button([glyph('playground',18),label('Playground')],()=>to('playground'),
                {className:'rm-practice',title:label('Playground')+' · ⌘2','data-action':'playground'}))),
          h('section',{className:'rm-recent'},
            h('header',null,h('h3',null,label('Recent projects')),
              button([glyph('projects',15),label(restore.isPending?'Opening project…':'Open project')],
                ()=>restoreInput.current?.click(),{'data-action':'restore',disabled:restore.isPending,title:label('Open portable project file')+' · JSON'}),
              h('input',{ref:restoreInput,type:'file',hidden:true,accept:'.json','aria-label':label('Open portable project file'),
                onChange:e=>{const file=e.target.files?.[0];e.target.value='';if(file)restore.mutate(file)}}),
              button([label('Library'),glyph('arrow',15)],()=>to('projects'))),
            error?h('div',{className:'rm-empty',role:'alert'},
              h('span',null,label('Could not load projects')),button(label('Retry'),retry)):null,
            projects?.length||recentDeep?h('div',{className:'rm-recents'},resumeDeep,
              projects&&(reading?.first(projects)||projects.slice(0,6)).map(recent)):
            !error&&
              h('div',{className:'rm-empty'},glyph('projects',20),
                h('span',null,projects?label('No recent projects'):label('Loading projects…')),
                button([glyph('add',15),label('New project')],onCreate))),
          h('section',{className:'rm-samples'},
            h('header',null,h('h3',null,label('Examples')),
              button([glyph('layers',16),label('Receipt map'),glyph('arrow',15)],()=>guide.showMap(true),
                {className:'rm-atlas-demo',title:label('See how a receipt total is calculated')})),
            h('div',null,sample('mac','Mac demo','Mach-O · ARM64','⌥⌘M'),
              sample('elf','Museum tickets','ELF · x86-64','⌥⌘T'),
              sample('bytes','Byte map','ELF · x86-64','⌥⌘O'),
              sample('calls','Callers','ELF · x86-64','⌥⌘L')))),
        h('div',{className:'rm-poster','aria-hidden':true},
          h('div',{className:'rm-print'},h('img',{src:'/form.svg',alt:'',draggable:false})),
          h('i'),h('i'),h('i'),h('i'))))
  }

  // The host owns the queries, restore mutation and binary selection.
  function Library({projects, selection, files, total, query, filter, onCreate, onImport,
                    restore, review, findNotes, bytes, Status, Loading, Problem}) {
    const input=useRef(null)
    const active=useRef(null)
    const state=store()
    const current=state.projectId
    const list=projects.data||[]
    const [term,search]=useState('')
    const normalized=text=>text.normalize('NFKC').toLowerCase()
    const filterKey=normalized(term.trim())
    const visible=filterKey?list.filter(p=>normalized(p.name+' '+p.id).includes(filterKey)):list
    const pick=id=>{state.set({projectId:id});search('')}
    useEffect(()=>{
      active.current?.scrollIntoView({block:'nearest',inline:'nearest'})
    },[current,list.length,term])
    const project=p=>button([
      glyph('projects',16),h('strong',{key:'name'},p.name),
      h('span',{key:'count'},p.binary_count)],
      ()=>pick(p.id),
      {className:'rm-folder',ref:p.id===current?active:undefined,key:p.id,
       'aria-pressed':p.id===current,title:p.name+' · '+new Date(p.created*1000).toLocaleDateString()})
    const open=file=>file.id===state.binaryId?state.set({view:'workspace'}):state.selectBinary(file.id)
    const fileRow=file=>button([
      h('span',{key:'name'},glyph('chip',17),h('strong',null,file.name)),
      h('code',{key:'format'},file.metadata?.format||'Binary'),
      h('span',{key:'size'},bytes(file.size)),
      h('code',{key:'hash',title:file.sha256},file.sha256.slice(0,12)),
      h('span',{key:'state'},h(Status,{value:file.status})),glyph('external',16)
    ],()=>open(file),{className:'rm-record',key:file.id,title:file.name})
    const empty=(title,desc,action)=>h('section',{className:'rm-library-empty'},
      glyph('layers',34),h('h2',null,title),h('p',null,desc),action)
    const fileArea=()=>{
      if(selection.isPending) return h(Loading,null,label('Opening files…'))
      if(selection.isError) return h(Problem,{error:selection.error,retry:()=>selection.refetch()})
      if(!total) return empty(label('No files yet'),label('Add a program to start analysing this project.'),
        current&&button([glyph('add',16),label('Add file')],onImport,{className:'primary'}))
      return h('section',{className:'rm-records'},
        h('header',null,h('h2',null,selection.data?.name||label('Select a project')),
          h('label',{className:'rm-filter'},glyph('search',15),
            h('input',{type:'search','aria-label':label('Filter binaries'),value:query,
              placeholder:label('Name, format or SHA-256'),onChange:e=>filter(e.target.value)})),
          current&&button(label('Search notes'),findNotes,{'data-notes':'start'}),
          current&&button([glyph('add',16),label('Add file')],onImport)),
        h('div',{className:'rm-record rm-columns','aria-hidden':true},
          ...['File','Format','Size','SHA-256','Analysis'].map(name=>h('span',{key:name},label(name)))),
        files.length?files.map(fileRow):h('p',{className:'rm-none'},label('No matching files.')))
    }
    const body=()=>{
      if(projects.isPending) return h(Loading,null,label('Opening library…'))
      if(projects.isError) return h(Problem,{error:projects.error,retry:()=>projects.refetch()})
      if(!list.length) return empty(label('Your library is empty'),label('Create a project or drop a binary anywhere in this window.'),
        button([glyph('add',16),label('Create a project')],onCreate))
      return h(React.Fragment,null,
        h('div',{className:'rm-project-filter'},
          h('label',{className:'rm-filter'},glyph('search',15),
            h('input',{type:'search','data-search':'projects','aria-label':label('Filter projects'),
              placeholder:label('Project name or ID'),value:term,onChange:e=>search(e.target.value),
              onKeyDown:e=>{
                if(e.nativeEvent.isComposing)return
                if(e.key==='Escape'){e.preventDefault();search('')}
                if(e.key==='Enter'&&visible.length){e.preventDefault();pick(visible[0].id)}
              }})),
          h('span',{role:'status'},visible.length?visible.length+' / '+list.length:label('No matching projects.')),
          filterKey&&button(label('Show all'),()=>search(''))),
        h('nav',{className:'rm-folders','aria-label':label('Projects')},visible.map(project)),
        (!filterKey||visible.some(p=>p.id===current))&&fileArea())
    }
    return h('div',{className:'rm-library scroll-pane'},
      h('header',null,
        h('div',null,h('h1',null,label('Library')),h('p',null,label('Local files, annotations and conversations'))),
        h('div',null,
          current&&total>0&&button(label('Review notes'),review,{'data-review':'start'}),
          button([glyph('projects',16),restore.isPending?label('Opening project…'):label('Restore from file')],
              ()=>input.current?.click(),{disabled:restore.isPending}),
          h('input',{ref:input,type:'file',hidden:true,accept:'.json','aria-label':label('Open portable project file'),
            onChange:event=>{const file=event.target.files?.[0];if(file)restore.mutate(file);event.target.value=''}}),
          button([glyph('add',17),label('New project')],onCreate,{className:'primary'}))),
      body())
  }

  // This layer never delays boot. A click or key dismisses it without triggering the control under it.
  let close=null,loaded=false
  function dismiss(){close?.()}
  function ready(){loaded=true}
  function intro(force=false){
    dismiss()
    if(!canMove() || (!force&&!display.getState().intro))return
    const stage=document.createElement('div')
    stage.className='rm-start'
    stage.setAttribute('aria-hidden','true')
    stage.innerHTML='<div class="rm-intro-graphics"><img src="/mark.svg" alt=""><div><strong>ReverseMaxxing</strong><small>by Imransql212</small></div></div>'
    if(!force) document.documentElement.classList.add('rm-boot')
    document.body.appendChild(stage)
    let timer
    function remove(){
      clearTimeout(timer)
      document.documentElement.classList.remove('rm-boot')
      stage.remove()
      window.removeEventListener('keydown',skip,true)
      close=null
    }
    function skip(e){
      if(e.type==='keydown' && (e.metaKey||e.ctrlKey||e.altKey||e.key==='Tab')){remove();return}
      e.preventDefault();e.stopPropagation();remove()
    }
    function finish(){
      if(!loaded && performance.now()<3800){timer=setTimeout(finish,70);return}
      document.documentElement.classList.remove('rm-boot')
      stage.classList.add('done')
      timer=setTimeout(remove,200)
    }
    close=remove
    stage.addEventListener('click',skip)
    window.addEventListener('keydown',skip,true)
    timer=setTimeout(finish,force?1450:960)
  }
  return {label,Mark,Insignia,Navigation,Home,Library,intro,ready,dismiss}
}
