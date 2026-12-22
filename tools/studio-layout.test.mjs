// SPDX-License-Identifier: MIT
// All layouts and selections in these tests are synthetic.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {execFileSync,spawnSync} from 'node:child_process'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {
  classroomLines, museumFare, importStudioLayout, matchStudioTarget, moveStudioTab, noteRevisions, pinnedSplitKey, resizeStudioSplit, studioTree, validStudioDock
} from '../port/independent/web/studio.js'

test('note changes belong to one open library, one file and an exact saved row',()=>{
  const api={},key='0x1',session=noteRevisions(api,'first')
  const first={address:'0x01',name:'price',bookmark:true,comment:'Price\r\n☕'}
  const second={...first,comment:'Ticket'}
  const other={...first,comment:'Price\n☕'}
  session.record(key,null,first)
  assert.ok(session.choices(key,first).undo)
  assert.ok(!session.choices(key,other).undo)
  assert.ok(!session.choices('0x2',first).undo)
  assert.ok(!noteRevisions(api,'second').choices(key,first).undo)
  assert.ok(!noteRevisions({},'first').choices(key,first).undo)
  session.record(key,first,second)
  const active=session.choices(key,second).undo
  assert.equal(active.before,first)
  active.undone=true
  assert.equal(noteRevisions(api,'first').choices(key,first).redo,active)
  session.record(key,first,other)
  assert.ok(!session.choices(key,first).redo)
  assert.equal(session.choices(key,other).undo.before,first)
  for(let n=0;n<32;n++)session.record('other'+n,null,second)
  assert.ok(!session.choices(key,other).undo)
})

const row=(weight,...children)=>({type:'row',weight,children})
const tabs=(weight,selected,...names)=>({type:'tabset',weight,selected,
  children:names.map(component=>({type:'tab',component}))})
const classic={order:['Source','ASM','P-code','Graph','Sections','Strings','Bytes','Search','Info'],
  hidden:[],pinned:'Info',position:'right',split:42,rail:true}
const nested={global:{},layout:row(100,tabs(20,0,'explorer'),
  row(54,tabs(70,1,'decompiler','assembly'),tabs(30,0,'hex','strings')),
  row(26,tabs(10,0,'pcode'),row(90,tabs(40,0,'inspector'),tabs(60,1,'cfg','calls','other'))))}
const groups=node=>node.kind==='tabs'?[node]:node.children.flatMap(groups)

test('legacy full layout, portable envelope and direct root preserve selected tabs, nesting and weights',()=>{
  for(const doc of [nested,nested.layout,{layout:nested},{format:'rmx-portable-project-v2',layout:nested}]){
    const {width,side,dock}=importStudioLayout(doc,1200)
    assert.equal(width,240)
    assert.equal(side,'left')
    assert.equal(validStudioDock(dock),true)
    const {tree}=dock
    assert.equal(tree.kind,'row')
    assert.deepEqual(tree.children.map(group=>group.weight),[54,26])
    assert.deepEqual(tree.children.map(group=>group.kind),['column','column'])
    assert.deepEqual(tree.children[0].children.map(group=>group.weight),[70,30])
    assert.equal(tree.children[1].children[1].kind,'row')
    assert.deepEqual(groups(tree).map(group=>group.active),['ASM','Bytes','P-code','Info','Graph'])
    assert.deepEqual(groups(tree).flatMap(group=>group.tabs).sort(),[...classic.order].sort())
    assert.equal(JSON.stringify(dock).includes('other'),false)
  }
})

test('ambiguous old aliases never open duplicate panels, orientation and the rail survive',()=>{
  const doc={global:{rootOrientationVertical:true},layout:row(100,
    row(75,tabs(70,1,'overview','decompiler','cfg'),tabs(30,0,'explorer')),
    row(25,tabs(80,0,'calls','pcode'),tabs(20,0,'inspector')))}
  const {width,side,dock}=importStudioLayout(doc,1000)
  assert.equal(side,'right')
  assert.equal(width,300)
  assert.equal(dock.tree.kind,'column')
  assert.deepEqual(groups(dock.tree).map(group=>group.active),['Source','Graph','Info'])
  assert.equal(validStudioDock(dock),true)
  assert.equal(groups(dock.tree).filter(group=>group.tabs.includes('Graph')).length,1)
})

test('1.5 project manifest contributes only the layout, without changing the original',()=>{
  const source={format:'rmx-project-manifest-v1',project:{name:'Читальный зал',binaries:[],
    annotations:{},layout:{global:{},layout:row(100,tabs(20,null,'explorer'),
      tabs(53,null,'overview','decompiler','assembly'),tabs(27,null,'inspector'))}}}
  const original=structuredClone(source)
  const view=importStudioLayout(source,1000)
  assert.deepEqual(view,importStudioLayout(source.project.layout,1000))
  assert.equal(view.width,200)
  assert.equal(view.dock.pinned,'Info')
  assert.equal(view.dock.split,34)
  assert.equal(JSON.stringify(view).includes(source.project.name),false)
  view.dock.order.reverse()
  view.dock.split=65
  assert.deepEqual(source,original)
  assert.throws(()=>importStudioLayout({...source,project:{}}))
  assert.throws(()=>importStudioLayout({...source,format:'unknown'}))
})

test('floating flags on known tabs restore inside their own groups, without window settings or payloads',()=>{
  const source=structuredClone(nested)
  const second=source.layout.children[1].children[0].children[1]
  Object.assign(second,{floating:true,name:'Window title',config:{url:'test-window',bounds:[10,20,500,400]}})
  const original=structuredClone(source)
  const view=importStudioLayout(source)
  assert.deepEqual(view,importStudioLayout(nested))
  assert.equal(groups(view.dock.tree)[0].active,'ASM')
  assert.deepEqual(source,original)
})

test('pinned divider moves in screen coordinates and writes valid integer shares',()=>{
  for(const [position,larger,smaller,other] of [
    ['left','ArrowRight','ArrowLeft','ArrowDown'],['right','ArrowLeft','ArrowRight','ArrowUp'],
    ['bottom','ArrowUp','ArrowDown','ArrowRight']]){
    const adjust=(key,split=42,fine=false)=>pinnedSplitKey(position,split,key,fine)
    assert.equal(adjust(larger),47)
    assert.equal(adjust(smaller),37)
    assert.equal(adjust(larger,42,true),43)
    assert.equal(adjust(smaller,42,true),41)
    assert.equal(adjust(larger,63),65)
    assert.equal(adjust(smaller,26),25)
    assert.equal(adjust(other),null)
    assert.equal(adjust('Home'),25)
    assert.equal(adjust('End'),65)
    assert.equal(adjust('Enter'),50)
    for(let start=25;start<=65;start++)
      for(const key of [larger,smaller,'Home','End','Enter'])
        assert.ok(validStudioDock({...classic,position,split:adjust(key,start)}))
  }
  assert.equal(pinnedSplitKey('other',42,'ArrowUp'),null)
  assert.equal(pinnedSplitKey('right',NaN,'ArrowLeft'),null)
})

test('1.6 single and pinned views work without migration and retain hidden tabs',()=>{
  const layout={...classic,hidden:['Graph','Search'],position:'left',rail:false}
  assert.equal(validStudioDock(layout),true)
  const tree=studioTree(layout,'ASM')
  assert.deepEqual(groups(tree).map(group=>group.active),['Info','ASM'])
  assert.deepEqual(groups(tree).map(group=>group.weight),[42,58])
  assert.equal(validStudioDock({...layout,pinned:null,tree}),true)
  assert.equal(validStudioDock({...layout,tree,hidden:[]}),false)
  assert.equal(validStudioDock({...layout,tree,order:[...layout.order,'Info']}),false)
  assert.equal(studioTree({...layout,pinned:null},'Graph').active,'Source')
  assert.equal(layout.tree,undefined)
})

test('joining, moving and splitting preserve every tab, collapse empty branches and keep originals immutable',()=>{
  const tree=studioTree(classic)
  const original=JSON.stringify(tree)
  const split=moveStudioTab(tree,'ASM','Info','bottom')
  const moved=moveStudioTab(split,'Bytes','ASM','before')
  assert.deepEqual(groups(moved).map(g=>g.active),['Source','Info','Bytes'])
  assert.equal(moved.children[1].kind,'column')
  assert.deepEqual(groups(moved)[2].tabs,['Bytes','ASM'])
  const joined=moveStudioTab(moved,'Info','Bytes','join')
  assert.equal(joined.children[1].kind,'tabs')
  assert.equal(joined.children[1].weight,42)
  assert.equal(validStudioDock({...classic,pinned:null,tree:joined}),true)
  assert.equal(JSON.stringify(tree),original)
  assert.equal(moveStudioTab(tree,'Info','Info','top'),tree)
  assert.equal(moveStudioTab(tree,'ASM','unknown','join'),tree)
})

test('a complete drag sequence can form nine groups, reorder and merge them without dropping a tab',()=>{
  let tree=studioTree({...classic,pinned:null})
  for(const [i,tab] of classic.order.slice(1).entries()){
    tree=moveStudioTab(tree,tab,'Source',['top','right','left','bottom'][i%4])
    assert.equal(validStudioDock({...classic,pinned:null,tree}),true)
  }
  assert.equal(groups(tree).length,9)
  for(const tab of classic.order.slice(1))tree=moveStudioTab(tree,tab,'Source','join')
  assert.equal(tree.kind,'tabs')
  assert.deepEqual(tree.tabs,classic.order)
})

test('resizing a nested pair respects sibling size, limits and saved parent proportions',()=>{
  const {dock}=importStudioLayout(nested)
  const resized=resizeStudioSplit(dock.tree,[1],0,.25)
  assert.deepEqual(resized.children[1].children.map(g=>g.weight),[2500,7500])
  assert.equal(resized.children[0],dock.tree.children[0])
  assert.equal(validStudioDock({...dock,tree:resized}),true)
  assert.deepEqual(resizeStudioSplit(resized,[1],0,42).children[1].children.map(g=>g.weight),[9000,1000])
  assert.equal(resizeStudioSplit(resized,[],0,NaN),resized)
})

test('reject incomplete trees, injected labels, unknown routes and unreasonable structures',()=>{
  const {dock}=importStudioLayout(nested)
  const active=groups(dock.tree)[0]
  for(const props of [{active:'Info'},{weight:0},{weight:0.5},{weight:'5'},{component:'<literal>'},
    {tabs:['Source','Source']},{tabs:[]},{active:'unknown'}]){
    const original={...active}
    Object.assign(active,props)
    assert.equal(validStudioDock(dock),false)
    for(const key of Object.keys(props))delete active[key]
    Object.assign(active,original)
  }
  assert.throws(()=>importStudioLayout(row(1,tabs(1,0,'unknown'))))
  let deep=tabs(1,0,'hex')
  for(let i=0;i<12;i++)deep=row(1,deep)
  assert.throws(()=>importStudioLayout(deep))
  assert.throws(()=>importStudioLayout(row(1,...Array.from({length:129},()=>tabs(1,0,'assembly')))))
})

test('linked display rows require exact text and location from the current document',()=>{
  const item={pseudocode:'one\r\n  two\nthree',instructions:[{address:'0x120',text:'example'}]}
  const line={tab:'Source',line:2,text:'  two'}
  const row={tab:'ASM',instruction:'0x0120',text:'example'}
  assert.deepEqual(matchStudioTarget(item,line),{tab:'Source',line:2})
  assert.deepEqual(matchStudioTarget(item,row),{tab:'ASM',instruction:'0x120'})
  assert.equal(matchStudioTarget({...item,instructions:[...item.instructions,{address:'0X0120',text:'other'}]},row),null)
  for(const invalid of [{...line,text:'two'}, {...line,line:3}, {...line,line:'2'}, {...row,text:'Example'},
    {...row,instruction:'0x121'}, {...row,tab:'Info'}, null])assert.equal(matchStudioTarget(item,invalid),null)
})

test('Only a verified lesson and unambiguous symbol can focus an original definition',()=>{
  const digest='a'.repeat(64)
  const file={file:'tickets.c',sha256:digest,text:'STEP unsigned fare(int count) { return count; }\n\nint main(void) {\n    return fare(3);\n}\n'}
  const catalog=[{address:'0x10',name:'fare'},{address:'0x20',name:'_main'}]
  const view=classroomLines(file,digest,catalog)
  assert.deepEqual(view.sections,[
    {name:'fare',address:'0x10',index:0,stop:1},
    {name:'main',address:'0x20',index:2,stop:5}
  ])
  assert.equal(classroomLines(file,'b'.repeat(64),catalog),null)
  assert.equal(classroomLines({...file,file:'../tickets.c'},digest,catalog),null)
  assert.equal(classroomLines(null,digest,catalog),null)
  assert.deepEqual(classroomLines(file,digest,[{...catalog[0],original_name:'other'}]).sections,[])
  assert.deepEqual(classroomLines(file,digest,[catalog[0],{...catalog[0],address:'0x30'}]).sections,[])
  assert.deepEqual(classroomLines(file,digest,[{...catalog[0],external:true}]).sections,[])
  assert.deepEqual(classroomLines({...file,text:file.text+file.text},digest,catalog).sections,[])
})

test('Museum classroom model covers the discount boundary and rejects incomplete inputs',()=>{
  assert.equal(museumFare(2,2).total,900)
  assert.deepEqual(museumFare(2,3),{adult:600,child:450,saving:200,total:850})
  assert.equal(museumFare(0,0).total,0)
  assert.equal(museumFare(99,99).total,44350)
  for(const v of [-1,100,0.1,NaN,'3',null]){
    assert.equal(museumFare(2,v),null)
    assert.equal(museumFare(v,2),null)
  }
})

test('Every accepted ticket pair agrees with the compiled museum lesson',
  {skip:process.platform==='win32'||spawnSync('cc',['--version']).status!==0},()=>{
    const root=fileURLToPath(new URL('../port/independent/',import.meta.url))
    const dir=mkdtempSync(join(tmpdir(),'rmx ticket totals '))
    try{
      const source=join(dir,'check.c'), exe=join(dir,'check')
      writeFileSync(source,[
        '#include <stdio.h>','#define main museum_main','#include "tickets.c"','#undef main',
        'int main(void){',
        '  for(unsigned a=0;a<100;a++) for(unsigned c=0;c<100;c++)',
        '    printf("%u %u %u %u\\n",adult_fare(a),child_fare(c),group_saving(a+c),admission(a,c));',
        '  return 0;',
        '}'
      ].join('\n'))
      execFileSync('cc',['-std=c11','-I',root,source,'-o',exe],{timeout:15000})
      const lines=execFileSync(exe,[],{encoding:'utf8',timeout:10000}).trim().split(/\r?\n/)
      assert.equal(lines.length,10000)
      lines.forEach((line,i)=>{
        const adults=Math.floor(i/100),children=i%100
        const {adult,child,saving,total}=museumFare(adults,children)
        assert.deepEqual(line.split(' ').map(Number),[adult,child,saving,total],adults+' adults + '+children+' children')
      })
    }finally{rmSync(dir,{recursive:true,force:true})}
  })
