// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { gzipSync } from 'node:zlib'
import { compare, exportRecord, method, parseCSV } from '../port/independent/web/width-model.js'

const read = name => readFileSync(new URL('../docs/width/' + name, import.meta.url))
const text = name => read(name).toString('utf8').replaceAll('\r\n','\n')

// Treat the fixture as data. No user-supplied instruction or code runs here.
function observations() {
  const literal = text('observations.js').match(/window\.RMX_WIDTH\s*=\s*(\{[\s\S]*\})\s*;?\s*$/)
  assert.ok(literal,'Expected a static, inspectable observation record')
  return JSON.parse(literal[1])
}

test('the separate binary32 model agrees with archived products and distinguishes three first matches', () => {
  // Execute only the pure function from our page. The archive and the inputs
  // of the example never supply executable JavaScript.
  const page = text('width.js')
  const start = page.indexOf('  function scalePair(')
  const end = page.indexOf('  function scaleExample(')
  assert.ok(start > 0 && end > start)
  const pair = runInNewContext(page.slice(start,end) + '\nscalePair')
  const rows = v => structuredClone(pair(String(v)).rows)
  assert.deepEqual(rows(10),[[10,11],[10,11],[8,8.800000190734863],[8,8]])
  assert.equal(rows(9)[2][0],7.200000286102295)
  assert.equal(rows(11)[2][1],9.600000381469727)
  for (const [first,match,out] of [[10,3,8],[10485763,2,8388611],[16777216,1,13421773]]) {
    assert.equal(pair(String(first)).match,match)
    assert.deepEqual(rows(first)[3],[out,out])
  }
  assert.equal(pair('11').match,-1)
  assert.deepEqual(rows(0)[0],[0,1])
  assert.deepEqual(rows(2147483646)[0],[2147483646,2147483647])
  for (const value of [null,'','01','-1','3.5','1e2','2147483647','4294967296',' 9','10px'])
    assert.equal(pair(value),null)
  const guide = text('VERIFY.md')
  assert.ok(guide.includes('supertuxkart_1.4+dfsg-5+b1_amd64.deb'))
  assert.ok(guide.includes('16f07bf6e04f0dbab0ea451e232fe8f67682a0917a8dab9df1c1e312610083bf'))
  assert.ok(guide.includes("bytes.fromhex('3f4ccccd')"))
  assert.ok(!text('observations.js').includes('SuperTuxKart'))
})

test('desktop report and downloadable CSV agree with the Studio sample used in the browser', () => {
  const {variants} = observations()
  const {A,B} = variants
  const csv = parseCSV(text('observations.csv'))
  assert.deepEqual(Object.keys(csv.variants).sort(),['A','A_prime','B'])
  for (const [id,v] of Object.entries(variants))
    assert.deepEqual(csv.variants[id].rows,v.rows.map(row=>row.map(String)))
  assert.deepEqual(JSON.parse(text('selected.json')),exportRecord(A,B,compare(A,B,8,255),9))
})

test('the teaching export reconciles 744 recorded widths with both the source and Studio', () => {
  const { version, method: versionedMethod, variants } = observations()
  assert.equal(version,1)
  assert.equal(versionedMethod,method)
  assert.match(text('fixture.py'),/return \(3u \* w \+ BIAS\) \/ 4u;/)
  const { A, B, A_prime } = variants
  for (const variant of [A,B,A_prime]) {
    assert.equal(variant.rows.length,248)
    assert.equal(variant.model.bits,32)
    assert.equal(variant.model.signed,false)
    const bias = variant === B ? 2n : 0n
    for (let i=0;i<248;i++) {
      const [width,out] = variant.rows[i]
      assert.equal(BigInt(width),BigInt(i+8))
      assert.equal(BigInt(out),(3n * BigInt(width) + bias) / 4n)
    }
    assert.ok(Object.keys(variant.files).length >= 2)
    for (const digest of Object.values(variant.files)) assert.match(digest,/^[a-f0-9]{64}$/)
    for (const key of ['source','caller','callee','site','listing','origin']) {
      assert.equal(typeof variant.evidence[key], 'string',key)
      assert.ok(variant.evidence[key].trim().length,key)
    }
    const {evidence,files,model} = variant
    assert.equal(evidence.link.status,'linked')
    assert.equal(evidence.link.callerModule,files.thumbnail)
    assert.equal(evidence.link.calleeModule,files['libsize.dylib'])
    assert.equal(evidence.link.callRva,evidence.site)
    assert.match(evidence.origin,/Ghidra High P-code/)
    assert.ok(evidence.listing.includes(evidence.callee))
    assert.equal(evidence.anchors.length,model.steps.length)
    for (const [i,{opcode,rva}] of evidence.anchors.entries()) {
      if (opcode==='identity') {
        assert.deepEqual(model.steps[i],['add','0'])
        assert.equal(rva,null)
      } else {
        assert.ok(evidence.listing.split('\n').some(line=>line.startsWith(rva+' ')))
      }
    }
  }
  assert.notDeepEqual(A.files,A_prime.files)
  assert.notDeepEqual(A.files,B.files)
  for (const other of [B,A_prime]) {
    const result = compare(A,other,8,255)
    assert.deepEqual(result.issues,[])
    assert.equal(result.different,other===B ? 124 : 0)
    assert.equal(result.first,other===B ? '9' : null)
    assert.equal(result.matched,other===B ? 124 : 248)
    assert.ok(result.rows.every(r=>r.origin==='observed' && r.traceA.at(-1)===r.a && r.traceB.at(-1)===r.b))
    const receipt = exportRecord(A,other,result,9)
    assert.equal(receipt.method,versionedMethod)
    assert.deepEqual(receipt.selected,result.rows[1])
    assert.deepEqual(receipt.domain,['8','255'])
    assert.equal(receipt.unit,'px')
  }
  const {rows} = compare(A,B,9,11)
  assert.deepEqual([rows[0].traceA,rows[0].traceB],[['27','27','6'],['27','29','7']])
  assert.deepEqual([rows[2].traceA,rows[2].traceB],[['33','33','8'],['33','35','8']])
})

test('a conflicting record, a gap or a missing model never passes as a verified comparison', () => {
  const { A,B } = observations().variants
  const wrong = structuredClone(B)
  wrong.rows[1][1] = 6
  const conflict = compare(A,wrong,8,255)
  assert.ok(conflict.issues.includes('model-conflict'))
  assert.equal(conflict.rows[1].b,'6')
  assert.equal(conflict.rows[1].traceB.at(-1),'7')
  const partial = compare(A,{...B,rows:B.rows.slice(1)},8,255)
  assert.equal(partial.unknown,1)
  assert.equal(partial.rows[0].origin,'unknown')
  assert.equal(partial.rows[0].b,null)
  assert.ok(compare(A,{...B,model:null},8,255).issues.includes('missing-model'))
})

test('the file viewer uses Studio, local assets, bounded sharing and a sub-MiB first load', t => {
  const html = text('index.html')
  const scripts = [...html.matchAll(/<script src="([^"]+)" defer>/g)].map(m=>m[1])
  assert.deepEqual(scripts,['studio.js','observations.js','width.js'])
  const core = readFileSync(new URL('../port/independent/web/width-model.js',import.meta.url),'utf8')
  assert.ok(text('studio.js').includes(core.replaceAll('\r\n','\n').replace(/^export /gm,'')),
    'Run node tools/site.mjs --refresh after changing the comparison engine')
  assert.match(text('width.js'),/studio\.compare\(/)
  assert.match(text('width.js'),/studio\.exportRecord\(/)
  assert.doesNotMatch(text('width.js'),/\b(?:fetch|eval|localStorage|sessionStorage|innerHTML|XMLHttpRequest)\b/)
  assert.match(html,/default-src 'none'; script-src 'self'/)
  const files = ['index.html','width.css',...scripts,'../site/media/mark.svg','../site/media/favicon.svg',
    '../site/fonts/InterUIMixVar.woff2','../site/fonts/JetBrainsMonoUIMixVar.woff2']
  const size = files.reduce((sum,name)=>sum+gzipSync(read(name)).length,0)
  t.diagnostic('Initial resources (gzip, fonts included) ' + size + ' bytes')
  assert.ok(size < 1024 * 1024)
})

test('Studio health, native bundle and comparison footer agree on the preview build',()=>{
  const source=path=>readFileSync(new URL('../port/'+path,import.meta.url),'utf8')
  const native=source('Info.plist').match(/<key>CFBundleVersion<\/key>\s*<string>(\d+)<\/string>/)
  const service=source('independent/service/app.py').match(/"build":\s*(\d+)/)
  assert.equal(native?.[1],'24')
  assert.equal(service?.[1],native[1])
  assert.ok(source('independent/web/app.js').includes('ReverseMaxxing Studio '+native[1]))
})
