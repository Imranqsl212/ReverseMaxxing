// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {labelRequest,labelPage,labelOpen,labelMatches,createLabels} from '../port/independent/web/deep-labels.js'

const module='a'.repeat(64),digest='1'.repeat(64),fingerprint='2'.repeat(64)
const path='/deep/'+'b'.repeat(32)
const rva='0x20000000000011',site='0x20000000000017'
const page=()=>({
  partial:true,next:null,limits:['static-only'],scope:{modules:3,eligible:2},
  page:{visited:2,checked:1,skipped:1,locations:1,candidates:3,limited:0},
  items:[{module,digest,rva,site,fingerprint,path:'art/drawing',name:'draw',kind:'checked-label',via:null}]
})
const field=()=>({
  count:3,position:2,value:1,values:[0,2,1],offset:24,stride:40,slot:'0x2080',target:'0x3100',
  file_offset:'0x3000',relocation_offset:'0x330',count_site:'0x20000000000011',callback_site:'0x20000000000014',
  callback:'0x20000000000122'
})
const direct=()=>({site:'0x2000000000001e',kind:'direct',symbol:'add_actions',target:'0x4120',slot:3})

test('Exact labels stay in a no-store POST and retain their original UTF-8 bytes',()=>{
  const text='  э/кисть?&β  '
  assert.deepEqual(labelRequest(text),{method:'POST',cache:'no-store',body:JSON.stringify({label:text})})
  assert.deepEqual(JSON.parse(labelRequest('я'.repeat(48),module,'cursor_1-A').body),
    {label:'я'.repeat(48),module,cursor:'cursor_1-A'})
  for(const label of ['',null,42,'x\ny','\0','я'.repeat(49),'\ud800'])assert.throws(()=>labelRequest(label))
  for(const cursor of ['a'.repeat(481),'/',3,'../c','\na'])assert.throws(()=>labelRequest('a',module,cursor))
  assert.throws(()=>labelRequest('a','not-a-module'))
})

test('Per-page counts are not totals and a zero-hit page can continue',()=>{
  const data=page()
  data.next='go_1'
  data.items=[]
  data.limits.push('unsupported','pending','read-limit','partial-index','unresolved','decoder','changed')
  assert.deepEqual(labelPage(data,{modules:3}),data)
  const found=page()
  found.items.push({...found.items[0],site:'0x20000000000018',kind:'table-label',record:field(),via:direct()})
  found.items[0].via={symbol:'open_canvas',slot:2,site:'0x20000000000020'}
  assert.deepEqual(labelPage(found,{scope:data.scope,cursor:data.next}),found)
  assert.equal(found.page.locations,1)
  assert.equal(found.items.length,2)
})

test('A mismatched scope, stale cursor, impossible counts or malformed reference is rejected',()=>{
  for(const edit of [
    x=>x.partial=false,x=>x.scope.modules=-1,x=>x.scope.eligible=4,x=>x.page.checked=2,
    x=>x.page.checked=-1,x=>x.page.limited=3,x=>x.page.visited=0,x=>x.page.locations=null,
    x=>x.next='a'.repeat(481),x=>x.limits=[],x=>x.items.push(x.items[0]),
    x=>x.items=Array(33).fill(x.items[0]),(x,row)=>row.module='?',
    (x,row)=>row.digest=null,(x,row)=>row.fingerprint=' ',(x,row)=>row.site='0x01',
    (x,row)=>row.site='0x20000000000010',(x,row)=>row.kind='code-address',
    (x,row)=>row.path='../drawing',(x,row)=>row.path='/drawing',(x,row)=>row.path='C:\\drawing',
    (x,row)=>row.via={...direct(),slot:0},(x,row)=>row.via={...direct(),site},
    (x,row)=>row.via={...direct(),kind:'maybe'},(x,row)=>row.record=field(),
    (x,row)=>Object.assign(row,{kind:'table-label',record:{...field(),value:2},via:direct()})
  ]){
    const data=page()
    edit(data,data.items[0])
    assert.throws(()=>labelPage(data),Error,String(edit))
  }
  for(const options of [{modules:4},{module},{scope:{modules:3,eligible:1}}]){
    assert.throws(()=>labelPage(page(),options),{deepProblem:'scope'})
  }
  assert.throws(()=>labelPage({...page(),next:'same'},{cursor:'same'}))
  const data=page()
  data.scope={modules:1,eligible:1}
  Object.assign(data.page,{skipped:0,visited:1})
  assert.deepEqual(labelPage(data,{module,modules:3}),data)
  assert.throws(()=>labelPage(data,{module:'b'.repeat(64)}))
})

test('Only a checked range and matching instruction may open at the requested site',()=>{
  const [location,start,at]=labelOpen({...page().items[0],label:'never-carry',token:'private',extra:{}})
  assert.equal(start,rva)
  assert.equal(at,site)
  assert.deepEqual(location,{id:module,name:'drawing',architecture:'x86-64',
    labelSource:{module,digest,rva,site,fingerprint}})
  const preview={module,digest,rva,fingerprint,partial:true,status:'preview',unwind:true,extent:{rva},
    instructions:[{rva:site}]}
  const match=data=>labelMatches(location.labelSource,data,site)
  assert.equal(match(preview),true)
  assert.equal(labelMatches(location.labelSource,preview,rva),false)
  for(const change of [{partial:false},{status:'unavailable'},{module:'b'.repeat(64)},{digest:fingerprint},
    {fingerprint:digest},{rva:site},{unwind:false},{extent:null},{instructions:[]},
    {instructions:[{rva:site},{rva:site}]}])assert.equal(match({...preview,...change}),false)
})

// Exercise component events with real promises and request cancellation.
// Only element creation, hook storage and focus targets are supplied here.
function harness(russian=false){
  const log=[],posts=[],locations=[],requests=[],states=[],refs=[]
  const effects=[]
  let hook=0,at=0
  const tag=(name,props)=>({'data-deep':name,...props})
  function h(type,props,...children){
    if(typeof type==='function')return type({...props,children})
    return {type,props:{...props,children}}
  }
  const button=(text,onClick,props)=>h('button',{...props,onClick},text)
  const React={
    createElement:h,Fragment:Symbol('fragment'),
    useLayoutEffect(fn,deps){if(!deps.length&&!effects.length)effects.push(fn())},
    useState(initial){
      const i=hook++
      if(i===states.length)states.push(initial)
      return [states[i],value=>{states[i]=value}]
    },
    useRef(value){
      const i=at++
      return refs[i]||(refs[i]={current:value})
    }
  }
  const api=(url,options)=>new Promise((resolve,reject)=>{
    posts.push({url,options});requests.push({resolve,reject})
  })
  const Labels=createLabels(React,{t:(en,ru)=>russian?ru:en,api,button,tag,number:String,Modes:()=>null})
  function render(modules=3){
    hook=0;at=0
    const tree=Labels({path,modules,scopeOption:{id:module},catalog:(...args)=>locations.push(args)})
    const nodes=[]
    function walk(item){
      if(item?.props){nodes.push(item);item.props.children.forEach(walk)}
    }
    walk(tree)
    const by=name=>nodes.filter(x=>x.props['data-deep']===name).map(x=>x.props)
    const one=name=>{const items=by(name);assert.equal(items.length,1,name);return items[0]}
    one('label-query').ref.current={focus:()=>log.push('input')}
    if(by('label-results').length)one('label-results').ref.current={
      querySelectorAll:()=>by('label-open').map((_,i)=>({focus:()=>log.push(i)})),
      querySelector:()=>({focus:()=>log.push('next')})
    }
    return {one,by,form:nodes.find(x=>x.type==='form').props,output:JSON.stringify(tree)}
  }
  const edit=value=>render().one('label-query').onChange({target:{value}})
  const submit=()=>render().form.onSubmit({preventDefault(){}})
  const reply=async data=>{requests.shift().resolve(data);await Promise.resolve()}
  return {log,posts,locations,requests,states,render,edit,submit,reply,unmount:()=>effects[0]()}
}
const press=(control,key)=>{
  let prevented=false
  control.onKeyDown({key,preventDefault(){prevented=true}})
  assert.equal(prevented,true)
}

test('Editing, stopping and unmounting a local search reject late results and never select a destination',async()=>{
  const ui=harness()
  assert.equal(ui.render().one('label-query').autoComplete,'off')
  assert.equal(ui.render().one('label-submit').disabled,true)
  ui.edit('Brush')
  assert.equal(ui.posts.length,0)
  ui.submit();ui.submit()
  assert.equal(ui.posts.length,1)
  assert.equal(ui.posts[0].url,path+'/labels')
  assert.equal(ui.posts[0].options.cache,'no-store')
  assert.equal(ui.posts[0].options.method,'POST')
  assert.equal(ui.render().by('label-results').length,0)
  ui.edit('Pencil')
  assert.ok(ui.posts[0].options.signal.aborted)
  ui.submit()
  await ui.reply(page())
  assert.equal(ui.render().by('label-results').length,0)
  ui.render().one('label-stop').onClick()
  assert.ok(ui.posts[1].options.signal.aborted)
  await ui.reply(page())
  assert.equal(ui.render().by('label-results').length,0)
  ui.submit()
  press(ui.render().form,'Escape')
  assert.ok(ui.posts[2].options.signal.aborted)
  await ui.reply(page())
  ui.submit()
  ui.unmount()
  assert.ok(ui.posts[3].options.signal.aborted)
  await ui.reply(page())
  assert.equal(ui.render().by('label-results').length,0)
  assert.deepEqual(ui.locations,[])
})

test('Keyboard search continues from empty pages, presents tables first, and only opens on an explicit action',async()=>{
  for(const ru of [false,true]){
    const ui=harness(ru)
    ui.edit('Custom exact text')
    ui.submit()
    await ui.reply({...page(),items:[],next:'second'})
    assert.equal(ui.render().one('label-results')['data-count'],0)
    assert.equal(ui.render().one('label-previous').disabled,true)
    assert.ok(!ui.render().one('label-next').disabled)
    press(ui.render().one('label-query'),'ArrowDown')
    assert.deepEqual(ui.log,['next'])
    ui.render().one('label-next').onClick()
    assert.deepEqual(JSON.parse(ui.posts.at(-1).options.body),{label:'Custom exact text',cursor:'second'})
    const data=page()
    data.items.push({...data.items[0],site:'0x20000000000018',kind:'table-label',record:field(),via:direct()})
    await ui.reply(data)
    const rows=ui.render().by('label-result')
    assert.deepEqual(rows.map(row=>row['data-kind']),['table-label','checked-label'])
    assert.deepEqual(ui.render().one('label-value').children,['1'])
    const controls=ui.render().by('label-open')
    assert.deepEqual(controls.map(button=>button.tabIndex),[0,-1])
    assert.match(controls[0]['aria-label'],ru?/Показать инструкцию/:/Show instruction/)
    press(controls[0],'End');press(controls[1],'Home');press(controls[0],'ArrowUp')
    assert.deepEqual(ui.log,['next',1,0,'input'])
    assert.deepEqual(ui.locations,[])
    controls[0].onClick()
    assert.deepEqual(ui.locations,[labelOpen(data.items[1])])
    assert.ok(!JSON.stringify(ui.locations).includes('Custom exact text'))
    press(controls[1],'ArrowLeft')
    assert.deepEqual(JSON.parse(ui.posts.at(-1).options.body),{label:'Custom exact text'})
    await ui.reply({...page(),items:[],next:'second'})
    assert.equal(ui.render().one('label-results')['data-count'],0)
    ui.render().one('label-clear').onClick()
    assert.equal(ui.render().one('label-query').value,'')
    assert.equal(ui.render().by('label-results').length,0)
  }
})

test('Changed project scope hides stale links and a new single-module search starts with no cursor',async()=>{
  const ui=harness(true)
  ui.edit('A')
  ui.submit()
  await ui.reply({...page(),next:'second'})
  assert.equal(ui.render(4).by('label-open').length,0)
  assert.match(ui.render(4).output,/Откройте проект заново/)
  ui.render().one('label-next').onClick()
  await ui.reply({...page(),scope:{modules:3,eligible:1}})
  assert.equal(ui.render().by('label-open').length,0)
  assert.match(ui.render().output,/Область поиска изменилась/)
  ui.render().one('label-scope').onChange({target:{value:module}})
  ui.submit()
  assert.deepEqual(JSON.parse(ui.posts.at(-1).options.body),{label:'A',module})
  const answer=page()
  answer.scope={modules:1,eligible:1}
  Object.assign(answer.page,{visited:1,skipped:0})
  await ui.reply(answer)
  assert.equal(ui.render().by('label-open').length,1)
  ui.render().one('label-scope').onChange({target:{value:''}})
  assert.equal(ui.render().by('label-open').length,0)
  assert.deepEqual(ui.locations,[])
})
