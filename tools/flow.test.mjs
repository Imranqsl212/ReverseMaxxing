// SPDX-License-Identifier: MIT
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {buildFlow,edgePath} from '../port/independent/web/flow.js'

const node=i=>({id:String(i),address:'0x'+(0x1000+i).toString(16),instructions:[]})
const edge=(a,b,label='flow')=>({source:String(a),target:String(b),label})

test('CFG preserves branch labels, ranks joins below both paths, and never treats calls as branches',()=>{
  const m=buildFlow({address:'0x1000',calls:['0x1009'],cfg:{nodes:[0,1,2,3].map(node),
    edges:[edge(0,1,'true'),edge(0,2,'false'),edge(1,3),edge(2,3)]}})
  assert.deepEqual(m.nodes.map(n=>n.rank),[0,1,1,2])
  assert.deepEqual(m.nodes[0].out.map(e=>e.label),['true','false'])
  assert.deepEqual(m.nodes[3].in.map(e=>e.from),[1,2])
  assert.notEqual(m.nodes[1].x,m.nodes[2].x)
  assert.equal(m.edges.length,4)
  assert.equal(m.partial,false)
})

test('cycles, self-edges and disconnected blocks have stable finite SVG routes',()=>{
  const m=buildFlow({address:'0x01002',cfg:{nodes:[0,1,2,3].map(node),
    edges:[edge(0,1),edge(1,2),edge(2,0),edge(3,3)]}})
  assert.equal(m.entry,2)
  assert.equal(m.edges.filter(e=>e.loop).length,2)
  for(const e of m.edges){
    const path=edgePath(m.nodes[e.from],m.nodes[e.to],e)
    assert.match(path,/^M/)
    assert.doesNotMatch(path,/NaN|undefined|Infinity/)
  }
})

test('fallback uses exact 64-bit addresses and retains only instructions in each block',()=>{
  const a='0xfffffffffffffff0',b='0xfffffffffffffff1',c='0xfffffffffffffff2'
  const m=buildFlow({address:a,blocks:[{address:a,end:a,successors:[b]},{address:b,end:b}],
    instructions:[{address:c},{address:b},{address:a}]})
  assert.equal(m.high,false)
  assert.deepEqual(m.nodes.map(n=>n.body),[[{address:a}],[{address:b}]])
  assert.equal(m.edges[0].label,'flow')
  assert.equal(m.partial,false)
})

test('large or partial graphs remain bounded and do not create missing blocks',()=>{
  const m=buildFlow({cfg:{nodes:Array.from({length:2048},(_,i)=>node(i)),
    edges:[...Array.from({length:1024},(_,i)=>edge(i,i+1)),edge(0,77,'<img>')]}})
  assert.equal(m.nodes.length,1024)
  assert.equal(m.nodes.at(-1).rank,1023)
  assert.equal(m.edges.length,1024)
  assert.equal(m.edges.at(-1).label,'flow')
  assert.ok(m.partial)
  assert.deepEqual(buildFlow({cfg:{nodes:[null,node(0),node(0)],edges:[{}]}}).edges,[])
  assert.ok(buildFlow({blocks:[{address:'0x1',successors:['0xff']}]}).partial)
})
