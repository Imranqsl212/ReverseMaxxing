// SPDX-License-Identifier: MIT
import {t,language as displayLanguage} from './language.js'
// Each course has its own bounded in-memory book, independent of project
// layout, profile and export. The shared lesson generator defines the defaults.
const supported=id=>id==='java'||id==='rust'
const changed=item=>item.source!==item.base.source || item.input!==item.base.input
const languageName=id=>id==='java'?'Java':'Rust'
const timeout=3000

export function draftBook(createWorksheet) {
  const items=new Map()
  function open(progress,language) {
    if(!supported(language))throw Error(t('Choose Java or Rust.','Выберите Java или Rust.'))
    const base=createWorksheet(progress,language)
    // One slot per exercise/language even when practice values change.
    const key=base.worksheet.lesson+':'+base.worksheet.exercise+':'+language
    if(!items.has(key)){
      items.set(key,{key,base,source:base.source,input:base.input,result:null,cursor:null})
    }
    const item=items.get(key)
    if(item.source===item.base.source && item.source!==base.source){
      item.source=base.source
      item.result=null
    }
    // Carry the lesson's numbers forward only if the person has not edited
    // the input in the lab. A custom program never gets replaced by opening.
    if(item.input===item.base.input && item.input!==base.input){
      item.input=base.input
      item.result=null
    }
    item.base=base
    return item
  }
  return {
    open,
    get:key=>items.get(key),
    drafts:()=>Array.from(items.values()).filter(changed),
    refresh(){
      for(const draft of items.values()){
        draft.result=null
        open(draft.base.worksheet,draft.base.language)
      }
    },
    clear:()=>items.clear(),
  }
}

const spawn=()=>new Worker(new URL('./lesson-worker.js',import.meta.url),{type:'module',name:'Playground'})

// No synchronous fallback. An unavailable worker leaves the source editable.
export function startExample({language,source,input,locale},done,createWorker=spawn,limit=timeout){
  if(!supported(language))throw Error(t('Choose Java or Rust.','Выберите Java или Rust.'))
  let worker,timer,finished=false
  const started=performance.now()
  function finish(result){
    if(finished)return
    finished=true
    clearTimeout(timer)
    worker?.terminate()
    done({...result,elapsed:Math.max(1,Math.round(performance.now()-started))})
  }
  const unavailable=()=>finish({state:'error',text:t('The local interpreter is unavailable. Check that Reader is open.','Локальный интерпретатор недоступен. Проверьте, что Reader открыт.')})
  try{
    worker=createWorker()
    worker.onmessage=({data})=>finish({output:data})
    worker.onerror=event=>{event.preventDefault();unavailable()}
    worker.onmessageerror=unavailable
    timer=setTimeout(()=>finish({state:'timeout',text:t('Stopped after 3 seconds. Try a shorter example.','Остановлено через 3 секунды. Попробуйте более короткий пример.')}),limit)
    worker.postMessage({language,source,input,...(locale?{locale}:{})})
  }catch{
    queueMicrotask(unavailable)
  }
  return ()=>finish({state:'stopped',text:t('Stopped. You can edit the example and run it again.','Остановлено. Можно изменить пример и запустить снова.')})
}

export function createLab({createWorksheet,checkWorksheet,worksheetLanguages,buildExercise}) {
  const languages=worksheetLanguages.filter(([id])=>supported(id))
  const el=id=>document.getElementById('lab-'+id)
  const dialog=el('dialog'),source=el('source'),numbers=el('lines')
  const report=el('report'),inputs=el('inputs'),drafts=el('drafts'),run=el('run'),stop=el('stop')
  const sheet=(progress,language)=>createWorksheet(progress,language,displayLanguage())
  const personal=draftBook(sheet),project=draftBook(sheet)
  let book=personal,item=null,fields=[],cancel=null,opener=null,preferred=languages[0][0]
  if(/Mac/.test(navigator.platform))el('shortcut').textContent='⌘ ↵'

  function refreshDrafts(){
    const list=book.drafts()
    drafts.hidden=!list.length
    drafts.replaceChildren(new Option(t('Drafts · ','Черновики · ')+list.length,''))
    for(const draft of list)drafts.add(new Option(languageName(draft.base.language)+' · '+draft.base.worksheet.title,draft.key))
  }
  function mark(){
    el('edit').hidden=!changed(item)
    el('reset').disabled=!changed(item)||!!cancel
    el('restore').disabled=item.input===item.base.input||!!cancel
    const sheet=item.base.worksheet
    const dirty=book.drafts()
    for(const button of el('languages').children){
      const id=button.dataset.labLang
      button.setAttribute('aria-pressed',String(id===item.base.language))
      const edited=dirty.some(draft=>draft.key===[sheet.lesson,sheet.exercise,id].join(':'))
      button.dataset.edited=String(edited)
      button.setAttribute('aria-label',languageName(id)+(edited?t(', edited',', есть изменения'):''))
    }
    refreshDrafts()
  }
  function cursor(){
    if(!item)return
    const before=source.value.slice(0,source.selectionStart)
    el('position').textContent=t('Line ','Строка ')+before.split('\n').length+t(', column ',', столбец ')+(before.length-before.lastIndexOf('\n'))
  }
  function remember(){
    if(!item)return
    item.cursor={start:source.selectionStart,end:source.selectionEnd,top:source.scrollTop,left:source.scrollLeft}
  }
  function gutter(){
    const count=source.value.split('\n').length
    if(numbers.dataset.count!==String(count)){
      numbers.dataset.count=String(count)
      numbers.textContent=count>4000?'':Array.from({length:count},(_,i)=>i+1).join('\n')
    }
    numbers.scrollTop=source.scrollTop
    cursor()
  }
  function paint(){
    const value=cancel?{state:'running',text:t('Running in a separate worker…','Выполняем пример в отдельном потоке…')}:
      item.result||checkWorksheet(item.base.worksheet,item.input,null,displayLanguage())
    const busy=!!cancel
    report.dataset.state=value.state
    report.setAttribute('aria-busy',String(busy))
    el('time').textContent=value.elapsed?value.elapsed+t(' ms',' мс'):t('3 s limit','Лимит 3 с')
    el('feedback').textContent=value.text
    el('output').textContent=value.display??'—'
    el('goto').hidden=!value.line
    if(value.line)el('goto').textContent=t('Go to line ','К строке ')+value.line+' →'
    source.readOnly=busy
    for(const {field,input} of fields){
      input.readOnly=busy
      const valid=/^(0|[1-9]\d{0,3})$/.test(input.value)&&+input.value>=field.min&&+input.value<=field.max
      input.setAttribute('aria-invalid',String(!valid))
    }
    run.disabled=busy||value.state==='input'
    stop.disabled=!busy
    mark()
  }
  function verify(result){
    const {output,elapsed}=result
    if(!output)return result
    const verdict=checkWorksheet(item.base.worksheet,item.input,output,displayLanguage())
    if(output.exit_code!==0){
      const location=/^(?:Строка|Line) (\d+), (?:столбец|column) (\d+)/i.exec(output.stderr)
      return {state:'error',text:output.stderr||verdict.text,elapsed,line:Number(location?.[1]),column:Number(location?.[2])}
    }
    const text=output.stdout.replace(/\n$/,'')
    const display=text.length>4096?text.slice(0,4096)+t('\n… Showing the start of the output','\n… Показано начало вывода'):text||t('No output','Пустой вывод')
    return {state:verdict.state,text:verdict.text,display,elapsed}
  }
  function execute(){
    if(!item||cancel||run.disabled)return
    const focusButton=document.activeElement===run
    cancel=startExample({language:item.base.language,source:item.source,input:item.input,locale:displayLanguage()},result=>{
      const restore=document.activeElement===stop
      cancel=null
      item.result=verify(result)
      paint()
      if(restore)run.focus({preventScroll:true})
      if(!result.state&&matchMedia('(max-width:730px)').matches)report.scrollIntoView({block:'nearest'})
    })
    paint()
    if(focusButton)stop.focus({preventScroll:true})
  }

  function edit(){
    if(!item||cancel)return
    item.source=source.value
    item.input=fields.map(({input})=>input.value).join('\n')+'\n'
    item.result=null
    gutter()
    paint()
  }
  function renderInputs(){
    const {lesson,exercise}=item.base.worksheet
    const values=item.input.split('\n')
    fields=buildExercise(lesson,exercise,[],displayLanguage()).fields.map((field,index)=>{
      const label=document.createElement('label')
      const input=document.createElement('input'),range=document.createElement('span')
      input.type='text'
      input.autocomplete='off'
      input.spellcheck=false
      input.inputMode='numeric'
      input.maxLength=5
      input.dataset.field=field.id
      input.value=values[index]
      input.oninput=edit
      range.textContent=field.min+'–'+field.max
      label.append(field.title,input,range)
      return {label,field,input}
    })
    inputs.replaceChildren(...fields.map(({label})=>label))
  }
  function display(next){
    cancel?.()
    remember()
    item=next
    const {language,name,worksheet}=item.base
    preferred=language
    dialog.dataset.language=language
    el('title').textContent=worksheet.title
    el('name').textContent=name
    source.value=item.source
    renderInputs()
    paint()
    if(!dialog.open){
      opener=document.activeElement
      dialog.showModal()
    }
    const position=item.cursor
    source.setSelectionRange(position?.start||0,position?.end||0)
    source.scrollTop=position?.top||0
    source.scrollLeft=position?.left||0
    gutter()
    dialog.scrollTop=0
    if(!run.disabled)run.focus({preventScroll:true})
    else source.focus({preventScroll:true})
  }
  function close(){
    cancel?.()
    remember()
    dialog.close()
    item=null
    source.value=''
    fields=[]
    inputs.replaceChildren()
    el('output').textContent=''
    el('feedback').textContent=''
    // Reflect an in-dialog language switch in the same lesson's selector.
    const selector=opener?.closest('.pg-worksheet')?.querySelector('[data-pg=language]')
    if(selector&&selector.value!==preferred){
      selector.value=preferred
      selector.dispatchEvent(new Event('change'))
    }
    const target=opener?.isConnected&&!opener.hidden?opener:
      document.querySelector('[data-pg=editor]')||document.getElementById('playground')
    target?.focus({preventScroll:true})
    opener=null
  }

  for(const [id] of languages){
    const button=document.createElement('button')
    button.dataset.labLang=id
    button.textContent=languageName(id)
    button.onclick=()=>{
      if(item.base.language!==id)display(book.open(item.base.worksheet,id))
    }
    el('languages').append(button)
  }
  drafts.onchange=()=>{
    const entry=book.get(drafts.value)
    drafts.selectedIndex=0
    if(entry)display(entry)
  }
  run.onclick=execute
  stop.onclick=()=>cancel?.()
  el('close').onclick=close
  el('reset').onclick=()=>{
    if(!confirm(t('Restore the original code and lesson values for ','Вернуть исходный текст и числа урока для ')+languageName(item.base.language)+t('? You will lose edits to this example.','? Изменения этого примера будут потеряны.')))return
    item.source=item.base.source
    item.input=item.base.input
    item.result=null
    display(item)
    source.setSelectionRange(0,0)
    source.scrollTop=source.scrollLeft=0
    gutter()
  }
  el('restore').onclick=()=>{
    item.input=item.base.input
    item.result=null
    renderInputs()
    paint()
    fields[0].input.focus()
  }
  el('goto').onclick=()=>{
    const {line,column}=item.result
    const start=source.value.split('\n').slice(0,line-1).reduce((n,s)=>n+s.length+1,0)+column-1
    source.focus()
    source.setSelectionRange(start,start+1)
    source.scrollTop=Math.max(0,(line-3)*parseFloat(getComputedStyle(source).lineHeight))
    cursor()
  }
  source.oninput=edit
  source.onscroll=()=>{numbers.scrollTop=source.scrollTop}
  source.onselect=source.onkeyup=source.onclick=cursor
  dialog.oncancel=event=>{event.preventDefault();close()}
  dialog.onkeydown=event=>{
    event.stopPropagation()
    if(event.isComposing||event.altKey||!(event.ctrlKey||event.metaKey))return
    if(event.key==='Enter'){
      event.preventDefault()
      if(!event.repeat)execute()
    }else if(event.code==='KeyS'||event.code==='KeyO'){
      event.preventDefault()
      el('feedback').textContent=t('The code stays in this window. Copy it before leaving. Return to the lesson to open files.','Код хранится в окне. Скопируйте текст перед выходом. Для работы с файлами вернитесь к уроку.')
    }
  }
  return {
    languages,
    useProject(enabled){book=enabled?project:personal;refreshDrafts();return preferred},
    translate(){personal.refresh();project.refresh();refreshDrafts()},
    open(progress,language){display(book.open(progress,language))},
    modifiedProject:()=>project.drafts().length>0,
    clearProject(){project.clear();refreshDrafts()},
    clearAll(){personal.clear();project.clear();refreshDrafts()},
    unsaved:()=>personal.drafts().length>0||project.drafts().length>0,
  }
}
