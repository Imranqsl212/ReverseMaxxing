// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {exportSource,exportWindow,layoutURL,layoutPage,layoutRegion,layoutTurn,resolveExport,
  exportLocation,createExportLayout} from '../port/independent/web/deep-export-layout.js'
import {move,timeline} from '../port/independent/web/deep-model.js'
import {russianDiagnostic} from '../port/independent/web/deep.js'

const project='a'.repeat(32),path='/deep/'+project,module={id:'b'.repeat(64),sha256:'c'.repeat(64)}
const indexed={starts:30,exports:2056,imports:6,dependencies:4},imagebase='0x1000000000000000'
const metadata={module:module.id,digest:module.sha256,profile:'catalog',snapshot:'d'.repeat(64),
  format:'ELF',indexed,counts:{...indexed},partial:false,imagebase}
const counts={unique:5,aliases:2,unavailable:1,eligible:4,grouped:3,regions:1}
const group={id:'e'.repeat(64),term:'paint',alternatives:['pixel'],first:'0x1100',last:'0x1120',count:3,support:2}
function member(seq,rva,symbol,start_seq,aliases=0){
  return {seq,rva,symbol,name:symbol,start_seq,aliases,version:'PAINT_2',library:'draw',origin:'symbols',
    ordinal:17,address_kind:'export',address:'0x'+(BigInt(imagebase)+BigInt(rva)).toString(16),supports:true}
}
const entries=[member(2055,'0x1100','StartPaintPixel',22,1),
  {...member(2049,'0x1110','PaintExport',null),name:'FUN_paint',supports:false},
  member(2051,'0x1120','EndPaintPixel',24)]
const result={project,module:module.id,digest:module.sha256,catalog_profile:metadata.profile,
  catalog_snapshot:metadata.snapshot,indexed,profile:'export-layout/1',source:'engine',partial:true,
  window:{start:2049,count:8,previous:1,next:null},counts,snapshot:'f'.repeat(64),
  start:1,total:1,items:[group],region:null,next:null}
const details={...result,region:group,total:3,items:entries}
const listing=exportWindow(2055),view=layoutRegion(listing,result,group)
const check=(v=listing,data=result,meta=metadata)=>layoutPage(path,module,meta,v,data)
const invalid=run=>assert.throws(run,{deepProblem:'identity'})
const kindError={deepProblem:'identity'}

function location(item,kind){
  const {rva,address,address_kind,symbol,version,ordinal,origin,library}=item
  const asStart=kind==='starts'
  return {metadata:structuredClone(metadata),total:indexed[kind],start:asStart?item.start_seq:item.seq,
    items:[asStart?{rva,address,name:symbol,status:'candidate'}:
      {rva,address,address_kind,symbol,version,ordinal,origin,library}]}
}
const resolve=(api,kind='exports',signal=new AbortController().signal,item=entries[0])=>
  resolveExport(api,path,module,metadata,view,details,item,kind,signal)

test('The export window is independent of its catalog page and export ordinals',()=>{
  assert.ok(exportSource(path,module,metadata))
  for(const n of [0,-2,1.5,'17',2**53])invalid(()=>exportWindow(n))
  assert.deepEqual([1,12,2048,2049,4050,4096,4097].map(n=>exportWindow(n).window),[1,1,1,2049,2049,2049,4097])
  const url=path+'/export-layout?module='+module.id+'&start=2049&limit=12'
  assert.equal(layoutURL(path,module,listing),url)
  assert.equal(layoutURL(path,module,view),url+'&region='+group.id)
  assert.equal(check(),result)
  assert.equal(check(view,details),details)
  assert.equal(view.parent.focus.key,group.id)
  assert.equal(view.parent.snapshot,result.snapshot)
  assert.equal(check(view.parent,result),result)
  for(const option of [{window:2},{cursor:'..'},{first:2},{region:'region'},{snapshot:'new'}]){
    invalid(()=>layoutURL(path,module,{...view,...option}))
  }
  assert.equal(layoutTurn(listing,result,true),null)
  assert.equal(layoutTurn(listing,result,false),null)
})

test('Cursor pagination accepts a short payload and restores a single row without carrying observations',()=>{
  const short={...details,items:entries.slice(0,1),next:'more'}
  const next={...details,items:entries.slice(1),start:2}
  const focus={key:entries[0].seq,rva:entries[0].rva,action:'starts'}
  const nextView=layoutTurn(view,check(view,short),true,focus)
  assert.equal(check(nextView,next),next)
  assert.ok(layoutURL(path,module,nextView).includes('cursor=more'))
  assert.deepEqual(layoutTurn(nextView,next,false),{...view,focus})
  assert.ok(!JSON.stringify(nextView).includes(entries[0].symbol))
  invalid(()=>check(nextView,{...next,start:3}))
  invalid(()=>check(nextView,{...next,next:'more'}))
  invalid(()=>check(nextView,{...next,snapshot:'2'.repeat(64)}))
  invalid(()=>check(view,{...short,next:null}))
  invalid(()=>check(view,{...short,items:[]}))
})

test('Catalog-only and ungrouped views do not imply engine functions or calls',()=>{
  const fromLoader={...details,source:'catalog',items:entries.map((row,i)=>i===1?
    {...row,start_seq:23,name:'Helper',symbol:'Helper'}:row)}
  assert.equal(check(view,fromLoader),fromLoader)
  invalid(()=>check(view,{...fromLoader,partial:false}))
  invalid(()=>check(view,{...details,source:'catalog'}))
  const empty={...result,counts:{...counts,regions:0,grouped:0},items:[],total:0}
  assert.equal(check(listing,empty),empty)
  invalid(()=>check(listing,{...empty,counts:{...counts,regions:0}}))
  invalid(()=>check(listing,{...empty,window:{...empty.window,previous:null}}))
})

test('A different image, snapshot, malformed count, address or ambiguous term cannot produce navigation',()=>{
  const other='9'.repeat(64)
  for(const patch of [{project:'4'.repeat(32)},{module:other},{digest:other},{profile:'export-layout/2'},
    {snapshot:'short'},{catalog_profile:'wrong'},{catalog_snapshot:other},{indexed:{...indexed,exports:2055}},
    {window:{...details.window,start:1}},{source:'both'},{partial:false},{items:[{...group,count:2}]}]){
    invalid(()=>check(listing,{...result,...patch}))
  }
  for(const patch of [{digest:other},{module:other},{profile:'new'},{snapshot:other}]){
    invalid(()=>check(listing,result,{...metadata,...patch}))
  }
  for(const patch of [{unique:4},{aliases:3},{eligible:6},{grouped:5},{regions:2},{unavailable:-1}]){
    invalid(()=>check(listing,{...result,counts:{...counts,...patch}}))
  }
  for(const patch of [{first:'-0x1'},{last:group.first},{support:1},{term:'Paint'},{alternatives:['paint']},
    {alternatives:['aa','bb','cc','dd']},{count:129},{support:4}]){
    invalid(()=>check(listing,{...result,items:[{...group,...patch}]}))
  }
  for(const patch of [{rva:'0x1110'},{address:'0x1000000000001101'},{seq:2048},{seq:2049},{start_seq:31},
    {name:'Painter'},{start_seq:0},{aliases:3},{supports:false},{address_kind:'import-slot'}]){
    invalid(()=>check(view,{...details,items:[{...entries[0],...patch},...entries.slice(1)]}))
  }
  invalid(()=>check(view,{...details,region:{...group,term:'pixel'}}))
  invalid(()=>check(view,{...details,items:[...entries].reverse()}))
})

test('Recheck the member and catalog separately. Back preserves the exact region, declaration and command',async()=>{
  for(const kind of ['exports','starts']){
    const direct=location(entries[0],kind)
    const urls=[]
    const receipt=await resolve(async url=>{urls.push(url);return urls.length===1?details:direct},kind)
    assert.equal(urls[0],layoutURL(path,module,view))
    const query=new URL(urls[1],'http://localhost').searchParams
    assert.equal(query.get('kind'),kind)
    assert.equal(query.get(kind==='starts'?'rva':'start'),kind==='starts'?'0x1100':'2055')
    const {change,saved}=receipt
    assert.ok(exportLocation(path,module,kind,change.catalogPage.exportPoint,direct))
    assert.equal(change.catalogPreview,kind==='starts'?'0x1100':null)
    assert.equal(change.catalogPage.focus?.action,kind==='exports'?'check':undefined)
    const selected={module:module.id,rva:'0x20'}
    const previous=timeline({selected,catalogKind:'exports',catalogPage:{cursor:'previous',layout:saved}})
    const next=move(previous,{change})
    const back=move(next,{mode:'back'}).current
    assert.equal(back.catalogPage.cursor,'previous')
    assert.deepEqual(back.catalogPage.layout.focus,{key:2055,rva:'0x1100',action:kind})
    assert.equal(back.catalogPage.layout.region,group.id)
    assert.deepEqual(next.current.selected,selected)
    assert.ok(!JSON.stringify(saved).includes('StartPaintPixel'))
    assert.ok(!JSON.stringify(saved).includes('PAINT_2'))
  }
})

test('Unconfirmed declarations, stale members and interrupted reads never leave the map',async()=>{
  await assert.rejects(resolve(async()=>assert.fail(), 'starts',undefined,entries[1]),kindError)
  for(const kind of ['exports','starts']){
    for(const stage of [1,2]){
      const cancel=new AbortController()
      let n=0
      await assert.rejects(resolve(async()=>{
        if(++n===stage)cancel.abort()
        return n===1?details:location(entries[0],kind)
      },kind,cancel.signal),{name:'AbortError'})
      assert.equal(n,stage)
    }
    for(const change of [row=>{row.metadata.digest='1'.repeat(64)},row=>{row.start++},
      row=>{row.items[0].rva='0x1110'},row=>{row.items[0].address='0x1000000000001101'},
      row=>{row.items[0][kind==='starts'?'status':'symbol']='alias'}]){
      const direct=location(entries[0],kind)
      change(direct)
      await assert.rejects(resolve(async url=>url.includes('export-layout')?details:direct,kind),kindError)
    }
  }
  for(const change of [r=>{r.snapshot='1'.repeat(64)},r=>{r.items[0].version='PAINT_1'},r=>{r.items[0].seq--}]){
    const copy=structuredClone(details)
    change(copy)
    let reads=0
    await assert.rejects(resolve(async()=>{reads++;return copy}),kindError)
    assert.equal(reads,1)
  }
})

test('Translate the exact free-space message while preserving unfamiliar reasons',()=>{
  const reason='Low disk space. Free space for working copies plus 8 GiB, then resume.'
  assert.equal(russianDiagnostic(reason),'Мало места на диске. Освободите место для рабочих копий и ещё 8 ГиБ резерва, затем возобновите разбор.')
  assert.equal(russianDiagnostic(reason.replace('8','15')),reason.replace('8','15'))
})

// Exercise controls with injected reads and hooks. No browser or service.
function draw({ru,active=view,data=details,api=async()=>assert.fail(),meta=metadata}={}){
  const moves=[],opened=[],reads=[],nodes=[],cleanup=[]
  const h=(type,props,...children)=>{
    if(typeof type==='function')return type({...props,children})
    const node={type,props:props||{},children}
    nodes.push(node)
    return node
  }
  const React={createElement:h,Fragment:'fragment',useRef:()=>({current:null}),useState:v=>[v,()=>{}],
    useLayoutEffect:fn=>{const clean=fn();if(clean)cleanup.push(clean)}}
  const controls=createExportLayout(React,{api,t:(en,native)=>ru?native:en,number:String,
    tag:(name,props)=>({...props,'data-deep':name}),button:(name,onClick,props)=>h('button',{...props,onClick},name),
    useRead:url=>{reads.push(url);return {data}}})
  const tree=controls({path,module,view:active,source:{metadata:meta,start:2053},
    change:(...args)=>moves.push(args),open:receipt=>opened.push(receipt),reload:()=>{}})
  const flatten=v=>!v?'':v.children?v.children.map(flatten).join(' '):String(v)
  const all=key=>nodes.filter(n=>n.props['data-deep']==='export-'+key).map(n=>n.props)
  return {all,moves,opened,reads,text:flatten(tree),dispose:()=>cleanup.forEach(fn=>fn())}
}

test('Opt-in, both languages, source caveats and keyboard access survive partial and empty results',()=>{
  for(const ru of [false,true]){
    const base=draw({ru,active:null})
    assert.equal(base.reads.length,0)
    assert.equal(base.all('layout')[0]['aria-pressed'],false)
    base.all('layout')[0].onClick()
    assert.deepEqual(base.moves[0][0],listing)
    const page=draw({ru})
    assert.equal(page.reads.length,1)
    assert.deepEqual(page.all('record').map(b=>b.tabIndex),[0,-1,-1])
    assert.deepEqual(page.all('start').map(b=>b['data-seq']),[2055,2051])
    assert.match(page.text,ru?/Соседство адресов/:/Nearby addresses/)
    assert.match(page.text,ru?/В имени нет слова/:/Name lacks the term/)
    assert.match(page.text,ru?/Другие псевдонимы/:/Additional aliases/)
    assert.ok(page.text.includes('PaintExport'))
    const focus=[]
    page.all('map')[0].ref.current={querySelector:selector=>({focus:()=>focus.push(selector)})}
    const row=page.all('record')[0]
    row.onKeyDown({key:'End',preventDefault(){}})
    row.onKeyDown({key:'ArrowDown',preventDefault(){}})
    row.onKeyDown({key:'End',shiftKey:true,preventDefault(){assert.fail()}})
    assert.deepEqual(focus,['[data-layout-row="2"][data-command="exports"]','[data-layout-row="1"][data-command="exports"]'])
    page.all('map')[0].onKeyDown({key:'Escape',preventDefault(){}})
    assert.equal(page.moves[0][0].focus.key,group.id)
    const regions=draw({ru,active:listing,data:result})
    regions.all('region')[0].onClick()
    assert.deepEqual(regions.moves[0][0],view)
    regions.all('earlier')[0].onClick()
    assert.equal(regions.moves[1][0].window,1)
    const empty=draw({ru,active:listing,data:{...result,counts:{...counts,regions:0,grouped:0},items:[],total:0}})
    assert.equal(empty.all('empty').length,1)
    assert.equal(empty.all('region').length,0)
    const wrong=draw({ru,data:{...details,snapshot:'2'.repeat(64)}})
    assert.equal(wrong.all('record').length+wrong.all('start').length,0)
    assert.equal(wrong.all('error')[0].role,'alert')
    wrong.all('refresh')[0].onClick()
    assert.equal(wrong.moves[0][0].region,null)
  }
})

test('An outstanding lookup is aborted with its panel, even after the first check succeeds',async()=>{
  let release,started
  const waiting=new Promise(resolve=>{started=resolve})
  const page=draw({api:async(url,{signal})=>{
    if(url.includes('/export-layout'))return details
    started(signal)
    return new Promise(resolve=>{release=resolve})
  }})
  const pending=page.all('record')[0].onClick()
  const signal=await waiting
  assert.ok(!signal.aborted)
  page.dispose()
  assert.equal(signal.aborted,true)
  release(location(entries[0],'exports'))
  await pending
  assert.deepEqual(page.opened,[])
})
