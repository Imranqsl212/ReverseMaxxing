// SPDX-License-Identifier: MIT
import {parseReview,parseFeedback,reviewByteLimit} from './build-review.js'
import {firstDifference,makeCard,sameLocation,bindSide,readPair,openCard,addFeedback,mergeBooks,packageReview,
  offlineReport,addressKey,withDetail,targetAt,anchorAt,checkAnchor,setAnchors,pairedLines,alignedScroll,sourceContext} from './review-model.js'
import {buildFlow,declarationLine,showTypes,signaturePair,sourceLinks,typeOrigin} from './flow.js'
import {inspectionUI} from './studio.js'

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
const replace=(pair,i,value)=>i?[pair[0],value]:[value,pair[1]]
const empty=()=>({cards:[],revision:0,active:null,tabs:[],pins:[]})
const sessions=new Map()
export const pendingReviews=()=>[...sessions.values()].filter(s=>s.dirty).length

// A write belongs to a project, not a mounted view. Navigating away flushes
// a draft. A failed write remains in memory and participates in the close guard.
function session(project,api){
  const path='/projects/'+project+'/reviews', listeners=new Set()
  let snapshot={book:empty(),status:'loading'},base,timer,saving=false,merging=false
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
      if(merging||snapshot.status!=='conflict')return
      merging=true
      try{
        const remote=await api(path)
        const merged=mergeBooks(remote,snapshot.book,base)
        base=remote
        publish(merged,'pending')
        await result.flush()
      }catch(e){publish(snapshot.book,e.message==='limit'?'capacity':'conflict')}
      finally{merging=false}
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
    const [branches,offer]=useState(null)
    useEffect(()=>()=>{
      if(!project)return
      if(store.dirty)store.flush()
      else sessions.delete(project)
    },[project])
    useEffect(()=>{if(card)setChoice(card.files)},[book.active])
    function open(next,second=false,dir){
      if(!next)return
      offer(null)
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
    function start(pair,group,row,second,choices){
      if(!['saved','pending','failed'].includes(snapshot?.status))return notify(tr('Wait for your reviews or retry loading them.','Дождитесь загрузки разборов или повторите попытку.'))
      try{
        const next=makeCard(pair,group,row,choices)
        const prior=book.cards.filter(c=>sameLocation(next,c))
        if(prior.length>1){
          const from=document.activeElement?.closest('details')?.querySelector('summary')||document.activeElement
          return offer({pair,next,second,from})
        }
        if(!prior.length&&book.cards.length>=128)return notify(tr('Project limit of 128 reviews reached.','В проекте уже 128 разборов.'))
        open(prior[0]||next,second)
      }catch(e){notify(e.message==='candidate'?
        tr('Select a unique address for each repeated function name.','Выберите уникальный адрес для каждого повторяющегося имени.'):
        tr('A stable name and two file digests are required.','Нужны устойчивое имя и два хеша файлов.'))}
    }
    function change(fn){
      const id=card.review.id
      store.change(b=>({...b,cards:b.cards.map(c=>c.review.id===id?fn(c):c)}))
    }
    return {project,book,store,card,change,open,start,jump,branches,cancel:()=>offer(null),status:snapshot?.status,
      back:history.back.length?()=>open(getCard(book,history.back.at(-1)),false,'back'):null,
      forward:history.forward.length?()=>open(getCard(book,history.forward.at(-1)),false,'forward'):null}
  }

  function Types({detail,inspectors,index}){
    const host=useRef(null)
    useLayoutEffect(()=>{
      const node=host.current
      const open=showTypes(node,detail,inspectionUI)
      inspectors.current[index]={detail,open}
      return ()=>{
        inspectors.current[index]=null
        node.replaceChildren()
      }
    },[detail,inspectors,index])
    return h('div',{className:'rms-studio rx-types',ref:host})
  }

  const Signatures=React.memo(function Signatures({a,b,inspectors}){
    const pair=signaturePair(a,b)
    if(pair.issue)return h('p',{className:'rx-warning',...tagged('type-issue')},
      pair.issue==='arity'?
        tr('Parameter counts differ. Compare the two lists separately.','Число параметров различается. Сверьте списки отдельно.')+
          ' A · '+pair.counts[0]+' / B · '+pair.counts[1]:
        tr('Incomplete signature. Positions could be ambiguous.','Неполная сигнатура. Сопоставление по позициям неоднозначно.'))
    const width=tr('Size','Размер'),sign=tr('Sign','Знак')
    const caption=pos=>pos?'#'+pos:tr('Return','Результат')
    function cell(value,i,row){
      const side='AB'[i]
      const title=side+' · '+caption(row.pos)+' · '+value.type
      const open=()=>{
        const current=inspectors.current[i]
        if(current?.detail===(i?b:a))current.open?.(value.ref)
      }
      const size=value.bytes===null?'—':value.bytes+tr(' B',' Б')
      const kind=value.signed===null?null:value.signed?tr('signed','со знаком'):tr('unsigned','без знака')
      return h('div',{className:'rx-signature-side',key:i,'data-type-side':side,'data-origin':value.source},
        h('div',null,h('b',null,side),button(value.type,open,{className:'rx-type-open','aria-label':title}),
          value.name&&h('code',null,value.name)),
        h('div',null,h('span',{className:row.width?'rx-warning':'','data-bytes':value.bytes??''},size),
          kind&&h('span',{className:row.sign?'rx-warning':'','data-signed':String(value.signed)},kind),
          h('small',{'data-type-status':value.status},[typeOrigin(value.source,value.status,tr),value.debug].filter(Boolean).join(' · '))),
        value.marks.length>0&&h('small',null,'DWARF · '+value.marks.join(' · ')))
    }
    const count=key=>pair.rows.filter(r=>r[key]).length
    return h('section',{className:'rx-signatures',...tagged('signatures')},
      h('header',null,h('h3',null,tr('Signature positions','Позиции в сигнатуре')),
        h('small',null,tr('Differences','Различия')+' · '+width+' '+count('width')+' · '+sign+' '+count('sign'))),
      h('p',null,tr(
        'Rows align by position. An estimate may be wrong. A size alone cannot establish a type or sign. Open a type to inspect it in that build.',
        'Строки сопоставлены по позиции. Предположения могут быть ошибочны. По одному размеру нельзя установить тип и знак. Нажмите на тип, чтобы открыть его в своей сборке.')),
      h('div',{className:'rx-signature-list'},...pair.rows.map(row=>h('div',{key:row.pos,className:'rx-signature-row',
        'data-position':row.pos,'data-width-change':String(row.width),'data-sign-change':String(row.sign)},
        h('div',null,h('strong',null,caption(row.pos)),
          (row.width||row.sign)&&h('small',{className:'rx-warning'},[row.width&&width,row.sign&&sign].filter(Boolean).join(' · '))),
        ...row.sides.map((value,i)=>cell(value,i,row))))))
  })

  // The notebook changes on scroll and typing. Keep the two code panes
  // independent of those updates and read the latest actions on interaction.
  function highlight(text,mark,n){
    if(!text||mark?.line!==n)return text||' '
    const parts=[]
    let offset=0
    for(const {start,end} of mark.ranges){
      parts.push(text.slice(offset,start),h('mark',{key:start},text.slice(start,end)))
      offset=end
    }
    parts.push(text.slice(offset))
    return parts
  }
  const Source=React.memo(function Source({side,pane,address,line,links,actions,diff,citation,mark,inspectors,indexOfSide}){
    const {detail:d}=side
    if(!d)return h('p',null,tr('The selected entry has no linked function view.','У записи нет связанного представления функции.'))
    const none=h('p',null,tr('Not available in this analysis.','В этом анализе данных нет.'))
    const {byLine,byAddress,index}=links
    const go=(...args)=>actions.current.go(...args)
    const instructions=d.instructions||[]
    if(pane==='Map'){
      const model=buildFlow(d)
      if(!model.nodes.length)return none
      return h('div',{className:'rx-map'},
        (model.partial||model.nodes.some(n=>!index.get(n.address)))&&h('p',null,label('partial')),
        ...model.nodes.map(n=>button(n.address+' → '+(n.out.map(l=>model.nodes[l.to]?.address).join(', ')||'∎'),
          ()=>go('ASM',n.address),{key:n.id,'aria-pressed':n.address===address,disabled:!index.get(n.address)})))
    }
    if(pane==='Notes')return h('pre',null,[d.annotation?.bookmark?'★':'',d.annotation?.name,d.annotation?.comment]
      .filter(Boolean).join('\n')||tr('No saved note for this function.','У этой функции нет заметки.'))
    if(pane==='Info')return h(Types,{detail:d,inspectors,index:indexOfSide})
    const asm=pane==='ASM'
    if(asm?!instructions.length:!d.pseudocode||d.missing)return none
    const rows=asm?instructions:d.pseudocode.split(/\r?\n/)
    const target=asm?index.get(address):line
    const first=target>600?Math.max(0,target-300):0
    const partial=(asm?d.listing_clipped:d.clipped)||rows.length>600
    const visible=rows.slice(first,first+600).map((row,k)=>{
      const n=first+k+1,at=asm?addressKey(row.address):null
      const choices=asm?(index.get(at)===n?byAddress.get(at)||[]:[]):(byLine.get(n)||[]).filter(a=>index.get(a))
      return {row,n,at,choices,marker:asm?row.address:n}
    })
    // One gutter per pane keeps indentation intact when just one source
    // line maps to several addresses and needs a selector.
    const columns=Math.max(3,...visible.map(({marker,choices})=>String(marker).length+
      (choices.length>1?6+String(choices.length).length:0)))
    let tabStop=true
    return h('div',{className:'rx-code',style:{'--rx-columns':columns+'ch'}},
      partial&&h('p',{className:'rx-warning'},label('partial')+' · '+(first+1)+'–'+Math.min(rows.length,first+600)),
      links.missing>0&&h('p',{className:'rx-warning'},tr('Unresolved links','Недоступные связи')+' · '+links.missing),
      ...visible.map(({row,n,at,choices,marker})=>{
      const jump=value=>asm?go('Source',at,Number(value)):go('ASM',value,n)
      const other=asm?label('Source'):label('ASM')
      const caption=marker+' → '+other
      const linked=choices.length>1?h('select',{className:'rx-link-choices',value:'',title:caption,
        'aria-label':caption+' · '+tr('Choose a match','Выберите соответствие'),onChange:e=>{if(e.target.value)jump(e.target.value)}},
        h('option',{value:'',disabled:true},marker+' × '+choices.length),
        ...choices.map(value=>h('option',{key:value,value},asm?'L'+value:value))):
        choices.length===1?button(marker,()=>jump(choices[0]),{title:caption+' '+choices[0],'aria-label':caption+' '+choices[0]}):
          h('span',null,marker)
      const text=asm?row.text:row
      const canCite=side.stamps?.[pane]&&text?.trim()&&(asm?index.get(at)===n:!d.clipped||n<rows.length)
      const cited=citation?.pane===pane&&citation.line===n
      const title=(cited?tr('Remove citation','Убрать ссылку'):tr('Cite this line','Сослаться на строку'))+' · '+marker
      const cite=canCite&&button(cited?'✓':'+',()=>actions.current.cite(cited?null:anchorAt(side,pane,n)),
        {title,'aria-label':title,'aria-pressed':cited,className:'rx-cite','data-line':n,tabIndex:tabStop?0:-1,
          onKeyDown:e=>{
            if(e.altKey||e.ctrlKey||e.metaKey||!['ArrowUp','ArrowDown'].includes(e.key))return
            e.preventDefault()
            const step=e.key==='ArrowUp'?'previousElementSibling':'nextElementSibling'
            let row=e.currentTarget.parentElement[step]
            while(row&&!row.querySelector('.rx-cite'))row=row[step]
            row?.querySelector('.rx-cite')?.focus()
          }})
      if(canCite)tabStop=false
      return h('div',{key:n,'data-difference':diff===n-1||undefined,'data-current':n===target,'data-cited':cited||undefined},
        linked,h('code',null,highlight(text,mark,n)),cite)
    }),partial&&h('p',null,tr('Open in Studio for the available view.','Откройте доступное представление в Studio.')))
  })

  function Side({side,card,i,change,diff,cite,switchPane,open,mark,inspectors}){
    const box=useRef(null),actions=useRef(null),r=card.review,ref=r.refs[i],at=addressKey(card.addresses[i])
    const citation=card.anchors?.[i]
    const [reveal,show]=useState(0)
    const links=useMemo(()=>{
      const d=side?.detail
      const index=new Map(),links=sourceLinks(d)
      for(const [i,row] of (d?.instructions||[]).entries()){
        const key=addressKey(row.address)
        if(!key)continue
        if(index.has(key))links.missing++
        index.set(key,index.has(key)?null:i+1)
      }
      return {...links,index}
    },[side?.detail])
    const related=links.index.get(at)?links.byAddress.get(at)||[]:[]
    const prior=card.lines?.[i]||0
    const line=prior?(!at||related.includes(prior)?prior:0):related.length===1?related[0]:0
    const {pane,zoom}=card
    useLayoutEffect(()=>{
      const node=box.current
      if(!node||!side)return
      node.scrollTop=card.scroll[i]
      if((at||line)&&!card.scroll[i])node.querySelector('[data-current=true]')?.scrollIntoView({block:'nearest'})
    },[pane,side,at,line,reveal])
    const go=(next,value,sourceLine=0)=>{
      switchPane(next,i,value,sourceLine)
      show(v=>v+1)
    }
    actions.current={go,cite:anchor=>cite(i,anchor)}
    const state=side?.state||'checking'
    const target=pane==='Source'?line:links.index.get(at)
    return h('section',{className:'rx-side',...tagged('side-'+i,{'data-state':state})},
      h('header',null,h('strong',{title:ref.sha256+' · '+card.files[i]},'AB'[i]+' · '+ref.sha256.slice(0,12)+' · '+card.files[i].slice(0,8)),
        h('span',{className:state==='indexed'?'':'rx-warning'},side?.reason==='view'?
          tr('Cited view changed','Представление по ссылке изменилось'):label(state))),
      h('small',null,[r.item,ref.engine||'—','RVA '+(ref.rva??'—'),ref.size!=null?ref.size+' B':'',
        card.manual?.[i]&&tr('Selected by author','Выбор автора')].filter(Boolean).join(' · ')),
      ref.digest&&h('code',null,ref.digest),
      h('div',{className:'rx-actions'},
        side?.address&&button(tr('Open in Studio','Открыть в Studio')+' ↗',()=>open(i,
          ({Map:'Graph',ASM:'ASM',Info:'Info'})[pane]||'Source',
          targetAt(pane,side.detail,target)||(citation?.pane===pane?side.target:null)),{className:'rx-open'}),
        citation&&button(label(citation.pane)+' · '+(citation.instruction||'L'+citation.line),()=>
          go(citation.pane,citation.instruction||'',citation.instruction?0:citation.line),
          tagged('citation-'+i,{disabled:!side?.target,className:'rx-open'})),
        citation&&button(tr('Remove citation','Убрать ссылку'),()=>cite(i,null),tagged('remove-'+i,{className:'rx-open'}))),
      r.group==='functions'&&h('div',{className:'rx-lines',style:{fontSize:zoom+'px'},ref:box,tabIndex:0,
        'aria-label':'AB'[i]+' · '+label(pane),onScroll:e=>{
          const y=Math.max(0,Math.round(e.currentTarget.scrollTop))
          if(side?.detail&&y!==card.scroll[i])change(c=>({...c,scroll:i?[c.scroll[0],y]:[y,c.scroll[1]]}))
        }},side?h(Source,{side,pane,address:at,line,links,actions,diff,citation,mark,inspectors,indexOfSide:i}):label('checking')))
  }

  function Editor({ctx,pair,row,retry,files,catalog}){
    const {project,card,book,change,store,status,back,forward,jump}=ctx
    const r=card.review,id=r.id
    const [snapshot,setSnapshot]=useState(null),[preview,show]=useState(null)
    const generation=useRef(0),checking=useRef(null),position=useRef(new Map())
    function cancelPreview(){generation.current++;checking.current?.abort();show(null);setBusy(false)}
    const [message,say]=useState(''),[undo,setUndo]=useState(null),[relink,propose]=useState(null)
    const [tick,recheck]=useState(0),[busy,setBusy]=useState(false)
    const anchor=useRef(null),input=useRef(null),alive=useRef(true)
    const inspectors=useRef([null,null])
    const linked=pairKey(pair)===card.files.join(':')
    const identity=card.files.join(':')
    const raw=snapshot?.pair===pair&&snapshot?.identity===identity&&snapshot?.tick===tick?snapshot.sides:null
    const sides=useMemo(()=>raw?.map((side,i)=>checkAnchor(side,card.anchors?.[i])),[raw,card.anchors])
    const diff=useMemo(()=>firstDifference(card.pane,sides?.[0].detail,sides?.[1].detail),[card.pane,sides])
    const compared=useMemo(()=>pairedLines(card.pane,sides,card.anchors,diff),[card.pane,sides,card.anchors,diff])
    const pendingAlignment=useRef(null)
    function align(cited){
      const boxes=[...anchor.current.querySelectorAll('.rx-lines')]
      const panes=boxes.map(box=>box.getBoundingClientRect())
      const lines=boxes.map(box=>box.querySelector(cited?'[data-cited]':'[data-difference]')?.getBoundingClientRect())
      const parallel=panes.length===2&&panes[0].right<=panes[1].left
      const start=Math.min(...panes.map(r=>r.top))
      const positions=alignedScroll(boxes.map((box,i)=>({
        top:lines[i]?box.scrollTop+lines[i].top-panes[i].top:box.scrollHeight,
        height:lines[i]?.height||0,total:box.scrollHeight,viewport:box.clientHeight,
        inset:parallel?panes[i].top-start:0
      })))
      boxes.forEach((box,i)=>{box.scrollTop=positions[i]})
    }
    useLayoutEffect(()=>{
      if(pendingAlignment.current===null)return
      align(pendingAlignment.current)
      pendingAlignment.current=null
    },[card])
    function reveal(cited=false){
      const targets=cited?card.anchors:sides?.map(s=>targetAt(card.pane,s.detail,diff+1))
      if(!targets?.every(Boolean))return align(cited)
      pendingAlignment.current=cited
      change(c=>({...c,addresses:targets.map(t=>t.instruction||''),lines:targets.map(t=>t.instruction?0:t.line)}))
    }
    const active=()=>alive.current&&store.get().book.active===id
    useEffect(()=>{alive.current=true;return ()=>{alive.current=false;checking.current?.abort()}},[])
    useEffect(()=>{
      if(jump){
        anchor.current?.focus({preventScroll:true})
        anchor.current?.scrollIntoView({block:'start'})
      }
    },[jump])
    async function inspect(i,signal){
      const bid=card.files[i]
      if(!linked)return {side:{state:'missing'}}
      if(pair[i].unavailable)return {side:{state:pair[i].unavailable}}
      try{
        const live=await api('/projects/'+project+'/evidence/'+bid,{signal})
        const side=bindSide(project,card,i,pair[i],live,row)
        return {side,loaded:live.loaded===true}
      }catch(e){return {side:{state:e.status===404?'missing':e.status===409?'stale':'partial'}}}
    }
    async function resolveSide(i,side,signal){
      if(!side.address||signal.aborted)return side
      try{
        const d=await api('/binaries/'+card.files[i]+'/functions/'+side.address,{signal})
        return await withDetail(card,i,side,d)
      }catch(e){return {state:e.status===409||e.status===404?'stale':'partial'}}
    }
    async function check(signal,previous){
      const locations=await Promise.all([inspect(0,signal),inspect(1,signal)])
      return readPair(locations,(i,side)=>resolveSide(i,side,signal),signal,previous)
    }
    useEffect(()=>{
      cancelPreview();propose(null)
      if(!linked){setSnapshot({pair,identity,tick,sides:[{state:'missing'},{state:'missing'}]});return}
      const controller=new AbortController()
      check(controller.signal).then(value=>{
        if(!controller.signal.aborted)setSnapshot({pair,identity,tick,sides:value,project,refs:r.refs})
      })
      return ()=>controller.abort()
    },[pair,tick,identity])
    useEffect(()=>{
      const refresh=()=>{if(document.visibilityState==='visible')recheck(v=>v+1)}
      document.addEventListener('visibilitychange',refresh)
      return ()=>document.removeEventListener('visibilitychange',refresh)
    },[])
    const update=(fields,restore)=>{
      cancelPreview()
      if(restore)setUndo(restore)
      else if(undo&&(undo.anchors||Object.keys(fields).some(k=>k in undo)))setUndo(null)
      change(c=>({...c,review:{...c.review,...fields,revision:c.review.revision+1}}))
    }
    const alter=fields=>change(c=>({...c,...fields}))
    function switchPane(pane,i,address,line){
      if(pane===card.pane&&i==null)return
      position.current.set(card.pane,card.scroll)
      const scroll=position.current.get(pane)||[0,0]
      if(i==null)return alter({pane,scroll})
      change(c=>({...c,pane,scroll:replace(scroll,i,0),addresses:replace(c.addresses,i,address),
        lines:replace(c.lines||[0,0],i,line)}))
    }
    function applyCitations(next,pane=card.pane){
      const previous=card.anchors||[null,null]
      cancelPreview()
      const move=pane!==card.pane
      if(move)position.current.set(card.pane,card.scroll)
      setUndo({anchors:previous,decision:r.decision,addresses:card.addresses,lines:card.lines,
        ...(move&&{view:{pane:card.pane,scroll:card.scroll}})})
      const both=next.every(a=>a?.pane===pane)
      if(both)pendingAlignment.current=true
      change(c=>{
        const selected=(a,i)=>a&&(both||a!==previous[i])
        return {...setAnchors(c,next),...(move&&{pane,scroll:[0,0]}),
          addresses:next.map((a,i)=>selected(a,i)?a.instruction||'':c.addresses[i]),
          lines:next.map((a,i)=>selected(a,i)?a.instruction?0:a.line:c.lines?.[i]||0)}
      })
      say(tr('Citation changed. Review the decision again.','Ссылка изменена. Сверьте решение заново.'))
    }
    function cite(i,anchor){
      if(anchor||card.anchors?.[i])applyCitations(replace(card.anchors||[null,null],i,anchor))
    }
    async function open(i,tab,target){
      cancelPreview()
      const controller=checking.current=new AbortController()
      const {side:location}=await inspect(i,controller.signal)
      const next=await resolveSide(i,location,controller.signal)
      if(controller.signal.aborted||!active())return
      setSnapshot({pair,identity,tick,sides:replace(raw,i,next)})
      const side=checkAnchor(next,card.anchors?.[i])
      if(!side?.address)return say(tr('Cannot open this location. Check the evidence.','Не удалось открыть позицию. Проверьте ссылки.'))
      if(target){
        const n=target.line??side.detail.instructions?.findIndex(row=>addressKey(row.address)===target.instruction)+1
        const now=targetAt(tab,side.detail,n)
        if(!now||now.text!==target.text||now.instruction!==target.instruction)
          return say(tr('The selected line changed. Choose it again.','Выбранная строка изменилась. Выберите её заново.'))
      }
      openFile(card.files[i],side.address,tab,target)
    }
    const prompt=(key,title,limit)=>h('label',null,title,h('textarea',{value:r[key],maxLength:limit,rows:key==='observation'?2:3,
      ...tagged(key),onChange:e=>update({[key]:e.target.value})}))
    const checkAll=sides?.every(s=>s.state==='indexed')&&linked
    const declarations=useMemo(()=>{
      if(!checkAll||card.pane!=='Info'||card.anchors||r.group!=='functions')return null
      const refs=sides.map(s=>anchorAt(s,'Source',declarationLine(s.detail)?.line))
      return refs.every(Boolean)?refs:null
    },[checkAll,card.pane,card.anchors,r.group,sides])
    const pinned=book.pins.includes(id)
    const selectable=card.files.map((_,i)=>files.filter(f=>f.sha256===r.refs[i].sha256))
    async function prepare(mode,excerpts,context=[false,false]){
      checking.current?.abort()
      const controller=checking.current=new AbortController()
      const ticket=++generation.current
      setBusy(true)
      show(null)
      try{
        // 'sides' is scoped to the current ordered build objects, file IDs,
        // refresh generation and valid citations. Also require the original
        // project and the exact reference pair before overlapping reads.
        const previous=snapshot?.project===project&&snapshot?.refs===r.refs?sides:null
        const current=await check(controller.signal,previous)
        if(!active()||controller.signal.aborted||ticket!==generation.current||getCard(store.get().book).review!==r||
          store.get().status!=='saved')return
        setSnapshot({pair,identity,tick,sides:current,project,refs:r.refs})
        const doc=parseReview(JSON.stringify(packageReview(card,current,excerpts,context)))
        const content=mode==='html'?offlineReport(doc,document.documentElement.lang==='ru'):JSON.stringify(doc,null,2)
        const windows=doc.refs.map((ref,i)=>{
          const scope=ref.excerpt&&sourceContext(current[i],card.anchors?.[i])
          if(!scope)return null
          const bytes=new TextEncoder().encode(scope.excerpt).length
          return {range:'L'+scope.first+'–L'+scope.last,bytes,text:ref.excerpt===scope.excerpt?ref.excerpt:null}
        })
        show({mode,content,review:r,excerpts:Array.isArray(excerpts)?excerpts:[excerpts,excerpts],
          windows,context:windows.map(window=>!!window?.text)})
      }catch{notify(tr('Cannot prepare this review. Check field lengths and characters.','Не удалось подготовить разбор. Проверьте длину полей и символы.'))}
      finally{if(ticket===generation.current)setBusy(false)}
    }
    async function receive(event){
      const file=event.target.files[0]
      event.target.value=''
      if(!file)return
      try{
        if(file.size>reviewByteLimit)throw Error()
        const note=parseFeedback(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()))
        if(!active())return
        const snapshot=store.get(),current=getCard(snapshot.book)
        if(snapshot.status!=='saved'||current.review!==r)return say(tr(
          'This review changed. Save it and import the reply again.',
          'Разбор изменился. Сохраните его и загрузите отзыв заново.'))
        const result=addFeedback(current,note)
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
      button(label(p),()=>switchPane(p),{key:p,'aria-pressed':card.pane===p,...tagged(p)})),
      diff===-1?h('small',null,tr('Displayed text matches.','Текст в этом виде совпадает.')):
        diff!==null&&button(tr('First text difference','Первое отличие в тексте')+' · '+(diff+1),()=>reveal(),tagged('difference')),
      compared&&!card.anchors&&sides.every(s=>s.stamps?.[card.pane])&&button(
        tr('Cite both differing lines','Сослаться на обе строки'),()=>{
          const next=sides.map((s,i)=>anchorAt(s,card.pane,compared.lines[i]))
          if(next.every(Boolean))applyCitations(next)
        },tagged('cite-pair')),
      compared?.cited&&button(tr('Show cited lines','Показать обе строки'),()=>reveal(true),tagged('show-pair')),
      declarations&&button(tr('Cite both pseudocode declarations','Сослаться на оба объявления в псевдокоде'),
        ()=>applyCitations(declarations,'Source'),tagged('cite-declarations')),
      ...[-1,1].map(d=>button(d<0?'−':'+',()=>alter({zoom:card.zoom+d}),{key:d,disabled:card.zoom+d<10||card.zoom+d>26,
        'aria-label':d<0?tr('Zoom out','Уменьшить'):tr('Zoom in','Увеличить')}))),
    r.group==='functions'&&['Source','ASM'].includes(card.pane)&&h('small',null,
      tr('Use + beside a line to cite it. An × count offers multiple links. Excerpts require your permission.',
        'Нажмите + у строки, чтобы сослаться на неё. Значок × с числом открывает выбор перехода. Для передачи фрагментов нужно ваше согласие.')),
    r.group==='functions'&&card.pane==='Info'&&checkAll&&h(Signatures,{a:sides[0].detail,b:sides[1].detail,inspectors}),
    h('div',{className:'rx-side-grid'},...[0,1].map(i=>h(Side,{key:i,i,card,change,diff,cite,switchPane,open,inspectors,
      side:sides?.[i],mark:compared?.marks?.[i]}))),
    compared?.marks&&h('small',tagged('mark-scope'),compared.cited?
      tr('Highlighted text compares the two cited lines.','Подсветка показывает различия между строками по ссылкам.'):
      tr('Highlighted text compares the first differing lines.','Подсветка показывает различия в первой несовпадающей паре строк.')),
    linked&&row?.fields?.includes('body')&&h('p',{className:'rx-warning',...tagged('body-change')},
      tr('The indexed function bytes differ. Address relocation can also change these bytes.',
        'Байты функции в индексе различаются. Это возможно и при перемещении адресов.')),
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
        update({example:e.target.checked?{origin:'user',input:'',a:'',b:''}:null},e.target.checked?null:{example:r.example})
      }}),tr('Example','Пример')),
      button(tr('Save','Сохранить'),store.flush,tagged('save',{className:'primary',disabled:status==='conflict'})),
      undo&&button(tr('Undo','Отменить изменение'),()=>{
        if(undo.files){alter(undo);ctx.open({...card,...undo})}
        else if(undo.anchors){
          cancelPreview()
          change(c=>{
            const restored=setAnchors(c,undo.anchors)
            return {...restored,...undo.view,addresses:undo.addresses,lines:undo.lines,review:{...restored.review,decision:undo.decision}}
          })
          say('')
        }else update(undo)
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
      button(tr('Import feedback','Загрузить отзыв'),()=>input.current.click(),tagged('import-feedback',{
        disabled:status!=='saved',title:status!=='saved'?tr('Save the review first.','Сначала сохраните разбор.'):undefined}))),
    preview?.review===r&&status==='saved'&&h('section',{className:'rx-preview'},
      h('h3',null,tr('Exactly what will be shared','Содержимое файла')+' · '+new TextEncoder().encode(preview.content).length+' B'),
      h('p',null,tr('Check names and your text for private data. Files, project IDs, notes and chat history are excluded.',
        'Проверьте имена и свой текст на личные данные. Файлы, ID проекта, заметки и история чата не включены.')),
      r.group==='functions'&&h('div',{className:'rx-actions'},
        h('label',{className:'rx-check'},h('input',{type:'checkbox',checked:preview.excerpts.every(Boolean),disabled:busy,...tagged('excerpt'),
          onChange:e=>prepare(preview.mode,e.target.checked)}),
          tr('Share both excerpts','Включить оба фрагмента')),
        ...[0,1].map(i=>h('label',{key:i,className:'rx-check'},h('input',{type:'checkbox',checked:preview.excerpts[i],disabled:busy,
          ...tagged('excerpt-'+i),onChange:e=>prepare(preview.mode,replace(preview.excerpts,i,e.target.checked),
            replace(preview.context,i,false))}),
          'AB'[i]+' · '+(card.anchors?.[i]?tr('Cited line','Строка по ссылке'):tr('Pseudocode','Псевдокод')))),
        h('small',null,tr('Up to 1,500 characters per side. Changed or unavailable evidence is omitted.',
          'До 1 500 символов с каждой стороны. Изменившиеся и недоступные фрагменты не включаются.'))),
      preview.windows.some(Boolean)&&h('div',{className:'rx-context'},
        ...preview.windows.map((window,i)=>window&&h('div',{key:i},
          h('label',{className:'rx-check'},h('input',{type:'checkbox',checked:preview.context[i],disabled:busy,
            ...tagged('context-'+i),onChange:e=>prepare(preview.mode,preview.excerpts,replace(preview.context,i,e.target.checked))}),
            'AB'[i]+' · '+tr('Include surrounding lines','Передать соседние строки')+' · '+window.range+' · '+window.bytes+' B'),
          window.text&&h('pre',tagged('context-text-'+i,{dir:'ltr'}),window.text)))),
      h('pre',tagged('payload'),preview.content),
      h('div',{className:'rx-actions'},button(tr('Save file','Сохранить файл'),()=>download('review-'+id+'.'+preview.mode,preview.content).catch(notify),
        tagged('download',{className:'primary',disabled:busy})),button(tr('Cancel','Отмена'),cancelPreview))),
    message&&h('p',{role:'status',...tagged('message')},message),
    ...card.feedback.map((f,i)=>h('article',{key:i,...tagged('feedback')},
      h('strong',null,tr('Reader feedback','Отзыв из Reader')+' · '+label(f.decision)+' · '+f.revision+
        (f.revision!==r.revision?tr(' · Earlier revision',' · К предыдущей редакции'):'')),
      h('pre',null,f.text),
      button(tr('Append to my reasoning','Добавить к объяснению'),()=>{
        update({interpretation:[r.interpretation,'Reader · '+f.text].filter(Boolean).join('\n')},{interpretation:r.interpretation})
      },{disabled:r.interpretation.length+f.text.length+10>6000}))))
  }

  function Branches({ctx}){
    const {branches,book}=ctx,box=useRef(null)
    const items=book.cards.filter(c=>sameLocation(branches.next,c))
    useEffect(()=>{
      box.current.querySelector('button')?.focus({preventScroll:true})
      box.current.scrollIntoView({block:'nearest'})
    },[branches])
    function cancel(){
      ctx.cancel()
      if(branches.from?.isConnected)branches.from.focus()
    }
    return h('section',{ref:box,className:'rx-branches',...tagged('branches'),onKeyDown:e=>{
      if(e.key==='Escape'){e.preventDefault();e.stopPropagation();cancel()}
    }},
    h('h3',null,tr('Choose a saved review','Выберите сохранённый разбор')+' · '+branches.next.review.item),
    h('div',null,...items.map(c=>{
      const r=c.review
      const words=Array.from((r.interpretation||r.observation).trim())
      const detail=words.slice(0,110).join('')+(words.length>110?'…':'')
      const locations=(c.anchors||[]).map((a,i)=>a&&'AB'[i]+' · '+(a.pane==='Source'?'L'+a.line:a.instruction)).filter(Boolean)
      return button(h(React.Fragment,null,h('strong',null,r.id.slice(0,8)+' / '+r.revision+' · '+label(r.decision)),
        locations.length>0&&h('small',null,locations.join(' / ')),detail&&h('span',{dir:'auto'},detail)),
      ()=>ctx.open(c,branches.second),tagged('branch',{key:r.id}))
    })),
    button(tr('Cancel','Отмена'),cancel))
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
        card&&button(tr('To list','К списку'),()=>{ctx.cancel();store.change(b=>({...b,active:null}))})),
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
      ctx.branches&&ctx.branches.pair===pair&&h(Branches,{ctx}),
      card&&h(Editor,{key:book.active,ctx,pair,row,retry,files,catalog}))
  }
  return {Desk,useBook}
}
