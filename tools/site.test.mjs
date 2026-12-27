// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync,mkdtempSync,rmSync,existsSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import profile from './browser/profile.cjs'
const root = fileURLToPath(new URL('../',import.meta.url))
const folder = 'ReverseMaxxing-site'
function run(...args) {
  const p = spawnSync(process.execPath,[join(root,'tools/site.mjs'),...args],
    {encoding:'utf8',timeout:60000})
  if (p.error) throw p.error
  return p
}
function isolated(t) {
  const path = mkdtempSync(join(tmpdir(),'rmx-site-'))
  t.after(()=>rmSync(path,{recursive:true,force:true}))
  return path
}
function read(dir,name) { return readFileSync(join(dir,folder,name)) }
function good(...args) {
  const p = run(...args)
  assert.equal(p.status,0,p.stderr)
  assert.match(p.stdout,/Validated 29 static files/)
}
function invalid(expected,...args) {
  const p = run(...args)
  assert.notEqual(p.status,0)
  assert.match(p.stderr,expected)
}

test('Browser page startup keeps the context options, reports errors and never retries a stalled page',async()=>{
  const options={offline:true,reducedMotion:'reduce'}
  const page={}
  let calls=0
  const create=async result=>profile.freshPage({newPage(actual) {
    calls++
    assert.equal(actual,options)
    return result()
  }},options,8)
  assert.equal(await create(()=>Promise.resolve(page)),page)
  const refusal=Error('New tab rejected')
  await assert.rejects(create(()=>Promise.reject(refusal)),error=>error===refusal)
  await assert.rejects(create(()=>{throw refusal}),error=>error===refusal)
  await assert.rejects(create(()=>new Promise(()=>{})),/browser\.newPage did not finish within 8 ms/)
  assert.equal(calls,4)
})

function assetReferences(html) {
  return html
    .replace('<link rel="canonical" href="https://imranqsl212.github.io/ReverseMaxxing/">','')
    .replace(/<a\b[^>]*? href="https:\/\/github\.com\/Imranqsl212\/ReverseMaxxing(?:\/blob\/main\/(?:docs\/(?:README|BUILD)|CONTRIBUTING)\.md)?"[^>]*>/g,'')
    .replace(/<a\b[^>]*? href="https:\/\/github\.com\/Imranqsl212\/ReverseMaxxing\/releases\/(?:tag|download)\/v2\.0\.0-rc\.2[^"]*"[^>]*>/g,'')
    .replace(/<a\b[^>]*? href="https:\/\/github\.com\/Imranqsl212\/ReverseMaxxing\/releases\/(?:tag|download)\/studio-v2\.0\.0-next\.21[^"]*"[^>]*>/g,'')
}

test('Sharing uses one fixed project URL. Only deliberate navigation may leave the page',()=>{
  const html = readFileSync(join(root,'docs/site/index.html'),'utf8')
  const publicPage = 'https://imranqsl212.github.io/ReverseMaxxing/'
  const repo = 'https://github.com/Imranqsl212/ReverseMaxxing'
  assert.ok(html.includes('<link rel="canonical" href="'+publicPage+'">'))
  assert.ok(html.includes('property="og:url" content="'+publicPage+'"'))
  for (const image of ['property="og:image"','name="twitter:image"']) {
    assert.ok(html.includes(image+' content="'+publicPage+'media/social.png"'))
  }
  for (const path of ['','/blob/main/CONTRIBUTING.md','/blob/main/docs/BUILD.md','/blob/main/docs/README.md']) {
    assert.ok(html.includes('href="'+repo+path+'"'))
  }
  assert.doesNotMatch(assetReferences(html),/(?:src|href|poster)="(?:https?:|\/)/)
  assert.match(html,/href="#challenge"/)
  assert.match(html,/data-copy/)
  assert.match(html,/download="ReverseMaxxing-demo\.html"/)
  assert.match(html,/href="media\/favicon\.svg"/)
  assert.match(html,/script-src 'self'; style-src 'self'; font-src 'self'; media-src 'self'; img-src 'self'/)
  assert.match(html,/name="referrer" content="no-referrer"/)
  assert.equal((html.match(/<details\b/g)||[]).length,5)
})

test('The challenge shows the actual lines of the C filter',()=>{
  const html = readFileSync(join(root,'docs/site/index.html'),'utf8')
  const source = readFileSync(join(root,'shared/lessons/pixel.c'),'utf8')
  const snippet = html.match(/<div class="trace">[\s\S]*?<code>([\s\S]+?)<\/code>/)[1].replace(/<[^>]+>/g,'')
  const lines = s=>s.trim().split(/\r?\n/).map(line=>line.trim())
  assert.deepEqual(lines(snippet),lines(source.match(/unsigned grayscale[^{}]+\{([^{}]+)\}/)[1]))
})

test('Studio leads the page and the browser opens the map with an explicit scope',()=>{
  const html=readFileSync(join(root,'docs/site/index.html'),'utf8')
  const hero=html.slice(html.indexOf('<section class="hero"'),html.indexOf('</section>'))
  assert.match(hero,/Reverse engineering/)
  assert.match(hero,/PE, ELF and Mach-O/)
  assert.match(hero,/media\/studio\.png/)
  assert.match(hero,/href="\.\.\/demo\/index\.html#en" data-lesson="map"/)
  assert.match(hero,/href="\.\.\/width\/index\.html" data-width-link/)
  assert.match(hero,/thumbnails, map and Pixel Lab/)
  assert.doesNotMatch(hero,/class="sample"/)
  assert.ok(html.indexOf('id="editions"')<html.indexOf('id="pixel-lab"'))
})

test('Main navigation prioritizes Studio Next downloads and the call map, with challenge and playback inside Pixel Lab',()=>{
  const html=readFileSync(join(root,'docs/site/index.html'),'utf8')
  const nav=html.match(/<nav\b[^>]*>([\s\S]*?)<\/nav>/)[1]
  const targets=[...nav.matchAll(/href="#([^"]+)"/g)].map(match=>match[1])
  assert.deepEqual(targets,['editions','studio-setup','map','pixel-lab','privacy'])
  for(const id of [...targets,'challenge','video']) assert.equal(html.split('id="'+id+'"').length,2)
  assert.match(html,/<section id="build"[^>]*>[\s\S]*?python3 portable\/release_test\.py/)
  const lab=html.match(/<section id="pixel-lab"[^>]*>([\s\S]*?)<\/section>/)[1]
  assert.match(lab,/href="#challenge"/)
  assert.match(lab,/href="#video" data-play/)
})

test('Reader offers one direct ZIP per system and processor, plus versioned checksums and release notes',()=>{
  const html=readFileSync(join(root,'docs/site/index.html'),'utf8')
  const hero=html.match(/<section class="hero"[^>]*>([\s\S]*?)<\/section>/)[1]
  assert.match(hero,/href="#downloads"[^>]*>\s*<span[^>]*>Download Reader</)
  const section=html.match(/<section id="downloads"[^>]*>([\s\S]*?)<\/section>/)[1]
  const prefix='https://github.com/Imranqsl212/ReverseMaxxing/releases/'
  const version='v2.0.0-rc.2'
  const expected=[prefix+'tag/'+version,...['SHA256SUMS','ReverseMaxxing-Reader-source.zip','ReverseMaxxing-site.zip']
    .map(name=>prefix+'download/'+version+'/'+name)]
  for(const name of ['Reader-macOS','Windows','Linux'])for(const arch of ['arm64','x64'])
    expected.push(prefix+'download/'+version+'/ReverseMaxxing-'+name+'-'+arch+'.zip')
  const urls=[...section.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map(m=>m[1])
  assert.deepEqual(urls.sort(),expected.sort())
  for(const label of ['2.0.0 RC 2 · Build 21','2.0.0 RC 2 · Сборка 21','review','разбор']){
    assert.ok(section.includes(label),label)
  }
  assert.match(section,/no verified publisher signature/)
  assert.match(section,/без подтверждённой подписи издателя/)
  assert.doesNotMatch(section,/\sdownload[= ]/)
})

test('Studio Next offers three installers, release details, checksums and source in both languages',()=>{
  const html=readFileSync(join(root,'docs/site/index.html'),'utf8')
  const hero=html.match(/<section class="hero"[^>]*>([\s\S]*?)<\/section>/)[1]
  assert.match(hero,/class="btn btn--primary" href="#studio-setup"[^>]*>\s*<span[^>]*>Download Studio Next</)
  assert.ok(html.indexOf('id="studio-setup"')<html.indexOf('id="downloads"'))
  const setup=html.match(/<section id="studio-setup"[^>]*>([\s\S]*?)<\/section>/)[1]
  const prefix='https://github.com/Imranqsl212/ReverseMaxxing/releases/'
  const files=prefix+'download/studio-v2.0.0-next.21/'
  assert.deepEqual([...setup.matchAll(/<a\b[^>]*href="([^"]+)"/g)].map(m=>m[1]),[
    files+'ReverseMaxxing-Studio-Next-macos-arm64.zip',
    files+'ReverseMaxxing-Studio-Next-windows-x86_64.zip',
    files+'ReverseMaxxing-Studio-Next-linux-x86_64.tar.gz',
    files+'SHA256SUMS.txt',prefix+'tag/studio-v2.0.0-next.21',files+'ReverseMaxxing-source.zip'
  ])
  for(const label of ['Build 21','Сборка 21','Pre-release','Предварительная версия','macOS 14+','Apple Silicon','notarized','заверения Apple',
    'not been run on Windows','Запуск в Windows не проверен','x86-64 emulation','под эмуляцией x86-64',
    '900 MB','900 МБ','5 GiB','5 ГиБ']) assert.ok(setup.includes(label),label)
  assert.doesNotMatch(html,/Apple Command Line Tools|studio-v2\.0\.0-rc\.1|Studio on an Apple Silicon Mac/)
  assert.doesNotMatch(setup,/\sdownload[= ]/)
  assert.doesNotMatch(html,/Development builds only|В разработке|studio-v2\.0\.0-next\.20|v2\.0\.0-rc\.1/)
})

test('The public page links live assets and the shared offline lesson',()=>{
  good('--check')
  const html = readFileSync(join(root,'docs/site/index.html'),'utf8')
  assert.match(html,/href="\.\.\/demo\/index\.html#en"/)
  assert.doesNotMatch(html,/<iframe\b/)
  assert.match(html,/class="sample"/)
  assert.match(readFileSync(join(root,'docs/site/site.js'),'utf8'),/function mountPixelPreview\(/)
  assert.match(html,/poster="media\/preview.png"/)
  assert.equal((html.match(/<button [^>]+data-time="/g)||[]).length,6)
  for (const [name,width,height] of [['social',1280,640],['studio',1360,740],['receipt',768,579],['preview',1600,1000]]) {
    const png = readFileSync(join(root,'docs/site/media/'+name+'.png'))
    assert.equal(png.subarray(1,4).toString(),'PNG')
    assert.equal(png.readUInt32BE(16),width)
    assert.equal(png.readUInt32BE(20),height)
  }
})

test('Two site archives are identical in fresh directories, including a Unicode path',t=>{
  const tmp = isolated(t)
  const a = join(tmp,'one')
  const b = join(tmp,'Сайт на диске ☕')
  good('--out',a)
  good('--out',b)
  good('--check',b)
  const zip = folder+'.zip'
  const payload = readFileSync(join(a,zip))
  assert.deepEqual(payload,readFileSync(join(b,zip)))
  const hash = createHash('sha256').update(payload).digest('hex')
  assert.equal(readFileSync(join(b,zip+'.sha256'),'utf8').trim(),hash+'  '+zip)
  const page = read(a,'index.html').toString()
  assert.doesNotMatch(assetReferences(page),/(?:src|href|poster)="(?:\.\.|\/|https?:)/)
  assert.match(page,/href="demo\/index\.html"/)
  assert.match(page,/href="width\/index\.html"/)
  assert.deepEqual(read(a,'width/width_verify.py'),readFileSync(join(root,'tools/width_verify.py')))
  for (const name of ['index.html','width.css','width.js','studio.js','observations.js','observations.csv','selected.json','fixture.py','VERIFY.md','share.png']) {
    const file = 'width/' + name
    let expected = readFileSync(join(root,'docs',file))
    if (['index.html','width.css'].includes(name)) expected = Buffer.from(expected.toString().replaceAll('../site/','../'))
    if (['VERIFY.md','width.js'].includes(name)) expected = Buffer.from(expected.toString().replaceAll('../../tools/width_verify.py','width_verify.py'))
    assert.deepEqual(read(a,file),expected)
  }
  assert.match(page,/href="LICENSE"/)
  assert.deepEqual(read(a,'demo/index.html'),readFileSync(join(root,'docs/demo/index.html')))
  assert.deepEqual(read(a,'LICENSE'),readFileSync(join(root,'LICENSE')))
  for (const family of ['Inter','JetBrainsMono']) for (const suffix of ['UIMixVar.woff2','-OFL.txt']) {
    const name = family+suffix
    assert.deepEqual(read(a,'fonts/'+name),readFileSync(join(root,'shared/fonts',name)))
  }
})

test('The builder refuses to mix files, accept stale inputs or overwrite a previous site',t=>{
  const tmp = isolated(t)
  const existing = join(tmp,'existing.txt')
  writeFileSync(existing,'keep')
  invalid(/fresh empty/,'--out',tmp)
  assert.equal(readFileSync(existing,'utf8'),'keep')
  assert.equal(existsSync(join(tmp,folder)),false)
  const out = join(tmp,'variant')
  good('--out',out)
  invalid(/fresh empty/,'--out',out)
  const page = join(out,folder,'index.html')
  const original = readFileSync(page)
  writeFileSync(page,'stale')
  invalid(/Stale staged file index/,'--check',out)
  writeFileSync(page,original)
  const zip = join(out,folder+'.zip')
  const bytes = readFileSync(zip)
  writeFileSync(zip,bytes.subarray(0,bytes.length-1))
  invalid(/Checksum mismatch/,'--check',out)
  writeFileSync(zip,bytes)
  writeFileSync(join(out,folder,'unexpected.txt'),'unexpected')
  invalid(/Unexpected files/,'--check',out)
})

test('The preview server requires a local prefix and a valid port',()=>{
  invalid(/prefix/,'--serve','--base','project/')
  invalid(/prefix/,'--serve','--base','/../')
  invalid(/port/,'--serve','--port','99999')
  invalid(/Use --out/,'--serve','--host','example')
})
