// SPDX-License-Identifier: MIT
// Project identifiers never cross the export boundary. Side A and side B
// are ordered, including when both files have the same digest.
export const uid=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),v=>v.toString(16).padStart(2,'0')).join('')
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const hex=x=>/^0x[0-9a-f]{1,16}$/i.test(x||'')?BigInt(x):null

// Compare displayed strings only. A missing or clipped view cannot establish equality.
export function firstDifference(pane,a,b){
  const lines=d=>pane==='Source'&&d?.pseudocode?d.pseudocode.split('\n',601):
    pane==='ASM'?d?.instructions?.slice(0,601).map(ins=>ins.text):null
  const x=lines(a),y=lines(b)
  if(!x?.length||!y?.length)return null
  const count=Math.max(x.length,y.length)
  for(let i=0;i<Math.min(count,600);i++)if(x[i]!==y[i])return i
  return count>600?null:-1
}

function ref(build,row,side){
  const entry=row[side]
  const state=row.reason==='duplicate'?'ambiguous':!entry?(row.reason==='partial'?'partial':'missing'):
    row.reason==='missingHash'||entry.rva==null||!build.metadata.analysis_engine?'partial':'indexed'
  return {sha256:build.sha256,engine:build.metadata.analysis_engine||'',rva:entry?.rva??null,
    size:entry?.size??null,digest:entry?.digest??null,state}
}

export function makeCard(pair,group,row){
  if(!row.name?.trim()||row.name.length>512||row.segment?.length>128||
    !pair.every(b=>/^[0-9a-f]{64}$/.test(b.sha256)))throw Error('identifier')
  return {review:{format:'rmx-evidence-v1',id:uid(),revision:1,group,item:row.name,segment:row.segment||'',
    refs:[ref(pair[0],row,'before'),ref(pair[1],row,'after')],
    observation:'',interpretation:'',decision:'unresolved',example:null},
    files:pair.map(b=>b.id),pane:'Source',zoom:14,scroll:[0,0],feedback:[],addresses:['','']}
}

export function sameLocation(a,b){
  const x=a.review,y=b.review
  return x.item===y.item&&x.group===y.group&&x.segment===y.segment&&same(x.refs,y.refs)&&same(a.files,b.files)
}

export function bindSide(project,card,i,build,live,row){
  const refSaved=card.review.refs[i]
  if(!build||build.id!==card.files[i]||build.project_id!==project||!live)return {state:'missing'}
  if(build.status!=='ready'||live.sha256!==refSaved.sha256||build.sha256!==live.sha256||
      live.engine!==refSaved.engine||build.metadata?.analysis_engine!==live.engine)return {state:'stale'}
  if(live.state!=='ok')return {state:live.state==='unknown'?'partial':live.state}
  if(!row||row.name!==card.review.item||(row.segment||'')!==card.review.segment)return {state:'stale'}
  const current=ref(build,row,i?'after':'before')
  if(!same(current,refSaved))return {state:'stale'}
  if(current.state!=='indexed'||card.review.group!=='functions')return {state:current.state}
  const base=hex(build.metadata.imagebase),offset=hex(current.rva)
  if(base===null||offset===null)return {state:'partial'}
  const matches=build.functions.filter(fn=>hex(fn.address)===base+offset)
  if(matches.length!==1||(matches[0].original_name??matches[0].name)!==card.review.item)return {state:'ambiguous'}
  return {state:'indexed',address:matches[0].address}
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
    const modified=c=>!same(c.review,prior?.review)||!same(c.files,prior?.files)
    const fork=modified(mine)&&modified(other)&&(!same(mine.review,other.review)||!same(mine.files,other.files))
    const merged=modified(mine)&&!fork?mine:other
    let result={...merged,feedback:[]}
    for(const f of fork?other.feedback:[...other.feedback,...mine.feedback]){
      if(f.revision<=result.review.revision)result=addFeedback(result,f).card
    }
    cards[index]=result
    if(fork){
      const newId=uid()
      remap.set(id,newId)
      cards.push({...mine,review:{...mine.review,id:newId,decision:'unresolved'},
        feedback:mine.feedback.map(f=>({...f,reviewId:newId}))})
    }
  }
  const map=id=>remap.get(id)||id
  const merged={...local,revision:remote.revision,cards,tabs:local.tabs.map(map),pins:local.pins.map(map),active:map(local.active)}
  if(cards.length>128||new TextEncoder().encode(JSON.stringify(merged)).length>4*1024*1024)throw Error('limit')
  return merged
}

// The preview and the saved file use the exact same immutable string. No
// spreads from a local document into the wire format, even for nested data.
export function packageReview(card,sides,include=false){
  const r=card.review
  const refs=r.refs.map(({sha256,engine,rva,size,digest},i)=>{
    const side=sides[i],state=side?.state||'missing'
    const ref={sha256,engine,rva,size,digest,state}
    if(include&&state==='indexed'&&side.detail?.pseudocode){
      ref.excerpt=side.detail.pseudocode.slice(0,1500).replace(/[\uD800-\uDBFF]$/,'')
    }
    return ref
  })
  const ex=r.example
  return {format:'rmx-evidence-v1',id:r.id,revision:r.revision,group:r.group,item:r.item,segment:r.segment,
    refs,observation:r.observation,interpretation:r.interpretation,decision:r.decision,
    example:ex?{origin:ex.origin,input:ex.input,a:ex.a,b:ex.b}:null}
}

export function offlineReport(r,ru=false){
  const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  const pre=s=>'<pre>'+escape(s)+'</pre>'
  const h=(en,rus)=>'<h2>'+(ru?rus:en)+'</h2>'
  return '<!doctype html><html lang="'+(ru?'ru':'en')+'"><meta charset="utf-8">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">'+
    '<title>'+escape(r.item)+'</title><style>body{font:17px/1.5 system-ui;max-width:58rem;margin:5% auto;padding:1rem}pre{white-space:pre-wrap;overflow-wrap:anywhere}h2{font-size:1.1em}</style>'+
    '<h1>'+escape(r.item)+'</h1>'+pre(r.group+' · '+r.segment+' · '+r.id+' / '+r.revision)+
    h('Indexed references reported by Studio','Ссылки по данным Studio')+
    r.refs.map((ref,i)=>pre('AB'[i]+' · '+ref.state+' · '+ref.engine+'\nSHA-256 '+ref.sha256+
      '\nRVA '+(ref.rva??'—')+' · B '+(ref.size??'—')+(ref.digest?'\nSHA-256 (section) '+ref.digest:'')+
      (ref.excerpt?'\n'+ref.excerpt:''))).join('')+
    h('Author’s observations','Наблюдения автора')+pre(r.observation)+
    h('Author’s interpretation and decision','Объяснение и решение автора')+pre(r.interpretation+'\n'+r.decision)+
    (r.example?h('Example and origin','Пример и источник')+pre(r.example.origin+'\nx = '+r.example.input+'\nA = '+r.example.a+'\nB = '+r.example.b):'')+
    '<p>'+(ru?'Исходные файлы не приложены. Независимая проверка требует обеих сборок. Разные байты не доказывают разницу в поведении.':
      'Original files are absent. Independent verification needs both builds. Different bytes alone do not establish a behavior change.')+'</p></html>'
}
