const uiText=(en,ru)=>globalThis.document?.documentElement?.lang==='en'?en:ru
// SPDX-License-Identifier: MIT
// One temporary session. A source file selected in the viewer stays in this tab.
function el(tag,cls,...children) {
  const node=document.createElement(tag)
  if(cls)node.className=cls
  node.append(...children)
  return node
}
const box=(...children)=>el('div','rd-row',...children)
const button=(text,click,cls='')=>{
  const node=el('button',cls,text)
  node.type='button'
  node.onclick=click
  return node
}
const hint=text=>el('p','rd-muted',text)
const labels={closed:uiText("No program",'Нет программы'),loaded:uiText("Ready",'Готово'),stopped:uiText("Stopped",'Пауза'),running:uiText("Running",'Выполняется'),exited:uiText("Finished",'Завершено')}
const actions={run:'Run',pause:'Pause',next:'Step over',into:'Step into',out:'Step out',continue:'Continue',
  stop:'Stop',enable:uiText("Enabling breakpoint",'Включение точки'),disable:uiText("Disabling breakpoint",'Отключение точки'),breakpoint:uiText("Breakpoint",'Точка останова'),
  frame:uiText("Frame",'Кадр'),thread:uiText("Thread",'Поток')}
const locationOf=f=>f?.file&&f.line?f.file+':'+f.line:''
const live=state=>state==='running'||state==='stopped'
const chunkSize=220

export function mountDebug(host,ctx) {
  const post=(path,body)=>ctx.api('/debug/'+path,{method:'POST',body:JSON.stringify(body)})
  const action=(op,fields={})=>post('action',{session,op,...fields})
  let closed=false,busy=false,timer,polling=null,session='',title=''
  let current={state:'closed'},source=null,preview=0
  const target=el('strong',null,'Apple LLDB')
  const state=el('span','rd-state')
  state.setAttribute('role','status')
  const pid=el('span','rd-pid')
  const demo=button('Mac demo',()=>load(null),'primary')
  demo.dataset.debug='demo'
  const selected=button('Load selected binary',()=>load(ctx.binaryId))
  const refresh=button(uiText("Refresh",'Обновить'),()=>issue('status'))
  refresh.title=uiText("Status updates automatically during a session",'В активном сеансе статус обновляется автоматически')
  const caution=hint(uiText("Run starts a copy of the program with your account permissions. Only run trusted builds you created. Leaving this tool closes the session.",'Run запускает копию программы с правами вашей учётной записи. Используйте только свои доверенные сборки. При выходе из раздела сеанс закроется.'))
  const library=button(uiText("Library log",'Журнал библиотеки'),()=>{
    archive.hidden=!archive.hidden
    library.setAttribute('aria-expanded',String(!archive.hidden))
    if(!archive.hidden)archive.refresh()
  })
  library.dataset.debug='library-events'
  library.setAttribute('aria-expanded','false')
  const overview=el('div','rd-top',box(el('h1',null,'Debug session'),state,pid),box(library,demo,selected))
  const archive=libraryPanel()
  const run=button('▶  Run',()=>{
    const argv=args.value?args.value.split('\n'):[]
    if(argv.length>64||argv.some(line=>line.length>4096||line.includes('\0'))){
      ctx.notify(uiText("Use up to 64 arguments, with at most 4096 characters each.",'Укажите до 64 аргументов, не более 4096 символов в каждом.'))
      return
    }
    const question=live(current.state)?uiText("Stop the current process and restart ",'Остановить текущий процесс и снова запустить '):uiText("Run ",'Запустить ')
    if(!confirm(question+title+uiText(" with your permissions on this Mac?\n\nThe program can read and modify your files. Continue only if you trust the file.",' с вашими правами на этом Mac?\n\nПрограмма сможет читать и изменять ваши файлы. Продолжайте только для доверенного файла.')))return
    issue('run',{confirmed:true,args:argv})
  },'primary')
  const resume=button('Continue',()=>issue('continue'))
  const pause=button('Pause',()=>issue('pause'))
  const over=button('Step over',()=>issue('next'))
  const into=button('Step into',()=>issue('into'))
  const out=button('Step out',()=>issue('out'))
  const stop=button('Stop',()=>issue('stop'))
  run.dataset.debug='run'
  resume.dataset.debug='resume'
  const controls=box(run,resume,pause,over,into,out,stop,refresh)
  const bp=el('input')
  bp.value='main'
  bp.maxLength=120
  bp.spellcheck=false
  bp.placeholder=uiText("main or demo.c:5",'main или demo.c:5')
  bp.setAttribute('aria-label',uiText("Function or file and line",'Функция или файл и строка'))
  const plus=button(uiText("Add",'Добавить'),()=>{
    const name=bp.value.trim()
    if(!name)return
    if(!current.breakpoints?.includes(name))issue('breakpoint',{name})
    else if(current.breakpoint_details?.some(p=>p.name===name&&!p.enabled))issue('enable',{name})
    else ctx.notify(uiText("This breakpoint is already enabled.",'Точка останова уже включена.'))
  })
  plus.dataset.debug='add'
  bp.dataset.debug='location'
  bp.onkeydown=e=>{if(e.key==='Enter')plus.click()}
  const breaks=box()
  const args=el('textarea')
  args.rows=2
  args.placeholder=uiText("One argument per line",'По одному аргументу в строке')
  args.setAttribute('aria-label',uiText("Launch arguments",'Аргументы запуска'))
  args.spellcheck=false
  const stack=el('ol','rd-stack')
  const threads=el('select','rd-threads')
  threads.setAttribute('aria-label',uiText("Inspect thread",'Просмотр потока'))
  threads.onchange=()=>issue('thread',{thread:Number(threads.value)})
  const stackTitle=el('h3',null,uiText("Call stack",'Стек вызовов'))
  const vars=el('dl')
  const localsTitle=el('h3',null,uiText("Local values",'Локальные значения'))
  const aside=el('aside',null,el('h3',null,uiText("Breakpoints",'Точки останова')),box(bp,plus),breaks,
    hint(uiText("Enter a function name or a line such as demo.c:5. You can also select a line number in the source.",'Добавьте функцию или строку вида demo.c:5. В исходнике можно нажать номер строки.')),
    el('h3',null,uiText("Launch arguments",'Аргументы запуска')),args,hint(uiText("Applies on the next Run. Spaces within a line are preserved.",'Применятся при следующем Run. Пробелы внутри строки сохраняются.')),
    stackTitle,threads,stack,localsTitle,vars,
    hint(uiText("Values may be undefined before assignment. Stepping uses the top frame of the stopped thread marked with a star.",'До присваивания значение может быть неопределённым. Шаги выполняются из верхнего кадра остановленного потока, отмеченного звёздочкой.')))

  const sources=new Map()
  let readVersion=0
  const sourceList=el('select','rd-file-list')
  sourceList.setAttribute('aria-label',uiText("Open sources",'Открытые исходники'))
  sourceList.onchange=()=>{selectSource(sourceList.value);drawCode()}
  const file=el('input')
  file.type='file'
  file.multiple=true
  file.hidden=true
  file.accept='.c,.cc,.cpp,.cxx,.h,.hpp,.m,.mm,.swift,.rs,.go,.s,.asm,.txt'
  file.onchange=()=>openSources(Array.from(file.files||[]))
  const open=button(uiText("Open source",'Открыть исходник'),()=>file.click())
  open.title=uiText("Select one or more files. The text stays in this tab. Source names must match the debug symbols.",'Можно выбрать несколько файлов. Текст остаётся во вкладке. Имя исходника должно совпадать с именем в отладочных символах.')
  const code=el('div','rd-source')
  const sourceTitle=el('strong','rd-caption',uiText("Source code",'Исходный код'))
  const here=button(uiText("Go to frame",'К кадру'),()=>{
    selectSource(current.stack?.[current.frame||0]?.file)
    preview=0
    drawCode()
  })
  const jump=el('input','rd-jump')
  jump.type='number'
  jump.min=1
  jump.placeholder=uiText("Line",'Строка')
  jump.setAttribute('aria-label',uiText("Go to line",'Перейти к строке'))
  jump.onkeydown=e=>{
    if(e.key!=='Enter'||!source)return
    const n=jump.valueAsNumber
    if(Number.isInteger(n)&&n>=1&&n<=source.lines.length){preview=n;drawCode()}
    else ctx.notify(uiText("Enter a line number from 1 to ",'Введите номер строки от 1 до ')+source.lines.length+'.')
  }
  const query=el('input')
  query.type='search'
  query.maxLength=256
  query.placeholder=uiText("Find in source",'Поиск в исходнике')
  query.setAttribute('aria-label',query.placeholder)
  const matches=el('span','rd-muted')
  matches.setAttribute('role','status')
  const previous=button('↑',()=>find(-1)),next=button('↓',()=>find(1))
  previous.setAttribute('aria-label',uiText("Previous matching line",'Предыдущая строка с совпадением'))
  next.setAttribute('aria-label',uiText("Next matching line",'Следующая строка с совпадением'))
  const findBar=box(query,matches,previous,next)
  let found=[],match=0
  function find(direction) {
    if(!direction){
      found=[]
      if(query.value&&source)source.lines.forEach((line,i)=>{if(line.includes(query.value))found.push(i+1)})
      match=0
    }else if(found.length)match=(match+direction+found.length)%found.length
    previous.disabled=next.disabled=found.length<2
    matches.textContent=!query.value?'':found.length?(match+1)+' / '+found.length:uiText("No lines",'Нет строк')
    preview=found[match]||0
    drawCode()
  }
  query.oninput=()=>find(0)
  query.onkeydown=e=>{
    if(e.key==='Enter')find(e.shiftKey?-1:1)
    if(e.key==='Escape'){e.preventDefault();query.value='';find(0)}
  }
  const reason=el('span','rd-muted')
  const consoleText=el('pre','rd-console')
  const save=button(uiText("Save output",'Сохранить вывод'),async()=>{
    try{await ctx.download('debug-output.txt',current.output)}catch(error){ctx.notify(error)}
  })
  const history=el('ol','rd-history')
  const historyTitle=el('h3')
  const events=[]
  const log=el('ol','rd-log')
  const logTitle=el('summary')
  const exportLog=button(uiText("Save log",'Сохранить журнал'),async()=>{
    try{
      await ctx.download('debug-events.json',JSON.stringify({format:'rmx-debug-events-v1',events},null,2))
    }catch(error){ctx.notify(error)}
  })
  exportLog.title=uiText("Last 500 session events. Includes function and file names, line numbers and time.",'Последние 500 событий сеанса. Содержит имена функций и файлов, номера строк и время.')
  const modules=el('ul','rd-modules')
  const moduleTitle=el('summary')
  const content=el('div','rd-content',box(target,reason),controls,
    box(sourceTitle,sourceList,here,jump,open,file),findBar,code,box(el('h3',null,uiText("Console",'Консоль')),save),consoleText,
    box(historyTitle,exportLog),history,el('details','rd-details',logTitle,log),
    el('details','rd-details',moduleTitle,modules))
  const root=el('section','rm-debug',overview,archive,caution,el('div','rd-grid',content,aside))
  host.replaceChildren(root)
  root.onkeydown=e=>{
    if(!source||!(e.metaKey||e.ctrlKey)||e.altKey)return
    const field=e.code==='KeyF'?query:e.code==='KeyG'?jump:null
    if(field){
      e.preventDefault()
      e.stopPropagation()
      field.focus()
      field.select()
    }
  }

  function libraryPanel() {
    const list=el('ol','rd-library-events')
    const title=el('strong','rd-caption')
    const notice=el('span','rd-muted')
    notice.setAttribute('role','status')
    const all=button(uiText("All sessions",'Все сеансы'),()=>readEvents())
    const reload=button(uiText("Refresh log",'Обновить журнал'),()=>readEvents(key))
    const newer=button(uiText("Back",'Назад'),()=>readEvents(key,cursors.slice(0,-1)))
    const older=button(uiText("Next",'Далее'),()=>readEvents(key,[...cursors,cursor]))
    const clear=button(uiText("Clear log",'Очистить журнал'),async()=>{
      if(!through||!confirm(uiText("Delete this library's debug log, including entries from older versions? Projects and breakpoints will be kept. This cannot be undone.",'Удалить из этой библиотеки весь журнал отладки, включая записи старых версий? Проекты и точки останова сохранятся. Отменить удаление нельзя.')))return
      const stamp=++revision
      clear.disabled=true
      try{
        const result=await post('events/clear',{through,confirmed:true})
        if(!closed&&stamp===revision){ctx.notify(uiText("Entries deleted · ",'Удалено записей · ')+result.removed);readEvents()}
      }catch(error){
        if(!closed&&stamp===revision){clear.disabled=false;ctx.notify(error)}
      }
    })
    const panel=el('section','rd-library',box(title,all,reload,clear),list,
      box(notice,newer,older),hint(uiText("The library stores time, event number, session ID, action and counters. Select an event to open the session.",'В библиотеке сохраняются время, номер события, код сеанса, тип действия и счётчики. Нажмите на запись, чтобы открыть события сеанса.')))
    panel.hidden=true
    let key='',cursors=[0],cursor=0,through=0,revision=0
    const kinds={...labels,loaded:uiText("Loading",'Загрузка'),closed:uiText("Closing",'Закрытие'),breakpoint:uiText("Breakpoint",'Точка останова')}
    async function readEvents(filter='',pages=[0]) {
      const stamp=++revision
      key=filter
      cursors=pages
      const limit=20,position=pages.at(-1)
      const path=key?'/debug/sessions/'+encodeURIComponent(key)+'/events?after='+position+'&limit='+(limit+1)
        :'/debug/events?before='+position+'&limit='+limit
      title.textContent=key?uiText("Session · ",'Сеанс · ')+key.slice(0,8):uiText("Library log",'Журнал библиотеки')
      all.hidden=!key
      clear.hidden=!!key||pages.length>1
      older.disabled=newer.disabled=clear.disabled=true
      notice.textContent=uiText("Opening log…",'Открываю журнал…')
      list.replaceChildren()
      try{
        const data=await ctx.api(path)
        if(closed||revision!==stamp)return
        const entries=key?data.slice(0,limit):data.entries
        through=entries[0]?.sequence||0
        cursor=key?(data.length>limit?entries.at(-1).sequence:0):data.next
        for(const entry of entries){
          const item=button(entry.created?new Date(entry.created*1000).toLocaleString('ru-RU'):'—',
            ()=>readEvents(entry.session_id))
          item.dataset.kind=entry.kind
          item.disabled=!!key||!entry.session_id
          item.append(el('span',null,kinds[entry.kind]||uiText("Event",'Событие')),el('small',null,entry.session_id?.slice(0,8)||'—'))
          list.append(el('li',null,item))
        }
        list.scrollTop=0
        newer.disabled=pages.length<2
        older.disabled=!cursor
        clear.disabled=!through
        notice.textContent=entries.length?uiText("Page ",'Страница ')+pages.length+(key?uiText(" · oldest first",' · от начала'):uiText(" · newest first",' · сначала новые')):uiText("No entries yet",'Записей пока нет')
        if(data.missed)notice.textContent+=uiText(" · Events that could not be saved during this run · ",' · Не удалось записать событий за текущий запуск — ')+data.missed
      }catch(error){
        if(!closed&&revision===stamp){notice.textContent=uiText("Log unavailable",'Журнал недоступен');ctx.notify(error)}
      }
    }
    panel.refresh=()=>readEvents()
    return panel
  }

  function selectSource(name) {
    const item=sources.get(name)
    if(!item||item===source)return
    source=item
    sourceList.value=name
    query.value=matches.textContent=''
    previous.disabled=next.disabled=true
    found=[]
    preview=0
  }
  async function openSources(items) {
    const owner=session
    if(!items.length||!owner||source?.demo)return
    const version=++readVersion
    file.value=''
    try{
      const names=items.map(item=>item.name)
      if(new Set(names).size!==names.length)throw Error(uiText("Select only one source file with each name.",'Выберите по одному исходнику с каждым именем.'))
      if(new Set([...sources.keys(),...names]).size>16)throw Error(uiText("Open up to 16 source files in one session.",'В сеансе можно открыть до 16 исходников.'))
      const pending=[]
      for(const item of items){
        if(item.size>1024*1024)throw Error(uiText("Choose a source file up to 1 MiB.",'Выберите текст исходника размером до 1 МиБ.'))
        const text=new TextDecoder('utf-8',{fatal:true}).decode(await item.arrayBuffer())
        if(closed||owner!==session||version!==readVersion)return
        if(text.includes('\0')||!text.trim())throw Error(uiText("Expected nonempty UTF-8 text.",'Ожидается непустой текст UTF-8.'))
        const lines=text.split(/\r\n?|\n/)
        if(lines.length>50000)throw Error(uiText("Open a source file with up to 50,000 lines.",'Откройте исходник до 50 000 строк.'))
        pending.push({name:item.name,lines})
      }
      for(const item of pending)sources.set(item.name,item)
      sourceList.replaceChildren(...Array.from(sources.keys(),name=>new Option(name,name)))
      const fileName=current.stack?.[current.frame||0]?.file
      selectSource(names.includes(fileName)?fileName:names[0])
      paint()
    }catch(error){if(!closed&&owner===session&&version===readVersion)ctx.notify(error)}
  }
  function drawCode() {
    const frame=current.stack?.[current.frame||0]
    const focused=source&&source.name===frame?.file&&frame.line<=source.lines.length?frame.line:0
    code.replaceChildren()
    sourceTitle.textContent=source?.name||locationOf(frame)||uiText("Source code",'Исходный код')
    sourceList.hidden=sources.size<2
    sourceTitle.hidden=!sourceList.hidden
    here.hidden=here.disabled=!frame?.line||!sources.has(frame.file)
    open.hidden=!session||!!source?.demo
    jump.hidden=findBar.hidden=!source
    if(!source){
      if(!session) {
        code.append(el('h2',null,uiText("First session",'Первый сеанс')),el('p',null,uiText("Open Mac demo and add breakpoints at main and add35. Select Run, then Continue. The second stop shows the argument 65. Select Continue again to see 100.",'Откройте Mac demo и добавьте точки останова main и add35. Нажмите Run, затем Continue. Вторая остановка покажет аргумент 65. Ещё один Continue выведет 100.')),
          hint(uiText("Apple Command Line Tools with LLDB are required. For a program of your own, choose a 64-bit Mach-O in Studio.",'Нужны Apple Command Line Tools с LLDB. Для собственной программы выберите 64-битный Mach-O в Studio.')))
      }else{
        code.append(el('h2',null,frame?.name||title),
          hint(uiText("Select your UTF-8 source. The text will stay in the tab. Line navigation and local values require debug symbols.",'Выберите свой исходник в UTF-8. Текст останется во вкладке. Для переходов по строкам и просмотра локальных значений нужны отладочные символы.')))
      }
      return
    }
    const {name,lines}=source
    const focus=preview||focused||1
    const start=Math.max(0,Math.min(focus-1-Math.floor(chunkSize/2),lines.length-chunkSize))
    jump.max=lines.length
    if(document.activeElement!==jump)jump.value=focus
    const canBreak=/^[\p{L}\p{N}_][\p{L}\p{N}_. -]{0,110}$/u.test(name)
    const active=new Set(current.breakpoints)
    const inactive=new Set(current.breakpoint_details?.filter(b=>!b.enabled).map(b=>b.name))
    const rows=document.createDocumentFragment()
    if(frame?.file&&!focused)rows.append(hint(uiText("This frame belongs to ",'Кадр относится к ')+(locationOf(frame)||frame.file)+uiText(". Check your source file and build version.",'. Проверьте исходный файл и версию сборки.')))
    if(!canBreak)rows.append(hint(uiText("Function breakpoints are available for this file name.",'Для этого имени файла доступны точки останова по имени функции.')))
    if(start>0)rows.append(button(uiText("↑ Up",'↑ Выше'),()=>{preview=start;drawCode()},'rd-page'))
    let cursor
    for(let i=start;i<Math.min(lines.length,start+chunkSize);i++) {
      const number=i+1,key=name+':'+number,isSet=active.has(key)
      const line=button(String(number),()=>issue('breakpoint',{name:key}),'rd-number')
      line.title=(isSet?uiText("Remove breakpoint · ",'Удалить точку останова · '):uiText("Set breakpoint · ",'Поставить точку останова · '))+key
      line.setAttribute('aria-label',line.title)
      line.setAttribute('aria-pressed',String(isSet))
      if(inactive.has(key))line.classList.add('rd-off')
      line.disabled=!canBreak||current.state==='running'||busy
      const row=el('div',number===focused?'rd-current':'',line)
      const at=query.value?lines[i].indexOf(query.value):-1
      if(at<0)row.append(lines[i])
      else row.append(lines[i].slice(0,at),el('mark',null,query.value),lines[i].slice(at+query.value.length))
      if(number===focus) {
        cursor=row
        if(preview)row.classList.add('rd-preview')
      }
      rows.append(row)
    }
    if(start+chunkSize<lines.length)rows.append(button(uiText("↓ Down",'↓ Ниже'),()=>{preview=start+chunkSize+1;drawCode()},'rd-page'))
    code.append(rows)
    if(cursor)code.scrollTop=cursor.offsetTop-code.clientHeight/2+cursor.offsetHeight/2
  }

  function buttons() {
    const active=current.state==='running',paused=current.state==='stopped'
    selected.disabled=busy||!ctx.binaryId||active||paused
    demo.disabled=busy||active||paused
    refresh.disabled=run.disabled=args.disabled=busy||!session
    run.textContent=live(current.state)?'↻  Restart':current.state==='exited'?'↻  Run again':'▶  Run'
    for(const b of [over,into,out,resume])b.disabled=busy||!paused
    pause.disabled=busy||!active
    stop.disabled=busy||(!active&&!paused)
    bp.disabled=plus.disabled=busy||active||!session
    threads.disabled=busy||!paused||(current.threads?.length||0)<2
    save.disabled=!current.output
  }
  function paint() {
    buttons()
    const {state:phase,output,exit_code,reason:why,stack:frames=[],frame=0,locals=[],breakpoints=[]}=current
    state.textContent=labels[phase]+(phase==='exited'?' · '+exit_code:'')
    state.dataset.phase=phase
    target.textContent=title||'Apple LLDB'
    reason.textContent=why||''
    pid.textContent=current.pid?'PID '+current.pid:''
    breaks.replaceChildren(...breakpoints.map(name=>{
      const info=current.breakpoint_details?.find(b=>b.name===name)
      const switchPoint=el('input')
      switchPoint.type='checkbox'
      switchPoint.checked=info?.enabled!==false
      switchPoint.disabled=plus.disabled
      switchPoint.title=(switchPoint.checked?uiText("Disable ",'Отключить '):uiText("Enable ",'Включить '))+name
      switchPoint.setAttribute('aria-label',switchPoint.title)
      switchPoint.onchange=()=>issue(switchPoint.checked?'enable':'disable',{name})
      const b=button(name+'  ×',()=>issue('breakpoint',{name}),'rd-chip')
      b.title=uiText("Remove breakpoint",'Удалить точку останова')
      b.disabled=plus.disabled
      const counter=el('small','rd-muted',String(info?.hits||0))
      counter.title=uiText("Hit count",'Число срабатываний')
      const number=el('span','rd-muted',info?.number?'#'+info.number:'')
      number.title=uiText("LLDB breakpoint number",'Номер точки в LLDB')
      return el('div','rd-point',switchPoint,b,number,counter)
    }))
    const items=current.threads||[]
    threads.hidden=!items.length
    const count=current.thread_count||items.length
    stackTitle.textContent=items.length?uiText("Call stack · threads ",'Стек вызовов · потоки ')+(count>items.length?items.length+uiText(" of ",' из '):'')+count:uiText("Call stack",'Стек вызовов')
    threads.replaceChildren(...items.map((item,i)=>new Option(
      (i===0?'★ ':'')+'#'+item.id+'  '+[item.name,item.frame?.name,locationOf(item.frame)].filter(Boolean).join(' · '),String(i))))
    threads.value=String(current.thread||0)
    stack.replaceChildren(...frames.map((f,i)=>{
      const row=button(f.name,()=>issue('frame',{frame:i}))
      row.setAttribute('aria-pressed',String(i===frame))
      if(locationOf(f))row.append(el('small',null,locationOf(f)))
      return el('li',null,row)
    }))
    localsTitle.textContent=frames.length?uiText("Local values · ",'Локальные значения · ')+(frame+1):uiText("Local values",'Локальные значения')
    vars.replaceChildren(...locals.flatMap(([k,v])=>[el('dt',null,k),el('dd',null,v)]))
    historyTitle.textContent=uiText("Stop history · ",'История остановок · ')+(current.total_stops||0)
    exportLog.disabled=!events.length
    logTitle.textContent=uiText("Session log · ",'Журнал сеанса · ')+events.length
    history.replaceChildren(...[...(current.history||[])].reverse().map(entry=>{
      const row=button(entry.step+'  '+(actions[entry.action]||entry.action),()=>{
        selectSource(entry.file)
        preview=entry.line
        drawCode()
        code.scrollIntoView({block:'nearest'})
      })
      row.append(el('span',null,entry.name))
      if(entry.thread_id)row.append(el('small',null,'#'+entry.thread_id))
      row.append(el('small',null,locationOf(entry)))
      row.disabled=!entry.line||entry.line>(sources.get(entry.file)?.lines.length||0)
      row.title=uiText("Show source line without changing process state",'Показать строку исходника без изменения состояния процесса')
      return el('li',null,row)
    }))
    const names=current.modules||[],total=current.module_count||0
    moduleTitle.textContent=uiText("Modules · ",'Модули · ')+(total>names.length?names.length+uiText(" of ",' из '):'')+total
    modules.replaceChildren(...names.map(name=>el('li',null,name)))
    drawCode()
    if(consoleText.textContent!==(output||'')){
      consoleText.textContent=output||''
      consoleText.scrollTop=consoleText.scrollHeight
    }
  }

  function reset() {
    session=title=''
    source=null
    readVersion++
    sources.clear()
    sourceList.replaceChildren()
    preview=0
    current={state:'closed'}
    args.value=''
    query.value=matches.textContent=''
    previous.disabled=next.disabled=true
    found=[]
    events.length=0
    log.replaceChildren()
  }
  function disconnect() {
    if(session)action('close').catch(()=>{})
    reset()
  }
  function receive(next,op='status',fields={}) {
    const changed=next.total_stops!==current.total_stops||next.state!==current.state
    if(changed||next.frame!==current.frame||next.thread!==current.thread||op==='frame'||op==='thread'){
      selectSource(next.stack?.[next.frame||0]?.file)
      preview=0
    }
    if(changed||op!=='status'){
      // Deliberately omit local values, arguments, output and the session key.
      const frame=next.stack?.[next.frame||0]
      const entry={time:new Date().toISOString(),op,state:next.state}
      const thread=next.threads?.[next.thread||0]
      if(thread)entry.thread_id=thread.id
      if(frame)entry.location=[frame.name,locationOf(frame)].filter(Boolean).join(' · ')
      if(fields.name)entry.point=fields.name
      if(next.state==='exited')entry.exit_code=next.exit_code
      const kind=actions[op]||labels[next.state]
      if(events.length===500){events.shift();log.lastElementChild.remove()}
      events.push(entry)
      log.prepend(el('li',null,el('time',null,new Date(entry.time).toLocaleTimeString('ru-RU')),
        [kind,entry.point||entry.location].filter(Boolean).join(' · ')))
    }
    current=next
  }
  // Never enqueue actions behind repeated polls. A click waits for the one
  // request in flight, and the next refresh is scheduled after the action.
  let notified=false
  function onDebugUpdate(event) {
    if(event.detail!==session||closed)return
    notified=true
    if(!busy&&!polling)schedule()
  }
  window.addEventListener('rmx-debug-update',onDebugUpdate)
  function schedule() {
    clearTimeout(timer)
    if(closed||busy||!session||!live(current.state))return
    if(notified) {
      notified=false
      if(current.state==='running'){
        // Receive the final snapshot even when the window is in the background.
        void issue('status')
        return
      }
    }
    timer=setTimeout(async()=>{
      polling=action('status').then(next=>{
        if(closed||JSON.stringify(next)===JSON.stringify(current))return
        receive(next)
        if(!busy)paint()
      }).catch(error=>{
        if(!closed){disconnect();paint();ctx.notify(error)}
      })
      await polling
      polling=null
      schedule()
    },current.state==='running'?300:1500)
  }
  async function load(binary) {
    if(busy||closed||live(current.state))return
    busy=true
    clearTimeout(timer)
    buttons()
    try{
      const item=binary?await ctx.api('/binaries/'+encodeURIComponent(binary)):null
      if(closed)return
      const next=await post('load',{binary_id:binary})
      if(closed){await post('action',{session:next.session,op:'close'});return}
      reset()
      receive(next,'load')
      title=item?item.name+' · '+item.sha256.slice(0,12):'Mac demo'
      session=next.session
      if(next.source){
        source={name:'demo.c',lines:next.source.trimEnd().split('\n'),demo:true}
        sources.set(source.name,source)
      }
    }catch(error){
      if(session)await action('close').catch(()=>{})
      reset()
      if(!closed)ctx.notify(error)
    }finally{busy=false;if(!closed)paint()}
  }
  async function issue(op,fields={}) {
    if(!session||busy||closed)return
    clearTimeout(timer)
    busy=true
    buttons()
    try{
      if(polling)await polling
      if(closed||!session)return
      if(op==='run'&&live(current.state)){
        // A restart is one confirmed Run after a verified exit, never an
        // implicit second launch triggered by a poll or a component remount.
        receive(await action('stop'),'stop')
        for(let i=0;i<40&&!closed&&current.state==='running';i++){
          await new Promise(resolve=>setTimeout(resolve,100))
          if(!closed)receive(await action('status'))
        }
        if(closed)return
        if(current.state!=='exited')throw Error(uiText("The process is still running. Try again later.",'Процесс ещё не завершился. Повторите запуск позже.'))
      }
      const next=await action(op,fields)
      if(!closed)receive(next,op,fields)
    }catch(error){
      if(!closed&&(op==='status'||error.status===503))disconnect()
      if(!closed)ctx.notify(error)
    }finally{
      busy=false
      if(!closed){paint();schedule()}
    }
  }
  paint()
  return {destroy(){
    window.removeEventListener('rmx-debug-update',onDebugUpdate)
    closed=true
    clearTimeout(timer)
    disconnect()
    root.remove()
  }}
}
