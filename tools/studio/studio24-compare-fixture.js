// SPDX-License-Identifier: MIT
// Local API fixture for the real comparison workspace in studio24-ui.cjs.
import {createDeep} from '/web/deep.js'

export function mount(root,React){
  const a='a'.repeat(32),b='b'.repeat(32)
  const before={module:'1'.repeat(64),rva:'0x10',name:'current',module_name:'current.bin'}
  const after={module:'2'.repeat(64),rva:'0x20',name:'other',module_name:'other.bin'}
  const projects=[{id:a,name:'Current'},{id:b,name:'Other'}]
  const summary={id:a,name:'Current',status:'complete',phase:'summary',indexed:true,ready:true,
    known:1,successful:1,partial:0,errors:0,skipped:0,remaining:0,links:0,unresolved:0,
    executable:1,covered:1,unknown:0,overlap:0,gap_count:0,files:1,bytes:1,modules:1,loaded:1,reused:0}
  const pair={current:a,other:b,support:null}
  const match={before,after,status:'review',differences:[]}
  async function api(url){
    const parsed=new URL(url,location.origin),path=parsed.pathname,q=parsed.searchParams
    if(path==='/deep')return {active:a,projects}
    if(path==='/deep/'+a)return summary
    if(path.endsWith('/functions'))return {items:[],start:1,total:0,next:null}
    if(path.endsWith('/performance')){
      const current={time:10,cpu_percent:null,peak_memory_bytes:1024,disk_free_bytes:4096,
        index_bytes:2048,logical_module_bytes:512,reused_modules:0,processed_bodies:1,
        recorded_jobs:2,recorded_job_ms:12}
      return {current,history:[current]}
    }
    if(path.endsWith('/compare-inventory')){
      const side=q.get('side')
      return {projects:pair,side,catalogs_ready:true,
        items:[{...(side==='before'?before:after),name:side==='before'?'removed':'added'}],next:null}
    }
    if(path.endsWith('/compare')){
      if(q.has('module'))return {projects:pair,...match,alternatives:[],truncated:false,
        replay:{status:'absent'},explanation:{bytes:{status:'different',
          first:{offset:'0x0',before:'0x1',after:'0x2'}},
          structure:{status:'different'},behavior:{status:'absent'}}}
      return {projects:pair,items:[match],start:1,total:1,next:null}
    }
    if(path.endsWith('/function')){
      const current=path.includes(a)
      return {function:current?before:after,body:{pseudocode:current?'int current(void)':'int other(void)',
        instructions:[{address:'0x100',bytes:current?'01':'02',text:'RET'}]}}
    }
    throw Error('Unexpected fixture request: '+url)
  }
  const Deep=createDeep(React,{api,uiText:en=>en,notify:()=>{},download:()=>{}})
  root.render(React.createElement(Deep))
}
