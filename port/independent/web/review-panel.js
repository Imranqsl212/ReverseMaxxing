// SPDX-License-Identifier: MIT
import {parseReview,parseFeedback,reviewByteLimit} from './build-review.js'
import {firstDifference,makeCard,sameLocation,bindSide,openCard,addFeedback,mergeBooks,packageReview,offlineReport} from './review-model.js'
import {buildFlow} from './flow.js'

const tr=(en,ru)=>document.documentElement.lang==='ru'?ru:en
const names={
  indexed:['Indexed location','Позиция в индексе'],partial:['Incomplete evidence','Данных недостаточно'],
  missing:['Unavailable','Недоступно'],stale:['File or analysis changed','Файл или анализ изменился'],
  ambiguous:['Ambiguous match','Неоднозначное совпадение'],checking:['Checking file…','Проверяем файл…'],
  unresolved:['Unresolved','Открытый вопрос'],confirmed:['Confirmed','Подтверждено'],disputed:['Disputed','Оспорено'],
  user:['User input','Введено вручную'],fixture:['Recorded fixture','Записанный пример'],prediction:['Unverified prediction','Непроверенный прогноз'],
  Source:['Pseudocode','Псевдокод'],ASM:['Listing','Листинг'],Map:['Block map','Карта блоков'],Notes:['Notes','Заметки'],Info:['Types','Типы']
}
const label=k=>tr(...names[k])
const decisions=['unresolved','confirmed','disputed']
const getCard=(b,id=b.active)=>b.cards.find(c=>c.review.id===id)
const pairKey=pair=>pair?.map(f=>f.id).join(':')
const empty=()=>({cards:[],revision:0,active:null,tabs:[],pins:[]})
const sessions=new Map()
export const pendingReviews=()=>[...sessions.values()].filter(s=>s.dirty).length

// A write belongs to a project, not a mounted view. Navigating away flushes
// a draft. A failed write remains in memory and participates in the close guard.
function session(project,api){
  const path='/projects/'+project+'/reviews', listeners=new Set()
  let snapshot={book:empty(),status:'loading'},base,timer,saving=false
  const publish=(book,status)=>{
    snapshot={book,status}
    for(const cb of listeners)cb()
  }
  const read=async()=>{
    try{base=await api(path);publish(base,'saved')}
    catch{publish(empty(),'unavailable')}
  }
  const result={
    project,get:()=>snapshot,subscribe(fn){listeners.add(fn);return ()=>listeners.delete(fn)},
    get dirty(){return !['loading','saved','unavailable'].includes(snapshot.status)},
    change(next){
      if(!base)return
      const book=next(snapshot.book)
      if(book===snapshot.book)return
      const conflict=['conflict','capacity'].includes(snapshot.status)
      publish(book,conflict?'conflict':'pending')
      clearTimeout(timer)
      if(!conflict)timer=setTimeout(result.flush,420)
    },
    async flush(){
      clearTimeout(timer)
      if(saving||!result.dirty||['capacity','conflict'].includes(snapshot.status))return
      saving=true
      const {book}=snapshot
      try{
        const {revision}=await api(path,{method:'PUT',body:JSON.stringify(book)})
        base={...book,revision}
        if(snapshot.book===book)publish(base,'saved')
        else{
          publish({...snapshot.book,revision},'pending')
          timer=setTimeout(result.flush,50)
        }
      }catch(e){publish(snapshot.book,e.status===409?'conflict':'failed')}
      finally{
        saving=false
        if(!listeners.size&&!result.dirty)sessions.delete(project)
      }
    },
    async merge(){
      try{
        const remote=await api(path)
        const merged=mergeBooks(remote,snapshot.book,base)
        base=remote
        publish(merged,'pending')
        await result.flush()
      }catch(e){publish(snapshot.book,e.message==='limit'?'capacity':'conflict')}
    },
    read
  }
  read()
  return result
}

export function createReviews(React,{api,download,notify,openFile}){
  const {createElement:h,useRef,useState,useEffect,useLayoutEffect,useMemo,useSyncExternalStore}=React
  const button=(text,onClick,opts={})=>h('button',{type:'button',onClick,...opts},text)
  const tagged=(name,opts={})=>({'data-evidence':name,...opts})
  const select=(value,options,onChange,key)=>h('select',{value,onChange:e=>onChange(e.target.value),...tagged(key)},
    ...options.map(o=>h('option',{key:o,value:o},label(o))))
  const inert={get:()=>null,subscribe:()=>()=>{}}

  function useBook(project,setChoice){
    const store=useMemo(()=>{
      if(!project)return inert
      if(!sessions.has(project))sessions.set(project,session(project,api))
      return sessions.get(project)
    },[project])
    const snapshot=useSyncExternalStore(store.subscribe,store.get)
    const book=snapshot?.book||empty(),card=getCard(book)
    const [history,move]=useState({back:[],forward:[]})
    const [jump,focus]=useState(0)
    useEffect(()=>()=>{
      if(!project)return
      if(store.dirty)store.flush()
      else sessions.delete(project)
    },[project])
    useEffect(()=>{if(card)setChoice(card.files)},[book.active])
    function open(next,second=false,dir){
      if(!next)return
      if(next.review.id!==book.active){
        const add=list=>book.active?[...list.slice(-49),book.active]:list
        move(dir==='back'?{back:history.back.slice(0,-1),forward:add(history.forward)}:
          dir==='forward'?{back:add(history.back),forward:history.forward.slice(0,-1)}:
            {back:add(history.back),forward:[]})
      }
      setChoice(next.files)
      store.change(b=>openCard(b,next,second))
      focus(n=>n+1)
    }
    function start(pair,group,row,second){
      if(!['saved','pending','failed'].includes(snapshot?.status))return notify(tr('Wait for your reviews or retry loading them.','Дождитесь загрузки разборов или повторите попытку.'))
      try{
        const next=makeCard(pair,group,row)
        const prior=book.cards.find(c=>sameLocation(next,c))
        if(!prior&&book.cards.length>=128)return notify(tr('Project limit of 128 reviews reached.','В проекте уже 128 разборов.'))
        open(prior||next,second)
      }catch{notify(tr('A stable name and two file digests are required.','Нужны устойчивое имя и два хеша файлов.'))}
    }
    function change(fn){
      const id=card.review.id
      store.change(b=>({...b,cards:b.cards.map(c=>c.review.id===id?fn(c):c)}))
    }
    return {project,book,store,card,change,open,start,jump,status:snapshot?.status,
      back:history.back.length?()=>open(getCard(book,history.back.at(-1)),false,'back'):null,
      forward:history.forward.length?()=>open(getCard(book,history.forward.at(-1)),false,'forward'):null}
  }

  function Source({side,pane,address,go,diff}){
    const {detail:d}=side
    if(!d)return h('p',null,tr('The selected entry has no linked function view.','У записи нет связанного представления функции.'))
    const none=h('p',null,tr('Not available in this analysis.','В этом анализе данных нет.'))
    const lines=d.line_map||[],instructions=d.instructions||[]
    if(pane==='Map'){
      const model=buildFlow(d)
      if(!model.nodes.length)return none
      return h('div',{className:'rx-map'},model.partial&&h('p',null,label('partial')),
        ...model.nodes.map(n=>button(n.address+' → '+(n.out.map(l=>model.nodes[l.to]?.address).join(', ')||'∎'),
          ()=>go('ASM',n.address),{key:n.id,'aria-pressed':n.address===address})))
    }
    if(pane==='Notes')return h('pre',null,d.annotation?.comment||tr('No saved note for this function.','У этой функции нет заметки.'))
    if(pane==='Info')return d.type_info?.types?.length?h('pre',null,d.type_info.types.map(t=>[t.kind,t.name,t.size].join(' ')).join('\n')):none
    const asm=pane==='ASM'
    if(asm?!instructions.length:!d.pseudocode)return none
    const rows=asm?instructions:d.pseudocode.split('\n')
    const from=new Map(),to=new Map()
    for(const mark of lines){
      if(!from.has(mark.address))from.set(mark.address,mark.line)
      if(!to.has(mark.line))to.set(mark.line,mark.address)
    }
    const target=from.get(address)
    const limit=Math.max(600,(asm?rows.findIndex(x=>x.address===address):target||0)+1)
    return h('div',null,...rows.slice(0,limit).map((row,i)=>{
      const at=asm?row.address:to.get(i+1)
      const link=asm?from.has(at):!!at
      return h('div',{key:i,'data-difference':diff===i||undefined,'data-current':asm?address===at:i+1===target},
        link?button(asm?at:i+1,()=>go(asm?'Source':'ASM',at),{title:asm?label('Source'):label('ASM')}):
          h('span',null,asm?at:i+1),h('code',null,asm?row.text:row||' '))
    }),rows.length>limit&&h('p',null,tr('Preview clipped. Open in Studio for the full view.','Показана часть. Полная версия доступна в Studio.')))
  }

  function Side({side,card,i,change,project,diff}){
    const box=useRef(null),r=card.review,ref=r.refs[i],at=card.addresses[i]
    const {pane,zoom}=card
    useLayoutEffect(()=>{
      const node=box.current
      if(!node||!side)return
      node.scrollTop=card.scroll[i]
      if(at&&!card.scroll[i])node.querySelector('[data-current=true]')?.scrollIntoView({block:'nearest'})
    },[pane,side,at])
    const go=(next,value)=>change(c=>({...c,pane:next,addresses:i?[c.addresses[0],value]:[value,c.addresses[1]],scroll:[0,0]}))
    const state=side?.state||'checking'
    return h('section',{className:'rx-side',...tagged('side-'+i,{'data-state':state})},
      h('header',null,h('strong',null,'AB'[i]+' · '+ref.sha256.slice(0,12)),h('span',{className:state==='indexed'?'':'rx-warning'},label(state))),
      h('small',null,[r.item,ref.engine||'—','RVA '+(ref.rva??'—'),ref.size!=null?ref.size+' B':''].filter(Boolean).join(' · ')),
      ref.digest&&h('code',null,ref.digest),
      side?.address&&button(tr('Open in Studio','Открыть в Studio')+' ↗',()=>openFile(card.files[i],side.address,
        ({Map:'Graph',ASM:'ASM'})[pane]||'Source'),{className:'rx-open'}),
      r.group==='functions'&&h('div',{className:'rx-lines',style:{fontSize:zoom+'px'},ref:box,tabIndex:0,
        'aria-label':'AB'[i]+' · '+label(pane),onScroll:e=>{
          const y=Math.max(0,Math.round(e.currentTarget.scrollTop))
          if(side?.detail&&y!==card.scroll[i])change(c=>({...c,scroll:i?[c.scroll[0],y]:[y,c.scroll[1]]}))
        }},side?h(Source,{side,pane,address:at,go,diff}):label('checking')))
  }

  function Editor({ctx,pair,row,retry,files,catalog}){
    const {project,card,book,change,store,status,back,forward,jump}=ctx
    const r=card.review,id=r.id
    const [snapshot,setSnapshot]=useState(null),[preview,show]=useState(null)
    const generation=useRef(0)
    function cancelPreview(){generation.current++;show(null);setBusy(false)}
    const [message,say]=useState(''),[undo,setUndo]=useState(null),[relink,propose]=useState(null)
    const [tick,recheck]=useState(0),[busy,setBusy]=useState(false)
    const anchor=useRef(null),input=useRef(null),alive=useRef(true)
    const linked=pairKey(pair)===card.files.join(':')
    const identity=card.files.join(':')
    const sides=snapshot?.pair===pair&&snapshot?.identity===identity&&snapshot?.tick===tick?snapshot.sides:null
    const diff=useMemo(()=>firstDifference(card.pane,sides?.[0].detail,sides?.[1].detail),[card.pane,sides])
    function revealDifference(){
      for(const box of anchor.current.querySelectorAll('.rx-lines')){
        const line=box.querySelector('[data-difference]')
        box.scrollTop=line?box.scrollTop+line.getBoundingClientRect().top-box.getBoundingClientRect().top-box.clientHeight/3:box.scrollHeight
      }
    }
    const active=()=>alive.current&&store.get().book.active===id
    useEffect(()=>{alive.current=true;return ()=>{alive.current=false}},[])
    useEffect(()=>{
      if(jump){
        anchor.current?.focus({preventScroll:true})
        anchor.current?.scrollIntoView({block:'start'})
      }
    },[jump])
    async function check(signal){
      return Promise.all(card.files.map(async (bid,i)=>{
        try{
          const live=await api('/projects/'+project+'/evidence/'+bid,{signal})
          const side=bindSide(project,card,i,linked?pair[i]:null,live,row)
          if(side.address){
            try{
              const d=await api('/binaries/'+bid+'/functions/'+side.address,{signal})
              if(!d.address||BigInt(d.address)!==BigInt(side.address))return {state:'stale'}
              side.detail=d
            }catch{return {state:'partial'}}
          }
          return side
        }catch{return {state:'missing'}}
      }))
    }
    useEffect(()=>{
      cancelPreview();propose(null)
      if(!linked){setSnapshot({pair,identity,tick,sides:[{state:'missing'},{state:'missing'}]});return}
      const controller=new AbortController()
      check(controller.signal).then(value=>{
        if(!controller.signal.aborted)setSnapshot({pair,identity,tick,sides:value})
      })
      return ()=>controller.abort()
    },[pair,tick,identity])
    useEffect(()=>{
      const refresh=()=>{if(document.visibilityState==='visible')recheck(v=>v+1)}
      document.addEventListener('visibilitychange',refresh)
      return ()=>document.removeEventListener('visibilitychange',refresh)
    },[])
    const update=fields=>{
      cancelPreview()
      if(undo&&Object.keys(fields).some(k=>k in undo))setUndo(null)
      change(c=>({...c,review:{...c.review,...fields,revision:c.review.revision+1}}))
    }
    const alter=fields=>change(c=>({...c,...fields}))
    const prompt=(key,title,limit)=>h('label',null,title,h('textarea',{value:r[key],maxLength:limit,rows:key==='observation'?2:3,
      ...tagged(key),onChange:e=>update({[key]:e.target.value})}))
    const checkAll=sides?.every(s=>s.state==='indexed')&&linked
    const pinned=book.pins.includes(id)
    const selectable=card.files.map((_,i)=>files.filter(f=>f.sha256===r.refs[i].sha256))
    async function prepare(mode,excerpts){
      const ticket=++generation.current
      setBusy(true)
      show(null)
      try{
        const current=await check()
        if(!active()||ticket!==generation.current||getCard(store.get().book).review.revision!==r.revision||
          store.get().status!=='saved')return
        setSnapshot({pair,identity,tick,sides:current})
        const doc=parseReview(JSON.stringify(packageReview(card,current,excerpts)))
        const content=mode==='html'?offlineReport(doc,document.documentElement.lang==='ru'):JSON.stringify(doc,null,2)
        show({mode,content,excerpts})
      }catch{notify(tr('Cannot prepare this review. Check field lengths and characters.','Не удалось подготовить разбор. Проверьте длину полей и символы.'))}
      finally{if(ticket===generation.current)setBusy(false)}
    }
    async function receive(event){
      const file=event.target.files[0]
      event.target.value=''
      if(!file)return
      try{
        if(file.size>reviewByteLimit)throw Error()
        const note=parseFeedback(await file.text())
        if(!active())return
        const result=addFeedback(getCard(store.get().book),note)
        if(result.status!=='duplicate'){change(()=>result.card);store.flush()}
        say(result.status==='duplicate'?tr('Already imported.','Уже импортировано.'):
          result.status==='conflict'?tr('Both versions retained. Check the response and your decision.','Обе версии сохранены. Сверьте отзыв со своим решением.'):
          tr('Feedback added.','Отзыв добавлен.'))
      }catch{say(tr('Cannot import. Check review ID, hashes, revision and file size.','Импорт отклонён. Проверьте ID разбора, хеши, редакцию и размер файла.'))}
    }
    return h('section',{className:'rx-editor',tabIndex:-1,ref:anchor,...tagged('editor'),onKeyDown:e=>{
      if((e.metaKey||e.ctrlKey)&&e.code==='KeyS'){e.preventDefault();store.flush()}
      if(e.altKey&&['ArrowLeft','ArrowRight'].includes(e.key)&&!e.target.matches('input,textarea,select')){
        e.preventDefault();(e.key==='ArrowLeft'?back:forward)?.()
      }
    }},
    h('header',null,h('h2',null,r.item,' ',h('small',null,'· '+id.slice(0,7)+' / '+r.revision)),
      h('div',{className:'rx-actions'},
        button('←',back,{disabled:!back,'aria-label':tr('Back','Назад')}),
        button('→',forward,{disabled:!forward,'aria-label':tr('Forward','Вперёд')}),
        button(pinned?tr('Unpin','Открепить'):tr('Pin','Закрепить'),()=>store.change(b=>({...b,pins:pinned?b.pins.filter(x=>x!==id):[...b.pins,id]})),
          {disabled:!pinned&&book.pins.length>=2,...tagged('pin')}),
        button(tr('Check again','Сверить заново'),()=>{recheck(n=>n+1);retry()},tagged('check')),
        button(tr('Relink','Связать заново'),()=>propose(card.files.slice()),tagged('relink')))),
    relink&&h('div',{className:'rx-actions'},
      h('p',null,tr('Only matching file hashes are listed. Recheck engine and location after linking.','Доступны только файлы с тем же хешем. После выбора сверьте версию и позицию.')),
      ...selectable.map((options,i)=>h('label',{key:i},'AB'[i]+' ',h('select',{value:relink[i],onChange:e=>propose(relink.map((v,k)=>k===i?e.target.value:v))},
        !options.some(f=>f.id===relink[i])&&h('option',{value:relink[i]},'—'),
        ...options.map(f=>h('option',{key:f.id,value:f.id},f.name+' · '+f.id.slice(0,8)))))),
      button(tr('Apply','Применить'),()=>{
        setUndo({files:card.files});alter({files:relink});ctx.open({...card,files:relink});propose(null);retry()
      },{disabled:relink[0]===relink[1]||selectable.some((list,i)=>!list.some(f=>f.id===relink[i]))}),
      button(tr('Cancel','Отмена'),()=>propose(null))),
    !linked&&h('p',{className:'rx-warning'},tr('Different builds selected. Restore this review or start another from a row.','Выбраны другие сборки. Верните исходную пару или начните разбор другой строки.'),' ',
      button(tr('Restore A/B','Вернуть A/B'),()=>ctx.open(card))),
    r.group==='functions'&&h('div',{className:'rx-actions'},...['Source','ASM','Map','Notes','Info'].map(p=>
      button(label(p),()=>alter({pane:p,scroll:[0,0]}),{key:p,'aria-pressed':card.pane===p,...tagged(p)})),
      diff===-1?h('small',null,tr('Displayed text matches.','Текст в этом виде совпадает.')):
        diff!==null&&button(tr('First text difference','Первое отличие в тексте')+' · '+(diff+1),revealDifference,tagged('difference')),
      ...[-1,1].map(d=>button(d<0?'−':'+',()=>alter({zoom:card.zoom+d}),{key:d,disabled:card.zoom+d<10||card.zoom+d>26,
        'aria-label':d<0?tr('Zoom out','Уменьшить'):tr('Zoom in','Увеличить')}))),
    h('div',{className:'rx-side-grid'},...[0,1].map(i=>h(Side,{key:i,i,card,change,project,diff,side:sides?.[i]}))),
    h('p',{className:checkAll?'':'rx-warning'},!sides?label('checking'):checkAll?
      tr('File hashes and locations match the local index. Byte differences alone do not establish a behavior change.',
        'Хеши файлов и позиции совпали с локальным индексом. Различие байтов само по себе не доказывает изменение поведения.'):
      tr('Evidence incomplete. Reopen the original files or reanalyze and review the new row. The note stays here.',
        'Данные неполны. Верните исходные файлы или повторите анализ и разберите новую строку. Заметка останется здесь.')),
    h('div',{className:'rx-side-grid'},prompt('observation',tr('My observation','Моё наблюдение'),2000),
      prompt('interpretation',tr('My interpretation','Моё объяснение'),6000)),
    h('div',{className:'rx-actions'},
      h('label',null,tr('My decision','Моё решение'),select(r.decision,decisions,decision=>update({decision}),'decision')),
      h('label',{className:'rx-check'},h('input',{type:'checkbox',checked:!!r.example,...tagged('example'),onChange:e=>{
        if(!e.target.checked)setUndo({example:r.example})
        update({example:e.target.checked?{origin:'user',input:'',a:'',b:''}:null})
      }}),tr('Example','Пример')),
      button(tr('Save','Сохранить'),store.flush,tagged('save',{className:'primary',disabled:status==='conflict'})),
      undo&&button(tr('Undo','Отменить изменение'),()=>{
        if(undo.files){alter(undo);ctx.open({...card,...undo})}else update(undo)
        setUndo(null)
      },tagged('undo'))),
    r.example&&h('div',{className:'rx-actions'},
      h('label',null,tr('Origin','Источник'),select(r.example.origin,['user','fixture','prediction'],
        origin=>update({example:{...r.example,origin}}),'origin')),
      ...['input','a','b'].map(k=>h('label',{key:k},k==='input'?tr('Input','Ввод'):k.toUpperCase(),
        h('input',{value:r.example[k],...tagged('example-'+k),maxLength:500,onChange:e=>update({example:{...r.example,[k]:e.target.value}})})))),
    h('div',{className:'rx-actions'},
      busy&&button(tr('Cancel preview','Отменить предпросмотр'),cancelPreview,tagged('cancel-preview')),
      button(tr('Review package…','Пакет для Reader…'),()=>prepare('json',false),tagged('preview',{disabled:busy||!sides||status!=='saved'})),
      button(tr('Offline HTML…','Автономный HTML…'),()=>prepare('html',false),tagged('html',{disabled:busy||!sides||status!=='saved'})),
      ...catalog.filter(x=>x.enabled&&x.report.exporter).map(({report})=>
        button(report.title+' · '+report.exporter.output.toUpperCase()+'…',()=>prepare(report.exporter.output,false),
          tagged('sdk',{key:report.id,disabled:busy||!sides||status!=='saved'}))),
      h('input',{hidden:true,type:'file',accept:'.json',ref:input,onChange:receive,...tagged('feedback-file')}),
      button(tr('Import feedback','Загрузить отзыв'),()=>input.current.click())),
    preview&&status==='saved'&&h('section',{className:'rx-preview'},
      h('h3',null,tr('Exactly what will be shared','Содержимое файла')+' · '+new TextEncoder().encode(preview.content).length+' B'),
      h('p',null,tr('Check names and your text for private data. Files, project IDs, notes and chat history are excluded.',
        'Проверьте имена и свой текст на личные данные. Файлы, ID проекта, заметки и история чата не включены.')),
      r.group==='functions'&&h('label',{className:'rx-check'},h('input',{type:'checkbox',checked:preview.excerpts,disabled:busy,...tagged('excerpt'),
        onChange:e=>prepare(preview.mode,e.target.checked)}),
        tr('Include up to 1,500 characters of pseudocode per side','Включить до 1 500 символов псевдокода с каждой стороны')),
      h('pre',tagged('payload'),preview.content),
      h('div',{className:'rx-actions'},button(tr('Save file','Сохранить файл'),()=>download('review-'+id+'.'+preview.mode,preview.content).catch(notify),
        tagged('download',{className:'primary',disabled:busy})),button(tr('Cancel','Отмена'),cancelPreview))),
    message&&h('p',{role:'status',...tagged('message')},message),
    ...card.feedback.map((f,i)=>h('article',{key:i,...tagged('feedback')},
      h('strong',null,tr('Reader feedback','Отзыв из Reader')+' · '+label(f.decision)+' · '+f.revision+
        (f.revision!==r.revision?tr(' · Earlier revision',' · К предыдущей редакции'):'')),
      h('pre',null,f.text),
      button(tr('Append to my reasoning','Добавить к объяснению'),()=>{
        setUndo({interpretation:r.interpretation})
        update({interpretation:[r.interpretation,'Reader · '+f.text].filter(Boolean).join('\n')})
      },{disabled:r.interpretation.length+f.text.length+10>6000}))))
  }

  function Desk({book:ctx,pair,comparison,retry,files,catalog}){
    const {book,card,status,store}=ctx
    if(status==='unavailable')return h('p',{role:'alert'},tr('Cannot load reviews.','Не удалось открыть разборы.'),' ',
      button(tr('Retry','Повторить'),store.read))
    if(!book.cards.length)return null
    const row=card&&comparison?.groups[card.review.group].rows.find(x=>x.name===card.review.item&&(x.segment||'')===card.review.segment)
    const name=c=>c.review.item+' · '+c.review.id.slice(0,6)
    return h('section',{className:'rx-notebook'},
      h('header',null,h('div',{className:'rx-actions'},
        h('select',{...tagged('reviews'),value:book.active||'','aria-label':tr('Saved reviews','Сохранённые разборы'),
          onChange:e=>ctx.open(getCard(book,e.target.value))},h('option',{value:'',disabled:true},tr('Reviews','Разборы')),
          ...book.cards.map(c=>h('option',{key:c.review.id,value:c.review.id},name(c)))),
        ...[...new Set([...book.tabs,...book.pins])].map(key=>button((book.pins.includes(key)?'◆ ':'')+name(getCard(book,key)),
          ()=>ctx.open(getCard(book,key)),{key,'aria-pressed':key===book.active,...tagged('tab')})),
        card&&button(tr('To list','К списку'),()=>store.change(b=>({...b,active:null})))),
        h('small',{role:'status',...tagged('status',{'data-save':status})},status==='saved'?tr('Saved locally','Сохранено локально'):
          status==='pending'?tr('Saving…','Сохранение…'):status==='conflict'?tr('Concurrent changes','Параллельные изменения'):tr('Not saved','Не сохранено'))),
      status==='conflict'&&h('p',{role:'alert'},tr('Both texts will be kept in separate reviews.','Оба текста останутся в отдельных разборах.'),' ',
        button(tr('Keep both','Оставить оба'),store.merge)),
      status==='capacity'&&h('p',{role:'alert'},tr('Merge exceeds the notebook limit. Save a private copy of your draft before closing.',
        'Для объединения не хватает места в блокноте. Сохраните личную копию черновика перед выходом.')),
      ['failed','capacity','conflict'].includes(status)&&button(tr('Save private draft with local IDs','Сохранить личный черновик с местными ID'),
        ()=>download('private-draft.json',JSON.stringify(book,null,2)).catch(notify)),
      status==='failed'&&h('p',{role:'alert'},tr('Check disk space and size limits. Your draft is still here.','Проверьте место на диске и размер данных. Черновик остался в окне.'),' ',
        button(tr('Retry','Повторить'),store.flush)),
      card&&h(Editor,{key:book.active,ctx,pair,row,retry,files,catalog}))
  }
  return {Desk,useBook}
}
