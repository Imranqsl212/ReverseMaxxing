// SPDX-License-Identifier: MIT
// Compare a local Reader or Studio file in memory. Only the explicitly
// selected changes reach the write endpoint. The dialog owns its undo batch.
import {React} from './react.js'
const {createElement:h,useEffect,useLayoutEffect,useRef,useState}=React
const pageSize=20
const action=(key,text,onClick,props={})=>
  h('button',{type:'button','data-review':key,onClick,...props},text)

function reviewError(message,t){
  const prefix='1.5 manifest: '
  if(!message.startsWith(prefix))return message
  const reasons={
    'invalid note list':'неверный список заметок',
    'too many notes':'превышен лимит заметок',
    'unsupported note':'неподдерживаемый формат заметки',
    'file ID does not match':'не совпадает идентификатор файла',
    'duplicate address':'повторяется адрес заметки',
    'invalid file index':'неверный список файлов',
    'too many files':'превышен лимит файлов',
    'invalid file ID':'неверный идентификатор файла',
    'duplicate file ID':'повторяется идентификатор файла',
    'unknown file ID':'нет файла с таким идентификатором',
    'note lists disagree':'списки заметок различаются'
  }
  const details=message.slice(prefix.length).split(', ').map(part=>{
    const key=part.split(' (')[0]
    return reasons[key]?reasons[key]+part.slice(key.length):part
  })
  return t(message+'. No changes made.','Манифест 1.5 · '+details.join(', ')+'. Изменений нет.')
}

export function ReviewNotes({Dialog,pid,name,upload,send,onCommit,writing,close,t}){
  const file=useRef(),source=useRef(),alive=useRef(true),list=useRef(),status=useRef()
  const [preview,load]=useState(null),[busy,wait]=useState(''),[error,fail]=useState('')
  const [selection,select]=useState(new Set()),[undo,remember]=useState(null)
  const [page,paginate]=useState(0),[term,filter]=useState(''),[message,inform]=useState('')
  const [confirm,ask]=useState(false)
  const root='/projects/'+pid+'/notes/'
  useEffect(()=>()=>{alive.current=false},[])
  useLayoutEffect(()=>{if(list.current)list.current.scrollTop=0},[page,term])
  useLayoutEffect(()=>{if(error||message)status.current?.focus()},[error,message])
  async function read(chosen,notice=''){
    if(!chosen||!alive.current)return
    fail('');load(null);wait('preview');ask(false);inform(notice)
    filter('');paginate(0);select(new Set());source.current=chosen
    try{
      if(!chosen.size||chosen.size>108*1024*1024)
        throw Error(t('Choose a nonempty JSON file up to 108 MiB.','Выберите непустой JSON до 108 МиБ.'))
      const result=await upload(root+'preview',chosen)
      if(alive.current)load(result)
    }catch(e){if(alive.current)fail(reviewError(e.message,t))}
    finally{if(alive.current)wait('')}
  }
  async function commit(reverse=false){
    if(busy||(!reverse&&!selection.size))return
    const changes=reverse?undo:preview.changes.filter((_,i)=>selection.has(i))
    fail('');wait('save');writing(true)
    try{
      const result=await send(root+'apply',{changes})
      onCommit()
      if(!alive.current)return
      ask(false);select(new Set())
      if(reverse){
        remember(null)
        await read(source.current,t('Your earlier notes are back.','Прежние заметки восстановлены.'))
      }else{
        remember(result.undo)
        inform(t('Notes updated · ','Изменено заметок · ')+result.count)
      }
    }catch(e){
      if(!alive.current)return
      ask(false)
      fail(e.status===409?t('These notes changed. Review again before writing.','Заметки изменились. Сверьте ещё раз перед записью.'):e.message)
    }finally{writing(false);if(alive.current)wait('')}
  }
  function note(data){
    if(!data)return h('em',null,t('No saved note','Заметки нет'))
    return h('div',{className:'rm-review-text'},
      h('strong',null,data.bookmark?'★ ':'',data.name||t('No label','Без метки')),
      h('p',{dir:'auto'},data.comment||t('No comment','Без текста')))
  }
  const key=term.trim().normalize('NFKC').toLowerCase()
  const matches=[]
  for(const [i,change] of (preview?.changes||[]).entries()){
    const {before,after,name}=change
    if(!key||[name,after.address,before?.name,after.name,before?.comment,after.comment].join(' ').normalize('NFKC').toLowerCase().includes(key))
      matches.push(i)
  }
  const entries=matches.slice(page*pageSize,page*pageSize+pageSize)
  const toggle=(indexes,on)=>{
    const next=new Set(selection)
    for(const i of indexes)on?next.add(i):next.delete(i)
    select(next)
  }
  const reason={
    ambiguous:t('Cannot match a unique pair of files','Не удалось однозначно сопоставить файлы'),
    missing:t('No matching file','Нет подходящего файла'),
    duplicate:t('Multiple notes at the same address','Несколько заметок на одном адресе'),
    unavailable:t('File missing or changed','Файл отсутствует или изменился')
  }
  const differences=()=>h('div',{className:'rm-review-list',ref:list},
    entries.map(i=>{
      const {name,before,after,sha256}=preview.changes[i]
      return h('article',{key:i},
        h('label',null,
          h('input',{type:'checkbox',checked:selection.has(i),'data-review':'pick',
            onChange:e=>toggle([i],e.target.checked)}),
          h('strong',{title:sha256},name),h('code',null,after.address),
          h('small',null,before?t('Changed','Изменена'):t('New','Новая'))),
        h('div',{className:'rm-review-pair'},
          h('section',null,h('small',null,t('In this project','В проекте')),note(before)),
          h('section',null,h('small',null,t('From file','Из файла')),note(after))))
    }),!entries.length&&h('p',null,t('No matching notes.','Заметок по запросу нет.')))
  return h(Dialog,{kind:t('Review notes','Сверить заметки'),className:'rm-review',locked:busy==='save'},
    h('p',null,t('Destination · ','Проект · '),h('strong',null,name)),
    h('p',null,t('Match by SHA-256 and file size. The original files, conversations and other notes stay in place.',
      'Сверяем размер и SHA-256. Файлы, переписка и остальные заметки остаются на месте.')),
    h('input',{type:'file',accept:'.json',hidden:true,ref:file,'data-review':'file',onChange:e=>{
      const item=e.target.files?.[0];e.target.value='';if(item)read(item)
    }}),
    h('div',{ref:status,tabIndex:-1,role:error?'alert':'status',className:'rm-review-status','data-review':'status'},
      busy==='save'?t('Saving…','Сохраняем…'):busy?t('Checking file…','Проверяем файл…'):error||message),
    !undo&&!confirm&&h('div',{className:'rm-review-actions'},
      action('open',t('Choose manifest or project…','Манифест или проект…'),()=>file.current.click(),{disabled:!!busy,className:preview?'':'primary'}),
      error&&source.current&&action('retry',t('Review again','Сверить заново'),()=>read(source.current),{disabled:!!busy})),
    undo?h('div',null,
      h('p',null,t('You can undo these edits until you close this window.','Правки можно отменить до закрытия этого окна.')),
      h('div',{className:'rm-review-actions'},
        action('undo',t('Undo edits','Отменить правки'),()=>commit(true),{disabled:!!busy}),
        action('done',t('Done','Готово'),close,{disabled:!!busy,className:'primary'}))):
    preview&&h(React.Fragment,null,
      h('p',{'data-review':'counts'},preview.name,' · ',preview.changes.length,t(' different · ',' отличий · '),
        preview.unchanged,t(' unchanged',' без изменений')),
      preview.skipped.length>0&&h('details',null,
        h('summary',null,t('Skipped notes · ','Пропущено · '),preview.skipped.reduce((n,s)=>n+s.count,0)),
        preview.skipped.slice(0,50).map((s,i)=>h('p',{key:i},s.name,' · ',reason[s.reason],' · ',s.count)),
        preview.skipped.length>50&&h('p',null,t('First 50 entries shown.','Показаны первые 50 записей.'))),
      !!preview.changes.length&&!confirm&&h(React.Fragment,null,
        h('div',{className:'rm-review-actions'},
          h('input',{type:'search',value:term,'aria-label':t('Filter notes','Фильтр заметок'),
            placeholder:t('File, address, label or text','Файл, адрес, метка или текст'),
            onChange:e=>{filter(e.target.value);paginate(0)}}),
          action('select',t('Select page','Всю страницу'),()=>toggle(entries,true),{disabled:!entries.length}),
          action('clear',t('Clear selection','Снять выбор'),()=>select(new Set()),{disabled:!selection.size})),
        differences(),
        h('div',{className:'rm-review-actions'},
          matches.length>pageSize&&h(React.Fragment,null,
            action('prev','←',()=>paginate(page-1),{disabled:page===0,'aria-label':t('Previous page','Назад')}),
            h('span',null,page+1,' / ',Math.ceil(matches.length/pageSize)),
            action('next','→',()=>paginate(page+1),{disabled:(page+1)*pageSize>=matches.length,'aria-label':t('Next page','Вперёд')})),
          action('review',t('Review selection · ','Проверить выбор · ')+selection.size,()=>ask(true),
            {disabled:!selection.size,className:'primary'}))),
      confirm&&h(React.Fragment,null,
        h('p',null,t('Apply these edits to the project?','Применить правки к проекту?')),
        h('ul',{className:'rm-review-summary'},Array.from(selection,i=>{
          const item=preview.changes[i]
          return h('li',{key:i},item.name,' · ',item.after.address)
        })),
        h('div',{className:'rm-review-actions'},
          action('back',t('Back','Назад'),()=>ask(false),{disabled:!!busy,autoFocus:true}),
          action('apply',t('Apply selected · ','Применить · ')+selection.size,()=>commit(),{disabled:!!busy,className:'primary'})))))
}

// The text stays in this dialog and its local POST requests. A result can
// remain readable after migration even when its original function is missing.
export function SearchNotes({Dialog,pid,name,api,t,onOpen,initial=''}){
  const [text,filter]=useState(initial),[starred,star]=useState(false),[page,go]=useState(0)
  const [data,show]=useState(null),[failure,fail]=useState(false),[retry,again]=useState(0)
  const [opening,wait]=useState(''),[problem,report]=useState(null)
  const list=useRef(),field=useRef(),jump=useRef()
  const root='/projects/'+encodeURIComponent(pid)+'/notes/'
  const body=JSON.stringify({query:text,starred,page})
  const result=data?.body===body?data:null
  const rowId=item=>item.binary_id+'/'+item.address
  function reset(){
    jump.current?.abort()
    report(null);wait('');fail(false);show(null)
  }
  useEffect(()=>{
    const controller=new AbortController(),signal=controller.signal
    const timer=setTimeout(async()=>{
      try{
        const rows=await api(root+'search',{method:'POST',body,signal})
        if(!signal.aborted)show({...rows,body})
      }catch{if(!signal.aborted)fail(true)}
    },text?160:0)
    return ()=>{clearTimeout(timer);controller.abort();jump.current?.abort()}
  },[body,retry,root])
  async function open(item){
    if(opening)return
    const controller=new AbortController(),signal=controller.signal
    jump.current=controller
    wait(rowId(item));report(null)
    try{
      const target=await api(root+'locate',{signal,method:'POST',
        body:JSON.stringify({binary_id:item.binary_id,address:item.address})})
      if(!signal.aborted)onOpen(target)
    }catch(e){
      if(!signal.aborted)report({id:rowId(item),text:e.status===409?
        t('No unique function matches this saved address. You can still read the note here.',
          'Не удалось однозначно найти функцию по адресу. Текст заметки доступен здесь.'):
        t('Could not open this function. Try again.','Не удалось открыть функцию. Попробуйте ещё раз.')})
    }finally{if(!signal.aborted)wait('')}
  }
  const change=n=>{reset();go(n);field.current?.focus()}
  const action=(key,label,onClick,props={})=>h('button',{type:'button','data-notes':key,onClick,...props},label)
  const message=failure?t('Could not read saved notes.','Не удалось прочитать заметки.'):
    !result?t('Searching…','Ищем…'):
    result.items.length?t('Showing ','Показаны ')+(page*pageSize+1)+'–'+(page*pageSize+result.items.length):
    text||starred||page?t('No matches. Try a different search.','Нет совпадений. Попробуйте другой запрос.'):
    t('No saved notes. Select a function in Studio and choose Note or Bookmark.',
      'Заметок пока нет. Выберите функцию в Studio и нажмите «Заметка» или добавьте закладку.')
  return h(Dialog,{kind:t('Search notes','Поиск заметок'),className:'rm-notes-browser'},
    h('p',{className:'rm-notes-context'},t('Saved notes in ','Сохранённые заметки в проекте '),h('strong',null,name)),
    h('div',{className:'rm-notes-tools'},
      h('input',{ref:field,'data-notes':'field',type:'text',maxLength:200,autoComplete:'off',value:text,
        'aria-label':t('Search saved notes','Поиск в сохранённых заметках'),
        placeholder:t('Text, label, file or address','Текст, метка, файл или адрес'),
        onChange:e=>{reset();go(0);filter(e.target.value)},onKeyDown:e=>{
          if(!e.nativeEvent.isComposing&&e.key==='Enter'){
            e.preventDefault()
            list.current?.querySelector('button:not(:disabled)')?.focus()
          }
        }}),
      h('label',null,h('input',{type:'checkbox',checked:starred,'data-notes':'starred',
        onChange:e=>{reset();go(0);star(e.target.checked)}}),t('Bookmarks only','Только закладки'))),
    h('div',{className:'rm-notes-meta'},
      h('span',{role:'status','data-notes':'status'},message),
      failure&&action('retry',t('Retry','Повторить'),()=>{reset();again(n=>n+1)}),
      page>0&&action('previous',t('Previous','Назад'),()=>change(page-1)),
      result?.more&&action('next',t('Next','Далее'),()=>change(page+1))),
    !!result?.items.length&&h('section',{className:'rm-note-matches',ref:list,tabIndex:0,
      'aria-label':t('Matching notes','Найденные заметки')},
      result.items.map(item=>h('article',{key:rowId(item)},
        h('div',null,h('strong',null,
          item.bookmark&&h('span',{'aria-label':t('Bookmark','Закладка'),role:'img'},'★ '),
          item.name||item.file),
          h('small',null,item.name?item.file+' · ':'',item.address,' · ',item.binary_id.slice(0,8))),
        item.ready?action('open',opening===rowId(item)?t('Checking…','Проверяем…'):t('Open in Studio','Открыть в Studio'),
          ()=>open(item),{disabled:!!opening}):h('small',null,t('File not ready','Файл ещё не готов')),
        item.comment&&h('p',{dir:'auto'},item.comment),
        problem?.id===rowId(item)&&h('p',{role:'alert'},problem.text)))))
}
