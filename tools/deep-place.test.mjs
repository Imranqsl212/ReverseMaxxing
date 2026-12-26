// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {placeAt,placeWrite,placeOpen,placeReceipt,placeStep,createPlaces} from '../port/independent/web/deep-place.js'

const pid='1'.repeat(32),path='/deep/'+pid,module='a'.repeat(64),digest='b'.repeat(64),fingerprint='c'.repeat(64)
const rva='0x20000000000001',site='0x20000000000005',address='0x20000000001001'
const point={module,digest,rva,site,fingerprint}
const stored={...point,token:'d'.repeat(32)}
const preview=()=>({module,digest,rva,address,fingerprint,status:'preview',partial:true,unwind:true,
  candidate:{status:'candidate',rva,address,name:'draw'},limits:[],edges:[],returns:[],
  extent:{rva,end:'0x20000000000008',size:7,complete:false,origin:'FDE'},
  instructions:[{rva,address,mnemonic:'mov',text:'mov eax, esi',bytes:'89 f0'},
    {rva:site,address:'0x20000000001005',mnemonic:'ret',text:'ret',bytes:'c3'}]})
const summary={id:pid,place:null,selection:{module,rva:'0x60'}}
const view={panel:'questions',question:{request:{kind:'return',query:'retained question'}}}

test('Remember an exact instruction without a label, project path or code in the payload',()=>{
  const source={...preview(),label:'private',path:'local',note:'draft'}
  assert.deepEqual(placeAt(source,site),point)
  assert.deepEqual(placeWrite({...point,...source,site},null),{...point,expected:null})
  assert.deepEqual(placeWrite({...point,site:rva},stored),{...point,site:rva,expected:stored.token})
  assert.deepEqual(placeWrite(null,stored),{expected:stored.token})
  assert.throws(()=>placeWrite(null,null))
  for(const malformed of [undefined,{},false,{...stored,token:'ABC'},{...stored,token:'f'.repeat(64)}]){
    assert.throws(()=>placeWrite(point,malformed))
  }
  assert.deepEqual(placeReceipt({place:stored},point),stored)
  assert.equal(placeReceipt({place:null},null),null)
  assert.throws(()=>placeReceipt({place:null},point))
  assert.throws(()=>placeReceipt({place:stored},null))
  assert.throws(()=>placeReceipt({place:{...stored,site:rva}},point))
})

test('A stored place must match the exact identity, listing, scope and selected instruction',()=>{
  const [document,start,from]=placeOpen(stored,preview())
  assert.deepEqual(document,{id:module,architecture:'x86-64',name:'SHA-256 '+digest.slice(0,12),
    savedPlace:{...point,kind:'place'}})
  assert.equal(start,rva)
  assert.equal(from,site)
  for(const edit of [
    x=>x.module='f'.repeat(64),x=>x.digest=fingerprint,x=>x.rva=site,x=>x.fingerprint=digest,
    x=>delete x.fingerprint,x=>x.status='unavailable',x=>x.unwind=false,x=>x.partial=false,
    x=>x.instructions.pop(),x=>x.instructions.push(x.instructions.at(-1)),
    x=>x.instructions[1].address=address,x=>x.extent=null,x=>x.extent.rva='0x0',
    x=>x.candidate.rva=site,x=>x.candidate.status='ok'
  ]){
    const data=preview()
    edit(data)
    assert.throws(()=>placeOpen(stored,data),Error,String(edit))
  }
  assert.equal(placeAt(preview(),undefined),null)
  assert.equal(placeAt({...preview(),fingerprint:null},site),null)
  assert.throws(()=>placeOpen({...stored,token:'?'},preview()))
})

test('The preview cursor uses the current page before any selection and stays inside the listing',()=>{
  const rows=Array.from({length:245},(_,i)=>({rva:'0x'+(i+1).toString(16)}))
  const next=(key,selected='',start=96)=>placeStep({key},rows,selected,start)
  assert.equal(next('Enter'),rows[96].rva)
  assert.equal(next('ArrowDown'),rows[96].rva)
  assert.equal(next('ArrowDown',rows[191].rva),rows[192].rva)
  assert.equal(next('ArrowUp',rows[0].rva,0),rows[0].rva)
  assert.equal(next('PageDown',rows[191].rva),rows.at(-1).rva)
  assert.equal(next('PageUp',rows[191].rva),rows[95].rva)
  assert.equal(next('End'),rows.at(-1).rva)
  assert.equal(next('Home'),rows[0].rva)
  assert.equal(next('Escape'),null)
  assert.equal(placeStep({key:'ArrowDown',altKey:true},rows,'',96),null)
})

function component(ru=false){
  const states=[],refs=[],effects=[],opened=[],calls=[],unsaved=new Set()
  let at=0,pointer=0,effect=0,refreshes=0
  const h=(type,props,...children)=>({type,props:{...props,children}})
  const React={
    createElement:h,Fragment:Symbol('fragment'),
    useState(seed){
      const i=at++
      if(i===states.length)states.push(seed)
      return [states[i],value=>states[i]=typeof value==='function'?value(states[i]):value]
    },
    useRef(seed){const i=pointer++;return refs[i]||(refs[i]={current:seed})},
    useLayoutEffect(fn,deps){
      const i=effect++,old=effects[i]
      if(old&&deps.every((item,i)=>old.deps[i]===item))return
      old?.cleanup?.()
      effects[i]={deps,cleanup:fn()}
    }
  }
  const api=(url,opts)=>new Promise((resolve,reject)=>calls.push({url,opts,resolve,reject}))
  const ui=createPlaces(React,{api,unsaved,t:(en,russian)=>ru?russian:en,
    button:(name,onClick,attrs)=>h('button',{onClick,...attrs},name),tag:(name,attrs)=>({'data-deep':name,...attrs})})
  const use=(data=summary,active=view)=>{
    at=pointer=effect=0
    return ui.usePlace({summary:data,view:active,refresh:()=>refreshes++,catalog:(...args)=>opened.push(args)})
  }
  return {use,unmount:()=>effects.forEach(e=>e.cleanup?.()),opened,unsaved,calls,refreshes:()=>refreshes,ui}
}

test('A fresh component checks the saved frame on demand and preserves the question and selected function',async()=>{
  for(const russian of [false,true]){
    const one=component(russian)
    const initial=structuredClone({view,summary})
    const pending=one.use().save(point)
    assert.equal(one.use().pending,'save')
    assert.equal(one.unsaved.size,1)
    await one.use().save(point)
    assert.equal(one.calls.length,1)
    const save=one.calls[0]
    assert.equal(save.url,path+'/place')
    assert.equal(save.opts.method,'POST')
    assert.equal(save.opts.cache,'no-store')
    assert.deepEqual(JSON.parse(save.opts.body),{...point,expected:null})
    save.resolve({place:stored})
    await pending
    assert.equal(one.unsaved.size,0)
    assert.equal(one.refreshes(),1)
    assert.deepEqual(one.use().current,stored)
    one.unmount()
    const persisted={...summary,place:stored}
    const two=component(russian)
    const marker=two.use(persisted)
    assert.equal(two.calls.length,0)
    assert.equal(two.opened.length,0)
    const bar=two.ui.SavedPlace({place:marker})
    assert.match(JSON.stringify(bar),russian?/К месту/:/Saved place/)
    const button=two.ui.Remember({place:marker,preview:preview(),site}).props.children[1].props
    assert.equal(button.disabled,true)
    assert.equal(button['data-saved'],true)
    const read=marker.open()
    assert.equal(two.calls.length,1)
    const load=two.calls[0]
    assert.equal(load.url,path+'/preview?module='+module+'&rva='+rva+'&unwind=true')
    assert.equal(load.opts.cache,'no-store')
    assert.equal(load.opts.body,undefined)
    assert.equal(two.opened.length,0)
    load.resolve(preview())
    await read
    assert.deepEqual(two.opened,[placeOpen(stored,preview())])
    const remove=two.use(persisted).forget()
    assert.equal(two.calls[1].url,path+'/forget-place')
    assert.deepEqual(JSON.parse(two.calls[1].opts.body),{expected:stored.token})
    two.calls[1].resolve({place:null})
    await remove
    assert.equal(two.use(persisted).current,null)
    assert.deepEqual({view,summary},initial)
  }
})

test('Cancellation, project changes and new view selections suppress late preview navigation',async()=>{
  const saved={...summary,place:stored}
  for(const action of [owner=>owner.use(saved).cancel(),owner=>owner.unmount(),owner=>owner.use(saved,{panel:'notes'}),
    owner=>owner.use({...saved,id:'f'.repeat(32)}),owner=>owner.use({...saved,place:null})]){
    const owner=component()
    const pending=owner.use(saved).open()
    action(owner)
    assert.equal(owner.calls[0].opts.signal.aborted,true,String(action))
    owner.calls[0].resolve(preview())
    await pending
    assert.deepEqual(owner.opened,[])
  }
  const different=component()
  const request=different.use(saved).open()
  different.calls[0].resolve({...preview(),fingerprint:digest})
  await request
  assert.equal(different.use(saved).problem,'mismatch')
  assert.deepEqual(different.opened,[])
})

test('Conflict must not retry, forget, or apply a late write to another project',async()=>{
  const old={...summary,place:stored}
  const owner=component()
  const update=owner.use(old).save({...point,site:rva})
  assert.equal(JSON.parse(owner.calls[0].opts.body).expected,stored.token)
  owner.calls[0].reject({status:409})
  await update
  assert.equal(owner.calls.length,1)
  assert.equal(owner.use(old).problem,'conflict')
  assert.equal(owner.refreshes(),1)
  const late=owner.use(old).save({...point,site:rva})
  owner.unmount()
  owner.calls[1].resolve({place:{...stored,site:rva,token:'9'.repeat(32)}})
  await late
  assert.equal(owner.refreshes(),1)
  assert.equal(owner.unsaved.size,0)
  assert.deepEqual(owner.opened,[])
  const unsupported=component()
  assert.equal(unsupported.use({id:pid}).enabled,false)
  await unsupported.use({id:pid}).save(point)
  await unsupported.use(old).save(null)
  const broken=unsupported.use({...summary,place:{token:'invalid'}})
  assert.equal(broken.problem,'mismatch')
  await broken.open()
  await broken.forget()
  assert.equal(unsupported.calls.length,0)
})

test('A later project refresh cannot resurrect a pin forgotten in another view',async()=>{
  const owner=component()
  const action=owner.use().save(point)
  owner.calls[0].resolve({place:stored})
  await action
  assert.deepEqual(owner.use().current,stored)
  assert.deepEqual(owner.use({...summary,place:stored}).current,stored)
  assert.equal(owner.use({...summary,place:null}).current,null)
  assert.equal(owner.calls.length,1)
})
