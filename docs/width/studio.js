// Generated from port/independent/web/width-model.js via node tools/site.mjs --refresh
(() => {
'use strict'
// SPDX-License-Identifier: MIT
// A finite, side-effect-free interpreter for a declared integer pipeline.
// This module never compiles, evaluates or executes an input file or string.
const method='studio-width/1'
const cap=4096, Max=(1n<<64n)-1n, Min=-(1n<<63n)
const hex64=value=>typeof value==='string'&&/^[a-f0-9]{64}$/i.test(value)
const fail=msg=>{throw new Error(msg)}
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k)
function integer(v){
  if(typeof v==='number'&&Number.isSafeInteger(v))return BigInt(v)
  if(typeof v==='string'&&/^(?:0|-?[1-9]\d{0,19})$/.test(v)){
    const x=BigInt(v)
    if(x>=Min&&x<=Max)return x
  }
  fail('Expected an exact decimal integer within 64 bits.')
}
function observe(rows=[]){
  if(!Array.isArray(rows)||rows.length>cap)fail('Use at most 4096 observations per build.')
  const map=new Map()
  for(const pair of rows){
    if(!Array.isArray(pair)||pair.length!==2)fail('Each observation needs one input and one output.')
    const x=integer(pair[0]).toString(), y=integer(pair[1]).toString()
    if(map.has(x))fail('Duplicate observation for one build and input.')
    map.set(x,y)
  }
  return map
}
function parseCSV(text){
  if(typeof text!=='string'||text.length>1024*1024||new TextEncoder().encode(text).byteLength>1024*1024)fail('Use a CSV up to 1 MiB.')
  const lines=text.replace(/^\uFEFF/,'').trim().split(/\r?\n/)
  if(lines.shift()!=='build,input,output,unit')fail('Expected build,input,output,unit.')
  const variants=Object.create(null)
  let unit='',count=0
  for(const line of lines){
    const fields=line.split(',').map(f=>f.trim()), [id,x,y,u]=fields
    if(fields.length!==4||!/^[\p{L}\p{N}._-]{1,64}$/u.test(id)||['__proto__','prototype','constructor'].includes(id)||
       !/^[\p{L}%][\p{L}\p{N}%_/-]{0,15}$/u.test(u))fail('Use a short build ID and unit without quotes or spaces.')
    if(unit&&u!==unit)fail('All observations must use the same unit.')
    unit=u
    if(!own(variants,id)){
      if(++count>16)fail('Use at most 16 builds.')
      variants[id]={id,rows:[]}
    }
    variants[id].rows.push([integer(x).toString(),integer(y).toString()])
  }
  if(count<2)fail('Provide observations for at least two builds.')
  for(const v of Object.values(variants))observe(v.rows)
  return {version:1,method,unit,variants}
}
function compile(m){
  if(!m||![8,16,32,64].includes(m.bits)||typeof m.signed!=='boolean'||
    !Array.isArray(m.steps)||!m.steps.length||m.steps.length>32||
    Object.keys(m).some(k=>!['bits','signed','steps'].includes(k)))return null
  const {bits,signed}=m
  const wrap=signed?x=>BigInt.asIntN(bits,x):x=>BigInt.asUintN(bits,x)
  const steps=[]
  for(const s of m.steps){
    if(!Array.isArray(s)||s.length!==2||!['add','mul','sub','div','shr','shl','and','xor','or'].includes(s[0]))return null
    let k
    try{k=integer(s[1])}catch{return null}
    if(k!==wrap(k)||(s[0]==='div'&&k===0n)||(['shr','shl'].includes(s[0])&&(k<0n||k>=BigInt(bits))))return null
    steps.push([s[0],k])
  }
  return input=>{
    let v=input
    if(wrap(v)!==v)return null
    const trace=[]
    for(const [op,k] of steps){
      // Explicit bit-vector semantics. Signed divide truncates toward zero.
      if(op==='div'&&signed&&v===-(1n<<BigInt(bits-1))&&k===-1n)return null
      switch(op){
        case 'mul':v*=k;break
        case 'add':v+=k;break
        case 'sub':v-=k;break
        case 'div':v/=k;break
        case 'shr':v>>=k;break
        case 'shl':v<<=k;break
        case 'and':v&=k;break
        case 'xor':v^=k;break
        case 'or':v|=k;break
      }
      v=wrap(v)
      trace.push(v.toString())
    }
    return trace
  }
}
function prepare(v,issues){
  if(!v||typeof v!=='object')fail('Missing build.')
  const obs=observe(v.rows),evaluate=compile(v.model)
  if(!evaluate)issues.add(v.model==null?'missing-model':'unsupported-model')
  const link=v.evidence?.link
  if(link&&(!hex64(link.callerModule)||!hex64(link.calleeModule)||
    ![link.callerModule,link.calleeModule].every(h=>Object.values(v.files||{}).includes(h))||
    typeof link.callRva!=='string'||typeof link.entryRva!=='string'||
    !/^0x[0-9a-f]{1,16}$/i.test(link.callRva)||!/^0x[0-9a-f]{1,16}$/i.test(link.entryRva)||
    link.status!=='linked')){
    issues.add('unverified-link')
    return {obs,evaluate:null}
  }
  return {obs,evaluate}
}
function compare(left,right,lo,hi){
  const start=integer(lo),end=integer(hi)
  if(start>end||end-start>=BigInt(cap))fail('Select an increasing range of 1 to 4096 integers.')
  if(left?.unit&&right?.unit&&left.unit!==right.unit)fail('Units must match.')
  const issues=new Set(),a=prepare(left,issues),b=prepare(right,issues)
  const rows=[]
  let matched=0,different=0,unknown=0,first=null
  // Never fill gaps in an imported series with predictions. Predictions and
  // observations must remain separately inspectable even when they disagree.
  const recorded=!!(a.obs.size||b.obs.size)
  for(let x=start;x<=end;x++){
    const input=String(x)
    const ta=a.evaluate?.(x),tb=b.evaluate?.(x)
    const pa=ta?.at(-1)??null,pb=tb?.at(-1)??null
    const va=recorded?a.obs.get(input)??null:pa,vb=recorded?b.obs.get(input)??null:pb
    const conflict=(va!==null&&pa!==null&&va!==pa)||(vb!==null&&pb!==null&&vb!==pb)
    const kind=va===null||vb===null?'unknown':va===vb?'equal':'different'
    const origin=kind==='unknown'?'unknown':recorded?'observed':'model'
    const error=conflict?'model-conflict':kind==='unknown'&&recorded?'incomplete-observations':
      (a.evaluate&&!ta||b.evaluate&&!tb)?'unsupported-model':''
    if(error)issues.add(error)
    if(kind==='equal')matched++
    else if(kind==='different'){different++;first??=input}
    else unknown++
    rows.push({input,a:va,b:vb,traceA:ta||[],traceB:tb||[],origin,kind,error})
  }
  return {rows,matched,different,unknown,first,issues:[...issues]}
}
function publicSide(v,side){
  const modules=[...new Set(Object.values(v.files||{}).filter(hex64))].sort()
  const m=compile(v.model)?{bits:v.model.bits,signed:v.model.signed,
    steps:v.model.steps.map(([op,k])=>[op,String(k)])}:null
  const link=v.evidence?.link
  const safeLink=link&&modules.includes(link.callerModule)&&modules.includes(link.calleeModule)&&
    [link.callRva,link.entryRva].every(x=>typeof x==='string'&&/^0x[0-9a-f]{1,16}$/i.test(x))?
    {callerModule:link.callerModule,callRva:link.callRva,calleeModule:link.calleeModule,entryRva:link.entryRva,
      status:link.status==='linked'?'declared':'unverified'}:null
  if(safeLink){
    if(typeof link.useRva==='string'&&/^0x[0-9a-f]{1,16}$/i.test(link.useRva))safeLink.useRva=link.useRva
    if(Number.isInteger(link.useSlot)&&link.useSlot>0&&link.useSlot<=64)safeLink.useSlot=link.useSlot
    if(link.parameterView==='arm64-x0-low32')safeLink.parameterView=link.parameterView
    const anchors=v.evidence.anchors
    if(m&&Array.isArray(anchors)&&anchors.length===m.steps.length)
      safeLink.operationRVAs=anchors.map(a=>typeof a?.rva==='string'&&/^0x[0-9a-f]{1,16}$/i.test(a.rva)?a.rva:null)
  }
  return {side,modules,model:m,link:safeLink}
}
function exportRecord(left,right,comparison,selectedInput,unit='px'){
  const domain=[comparison.rows[0].input,comparison.rows.at(-1).input]
  const checked=compare(left,right,...domain)
  const selected=checked.rows.find(r=>r.input===String(selectedInput))
  if(!selected)fail('Selection is outside the checked range.')
  return {version:1,method,domain,unit:['px','ms','s','samples','frames','bytes','pt','%','subpixels'].includes(unit)?unit:'other',
    builds:[publicSide(left,'A'),publicSide(right,'B')],selected,
    summary:{equal:checked.matched,different:checked.different,unknown:checked.unknown,
      firstObservedOrPredictedDifference:checked.first,issues:checked.issues},
    dependencies:['ordered module hashes within each side','declared integer models','paired inputs and observed values'],
    assumptions:['Single integer input','Wrap after each operation','Integer division truncates toward zero',
      'Only the stated finite interval was checked','Imported observations and link metadata are supplied by the author'],
    verification:checked.issues.length?'partial':selected.origin==='observed'?'checked-against-observations':'model-only'}
}

window.RMX_WIDTH_COMPARE = {method, compare, exportRecord}
})()
