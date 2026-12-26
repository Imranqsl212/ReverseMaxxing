// SPDX-License-Identifier: MIT
import {functionCandidates,clippedIndex} from './release-diff.js'

// Project identifiers never cross the export boundary. Side A and side B
// are ordered, including when both files have the same digest.
export const uid=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('')
// JSON property order can change after a notebook has been persisted. Order
// matters for pairs and lists, but must never invalidate a named field.
function same(a,b){
  if(a===b)return true
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b))return false
  const keys=Object.keys(a)
  return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&same(a[k],b[k]))
}
const hex=x=>typeof x==='string'&&/^0x[0-9a-f]{1,16}$/i.test(x)?BigInt(x):null
export const addressKey=value=>{
  const n=hex(value)
  return n===null?null:'0x'+n.toString(16)
}

// Compare displayed strings only. A missing or clipped view cannot establish equality.
export function firstDifference(pane,a,b){
  const source=pane==='Source'
  const lines=d=>source&&!d?.missing&&d?.pseudocode?d.pseudocode.split(/\r?\n/,601):
    pane==='ASM'?d?.instructions?.slice(0,601).map(ins=>ins?.text):null
  const x=lines(a),y=lines(b)
  if(!x?.length||!y?.length)return null
  const partial=d=>source?d.clipped:d.listing_clipped
  const count=Math.max(x.length,y.length)
  for(let i=0;i<Math.min(count,600);i++){
    // The engine can cut through the last source line. Listing entries are
    // whole, but an absent trailing instruction may simply be outside the cut.
    if((partial(a)&&i>=x.length-Number(source))||(partial(b)&&i>=y.length-Number(source)))return null
    if((i<x.length&&typeof x[i]!=='string')||(i<y.length&&typeof y[i]!=='string'))return null
    if(x[i]!==y[i])return i
  }
  return count>600||partial(a)||partial(b)?null:-1
}

// Marks indicate textual differences only. Keep the original UTF-16 offsets,
// including indentation, so copying a marked line returns the engine text.
function pieces(text){
  const tokens=[]
  const word=/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[\p{L}\p{M}\p{N}_$]+|[!<>=+*/%&|^~-]+|[^\s]/gu
  for(const match of text.matchAll(word)){
    if(tokens.length>=128)return null
    tokens.push({text:match[0],start:match.index,end:match.index+match[0].length})
  }
  return tokens
}

export function changedRanges(a,b){
  if(typeof a!=='string'||typeof b!=='string'||a.length>4096||b.length>4096||a===b)return null
  const x=pieces(a),y=pieces(b)
  if(!x?.length||!y?.length)return null
  // Bounded longest common subsequence of two selected lines only.
  const width=y.length+1,score=new Uint8Array((x.length+1)*width)
  for(let i=x.length-1;i>=0;i--){
    for(let j=y.length-1;j>=0;j--){
      const at=i*width+j
      score[at]=x[i].text===y[j].text?score[at+width+1]+1:Math.max(score[at+width],score[at+1])
    }
  }
  let i=0,j=0
  while(i<x.length&&j<y.length){
    const at=i*width+j
    if(x[i].text===y[j].text){
      x[i++].same=true
      y[j++].same=true
    }else if(score[at+width]>=score[at+1])i++
    else j++
  }
  const ranges=[x,y].map(tokens=>{
    const result=[]
    let active=null
    for(const t of tokens){
      if(t.same){active=null;continue}
      if(active)active.end=t.end
      else result.push(active={start:t.start,end:t.end})
    }
    return result
  })
  return ranges.some(items=>items.length)?ranges:null
}

export function pairedLines(pane,sides,anchors,first){
  if(!['Source','ASM'].includes(pane)||sides?.length!==2||!sides.every(s=>s?.state==='indexed'&&s.detail))return null
  const cited=anchors?.length===2&&anchors.every((a,i)=>a?.pane===pane&&sides[i].target)
  if(!cited&&(!Number.isSafeInteger(first)||first<0))return null
  const lines=cited?anchors.map(a=>a.line):[first+1,first+1]
  const targets=sides.map((s,i)=>cited?s.target:targetAt(pane,s.detail,lines[i]))
  if(!targets.every(Boolean))return null
  const ranges=changedRanges(targets[0].text,targets[1].text)
  return {cited,lines,marks:ranges?.map((ranges,i)=>({ranges,line:lines[i]}))}
}

// Each line can move only as far as its scroll container allows. A short
// function may have no scroll range at all. Align the other pane to it.
export function alignedScroll(rows){
  const clamp=(x,min,max)=>Math.max(min,Math.min(max,x))
  const limits=rows.map(({top,height,total,viewport,inset=0})=>{
    const travel=Math.max(0,total-viewport)
    const min=inset+Math.max(0,top-travel)
    const max=Math.max(min,inset+Math.min(top,Math.max(0,viewport-height)))
    return {offset:top+inset,min,max,travel,preferred:viewport*.4+inset}
  })
  const min=Math.max(...limits.map(x=>x.min)),max=Math.min(...limits.map(x=>x.max))
  const preferred=Math.min(...limits.map(x=>x.preferred))
  return limits.map(row=>{
    const target=min<=max?clamp(preferred,min,max):clamp(row.preferred,row.min,row.max)
    return Math.round(clamp(row.offset-target,0,row.travel))
  })
}

function ref(build,row,side,group,choice){
  let entry=row[side]
  if(choice&&entry?.count>1&&group==='functions'){
    const candidate=functionCandidates(build,row.name).find(c=>c.rva===choice&&c.selectable)
    if(candidate)entry=candidate
  }
  // Row reasons describe a pair. Losing one side must not discard a valid
  // location on the other, or label an absent entry as a duplicate.
  const metadata=build.metadata||{}
  const clipped=clippedIndex(build,group)
  const state=entry?.count>1?'ambiguous':!entry?(row.reason==='partial'||clipped?'partial':'missing'):
    (group==='sections'&&!entry.digest)||entry.rva==null||!metadata.analysis_engine?'partial':'indexed'
  return {sha256:build.sha256,engine:metadata.analysis_engine||'',rva:entry?.rva??null,
    size:entry?.size??null,digest:entry?.digest??null,state}
}

export function makeCard(pair,group,row,choices=[null,null]){
  if(!row.name?.trim()||row.name.length>512||row.segment?.length>128||
    pair.length!==2||pair[0].id===pair[1].id||pair[0].project_id!==pair[1].project_id||
    !pair.every(b=>/^[0-9a-f]{64}$/.test(b.sha256)))throw Error('identifier')
  const refs=pair.map((build,i)=>ref(build,row,i?'after':'before',group,choices[i]))
  const manual=choices.map(Boolean)
  if(choices.length!==2||choices.some((choice,i)=>choice&&(
    group!=='functions'||!row[i?'after':'before']?.count||refs[i].state!=='indexed'||refs[i].rva!==choice
  )))throw Error('candidate')
  return {review:{format:'rmx-evidence-v1',id:uid(),revision:1,group,item:row.name,segment:row.segment||'',
    refs,observation:'',interpretation:'',decision:'unresolved',example:null},
    ...(manual.some(Boolean)?{manual}:{}),
    files:pair.map(b=>b.id),pane:'Source',zoom:14,scroll:[0,0],feedback:[],addresses:['','']}
}

export function sameLocation(a,b){
  const x=a.review,y=b.review
  return x.item===y.item&&x.group===y.group&&x.segment===y.segment&&same(x.refs,y.refs)&&
    same(a.files,b.files)&&same(a.manual,b.manual)
}

// Finish the resident side first to avoid switching the worker twice. When
// rechecking two already resolved locations for a preview, start both fresh
// requests together. The previous result is only a scheduling hint.
export async function readPair(locations,load,signal,previous){
  const first=locations.findIndex(item=>item.loaded===true&&item.side?.address)
  const read=i=>{
    const {side}=locations[i]
    if(!side?.address||signal?.aborted)return side
    return load(i,side)
  }
  const repeat=previous?.length===2&&locations.every(({side},i)=>{
    const prior=previous[i],address=addressKey(side?.address)
    return address&&side.state==='indexed'&&prior?.state==='indexed'&&
      addressKey(prior.address)===address&&addressKey(prior.detail?.address)===address
  })
  if(first<0||repeat)return Promise.all([read(0),read(1)])
  const result=[]
  result[first]=await read(first)
  result[1-first]=await read(1-first)
  return result
}

export function bindSide(project,card,i,build,live,row){
  const refSaved=card.review.refs[i]
  if(!build||build.id!==card.files[i]||build.project_id!==project||!live)return {state:'missing'}
  if(build.status!=='ready'||build.analysis_outdated||live.sha256!==refSaved.sha256||build.sha256!==live.sha256||
      live.engine!==refSaved.engine||build.metadata?.analysis_engine!==live.engine)return {state:'stale'}
  if(live.state!=='ok')return {state:['missing','stale'].includes(live.state)?live.state:'partial'}
  if(!row||row.name!==card.review.item||(row.segment||'')!==card.review.segment)return {state:'stale'}
  const current=ref(build,row,i?'after':'before',card.review.group,card.manual?.[i]?refSaved.rva:null)
  if(current.state==='ambiguous')return {state:'ambiguous'}
  if(!same(current,refSaved))return {state:'stale'}
  if(current.state!=='indexed'||card.review.group!=='functions')return {state:current.state}
  const base=hex(build.metadata.imagebase),offset=hex(current.rva)
  if(base===null||offset===null)return {state:'partial'}
  if(!Array.isArray(build.functions))return {state:'partial'}
  const matches=build.functions.filter(fn=>hex(fn.address)===base+offset)
  if(!matches.length)return {state:'stale'}
  if(matches.length!==1)return {state:'ambiguous'}
  if((matches[0].original_name??matches[0].name)!==card.review.item||
    (current.size!==null&&matches[0].size!==current.size))return {state:'stale'}
  return {state:'indexed',address:matches[0].address}
}

// A file digest and function RVA identify a function but cannot establish
// that an exact line still says the same thing after another analysis. Bind
// each citation to its whole displayed view, keeping the digest local.
async function viewStamp(pane,detail){
  const source=pane==='Source'
  const body=source?detail.pseudocode?.replaceAll('\r\n','\n'):
    detail.instructions?.map(row=>[addressKey(row?.address),row?.text])
  if(!body?.length||(source&&detail.missing)||!globalThis.crypto?.subtle)return null
  const record=[pane,addressKey(detail.address),!!(source?detail.clipped:detail.listing_clipped),body]
  const bytes=new TextEncoder().encode(JSON.stringify(record))
  const digest=await crypto.subtle.digest('SHA-256',bytes)
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')
}

export async function withDetail(card,i,side,detail){
  const ref=card.review.refs[i],address=addressKey(side.address)
  if(side.state!=='indexed'||!address)return side
  if(!detail||addressKey(detail.address)!==address||
    (detail.name!=null&&(detail.original_name??detail.name)!==card.review.item)||
    (ref.size!=null&&detail.size!=null&&detail.size!==ref.size)||
    (detail.imagebase!=null&&(hex(detail.imagebase)===null||hex(address)-hex(detail.imagebase)!==hex(ref.rva)))){
    return {state:'stale'}
  }
  const [Source,ASM]=await Promise.all(['Source','ASM'].map(pane=>viewStamp(pane,detail)))
  return {...side,detail,stamps:{Source,ASM}}
}

export function targetAt(pane,detail,line){
  if(!Number.isSafeInteger(line)||line<1||!detail)return null
  if(pane==='Source'){
    if(detail.missing||typeof detail.pseudocode!=='string')return null
    const lines=detail.pseudocode.split(/\r?\n/)
    const text=lines[line-1]
    return text?.trim()&&!(detail.clipped&&line===lines.length)?{tab:pane,line,text}:null
  }
  if(pane==='ASM'){
    const row=detail.instructions?.[line-1],instruction=addressKey(row?.address)
    if(instruction&&typeof row.text==='string'&&row.text.trim()&&
      !detail.instructions.some((r,i)=>i!==line-1&&addressKey(r?.address)===instruction))
      return {tab:pane,instruction,text:row.text}
  }
  return null
}

export function anchorAt(side,pane,line){
  const view=side?.stamps?.[pane]
  const target=view&&side.state==='indexed'&&targetAt(pane,side.detail,line)
  return target?{pane,line,instruction:target.instruction??null,view}:null
}

export function checkAnchor(side,anchor){
  if(!anchor||side?.state!=='indexed')return side
  if(!same(anchor,anchorAt(side,anchor.pane,anchor.line)))return {state:'stale',reason:'view'}
  return {...side,target:targetAt(anchor.pane,side.detail,anchor.line)}
}

// Changing a cited line changes the review a colleague replies to. Never
// promote an earlier opinion to a decision on a different piece of evidence.
export function setAnchors(card,anchors){
  if(same(card.anchors??[null,null],anchors))return card
  const next={...card,review:{...card.review,revision:card.review.revision+1,decision:'unresolved'}}
  if(anchors.some(Boolean))next.anchors=anchors
  else delete next.anchors
  return next
}

export function openCard(book,card,second=false){
  const id=card.review.id
  const tabs=book.tabs.includes(id)?book.tabs:second&&book.active?[book.active,id]:
    book.tabs.length?book.tabs.map(t=>t===(book.active||book.tabs[0])?id:t):[id]
  const cards=book.cards.some(c=>c.review.id===id)?book.cards:[...book.cards,card]
  return {...book,active:id,tabs,cards}
}

export function addFeedback(card,note){
  const r=card.review
  if(note.reviewId!==r.id||note.revision>r.revision||!same(note.hashes,r.refs.map(x=>x.sha256)))throw Error('scope')
  const duplicates=card.feedback.filter(f=>f.id===note.id)
  if(duplicates.some(f=>f.text===note.text&&f.decision===note.decision&&f.revision===note.revision))
    return {card,status:'duplicate'}
  if(card.feedback.length>=128)throw Error('limit')
  const conflict=duplicates.length||note.revision!==r.revision||note.decision!==r.decision
  return {card:{...card,feedback:[...card.feedback,note]},status:conflict?'conflict':'added'}
}

// Merge on explicit user action after an optimistic write conflict. A second
// author never overwrites the first author's prose or historical responses.
export function mergeBooks(remote,local,base){
  const cards=[...remote.cards],remap=new Map()
  for(const mine of local.cards){
    const id=mine.review.id
    const index=cards.findIndex(c=>c.review.id===id)
    if(index<0){cards.push(mine);continue}
    const other=cards[index],prior=base.cards.find(c=>c.review.id===id)
    const differs=(a,b)=>!same(a.review,b?.review)||!same(a.files,b?.files)||!same(a.anchors,b?.anchors)||!same(a.manual,b?.manual)
    const modified=c=>differs(c,prior)
    const fork=modified(mine)&&modified(other)&&differs(mine,other)
    const merged=modified(mine)&&!fork?mine:other
    let result={...merged,feedback:[]}
    if(!fork&&same(mine.files,other.files)){
      // A view-only edit must not be dropped when the other window saved
      // an explanation. Never transplant positions to a relinked record.
      const keys=['pane','zoom','scroll','addresses','lines']
      const view=keys.some(k=>!same(mine[k],prior?.[k]))?mine:other
      for(const key of keys){
        if(Object.hasOwn(view,key))result[key]=view[key]
        else delete result[key]
      }
    }
    const committed=prior?.review.revision??0
    // An imported response to an earlier shared revision belongs to its
    // original ID, even when only the other window had imported the file.
    const shared=f=>!fork||f.revision<=committed
    for(const f of [...other.feedback,...mine.feedback.filter(shared)])result=addFeedback(result,f).card
    cards[index]=result
    if(fork){
      const newId=uid()
      remap.set(id,newId)
      cards.push({...mine,review:{...mine.review,id:newId,decision:'unresolved'},
        feedback:mine.feedback.filter(f=>!shared(f)).map(f=>({...f,reviewId:newId}))})
    }
  }
  const map=id=>remap.get(id)||id
  const tabs=local.tabs.map(map)
  if(remap.has(local.active)&&tabs.length<2)tabs.push(local.active)
  const pins=local.pins.filter(id=>!base.pins.includes(id)||remote.pins.includes(id)||remap.has(id)).map(map)
  for(const id of remote.pins){
    if(pins.length<2&&!pins.includes(id)&&!base.pins.includes(id))pins.push(id)
  }
  const merged={...local,revision:remote.revision,cards,tabs,pins,active:map(local.active)}
  if(cards.length>128||new TextEncoder().encode(JSON.stringify(merged)).length>4*1024*1024)throw Error('limit')
  return merged
}

// Keep the cited line and a contiguous, numbered window in the existing v1
// text field. Stop at a long line instead of skipping it or cutting a literal.
export function sourceContext(side,anchor){
  if(anchor?.pane!=='Source')return null
  const checked=checkAnchor(side,anchor)
  if(checked?.state!=='indexed'||!checked.target)return null
  const {line}=checked.target
  const rows=checked.detail.pseudocode.split(/\r?\n/)
  const limit=Math.min(rows.length-Number(!!checked.detail.clipped),999999)
  if(line>limit)return null
  let first=line,last=line
  const render=(start,end)=>'Source · L'+line+' · L'+start+'–L'+end+'\n'+
    rows.slice(start-1,end).map((text,i)=>'L'+(start+i)+' '+text).join('\n')
  const fits=(start,end)=>{
    const text=render(start,end)
    return text.length<=1500&&!/[\u0000-\u0008\u000b-\u001f\u007f\ud800-\udfff]/u.test(text)
  }
  for(let distance=1;distance<=4;distance++){
    if(first>1&&first===line-distance+1&&fits(first-1,last))first--
    if(last<limit&&last===line+distance-1&&fits(first,last+1))last++
  }
  while(first<line&&!rows[first-1].trim())first++
  while(last>line&&!rows[last-1].trim())last--
  return first===last?null:{first,last,excerpt:render(first,last)}
}

// The preview and the saved file use the exact same immutable string. No
// spreads from a local document into the wire format, even for nested data.
export function packageReview(card,sides,include=false,context=[]){
  const r=card.review
  const refs=r.refs.map(({sha256,engine,rva,size,digest},i)=>{
    const side=checkAnchor(sides[i],card.anchors?.[i]),state=side?.state||'missing'
    const ref={sha256,engine,rva,size,digest,state}
    const allowed=include===true||(Array.isArray(include)&&include[i]===true)
    if(allowed&&state==='indexed'&&r.group==='functions'){
      const t=card.anchors?.[i]&&side.target
      if(t){
        const label=t.tab==='Source'?'Source · L'+t.line:'ASM · '+t.instruction
        const line=label+'\n'+t.text
        // A cut-off literal can change meaning. Share a locator alone when
        // the complete cited line cannot fit in the v1 excerpt.
        const window=Array.isArray(context)&&context[i]===true&&sourceContext(side,card.anchors[i])
        ref.excerpt=window?.excerpt??(line.length<=1500?line:label+' · …')
      }else if(!side.detail?.missing&&side.detail?.pseudocode){
        const text=side.detail.pseudocode.replaceAll('\r\n','\n')
        if(text.length<=1500&&!side.detail.clipped)ref.excerpt=text
        else{
          // Never end an excerpt halfway through a number or identifier.
          const end=text.lastIndexOf('\n',1498)
          if(end>0)ref.excerpt=text.slice(0,end)+'\n…'
        }
      }
    }
    return ref
  })
  const ex=r.example
  return {format:'rmx-evidence-v1',id:r.id,revision:r.revision,group:r.group,item:r.item,segment:r.segment,
    refs,observation:r.observation,interpretation:r.interpretation,decision:r.decision,
    example:ex?{origin:ex.origin,input:ex.input,a:ex.a,b:ex.b}:null}
}

export function offlineReport(r,ru=false){
  const tr=(en,rus)=>ru?rus:en
  const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  const names={
    functions:['Function','Функция'],sections:['Section','Секция'],imports:['Import','Импорт'],exports:['Export','Экспорт'],
    indexed:['Indexed','Есть в индексе'],partial:['Partial','Частичные данные'],missing:['Unavailable','Нет данных'],
    stale:['Out of date','Данные изменились'],ambiguous:['Ambiguous','Несколько совпадений'],
    confirmed:['Confirmed','Подтверждено'],disputed:['Disputed','Оспорено'],unresolved:['Unresolved','Открытый вопрос'],
    user:['Entered by author','Указано автором'],fixture:['Recorded fixture','Записанный пример'],
    prediction:['Unverified prediction','Непроверенный прогноз']
  }
  const label=key=>Object.hasOwn(names,key)?tr(...names[key]):'—'
  const body=value=>'<p dir="auto">'+escape(value||'—')+'</p>'
  const heading=(en,rus)=>'<h2>'+tr(en,rus)+'</h2>'
  const fields=rows=>'<dl>'+rows.map(([name,value])=>'<dt>'+name+'</dt><dd dir="auto">'+
    escape(value==null||value===''?'—':value)+'</dd>').join('')+'</dl>'
  const references=r.refs.map((ref,i)=>{
    const letter='AB'[i]
    const facts=[[tr('Engine','Движок'),ref.engine],['RVA',ref.rva],
      [tr('Item size, bytes','Размер записи в байтах'),ref.size],['SHA-256',ref.sha256]]
    if(ref.digest)facts.push([tr('Section SHA-256','SHA-256 секции'),ref.digest])
    return '<article id="evidence-'+letter+'"><h3>'+letter+' · '+label(ref.state)+'</h3>'+
      (ref.excerpt?'<pre><code>'+escape(ref.excerpt)+'</code></pre>':
        '<small>'+tr('No shared excerpt','Фрагмент не передан')+'</small>')+fields(facts)+'</article>'
  }).join('')
  return '<!doctype html><html lang="'+(ru?'ru':'en')+'"><head><meta charset="utf-8">'+
    '<meta name="viewport" content="width=device-width, initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">'+
    '<title>'+escape(r.item)+'</title><style>'+
    'body{font:16px/1.55 system-ui;margin:2rem auto;padding:0 clamp(14px,4vw,44px);max-width:68rem;overflow-wrap:anywhere;color:#19261a}'+
    'h1,h2,h3,p{margin:0}h1{line-height:1.2;margin:.4em 0}h2{font-size:1.1rem;margin:1.3rem 0 .4rem}'+
    'article,pre{padding:1rem;background:#f4f7f3;border-radius:.5rem}article{border:1px solid #b7c6b4;min-width:0}'+
    'article:target{outline:2px solid currentColor}dd,pre,p{white-space:pre-wrap}dd{margin:0 0 .5rem;font:14px/1.5 monospace}'+
    'pre{margin:.8rem 0 0;background:white;font-size:14px;border-left:3px solid #5d8a42}code{font-variant-ligatures:none}'+
    'small,dt,footer{color:#53614f;font-size:.9rem}.pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(24rem,100%),1fr));gap:12px}'+
    'a{color:inherit;margin-left:1rem}footer{margin:1.5rem 0;border-top:1px solid;padding-top:1rem}'+
    '@media screen and (prefers-color-scheme:dark){body,pre{background:#111510;color:#f4f7ee}article{background:#1c211b;border-color:#41493e}small,dt,footer{color:#bbc7b5}}'+
    '@media print{article{break-inside:avoid}a{display:none}}'+
    '</style></head><body><main><small>Studio · '+label(r.group)+' · '+tr('Revision ','Редакция ')+r.revision+
    ' · '+escape(r.id)+'</small><h1 dir="auto">'+escape([r.segment,r.item].filter(Boolean).join(' / '))+'</h1>'+
    heading('Author’s observations','Наблюдения автора')+body(r.observation)+
    heading('Author’s interpretation','Объяснение автора')+body(r.interpretation)+
    '<h2>'+tr('Author’s decision','Решение автора')+' · '+label(r.decision)+'</h2>'+
    '<nav>'+tr('References','Ссылки')+'<a href="#evidence-A">A</a><a href="#evidence-B">B</a></nav>'+
    heading('References reported by the author','Ссылки по данным автора')+
    '<div class="pair">'+references+'</div>'+
    (r.example?'<h2>'+tr('Example','Пример')+' · '+label(r.example.origin)+'</h2>'+
      fields([[tr('Input','Ввод'),r.example.input],['A',r.example.a],['B',r.example.b]]):'')+
    '</main><footer>'+tr('Original files are absent. Independent verification needs both builds. Different bytes alone do not establish a behavior change.',
      'Исходные файлы не приложены. Независимая проверка требует обеих сборок. Разные байты не доказывают разницу в поведении.')+
    '</footer></body></html>'
}
