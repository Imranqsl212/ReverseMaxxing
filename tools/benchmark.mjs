// Isolate model construction and shortest directed routes from browser rendering.
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {performance} from 'node:perf_hooks'
import os from 'node:os'
import assert from 'node:assert/strict'
const source=readFileSync(new URL('../port/map-model.js',import.meta.url),'utf8')
const M=runInNewContext(source+'\nRMXMapModel',{TextEncoder})
const address=i=>'0x'+i.toString(16)
const size=10000
const nodes=Array.from({length:size},(_,i)=>({
  name:'step_'+i, address:address(i), calls:i+1===size?[]:[address(i+1)]
}))
const fixture={format:'rmx-map-v1',entrypoint:'0x0',name:'chain',nodes}
const make=()=>M.model(fixture),g=make()
const path=()=>M.route(g,address(0),address(size-1))
assert.equal(path().length,size)
assert.equal(g.groups.length,1)
const measure=fn=>{
  for(let i=0;i<3;i++)fn()
  const times=[]
  for(let i=0;i<21;i++){
    const t=performance.now()
    const value=fn()
    times.push(performance.now()-t)
    assert.ok(value)
  }
  times.sort((a,b)=>a-b)
  return {median_ms:+times[10].toFixed(2),p95_ms:+times[19].toFixed(2)}
}
console.log(JSON.stringify({system:[process.platform,process.arch,os.cpus()[0]?.model,process.version],
  size, links:g.links, samples:21, construction:measure(make),route:measure(path)},null,2))
