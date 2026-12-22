// SPDX-License-Identifier: MIT
// The same parser runs in Studio and Reader. Documents are data only.
// Strict field lists keep local identifiers and future incompatible data out
// of feedback. This checks the interchange format, never the author's claims.
export const reviewByteLimit=128*1024

function check(ok){
  if(!ok)throw new TypeError('Invalid review document')
}
function fields(record,names){
  check(record!==null&&typeof record==='object'&&!Array.isArray(record))
  const keys=Object.keys(record)
  check(keys.length===names.length&&names.every(name=>Object.hasOwn(record,name)))
}
function text(s,limit,required=false){
  check(typeof s==='string'&&s.length<=limit&&(!required||s.trim().length>0)&&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ud800-\udfff]/u.test(s))
}
const id=s=>typeof s==='string'&&/^[a-f0-9]{32}$/.test(s)
const hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)
function parse(source,format){
  check(typeof source==='string'&&source.length<=reviewByteLimit&&new TextEncoder().encode(source).length<=reviewByteLimit)
  const doc=JSON.parse(source)
  check(doc?.format===format&&id(doc.id)&&Number.isSafeInteger(doc.revision)&&doc.revision>=1&&
    ['confirmed','disputed','unresolved'].includes(doc.decision))
  return doc
}

export function parseReview(source){
  const doc=parse(source,'rmx-evidence-v1')
  fields(doc,['format','id','revision','group','item','segment','refs','observation','interpretation','decision','example'])
  check(['sections','functions','imports','exports'].includes(doc.group))
  text(doc.item,512,true)
  text(doc.segment,128)
  text(doc.observation,2000)
  text(doc.interpretation,6000)
  check(Array.isArray(doc.refs)&&doc.refs.length===2)
  for(const ref of doc.refs){
    const keys=['sha256','engine','rva','size','digest','state']
    if(ref?.excerpt!==undefined){
      text(ref.excerpt,1500)
      keys.push('excerpt')
    }
    fields(ref,keys)
    check(hash(ref.sha256)&&(ref.digest===null||hash(ref.digest)))
    check(ref.rva===null||(typeof ref.rva==='string'&&/^0x[0-9a-fA-F]{1,16}$/.test(ref.rva)))
    check(ref.size===null||(Number.isSafeInteger(ref.size)&&ref.size>=0))
    check(['indexed','missing','ambiguous','stale','partial'].includes(ref.state))
    text(ref.engine,128)
  }
  if(doc.example!==null){
    fields(doc.example,['origin','input','a','b'])
    check(['user','fixture','prediction'].includes(doc.example.origin))
    for(const value of [doc.example.input,doc.example.a,doc.example.b])text(value,500)
  }
  return doc
}

// Older reports may call a reference indexed while omitting its location.
// Preserve the v1 document and display the limitation instead of silently
// upgrading an incomplete report. A locator is supplied by the author.
export function reportedReference(group,ref){
  const incomplete=ref.rva===null||!ref.engine.trim()||(group==='sections'&&!ref.digest)
  const state=ref.state==='indexed'&&incomplete?'partial':ref.state
  if(group==='functions'&&ref.excerpt?.startsWith('Source · L')){
    const [header,...rows]=ref.excerpt.split(/\r?\n/)
    const range=header.match(/^Source · L([1-9]\d{0,5}) · L([1-9]\d{0,5})–L([1-9]\d{0,5})$/)
    if(range){
      const [cited,first,last]=range.slice(1).map(Number)
      // A malformed range is still readable as plain author-supplied text.
      // Do not turn it into a labeled location or add it to a reply.
      if(first<=cited&&cited<=last&&last>first&&cited-first<=4&&last-cited<=4&&
        rows.length===last-first+1&&rows.every((s,i)=>s.startsWith('L'+(first+i)+' ')&&!s.includes('\r'))){
        const line=rows[cited-first].slice(('L'+cited+' ').length)
        if(line.trim())return {state,location:'Source · L'+cited,line,context:{cited,first,last,rows}}
      }
    }
  }
  const marker=group==='functions'&&ref.excerpt?.match(
    /^(Source · L[1-9]\d{0,5}|ASM · 0x[0-9a-fA-F]{1,16})(?:\r?\n([^\r\n]+)| · …)$/u)
  return {state,location:marker?.[1]||null,line:marker?.[2]??null}
}

export function parseFeedback(source){
  const doc=parse(source,'rmx-feedback-v1')
  fields(doc,['format','id','reviewId','revision','decision','text','hashes'])
  check(id(doc.reviewId)&&Array.isArray(doc.hashes)&&doc.hashes.length===2&&doc.hashes.every(hash))
  text(doc.text,4000,true)
  return doc
}

export function createFeedback(review,decision,text){
  const {id:reviewId,revision,refs}=parseReview(JSON.stringify(review))
  const id=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('')
  return parseFeedback(JSON.stringify({format:'rmx-feedback-v1',id,reviewId,revision,
    decision,text,hashes:refs.map(ref=>ref.sha256)}))
}
