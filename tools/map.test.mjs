// Run with node --test tools/map.test.mjs. No browser or account required.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {execFileSync,spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import assets from '../port/map-assets.cjs'
const root=fileURLToPath(new URL('../',import.meta.url))
const load=path=>readFileSync(join(root,path),'utf8').replace(/\r\n/g,'\n')
const M=runInNewContext(load('port/map-model.js')+'\nRMXMapModel',{TextEncoder})
const source=load('port/receipt.c')
const fixture=()=>({format:M.schema,name:'example',entrypoint:'0x000A',nodes:[
  {address:'0xa',name:'start',calls:['0xB','0xC','0x0b','0x0123']},
  {address:'0xB',name:'branch',calls:['0xD','0xa'],imports:['print']},
  {address:'0xc',name:'shortcut',calls:['0xE']},
  {address:'0xd',name:'helper',calls:['0xE']},
  {address:'0xE',name:'sink',calls:[]},
  {address:'0xffffFFFFFFFFffff',name:'separate',calls:[]}
]})
test('receipt nodes point to the actual C lines and call sites',()=>{
  const g=M.receipt(source)
  assert.equal(g.links,5)
  assert.equal(g.nodes.length,6)
  for(const n of g.nodes)assert.ok(source.split('\n')[parseInt(n.address,16)-1].includes(n.name+'('))
  assert.deepEqual(Array.from(M.route(g,g.start.address,g.nodes[4].address),id=>g.byID.get(id).name),['main','invoice','shipping'])
  assert.throws(()=>M.receipt(''),/source/)
})
test('receipt discount and shipping thresholds include equality',()=>{
  for (const [q,p,v] of [[4,225,857],[3,225,729],[5,225,1040],[1,25,73],[12,500,5936]])assert.equal(M.calculate(q,p).total,v)
  assert.equal(M.calculate(2,399).discount,0)
  assert.equal(M.calculate(2,400).discount,100)
  assert.equal(M.calculate(4,274).shipping,45)
  assert.equal(M.calculate(4,275).shipping,0)
  for(const pair of [[0,25],[13,25],[4,501],[3,24],[null,25],[NaN,25],[1.2,34]])assert.throws(()=>M.calculate(...pair),/receipt/)
})
test('every one of the 240 slider combinations agrees with compiled receipt.c',
 {skip:process.platform==='win32'||spawnSync('cc',['--version']).status!==0},()=>{
  const dir=mkdtempSync(join(tmpdir(),'rmx-lesson-'))
  try{
    const exe=join(dir,'compare'),file=join(dir,'check.c')
    writeFileSync(file,'#include <stdio.h>\n#define __declspec(x)\n#define main receipt_main\n#include "receipt.c"\n#undef main\n'+
      'int main(void) {for (unsigned q=1;q<=12;q++) for(unsigned p=25;p<=500;p+=25) printf("%u\\n",invoice(q,p)); return receipt_main()!=857;}')
    execFileSync('cc',['-std=c11','-I',join(root,'port'),file,'-o',exe])
    const totals=execFileSync(exe,[],{encoding:'utf8'}).trim().split(/\s+/).map(Number)
    const modeled=[]
    for(let q=1;q<=12;q++)for(let p=25;p<=500;p+=25)modeled.push(M.calculate(q,p).total)
    assert.deepEqual(totals,modeled)
  }finally{rmSync(dir,{recursive:true,force:true})}
})
test('canonical addresses, deduplication, missing targets, connected groups and cycles',()=>{
  const g=M.model(fixture())
  assert.equal(g.start.address,'0xa')
  assert.ok(g.hasEntry)
  assert.equal(g.nodes[5].address,'0xffffffffffffffff')
  assert.equal(g.groups.length,2)
  assert.equal(g.groups[0].root,g.start)
  assert.equal(g.groups[0].items.length,5)
  assert.equal(g.links,6)
  assert.equal(g.warning,1)
  assert.deepEqual([...g.nodes[1].incoming],['0xa'])
  assert.deepEqual([...M.route(g,'0xa','0xe')],['0xa','0xc','0xe'])
  assert.deepEqual([...M.route(g,'0xe','0xe')],['0xe'])
  assert.equal(M.route(g,'0xe','0xa').length,0)
  assert.equal(M.route(g,'0xa',g.nodes[5].address).length,0)
  assert.equal(M.route(g,'0xa','0xf').length,0)
})
test('a missing entry uses main without calling it the confirmed start',()=>{
  const raw=fixture()
  raw.entrypoint=null
  raw.nodes[2].name='_main'
  const g=M.model(raw)
  assert.equal(g.start.name,'_main')
  assert.equal(g.hasEntry,false)
  assert.doesNotMatch(M.plain(g.start,g,false),/starts here/)
  assert.equal(JSON.parse(M.serialize(g)).entrypoint,null)
})
test('offline explanations refer to supported expressions only',()=>{
  const g=M.model(fixture()),n=g.nodes[1]
  n.code='return value + 0x23;'
  assert.match(M.plain(n,g,false),/adds value and 35/)
  n.code='return value - 1;'
  assert.match(M.plain(n,g,true),/вычитает 1 из value/)
  n.code='return value >= 800 ? 100 : 0;'
  assert.match(M.plain(n,g,false),/at least 800, this line returns 100/)
  n.code='// return a * b;\n/* return x + y; */\n puts("return x / y;"); return other();'
  assert.doesNotMatch(M.plain(n,g,false),/multiplies|adds|divides/)
  assert.match(M.plain(n,g,true),/print/)
})
test('metadata round trip strips code, chat, extra fields and nonprinting label controls',()=>{
  const raw=fixture()
  raw.history='chat text'
  Object.assign(raw.nodes[0],{code:'private code',name:'line\u202eone',path:'/local/file',size:200})
  const data=M.serialize(M.model(raw))
  assert.doesNotMatch(data,/private code|chat text|local\/file|\u202e/)
  const restored=M.model(JSON.parse(data))
  assert.equal(restored.start.name,'line one')
  assert.equal(restored.start.size,200)
  assert.equal(restored.warning,1)
  assert.equal(restored.links,6)
  assert.deepEqual([...restored.nodes[1].imports],['print'])
})
for(const count of [0,79,80,81,200,5000])test('map round trip preserves '+count+' ordered import names',()=>{
  const imports=Array.from({length:count},(_,i)=>i%7===0?'печать🎟':'τύπος_'+i)
  const raw={format:M.schema,nodes:[{address:'0x1',name:'entry',calls:[],imports}]}
  const graph=M.model(raw)
  const saved=JSON.parse(M.serialize(graph))
  assert.equal(saved.nodes[0].imports.length,count)
  assert.equal(saved.nodes[0].imports.at(-1),imports.at(-1))
  assert.deepEqual(saved.nodes[0].imports,imports)
  assert.deepEqual([...M.model(saved).start.imports],imports)
  assert.equal(saved.warning,0)
})
test('map preview counts all imports in both languages and clips only the displayed example',()=>{
  const imports=['界\u202e'+'界'.repeat(177)+'🎟_last', 'билет', 'билет', 'f'.repeat(400), '   a\tb\n  ']
  const graph=M.model({format:M.schema,nodes:[{address:'0x1',name:'entry',calls:[],imports}]})
  assert.deepEqual(JSON.parse(M.serialize(graph)).nodes[0].imports,imports)
  for(const ru of [true,false]){
    const text=M.plain(graph.start,graph,ru)
    assert.match(text,ru?/Импортов · 5/:/Imports · 5/)
    assert.doesNotMatch(text,/_last|билет|\u202e|[\ud800-\udfff]/u)
  }
})
test('malformed data and unsupported sizes are rejected before rendering',()=>{
  for(const bad of [null,{}, {nodes:[]},{format:M.schema,nodes:new Array(60001)}])assert.throws(()=>M.model(bad))
  for(const bad of [{address:'0x000A'},{address:'0x10000000000000000'},{address:'0x5 '},{name:42},{calls:'0xa'},{calls:['not an address']},{imports:{}},{imports:['ok',null]},{imports:Array(5001).fill('f')},{calls:new Array(500001)}]){
    const raw=fixture()
    Object.assign(raw.nodes[1],bad)
    assert.throws(()=>M.model(raw))
  }
  assert.throws(()=>M.model({...fixture(),format:'rmx-map-v2'}))
})
test('long chains are traversed iteratively',()=>{
  const id=n=>'0x'+n.toString(16)
  const nodes=Array.from({length:10000},(_,i)=>({name:String(i),address:id(i),calls:i<9999?[id(i+1)]:[]}))
  const g=M.model({format:M.schema,nodes})
  assert.equal(g.groups.length,1)
  assert.equal(M.route(g,'0x0',id(9999)).length,10000)
})
test('lesson ships offline with fonts, notices, embedded source and a default-deny CSP',()=>{
  const html=load('docs/demo/index.html')
  assert.match(html,/default-src 'none'/)
  assert.equal(html.match(/data:font\/woff2/g).length,2)
  assert.match(html,/SIL OPEN FONT LICENSE/i)
  assert.ok(html.includes(assets()))
  assert.doesNotMatch(html,/<(?:script|link|img)\s+[^>]*(?:src|href)=["'](?:https?:)?\/\//i)
})
