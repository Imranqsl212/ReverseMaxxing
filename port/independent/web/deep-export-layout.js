// SPDX-License-Identifier: MIT
// An optional reading of export declarations within one module and one
// catalog window. Its boundaries never enter call groups or project notes.
import {catalogURL,catalogNavigation,queryURL,focusIndex} from './deep-model.js'

const width=2048,limit=12
const text=s=>typeof s==='string'
const hash=s=>text(s)&&/^[0-9a-f]{64}$/.test(s)
const hex=s=>text(s)&&/^0x(?:0|[1-9a-f][0-9a-f]{0,15})$/.test(s)
const count=n=>Number.isSafeInteger(n)&&n>=0
const validCursor=s=>text(s)&&/^[A-Za-z0-9_-]{1,480}$/.test(s)
const word=s=>text(s)&&/^[a-z]{2,32}$/.test(s)
const valid=ok=>{if(!ok)throw Object.assign(new Error('Export layout mismatch'),{deepProblem:'identity'})}
const same=(a,b,keys)=>keys.every(k=>a?.[k]===b?.[k])
const sourceKeys=['module','digest','profile','snapshot','imagebase']
const indexKeys=['exports','starts','imports','dependencies']
const rawKeys=['rva','address','address_kind','symbol','version','ordinal','origin','library']
const memberKeys=[...rawKeys,'seq','start_seq','name','aliases','supports']

export function exportSource(path,module,metadata){
  return text(path)&&/^\/deep\/[0-9a-f]{32}$/.test(path)&&hash(module?.id)&&metadata?.module===module.id&&
    hash(metadata.digest)&&(!module.sha256||metadata.digest===module.sha256)&&
    text(metadata.profile)&&!!metadata.profile&&hash(metadata.snapshot)&&hex(metadata.imagebase)&&
    indexKeys.every(k=>count(metadata.indexed?.[k])&&metadata.indexed[k]<=metadata.counts?.[k])
}

const pageOne={cursor:null,first:1,trail:[],focus:null}
export function exportWindow(seq){
  valid(count(seq)&&seq>0)
  return {...pageOne,window:seq-(seq-1)%width,snapshot:null,region:null}
}

export function layoutURL(path,module,view){
  valid(text(path)&&/^\/deep\/[0-9a-f]{32}$/.test(path)&&hash(module?.id)&&
    count(view.window)&&(view.window-1)%width===0&&count(view.first)&&view.first>0&&
    (view.snapshot===null||hash(view.snapshot))&&
    (view.cursor===null?view.first===1:hash(view.snapshot)&&validCursor(view.cursor)&&view.first>1)&&
    (view.region===null||hash(view.snapshot)&&hash(view.region)))
  return queryURL(path+'/export-layout',{module:module.id,start:view.window,limit,cursor:view.cursor,region:view.region})
}

function regionKey(r){
  valid(hash(r?.id)&&hex(r.first)&&hex(r.last)&&BigInt(r.first)<BigInt(r.last)&&
    word(r.term)&&Array.isArray(r.alternatives)&&r.alternatives.length<=3&&r.alternatives.every(word)&&
    new Set([...r.alternatives,r.term]).size===r.alternatives.length+1&&
    count(r.count)&&r.count<=128&&count(r.support)&&r.support>=2&&r.support<=r.count&&4*r.support>=r.count)
  return JSON.stringify([r.id,r.first,r.last,r.term,r.count,r.support,r.alternatives])
}

function supports(name,term){
  if(/^(?:fun|sub|loc|ext|lab|unknown|ordinal|thunk)_/i.test(name))return false
  const prefix=Array.from(name.slice(0,512)).slice(0,256).join('').split(/[@(]/,1)[0]
  const words=prefix.match(/[A-Z]+(?=[A-Z][a-z]|[^A-Za-z]|$)|[A-Z]?[a-z]+/g)||[]
  return [...new Set(words.map(s=>s.toLowerCase()).filter(word))].slice(0,12).includes(term)
}

function validateMembers(data,view,metadata,end){
  const {region,source,items,indexed,counts}=data
  valid(regionKey(region)===view.card&&region.id===view.region&&region.count===data.total&&region.count<=counts.grouped)
  const seqs=new Set()
  let matches=0,aliases=0
  for(const [i,row] of items.entries()){
    valid(count(row?.seq)&&row.seq>=view.window&&row.seq<view.window+data.window.count&&!seqs.has(row.seq)&&
      hex(row.rva)&&hex(row.address)&&BigInt(row.address)===BigInt(metadata.imagebase)+BigInt(row.rva)&&
      BigInt(row.rva)>=BigInt(region.first)&&BigInt(row.rva)<=BigInt(region.last)&&
      (!i||BigInt(row.rva)>BigInt(items[i-1].rva))&&row.address_kind==='export'&&
      [row.symbol,row.library,row.name,row.version,row.origin].every(text)&&!!row.origin&&
      (row.ordinal===null?!!row.symbol:count(row.ordinal))&&count(row.aliases)&&
      (row.start_seq===null?source==='engine':count(row.start_seq)&&row.start_seq>0&&row.start_seq<=indexed.starts)&&
      (source!=='catalog'||row.symbol===row.name)&&row.supports===supports(row.name,region.term))
    seqs.add(row.seq)
    matches+=Number(row.supports)
    aliases+=row.aliases
  }
  valid(aliases<=counts.aliases&&matches<=region.support&&items.length-matches<=region.count-region.support&&
    (view.first===1)===(items[0]?.rva===region.first)&&(end===data.total)===(items.at(-1)?.rva===region.last))
}

// All ordinals here are list positions in one snapshot. A PE export ordinal
// is separate and cannot be used to choose a row or resolve an address.
export function layoutPage(path,module,metadata,view,data){
  valid(exportSource(path,module,metadata)&&data?.project===path.slice(6)&&data.module===module.id&&
    data.digest===metadata.digest&&data.catalog_profile===metadata.profile&&data.catalog_snapshot===metadata.snapshot&&
    data.profile==='export-layout/1'&&hash(data.snapshot)&&(!view.snapshot||view.snapshot===data.snapshot)&&
    same(data.indexed,metadata.indexed,indexKeys)&&['catalog','engine'].includes(data.source))
  const {window:w,items,counts:c,partial,indexed,total,start,next}=data
  valid(w?.start===view.window&&w.start<=Math.max(1,indexed.exports)&&
    w.count===Math.min(width,indexed.exports-w.start+1)&&w.previous===(w.start>1?w.start-width:null)&&
    w.next===(w.start+width<=indexed.exports?w.start+width:null)&&typeof partial==='boolean'&&
    (partial||data.source==='engine'&&!metadata.partial&&indexed.exports===w.count&&w.count===metadata.counts.exports))
  valid(['unique','aliases','unavailable','eligible','grouped','regions'].every(k=>count(c?.[k]))&&
    c.unique+c.aliases+c.unavailable===w.count&&c.eligible<=c.unique&&c.grouped<=c.eligible&&
    2*c.regions<=c.grouped&&c.grouped<=128*c.regions&&count(total)&&start===view.first&&
    Array.isArray(items)&&items.length<=limit&&(total===0?items.length===0&&start===1:items.length>0))
  const end=start+items.length-1
  valid(end<=total&&(end<total?validCursor(next)&&next!==view.cursor:next===null))
  if(view.region)validateMembers(data,view,metadata,end)
  else{
    valid(data.region===null&&total===c.regions&&new Set(items.map(item=>item?.id)).size===items.length)
    let assigned=0
    for(const [i,item] of items.entries()){
      regionKey(item)
      valid(!i||BigInt(items[i-1].last)<BigInt(item.first))
      assigned+=item.count
    }
    const others=total-items.length
    valid(assigned+2*others<=c.grouped&&c.grouped<=assigned+128*others)
  }
  return data
}

const bookmark=(view,data,focus)=>({...view,snapshot:data.snapshot,focus})
export function layoutRegion(view,data,item){
  valid(!view.region&&data.items.includes(item))
  return {...pageOne,window:view.window,region:item.id,card:regionKey(item),snapshot:data.snapshot,
    parent:bookmark(view,data,{key:item.id,action:'region'})}
}

export function layoutTurn(view,data,forward,focus){
  const {trail,first,cursor}=view
  if(!forward)return trail.length?{...view,...trail.at(-1),trail:trail.slice(0,-1)}:null
  if(!data.next)return null
  return {...view,first:first+data.items.length,cursor:data.next,snapshot:data.snapshot,focus:null,
    trail:[...trail.slice(-127),{first,cursor,focus}]}
}

export function exportLocation(path,module,kind,point,reply){
  const source=reply?.metadata,row=reply?.items?.[0]
  return point?.project===path.slice(6)&&point.kind===kind&&exportSource(path,module,source)&&
    same(point,source,sourceKeys)&&same(point.indexed,source.indexed,indexKeys)&&
    reply.start===point.seq&&reply.total===source.indexed[kind]&&row?.rva===point.rva&&row?.address===point.address&&
    (kind==='exports'?row.address_kind==='export':kind==='starts'&&row.status==='candidate')
}

// Resolve the same member again before crossing into the catalog. Back
// carries a cursor, a row and an action, with no function data or note text.
export async function resolveExport(api,path,module,metadata,view,data,item,kind,signal){
  valid(view.region&&data.items.includes(item)&&(kind==='exports'||kind==='starts'&&item.start_seq!=null))
  async function get(url){
    if(signal.aborted)throw new DOMException('Cancelled','AbortError')
    const reply=await api(url,{signal})
    if(signal.aborted)throw new DOMException('Cancelled','AbortError')
    return reply
  }
  const saved=bookmark(view,data,{key:item.seq,rva:item.rva,action:kind})
  const live=layoutPage(path,module,metadata,saved,await get(layoutURL(path,module,saved)))
  const at=data.items.indexOf(item)
  valid(data.source===live.source&&same(live.items[at],item,memberKeys))
  const seq=kind==='starts'?item.start_seq:item.seq
  const page=kind==='starts'?{rva:item.rva}:{start:seq}
  const url=catalogURL(path,module.id,kind,page)
  const reply=await get(url)
  const point={seq,project:live.project,kind,rva:item.rva,address:item.address,indexed:{...live.indexed}}
  for(const key of sourceKeys)point[key]=metadata[key]
  valid(exportLocation(path,module,kind,point,reply))
  if(kind==='exports'){
    valid(same(reply.items[0],item,rawKeys))
    const {current}=catalogNavigation(reply.items,kind,metadata.format)
    valid(current?.index===0)
    page.focus={...current,action:'check'}
  }
  return {url,reply,saved,change:{catalogKind:kind,catalogPage:{...page,exportPoint:point},catalogPreview:page.rva||null}}
}

export function createExportLayout(React,{api,t,button,tag,number,useRead,busy}){
  const {createElement:h,Fragment,useState,useRef,useLayoutEffect}=React
  const mark=(name,props)=>tag('export-'+name,props)
  const code=value=>h('code',{dir:'ltr'},value)
  const range=item=>item.first+'–'+item.last
  const votes=item=>number(item.support)+' / '+number(item.count)+' '+t('names share the term','имён с этим словом')

  function Modes({active,available,choose}){
    return h('div',{className:'dpa-tabs',role:'group','aria-label':t('Export view','Вид экспорта')},
      button(t('List','Список'),()=>active&&choose(false),mark('list',{'aria-pressed':!active})),
      button(t('By proximity','По соседству'),()=>!active&&choose(true),mark('layout',{
        'aria-pressed':active,disabled:!available&&!active})))
  }

  function Basis({data}){
    const {source,counts:c,window:w}=data
    return h('details',mark('basis'),
      h('summary',null,t('How these suggestions were made','Как получены подсказки')),
      h('p',null,source==='catalog'?t('Export names at exact loader starts. The engine index is still incomplete.',
        'Имена экспортов с точным началом в каталоге. Индекс движка ещё неполный.'):
        t('Names of exported functions in the engine index. Thunks are excluded.',
          'Имена экспортируемых функций из индекса движка. Переходники исключены.')),
      h('p',null,t('Each window considers up to 2,048 declarations in list order. A shared address appears once under the first declaration in that window.',
        'В каждом окне до 2048 объявлений в порядке списка. Для общего адреса показана первая запись в этом окне.')),
      h('dl',{className:'dpa-counts'},...[
        [t('Declarations','Объявления'),w.count],[t('Unique RVAs','Уникальные RVA'),c.unique],
        [t('Aliases','Псевдонимы'),c.aliases],[t('No usable RVA','Без подходящего RVA'),c.unavailable],
        [t('Eligible','Для сопоставления'),c.eligible],[t('In regions','В участках'),c.grouped]
      ].map(([label,n])=>h('div',{key:label},h('dt',null,label),h('dd',null,number(n))))),
      h('small',null,data.profile,' · SHA-256 ',code(data.digest)))
  }

  function Panel({path,module,metadata,view,change,open,refresh}){
    const reply=useRead(layoutURL(path,module,view))
    const [task,setTask]=useState({})
    const [position,aim]=useState(null)
    const pending=useRef(),root=useRef(),shown=useRef()
    const {focus}=view
    let data,problem=reply.error||task.error
    if(!problem&&reply.data){
      try{data=layoutPage(path,module,metadata,view,reply.data)}
      catch(error){problem=error}
    }
    const items=data?.items||[],detail=!!view.region
    const key=item=>detail?item.seq:item.id
    const hit=focus?items.findIndex(item=>key(item)===focus.key&&(!detail||focus.rva===item.rva)):0
    if(focus&&data&&hit<0)problem={deepProblem:'identity'}
    const active=position??hit
    const focusRow=(index,action)=>{
      const selector='[data-layout-row="'+index+'"]'
      const target=root.current?.querySelector(selector+'[data-command="'+action+'"]')||
        root.current?.querySelector(selector)
      target?.focus()
    }
    useLayoutEffect(()=>{
      if(!data||problem||shown.current===view)return
      shown.current=view
      const owner=typeof document==='undefined'?null:document.activeElement
      if(owner&&owner!==document.body&&!root.current?.contains(owner)&&
        !owner.matches('[data-deep="back"],[data-deep="forward"]'))return
      if(items.length&&(focus||view.cursor))focusRow(hit,focus?.action)
      else root.current?.querySelector('h3')?.focus()
    },[data,problem,view])
    function abort(){
      pending.current?.abort()
      pending.current=null
    }
    useLayoutEffect(()=>abort,[view,metadata.snapshot,metadata.indexed.exports,metadata.indexed.starts])
    const markHere=(item,action)=>({key:key(item),rva:item.rva,action})
    function move(next,at){
      if(!next)return
      abort()
      change(next,bookmark(view,data,at))
    }
    function page(forward,at){
      if(!at&&items[active])at=markHere(items[active],detail?'exports':'region')
      const target=layoutTurn(view,data,forward,at)
      if(target)move(target,at)
    }
    function cancel(){
      const {index,action}=task
      abort()
      setTask({})
      focusRow(index,action)
    }
    async function inspect(item,kind,index){
      if(pending.current)return
      const controller=new AbortController()
      pending.current=controller
      setTask({index,action:kind})
      try{
        const receipt=await resolveExport(api,path,module,metadata,view,data,item,kind,controller.signal)
        if(pending.current===controller)open(receipt)
      }catch(error){
        if(pending.current===controller)setTask({error})
      }finally{
        if(pending.current===controller)pending.current=null
      }
    }
    function close(){
      abort()
      change(null,data?bookmark(view,data,focus):view)
    }
    const modes=h(Modes,{active:true,choose:close})
    if(problem){
      const stale=problem.deepProblem==='identity'||[404,409,422].includes(problem.status)
      return h(Fragment,null,modes,h('div',mark('error',{role:'alert',className:'dpa-error'}),
        h('span',null,stale?t('This export view no longer matches the catalog. Refresh to continue.',
          'Участок больше не совпадает с каталогом. Обновите данные для повторной проверки.'):
          t('Could not read this export view.','Не удалось прочитать сведения об экспорте.')),
        button(t('Refresh','Обновить'),refresh,mark('refresh'))))
    }
    if(!data)return h(Fragment,null,modes,busy())
    const {window:w,source,counts,region}=data
    const back=()=>move(view.parent,focus)
    function command(item,index,action,caption){
      return {'data-layout-row':index,'data-command':action,'aria-label':caption,
        tabIndex:index===active?0:-1,onFocus:()=>aim(index),
        'aria-busy':task.index===index&&task.action===action,'aria-disabled':task.index!=null,
        onKeyDown:event=>{
          if(event.ctrlKey||event.shiftKey||event.metaKey||event.altKey||event.isComposing)return
          if(event.key==='ArrowLeft'||event.key==='ArrowRight'){
            event.preventDefault()
            page(event.key==='ArrowRight',markHere(item,action))
            return
          }
          const next=focusIndex(event.key,index,items.length)
          if(next!==null){event.preventDefault();focusRow(next,action)}
        }}
    }
    function card(item,i){
      const more=item.alternatives.length?t('Other words','Другие слова')+' · '+item.alternatives.join(', '):''
      return button(h(Fragment,null,
        h('span',null,h('strong',null,item.term),' · ',votes(item)),code('RVA '+range(item)),
        more&&h('small',null,more)),
        ()=>move(layoutRegion(view,data,item),markHere(item,'region')),
        mark('region',{'data-region':item.id,className:'dpa-export-region',...command(item,i,'region',
          [t('Open region','Открыть участок'),item.term,votes(item),range(item),more].filter(Boolean).join(' · '))}))
    }
    function member(item,i){
      const title=item.name||item.symbol||(item.ordinal!=null?'#'+item.ordinal:item.rva)
      const commandAt=(kind,label)=>button(label,()=>inspect(item,kind,i),
        mark(kind==='starts'?'start':'record',{'data-seq':item.seq,'data-rva':item.rva,
          ...command(item,i,kind,[label,title,item.rva].join(' · '))}))
      return h(Fragment,null,h('div',null,
        h('div',null,code(title),' · ',code(item.rva)),
        h('small',null,[item.symbol!==title&&item.symbol,item.ordinal!=null&&'#'+item.ordinal,
          item.library,item.version,item.origin].filter(Boolean).join(' · ')),
        item.aliases>0&&h('div',null,t('Additional aliases','Другие псевдонимы'),' · ',number(item.aliases)),
        !item.supports&&h('p',{className:'dpa-warn'},t('Name lacks the term ','В имени нет слова '),code(region.term))),
        h('div',{className:'dpa-actions'},commandAt('exports',t('Export entry','Запись экспорта')),
          item.start_seq!==null&&commandAt('starts',t('Loader start','Начало в каталоге')),
          task.index===i&&h(Fragment,null,h('small',{role:'status'},
            t('Checking the selected export…','Сверяем выбранную запись…')),
            button(t('Cancel','Отменить'),cancel,mark('cancel')))))
    }

    const prevWindow=w.previous!==null,nextWindow=w.next!==null
    const end=data.start+items.length-1
    const paged=view.trail.length>0||!!data.next
    const headline=detail?region.term+' · '+votes(region):
      t('Suggested regions','Предполагаемые участки')+' · '+number(counts.regions)
    return h('section',mark('map',{className:'dpa-export-map',ref:root,'data-source':source,
      'data-partial':data.partial,'data-window':w.start,'data-region':view.region,onKeyDown:event=>{
        if(event.key==='Escape'&&!event.defaultPrevented){
          event.preventDefault()
          if(pending.current)cancel()
          else if(detail)back()
          else close()
        }
      }}),modes,
      h('div',{className:'dpa-head'},
        detail&&button(t('Back to regions','К участкам'),back,mark('regions',{className:'dpa-link'})),
        h('h3',{tabIndex:-1},headline),
        h('span',{className:'dpa-dim'},source==='engine'?t('Engine names','Имена из индекса'):
          t('Loader names','Имена из каталога'),data.partial&&t(' · partial',' · частично'))),
      h('p',{className:'dpa-warn'},t('Experimental. Nearby addresses and shared words do not establish a common source file or a call.',
        'Экспериментально. Соседство адресов и сходство имён не подтверждают общий исходный файл или вызов.')),
      h('div',{className:'dpa-head'},
        h('span',{role:'status'},detail?code('RVA '+range(region)):
          t('Exports ','Экспорт ')+number(w.start)+'–'+number(w.start+w.count-1)+' / '+number(data.indexed.exports),
          !detail&&' · '+t('Grouped ','В участках ')+number(counts.grouped)+' / '+number(counts.eligible)+' RVA'),
        !detail&&(prevWindow||nextWindow)&&h('div',{className:'dpa-actions'},
          button(t('Previous window','Предыдущее окно'),()=>move(exportWindow(w.previous)),mark('earlier',{disabled:!prevWindow})),
          button(t('Next window','Следующее окно'),()=>move(exportWindow(w.next)),mark('later',{disabled:!nextWindow})))),
      h(Basis,{data}),
      !items.length?h('p',mark('empty',{role:'status'}),t(
        'No region has enough shared terms here. You can still inspect the individual exports.',
        'В этом окне недостаточно общих слов для выделения участка. Отдельные записи доступны в списке.')):
        h(Fragment,null,paged&&h('div',{className:'dpa-head'},
          button(t('Previous','Назад'),()=>page(false),mark('previous',{disabled:!view.trail.length})),
          h('span',{role:'status'},number(data.start)+'–'+number(end)+' / '+number(data.total)),
          button(t('Next','Далее'),()=>page(true),mark('next',{disabled:!data.next}))),
          h('small',null,t('↑ ↓ rows · Tab actions · ← → pages · Escape back',
            '↑ ↓ строки · Tab действия · ← → страницы · Esc назад')),
          h('ul',{'aria-label':headline},...items.map((item,i)=>
            h('li',{key:key(item),'aria-setsize':data.total,'aria-posinset':data.start+i,
              'data-supports':item.supports},detail?member(item,i):card(item,i))))))
  }

  return function ExportLayout({path,module,source,view,change,open,reload}){
    const meta=source.metadata
    const ready=exportSource(path,module,meta)&&meta.indexed.exports>0
    if(!view)return h(Modes,{active:false,available:ready,
      choose:()=>change(exportWindow(Math.min(source.start||1,meta.indexed.exports)))})
    if(!ready)return h(Fragment,null,h(Modes,{active:true,choose:()=>change(null)}),
      h('div',mark('error',{role:'alert',className:'dpa-error'}),
        h('span',null,t('The export list is unavailable.','Список экспорта недоступен.')),
        button(t('Refresh','Обновить'),reload,mark('refresh'))))
    const refresh=()=>{
      reload()
      const from=view.window<=meta.indexed.exports?view.window:1
      change({...exportWindow(from),refresh:(view.refresh||0)+1},null,'replace')
    }
    return h(Panel,{key:[view.window,view.region,view.cursor,view.refresh,meta.snapshot,meta.indexed.exports,
      meta.indexed.starts,meta.digest,meta.profile,path].join(':'),path,module,metadata:meta,view,change,open,refresh})
  }
}
