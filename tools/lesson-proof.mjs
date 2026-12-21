// SPDX-License-Identifier: MIT
// The offline site only reads the reviewed record. Native checks are opt-in.
import {readFileSync, writeFileSync, mkdtempSync, rmSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import assert from 'node:assert/strict'

const root = fileURLToPath(new URL('../',import.meta.url))
const read = path => readFileSync(join(root,path),'utf8').replace(/\r\n/g,'\n')
const recordPath = 'shared/lessons/evidence.json'
const modulePath = 'port/independent/web/playground-lab.js'
const sourceHashes = {
  pixel: '15d273099abfa5fcb393bb41c0236d8ae7f44bedeb78aaa49c26b2d653751292',
  poster: '7ca107059154d2a382d2df9b14544dd17d4f2a3d225152118abae4b60ba8529a'
}
const names = Object.keys(sourceHashes)
const cases = {
  pixel: [[240,130,75],[255,207,104],[49,142,155],[30,50,70],[0,0,0],[255,255,255],[255,0,0],[0,255,0],[0,0,255],[240,131,75],[240,150,75],[240,180,75]],
  poster: [[157,157],[157,158],[157,156],[157,128],[157,200],[211,157],[115,157],[46,157],[0,0],[0,1],[254,255],[255,255]]
}
function reviewedSources() {
  return Object.fromEntries(names.map(id => {
    const file = id+'.c', source = read('shared/lessons/'+file)
    const sha256 = createHash('sha256').update(source).digest('hex')
    assert.equal(sha256,sourceHashes[id],'Review '+file+' before refreshing its teaching record.')
    return [id,{file,source,sha256}]
  }))
}
const command = (dir,bin,args) => execFileSync(bin,args,{cwd:dir,timeout:20000,encoding:'utf8',maxBuffer:1024*1024}).replace(/\r\n/g,'\n')
const flags = ['-O1','-gline-tables-only','-fno-discard-value-names','-S','-emit-llvm']

function capture(dir,file) {
  const ir = command(dir,'clang',[...flags,file,'-o','-'])
  const locations = new Map([...ir.matchAll(/^!(\d+) = !DILocation\(line: (\d+)/gm)].map(([,id,n])=>[id,Number(n)||null]))
  const instructions = [...ir.matchAll(/^  (.+?), !dbg !(\d+)$/gm)].map(([,text,id])=>({text,line:locations.get(id)??null}))
  const target = ir.match(/^target triple = "([^"]+)"/m)?.[1]
  assert.ok(target && instructions.length,'No compiler evidence found for '+file)
  return {target,instructions}
}

function native(dir,samples) {
  const rows = []
  for (const id of names) {
    for (const inputs of samples[id]) {
      assert.equal(inputs.length,id==='pixel'?3:2)
      assert.ok(inputs.every(value=>Number.isInteger(value)&&value>=0&&value<=255))
      rows.push('    printf("%u\\n", '+(id==='pixel'?'grayscale':'poster')+'('+inputs.join(', ')+'));')
    }
  }
  const harness = ['#include <stdio.h>',
    'unsigned grayscale(unsigned, unsigned, unsigned);','unsigned poster(unsigned, unsigned);',
    'int main(void) {', ...rows, '    return 0;', '}',''].join('\n')
  writeFileSync(join(dir,'samples.c'),harness)
  const program = join(dir,process.platform==='win32'?'samples.exe':'samples')
  command(dir,'clang',['-O1','pixel.c','poster.c','samples.c','-o',program])
  const results = command(dir,program,[]).trim().split('\n').map(Number)
  assert.equal(results.length,rows.length)
  assert.ok(results.every(value=>Number.isInteger(value)&&value>=0&&value<=255))
  let i = 0
  return Object.fromEntries(names.map(id=>[id,samples[id].map(inputs=>({inputs,output:results[i++]}))]))
}
function withSources(perform) {
  const sources = reviewedSources()
  const dir = mkdtempSync(join(tmpdir(),'rmx-pixel-'))
  try {
    for(const {file,source} of Object.values(sources)) writeFileSync(join(dir,file),source)
    return perform(dir,sources)
  } finally {
    rmSync(dir,{recursive:true,force:true})
  }
}
function moduleWithRecord(data) {
  const original = read(modulePath)
  const marker = /\/\/ BEGIN LESSON RECORD\nconst recorded = [\s\S]+?\n\/\/ END LESSON RECORD/
  assert.ok(marker.test(original),'Missing embedded evidence marker')
  return original.replace(marker,()=>'// BEGIN LESSON RECORD\nconst recorded = '+JSON.stringify(data)+'\n// END LESSON RECORD')
}
function validate(data) {
  assert.equal(data.format,'rmx-pixel-v1')
  assert.match(data.compiler,/^(?:Apple )?clang version [0-9][a-zA-Z0-9 .()+-]{1,100}$/)
  assert.deepEqual(data.flags,flags)
  const expected = reviewedSources()
  for(const id of names) {
    const {file,source,sha256,target,instructions,observations} = data.examples[id]
    assert.deepEqual({file,source,sha256},expected[id])
    assert.match(target,/^[-A-Za-z0-9._]+$/)
    assert.deepEqual(instructions.map(row=>row.line),id==='pixel'?[4,5,6,6,7,7]:[4,null,8],'Compiler changed. Review the links to '+file+' before saving.')
    const ops = id==='pixel'?['mul','mul','add','add','udiv','ret']:['icmp ult','select','ret']
    for(const [i,{text,line}] of instructions.entries()) {
      assert.ok(line===null||source.split('\n')[line-1]?.trim())
      assert.ok(text.split(' = ').at(-1).startsWith(ops[i]+' '),'Check the compiler operation in '+file)
      assert.doesNotMatch(text,/[\r\n\\/<>"']/)
    }
    assert.deepEqual(observations.map(row=>row.inputs),cases[id])
    for(const {inputs:[a,b,c],output} of observations) {
      assert.equal(output,id==='pixel'?Math.trunc((3*a+6*b+c)/10):a>=b?255:0)
    }
  }
}
export function checkLessonRecord() {
  const data = JSON.parse(read(recordPath))
  validate(data)
  assert.equal(moduleWithRecord(data),read(modulePath),'Embedded lesson record differs from '+recordPath)
  return data
}
function record() {
  const data = withSources((dir,sources)=>{
    const compiler = command(dir,'clang',['--version']).split('\n')[0]
    const observations = native(dir,cases)
    const examples = Object.fromEntries(names.map(id=>[id,{
      ...sources[id],...capture(dir,sources[id].file),observations:observations[id]
    }]))
    return {format:'rmx-pixel-v1',compiler,flags,examples}
  })
  validate(data)
  const text = moduleWithRecord(data)
  writeFileSync(join(root,recordPath),JSON.stringify(data,null,2)+'\n')
  writeFileSync(join(root,modulePath),text)
}

async function verifyNative() {
  const {lessonTrace} = await import('../port/independent/web/playground-lab.js')
  const samples = {pixel:[...cases.pixel],poster:[...cases.poster]}
  for(let i=0;i<=255;i++) {
    samples.pixel.push([255-i,i,(i*19)%256])
    samples.poster.push([i,i],[i,Math.min(255,i+1)],[i,Math.max(0,i-1)])
  }
  const observed = withSources(dir=>native(dir,samples))
  let count = 0
  for(const id of names) {
    for(const {inputs,output} of observed[id]) {
      assert.equal(lessonTrace(id,inputs).output,output,id+' '+inputs)
      count++
    }
  }
  console.log('Native results agree with the offline calculations on '+count+' classroom inputs.')
}
if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const action = process.argv[2]||'--check'
  assert.ok(['--record','--check','--verify-native'].includes(action),'Use --check, --record or --verify-native')
  if(action==='--record') record()
  checkLessonRecord()
  console.log('Pixel Lab source hashes, compiler references, 24 observations and embedded data agree.')
  if(action==='--verify-native') await verifyNative()
}
