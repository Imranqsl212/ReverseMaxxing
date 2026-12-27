// SPDX-License-Identifier: MIT
// Run on the checkout or pass RMX_SITE_DIR=<extracted ReverseMaxxing-site>.
// RMX_SITE_SERVE=1 also exercises the loopback preview under a nested prefix.
// RMX_SHOTS=<new directory> optionally saves screenshots from a fresh profile.
const assert = require('node:assert/strict')
const {join,resolve} = require('node:path')
const {pathToFileURL,fileURLToPath} = require('node:url')
const {spawn} = require('node:child_process')
const {once} = require('node:events')
const {statSync,mkdirSync,readFileSync} = require('node:fs')
const {freshPage}=require('./browser/profile.cjs')
const {chromium} = require(require.resolve('playwright-core',{paths:[join(__dirname,'browser'),__dirname]}))
const publicPage = 'https://imranqsl212.github.io/ReverseMaxxing/'
const repo = 'https://github.com/Imranqsl212/ReverseMaxxing'
const docs = ['docs/BUILD.md','docs/README.md','CONTRIBUTING.md']
const release = repo+'/releases/tag/v2.0.0-rc.2'
const files = repo+'/releases/download/v2.0.0-rc.2/'
const readerLinks = [files+'SHA256SUMS',release,files+'ReverseMaxxing-Reader-source.zip',files+'ReverseMaxxing-site.zip']
const readerPackages = ['Reader-macOS','Windows','Linux'].flatMap(system=>
  ['arm64','x64'].map(arch=>files+'ReverseMaxxing-'+system+'-'+arch+'.zip'))
const studioTag = 'studio-v2.0.0-next.21'
const studioRelease = repo+'/releases/tag/'+studioTag
const studioFiles = repo+'/releases/download/'+studioTag+'/'
const studioSetups = [
  ['macos-arm64.zip','macOS 14+','Apple Silicon','ARM64','ZIP'],
  ['windows-x86_64.zip','Windows','x64','ZIP'],
  ['linux-x86_64.tar.gz','Linux','x64','TAR.GZ']
].map(([file,...labels])=>[studioFiles+'ReverseMaxxing-Studio-Next-'+file,labels])
const studioLinks = [studioFiles+'SHA256SUMS.txt',studioRelease,studioFiles+'ReverseMaxxing-source.zip']
const directory = process.env.RMX_SITE_DIR
const local = pathToFileURL(resolve(directory || join(__dirname,'../docs/site'),'index.html')).href
const shots = process.env.RMX_SHOTS
const served = process.env.RMX_SITE_SERVE === '1'
const layouts = [
  [1440,900],[1280,640],[1024,768],[900,610],[820,1180],[768,1024],
  [390,844],[320,650]
]

async function preview(run) {
  const prefix = '/ReverseMaxxing/'
  const args = [join(__dirname,'site.mjs'),'--serve']
  if (process.env.RMX_SITE_OUTPUT) args.push(resolve(process.env.RMX_SITE_OUTPUT))
  const child = spawn(process.execPath,[...args,'--base',prefix,'--port','0'],{stdio:['ignore','pipe','inherit']})
  try {
    const url = await new Promise((ok,fail) => {
      const timer = setTimeout(()=>fail(Error('No loopback URL received')),30000)
      const stop = () => clearTimeout(timer)
      let data = ''
      child.stdout.on('data',chunk=>{
        data += chunk
        const found = data.match(/Preview (http:\/\/127\.0\.0\.1:\d+\/ReverseMaxxing\/)\n/)
        if (found) {stop();ok(found[1])}
      })
      child.once('exit',code=>{stop();fail(Error('Preview stopped, exit '+code))})
      child.once('error',e=>{stop();fail(e)})
    })
    const head = await fetch(url+'media/walkthrough.mp4',{method:'HEAD'})
    assert.equal(head.status,200)
    assert.equal(head.headers.get('content-type'),'video/mp4')
    const size = Number(head.headers.get('content-length'))
    assert.ok(size > 0)
    const part = await fetch(url+'media/walkthrough.mp4',{headers:{Range:'bytes=100-199'}})
    assert.equal(part.status,206)
    assert.equal(part.headers.get('content-range'),'bytes 100-199/'+size)
    assert.equal((await part.arrayBuffer()).byteLength,100)
    const last = await fetch(url+'media/walkthrough.mp4',{headers:{Range:'bytes=-8'}})
    assert.equal(last.status,206)
    assert.equal((await last.arrayBuffer()).byteLength,8)
    assert.equal((await fetch(url+'media/walkthrough.mp4',{headers:{Range:'bytes='+size+'-'}})).status,416)
    assert.equal((await fetch(url+'unknown')).status,404)
    assert.equal((await fetch(new URL('/',url))).status,404)
    await run(url)
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const stopped = once(child,'exit')
      child.kill()
      await stopped
    }
  }
}
function sample(page) {return page.locator('.sample')}
async function newDocument(page,source) {
  // Changing only the hash can retain the previous exercise. Navigate to the
  // other English URL to force a real document load without going through
  // about:blank, whose opaque origin can interrupt a pending loopback icon.
  const current=new URL(page.url())
  current.hash=''
  const target=new URL(source)
  if(current.href===target.href)target.searchParams.set('lang','en')
  await page.goto(target.href)
}
async function layout(page) {
  const overflow = scope => scope.evaluate(async root=>{
    await document.fonts.ready
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
    const elements = [root, ...root.querySelectorAll('header,nav,main,section,article,footer,.wrap,.hero-text,.actions,.pl-palette,.pl-peek-value,.pl-peek-value>span,h1,h2,h3,button,a,p,code,details,summary,table,.trace,.hero__fact,.btn-row,.problem')]
    return elements.filter(el=>el.clientWidth>4 && el.scrollWidth>el.clientWidth+2)
      .map(el=>el.tagName+'.'+el.className+' '+el.clientWidth+'/'+el.scrollWidth)
  })
  assert.deepEqual(await overflow(page.locator('html')),[])
  assert.deepEqual(await overflow(sample(page).locator('.pl-peek')),[])
  assert.equal(await page.evaluate(()=>document.fonts.check('16px RMXUI')&&document.fonts.check('16px RMXMono')),true)
  assert.equal(await page.locator('.nav__toggle').isVisible(), page.viewportSize().width<=760)
  for (const action of await page.locator('.hero .btn').all()) {
    const box = await action.boundingBox()
    assert.ok(box.y + box.height <= page.viewportSize().height,'First actions visible')
  }
}
async function previewLab(page) {
  const widget = sample(page)
  const color = index => widget.locator('[data-preview="'+index+'"]')
  const output = widget.locator('[data-lab="preview-output"]')
  const divider = widget.locator('.pl-peek-split')
  const canvas = widget.locator('canvas')
  await color(2).waitFor()
  assert.equal(await widget.getByRole('slider',{name:'Slide to compare'}).count(),1)
  assert.equal(await widget.locator('label[for=compare-scene]').isVisible(),true)
  assert.match(await divider.getAttribute('title'),/arrow keys/)
  assert.match(await output.textContent(),/115$/)
  await color(0).click()
  assert.match(await output.textContent(),/157$/)
  await page.keyboard.press('ArrowLeft')
  assert.equal(await color(3).getAttribute('aria-pressed'),'true')
  await page.keyboard.press('ArrowRight')
  assert.equal(await color(0).getAttribute('aria-pressed'),'true')
  await color(1).click()
  assert.match(await output.textContent(),/211$/)
  await divider.focus()
  await page.keyboard.press('Home')
  assert.equal(await divider.evaluate(input=>{
    const s=getComputedStyle(input)
    return input.matches(':focus-visible') && s.opacity==='1' && s.outlineStyle==='solid' && parseFloat(s.outlineWidth)>=2
  }),true)
  const colorAt = (x,y)=>canvas.evaluate((el,[x,y])=>{
    const [r,g,b] = el.getContext('2d').getImageData(x,y,1,1).data
    // A browser can round a neutral pixel to neighboring channel values on
    // canvas readback (observed 85,85,84). Numeric lesson checks stay exact.
    return Math.max(r,g,b)-Math.min(r,g,b)<=2
  },[x,y])
  assert.equal(await divider.inputValue(),'0')
  assert.equal(await colorAt(3,5),true)
  await page.keyboard.press('End')
  assert.equal(await divider.inputValue(),'100')
  assert.equal(await colorAt(3,5),false)
  await page.keyboard.press('ArrowLeft')
  assert.equal(await divider.inputValue(),'99')
  const rect = await divider.boundingBox()
  await page.mouse.move(rect.x + rect.width - 6,rect.y + rect.height/2)
  await page.mouse.down()
  await page.mouse.move(rect.x + rect.width*.44,rect.y + rect.height/2,{steps:7})
  await page.mouse.up()
  const value = Number(await divider.inputValue())
  assert.ok(value > 40 && value < 48,'Pointer drag moved the handle')
  // The visible boundary follows the handle even in tall, cropped previews.
  const diff = await canvas.evaluate(el=>{
    const {width:w,height:h} = el.getBoundingClientRect()
    const rx = parseFloat(el.style.objectPosition)/100
    const scale = Math.max(w/el.width,h/el.height)
    const crops = (el.width*scale - w)*rx
    const divider = el.parentElement.querySelector('.pl-wipe-line')
    const handle = parseFloat(divider.style.left)/100*w
    const data = el.getContext('2d').getImageData(0,0,el.width,el.height).data
    let border = el.width
    outside: for (let col=el.width-1; col>=0; col--) {
      for (let i=col*4;i<data.length;i+=el.width*4) {
        const [r,g,b] = [data[i], data[i+1], data[i+2]]
        if (Math.max(r,g,b)-Math.min(r,g,b)>2) {
          border=col+1
          break outside
        }
      }
    }
    return Math.abs(border*scale-crops-handle)
  })
  assert.ok(diff<=4,'Slider aligned with output, '+diff+' px')
  const count = await page.evaluate(()=>history.length)
  await page.locator('[data-locale]').click()
  await widget.locator('.pl-peek[lang="ru"]').waitFor()
  assert.equal(await widget.getByRole('slider',{name:'Двигайте границу'}).count(),1)
  assert.equal(await widget.locator('label[for=compare-scene]').isVisible(),true)
  assert.match(await divider.getAttribute('title'),/стрелками/)
  assert.match(await output.textContent(),/Серый 211$/)
  assert.equal(await divider.inputValue(),String(value))
  assert.equal(await page.evaluate(()=>history.length),count)
  assert.equal(await page.locator('html').getAttribute('lang'),'ru')
  assert.match(await page.locator('.hero [data-lesson]').getAttribute('href'),/#ru$/)
  assert.match(await page.locator('#pixel-lab [data-lesson]').getAttribute('href'),/#lab-ru$/)
  await layout(page)
  await page.locator('[data-locale]').click()
  await widget.locator('.pl-peek[lang="en"]').waitFor()
  assert.match(await output.textContent(),/Gray 211$/)
  assert.equal(await divider.inputValue(),String(value))
  assert.equal(await page.evaluate(()=>history.length),count)
  assert.match(await page.locator('h1').textContent(),/Reverse engineering on your machine\./)
}
async function links(page, source) {
  const refs = await page.evaluate(()=>Array.from(new Set([
    ...Array.from(document.querySelectorAll('[src],[href],[poster]')).flatMap(el=>['src','href','poster'].map(attr=>el.getAttribute(attr)).filter(Boolean)),
    document.querySelector('[property="og:image"]').content
  ])))
  const explicitLinks = new Set([publicPage, repo, ...docs.map(name=>repo+'/blob/main/'+name),
    ...readerLinks,...readerPackages,...studioLinks,...studioSetups.map(([url])=>url)])
  for (const name of docs) assert.ok(statSync(join(__dirname,'..',name)).isFile())
  for (const link of explicitLinks) assert.ok(refs.includes(link), 'Expected project destination '+link)
  for (const ref of refs) {
    if (explicitLinks.has(ref)) continue
    const url = new URL(ref===publicPage+'media/social.png' ? 'media/social.png' : ref,source)
    if (url.protocol === 'file:') assert.ok(statSync(fileURLToPath(url)).isFile())
    else {
      assert.ok(url.href.startsWith(source),'Expected subpath-local assets')
      assert.equal((await fetch(url,{method:'HEAD'})).status,200)
    }
  }
}
async function challenge(page,source,shot,width) {
  // Keep any real clipboard untouched. Supply a URL containing arbitrary input
  // to catch regressions that accidentally copy a local path or user data.
  await page.goto(source+'?test=private#challenge')
  await page.waitForFunction(()=>Math.abs(document.getElementById('challenge').getBoundingClientRect().top)<2)
  const press = selector=>page.locator(selector).press('Enter')
  const values = async expected=>{
    const actual = await page.locator('.trace tbody tr').evaluateAll(rows=>rows.map(row=>{
      const rgb=row.querySelector('canvas').getContext('2d').getImageData(43,23,1,1).data
      return [Array.from(rgb.slice(0,3)),...Array.from(row.cells).slice(1).map(c=>c.textContent)]
    }))
    for (let i=0;i<actual.length;i++) {
      const [green,sum,gray]=expected[i]
      // Some display profiles round canvas channels when read back.
      const [rgb,...cells]=actual[i]
      assert.ok(rgb.every((n,j)=>Math.abs(n-[240,green,75][j])<=2), 'Sky sample was repainted')
      assert.deepEqual(cells,[String(green),String(sum),String(gray)])
    }
  }
  await values([[131,1581,158],[132,1587,'?']])
  await page.evaluate(()=>{
    window.copied=[]
    Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async text=>window.copied.push(text)}})
  })
  await press('[data-guess="0"]')
  await values([[131,1581,158],[132,1587,158]])
  assert.match(await page.locator('[data-result]').textContent(),/Correct.*1581.*1587/)
  assert.equal(await page.evaluate(()=>document.activeElement.hasAttribute('data-next')),true)
  await shot(width+'-solved')
  await page.keyboard.press('Enter')
  await values([[132,1587,158],[133,1593,'?']])
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.guess),'0')
  await page.keyboard.press('Enter')
  await values([[132,1587,158],[133,1593,159]])
  assert.match(await page.locator('[data-result]').textContent(),/Look.*1593/)
  assert.deepEqual(await page.evaluate(()=>window.copied),[])
  await press('[data-copy]')
  assert.match(await page.locator('[data-copy-status]').textContent(),/Link copied/)
  await page.locator('[data-locale]').click()
  assert.ok(await page.locator('#challenge').evaluate(el=>el.scrollWidth<=el.clientWidth))
  await values([[132,1587,158],[133,1593,159]])
  assert.match(await page.locator('[data-result]').textContent(),/Посмотрите.*1593/)
  await press('[data-copy]')
  assert.deepEqual(await page.evaluate(()=>window.copied),[publicPage+'#challenge',publicPage+'?lang=ru#challenge'])
  assert.equal(new URL(page.url()).hash,'#challenge')
  await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw Error('Disabled clipboard')}})
  await press('[data-copy]')
  const fallback=page.locator('.share textarea')
  assert.equal(await fallback.inputValue(),publicPage+'?lang=ru#challenge')
  assert.ok(await fallback.evaluate(el=>el.readOnly && document.activeElement===el && el.selectionStart===0 && el.selectionEnd===el.value.length))
  await press('[data-next]')
  await values([[131,1581,158],[132,1587,'?']])
  await press('[data-guess="1"]')
  assert.match(await page.locator('[data-result]').textContent(),/Посмотрите.*1587/)
  await press('[data-next]')
  await press('[data-guess="1"]')
  assert.match(await page.locator('[data-result]').textContent(),/Верно.*1593/)
  assert.ok(await fallback.evaluate(el=>el.scrollWidth<=el.clientWidth && el.scrollHeight<=el.clientHeight+1),'Manual link fits in the visible field')
  await page.evaluate(()=>document.getElementById('challenge').scrollIntoView())
  await shot(width+'-solved-ru')
  await page.locator('[data-locale]').click()
  assert.equal(await fallback.isHidden(),true)
  await page.goto(source+'?lang=ru#challenge')
  assert.equal(await page.locator('html').getAttribute('lang'),'ru')
  await page.reload()
  await values([[131,1581,158],[132,1587,'?']])
  await newDocument(page,source)
}

async function faqAndDownloads(page) {
  await page.locator('.hero [href="#downloads"]').click()
  await page.waitForURL(url=>url.hash==='#downloads')
  await page.waitForFunction(()=>document.activeElement.id==='downloads')
  const packages=page.locator('#downloads .btn')
  assert.equal(await packages.count(),6)
  assert.deepEqual(await page.locator('#downloads .link').evaluateAll(links=>links.map(a=>a.href)),readerLinks)
  await page.locator('.hero [href="#studio-setup"]').click()
  await page.waitForURL(url=>url.hash==='#studio-setup')
  await page.waitForFunction(()=>document.activeElement.id==='studio-setup')
  const setup=page.locator('#studio-setup .btn')
  assert.equal(await setup.count(),studioSetups.length)
  assert.deepEqual(await page.locator('#studio-setup .link').evaluateAll(links=>links.map(a=>a.href)),studioLinks)
  for(const language of ['en','ru']){
    const build=language==='en'?'Build 21':'Сборка 21'
    assert.ok((await page.locator('#studio-setup .downloads__version').innerText()).includes('2.0.0 Next · '+build))
    assert.ok((await page.locator('#downloads .downloads__version').innerText()).includes('2.0.0 RC 2 · '+build))
    for(const [i,[url,labels]] of studioSetups.entries()){
      const button=setup.nth(i)
      const name=await button.getAttribute('aria-label')
      assert.equal(await button.getAttribute('href'),url)
      assert.ok(name.startsWith(language==='en'?'Download Studio Next':'Скачать Studio Next'))
      for(const label of labels)assert.ok(name.includes(label))
      assert.equal(await button.innerText(),labels[1]+' · '+labels.at(-1))
      assert.ok((await button.boundingBox()).height>=44)
      const description=await button.getAttribute('aria-describedby')
      assert.ok(await page.locator('#'+description).isVisible())
    }
    assert.match(await page.locator('#setup-windows').innerText(),language==='en'?/not been run/:/не проверен/)
    for(const item of await packages.all()){
      const name=await item.getAttribute('aria-label')
      const url=await item.getAttribute('href')
      const [,system,arch]=url.match(/(macOS|Windows|Linux)-(arm64|x64)\.zip$/)
      assert.ok(name.startsWith(language==='en'?'Download Reader':'Скачать Reader'))
      assert.ok(name.includes(system)&&name.includes(await item.innerText())&&name.toLowerCase().includes(arch))
      assert.ok((await item.boundingBox()).height>=44)
    }
    await page.locator('[data-locale]').click()
  }
  await page.locator('.nav .brand').click()
  // Exercise repository and document links as the user would, but stop at
  // click handling. No request reaches GitHub or a system document viewer.
  for (const link of await page.locator('a[href^="https://"],.legal a').all()) {
    if(!await link.isVisible()){
      assert.ok(await link.evaluate(el=>el.matches('.nav .actions a')))
      continue
    }
    const destination = await link.evaluate(el=>{
      window.clickedDestination = null
      el.addEventListener('click',event=>{
        event.preventDefault()
        window.clickedDestination = event.currentTarget.href
      },{once:true})
      return el.href
    })
    await link.click()
    assert.equal(await page.evaluate(()=>window.clickedDestination),destination)
  }
  const homePage=page.url()
  const image=page.locator('.studio img')
  assert.deepEqual(await image.evaluate(async img=>{await img.decode();return [img.naturalWidth,img.naturalHeight]}),[1360,740])
  await image.click()
  await page.waitForURL(url=>url.pathname.endsWith('/media/studio.png'))
  await page.goto(homePage)
  const questions = page.locator('.faq details')
  assert.equal(await questions.count(),5)
  for (const item of await questions.all()) {
    const summary=item.locator('summary')
    const wasOpen=await item.evaluate(el=>el.open)
    await summary.press('Enter')
    assert.equal(await item.locator('p').isVisible(),!wasOpen)
    await summary.press('Space')
    assert.equal(await item.locator('p').isVisible(),wasOpen)
  }
  if (page.url().startsWith('file:')) {
    const links=page.locator('a[data-local]')
    assert.equal(await links.count(),2)
    const home=page.url()
    for (const link of await links.all()) {
      if (!await link.isVisible()) continue
      const target = await link.evaluate(el=>el.href)
      assert.match(await link.textContent(),/Open (offline demo|MP4)/)
      await link.click()
      await page.waitForURL(target)
      await page.goto(home)
    }
    return
  }
  assert.equal(await page.locator('a[download]').count(),2)
  for (const link of await page.locator('a[download]').all()) {
    if (!await link.isVisible()) continue
    const [download] = await Promise.all([page.waitForEvent('download'),link.click()])
    assert.equal(download.suggestedFilename(),await link.getAttribute('download'))
    const demo=download.suggestedFilename().endsWith('.html')
    const expected=readFileSync(join(__dirname,demo?'../docs/demo/index.html':'../docs/site/media/walkthrough.mp4'))
    assert.deepEqual(readFileSync(await download.path()),expected)
    await download.delete()
  }
}

async function menuAndPlayback(page) {
  const toggle = page.locator('.nav__toggle')
  const narrow = await toggle.isVisible()
  if (narrow) {
    await toggle.focus()
    await page.keyboard.press('Enter')
    assert.equal(await toggle.getAttribute('aria-expanded'),'true')
    assert.equal(await page.evaluate(()=>document.activeElement.hash),'#editions')
    await page.keyboard.press('Escape')
    assert.equal(await toggle.getAttribute('aria-expanded'),'false')
    assert.equal(await page.evaluate(()=>document.activeElement===document.querySelector('.nav__toggle')),true)
  }
  const titleVisible = async id => {
    const visible = await page.locator('#'+id+' :is(h2,h3)').first().evaluate(el=>{
      const box = el.getBoundingClientRect()
      return box.top >= document.querySelector('.nav').getBoundingClientRect().bottom && box.bottom <= innerHeight
    })
    assert.ok(visible,'Header clears '+id+' title')
  }
  for (const id of ['editions','studio-setup','map','pixel-lab','privacy']) {
    if (narrow) await toggle.click()
    const anchor = page.locator('#navigation [href="#'+id+'"]')
    await anchor.focus()
    await page.keyboard.press('Enter')
    await page.waitForURL(url=>url.hash==='#'+id)
    assert.equal(await page.evaluate(()=>document.activeElement.id),id)
    if (narrow) assert.equal(await toggle.getAttribute('aria-expanded'),'false')
    await titleVisible(id)
    await page.waitForFunction(hash=>document.querySelector('#navigation [aria-current]')?.hash===hash,'#'+id)
    assert.equal(await page.locator('#navigation [aria-current]').count(),1)
  }
  await page.locator('#pixel-lab [href="#challenge"]').press('Enter')
  await page.waitForURL(url=>url.hash==='#challenge')
  assert.equal(await page.evaluate(()=>document.activeElement.id),'challenge')
  await titleVisible('challenge')
  await page.locator('.nav .brand').click()
  await page.waitForURL(url=>url.hash==='#top')
  await page.locator('[data-play]').click()
  await page.waitForURL(url=>url.hash==='#video')
  await titleVisible('video')
  await page.waitForFunction(()=>document.querySelector('video').currentTime>.01)
  const stats = await page.locator('video').evaluate(v=>[v.videoWidth,v.videoHeight,v.duration])
  assert.deepEqual(stats,[1600,1000,28])
  assert.equal(await page.locator('video').evaluate(v=>{
    const s=getComputedStyle(v)
    return v.matches(':focus-within') && s.outlineStyle==='solid' && parseFloat(s.outlineWidth)>=2
  }),true)
  for (const sec of [16,4,8,12,22,0]) {
    await page.locator('[data-time="'+sec+'"]').click()
    await page.waitForFunction(start=>{
      const v = document.querySelector('video')
      return !v.seeking && v.readyState >= 2 && v.currentTime >= start && v.currentTime < start+2 &&
        document.querySelector('[aria-current="time"]')?.dataset.time === String(start)
    },sec)
  }
  await page.locator('video').evaluate(v=>v.pause())
  assert.equal(await page.locator('[data-video-error]').isHidden(),true)
}

async function checkThumbnail(page,source) {
  await page.goto(source)
  const click = selector=>page.locator(selector).click()
  const result = async (a,b)=>{
    const values = await page.locator('#a,#b').allTextContents()
    assert.deepEqual(values,[a+' px',b+' px'])
    const same = await page.evaluate(()=>document.querySelector('#left').toDataURL()===document.querySelector('#right').toDataURL())
    assert.equal(same,a===b)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
  }
  await click('[data-width-link]')
  await page.locator('#width').waitFor()
  await result(6,7)
  await click('#contrast')
  assert.equal(await page.locator('#width').inputValue(),'11')
  await result(8,8)
  await click('#why')
  assert.match(await page.locator('#details').innerText(),/35 ÷ 4 = 8/)
  await click('#back')
  await result(6,7)
  await click('#details .changed button[aria-label*="INT_ADD"]')
  const addition = await page.evaluate(()=>window.RMX_WIDTH.variants.B.evidence.anchors[1].rva)
  assert.ok((await page.locator('mark').innerText()).startsWith(addition+' '))
  await page.reload()
  assert.ok((await page.locator('mark').innerText()).startsWith(addition+' '))
  await click('#next')
  assert.match(await page.locator('#details').innerText(),/BIAS 2u/)
  await click('#next')
  assert.equal(await page.locator('#details [download="fixture.py"]').count(),1)
  for (const name of ['width_verify.py','observations.csv']) {
    const path = await page.locator('#details [download="'+name+'"]').getAttribute('href')
    assert.ok(new URL(path,page.url()).pathname.endsWith('/'+name))
  }
  const exported = await page.locator('#details [download="width-A-B-9.json"]').getAttribute('href')
  const saved = JSON.parse(decodeURIComponent(exported.slice(exported.indexOf(',')+1)))
  assert.deepEqual([saved.selected.input,saved.selected.a,saved.selected.b],['9','6','7'])
  assert.equal(saved.summary.different,124)
  assert.match(await page.locator('#details').innerText(),/width_verify\.py width-A-B-9\.json --observations observations\.csv --a A --b B/)
  await click('#scale-example summary')
  const matched = page.locator('#scale-example tbody tr.changed')
  assert.deepEqual(await matched.locator('td').allTextContents(),['8','8'])
  for (const [value,label] of [['10485763','Product'],['16777216','float32']]) {
    await page.locator('#scale-input').fill(value)
    assert.equal(await matched.locator('th').innerText(),label)
    assert.equal(new URLSearchParams(new URL(page.url()).hash.slice(1)).get('scale'),value)
  }
  await page.reload()
  assert.equal(await page.locator('#scale-input').inputValue(),'16777216')
  assert.equal(await matched.locator('th').innerText(),'float32')
  await result(6,7)
  await click('#close')
  await page.keyboard.press('ArrowRight')
  await result(7,8)
  await click('[data-pair=A_prime]')
  await result(7,7)
  assert.match(await page.locator('#count').innerText(),/248 widths match/)
  await click('#locale')
  await page.reload()
  assert.equal(await page.locator('html').getAttribute('lang'),'ru')
  assert.equal(await page.locator('#width').inputValue(),'10')
  assert.equal(await page.locator('[data-pair=A_prime]').getAttribute('aria-pressed'),'true')
  await page.goto(source)
}
async function checkPath(page,source) {
  const lab = action=>page.locator('[data-lab="'+action+'"]')
  const goto = async lang=>{
    await page.goto(source + (lang === 'ru' ? '?lang=ru' : ''))
    await sample(page).locator('[data-preview="0"]').waitFor()
  }
  await goto('ru')
  assert.match(await page.locator('h1').textContent(),/Реверс-инжиниринг/)
  await sample(page).locator('.pl-peek[lang="ru"]').waitFor()
  await page.reload()
  await sample(page).locator('.pl-peek[lang="ru"]').waitFor()
  await page.locator('.hero [data-lesson]').click()
  await page.waitForURL(url=>url.hash==='#ru')
  assert.equal(await page.locator('.total b').textContent(),'857¢')
  await page.goBack()
  await page.locator('#pixel-lab [data-lesson]').click()
  await lab('green-value').waitFor()
  assert.equal(await page.locator('html').getAttribute('lang'),'ru')
  await lab('green-value').fill('131')
  await lab('answer').fill('158')
  await lab('answer').press('Enter')
  assert.match(await lab('output').textContent(),/158/)
  await page.reload()
  await lab('green-value').waitFor()
  assert.equal(await lab('green-value').inputValue(),'130')
  await page.goBack()
  await page.locator('#map [data-lesson]').click()
  const total = page.locator('.total b')
  assert.equal(await total.textContent(),'857¢')
  await page.locator('[data-action="qty+"]').click()
  assert.equal(await total.textContent(),'1040¢')
  await page.locator('[data-action="term-shipping"]').click()
  assert.match(await page.locator('.explain').textContent(),/1000/)
  await goto('en')
  await page.locator('.hero [data-lesson]').click()
  await page.waitForURL(url=>url.hash==='#en')
  assert.equal(await page.locator('.total b').textContent(),'857¢')
  await page.goBack()
  await page.locator('.closing [data-lesson]').click()
  await lab('root').waitFor()
  assert.equal(await page.locator('html').getAttribute('lang'),'en')
}

// Start with the keyboard in a fresh document. No synthetic focus() calls or
// locator presses. On desktop and phones the skip link should bypass the menu.
async function keyboardEntry(page,source) {
  const key=name=>page.keyboard.press(name)
  const active=async selector=>{
    assert.equal(await page.evaluate(s=>document.activeElement?.matches(s),selector),true,'Keyboard focus on '+selector)
  }
  await newDocument(page,source)
  await sample(page).locator('.pl-peek-split').waitFor()
  await key('Tab')
  await active('.skip-link')
  await key('Enter')
  await page.waitForURL(url=>url.hash==='#top')
  await active('main')
  await key('Tab')
  await active('.hero [href="#studio-setup"]')
  await key('Tab')
  await active('.hero [href="#downloads"]')
  await key('Tab')
  await active('.hero [data-width-link]')
  await key('Tab')
  await active('.hero [data-lesson]')
  const downloadLinks=await page.locator('#downloads a, #studio-setup a').evaluateAll(list=>list.map(a=>'#'+a.closest('section').id+' [href="'+a.href+'"]'))
  for(const selector of ['.studio a','.editions [href="#studio-setup"]','.editions [href="#downloads"]',
    '.editions a[href*="demo/index.html"]',...downloadLinks,
    '.install a','#map [data-lesson]','#pixel-lab [data-lesson]']){
    await key('Tab')
    await active(selector)
  }
  await key('Tab')
  await active('#pixel-lab [href="#challenge"]')
  await key('Tab')
  await active('[data-play]')
  await key('Tab')
  await active('#compare-scene:focus-visible')
  const slider = page.locator('#compare-scene')
  await key('Home')
  assert.equal(await slider.inputValue(),'0')
  await key('End')
  assert.equal(await slider.inputValue(),'100')
  await key('Shift+Tab')
  await active('[data-play]')
  await key('Enter')
  await page.waitForURL(url=>url.hash==='#video')
  await page.waitForFunction(()=>document.querySelector('video')?.currentTime>0)
  await active('video')
  await key('Space')
  await page.waitForFunction(()=>document.querySelector('video')?.paused)
  // Smooth scrolling can leave Tab focus far below the fold. Check the
  // ordinary, motion-enabled keyboard path past the palette to the player.
  await page.emulateMedia({reducedMotion:'no-preference'})
  try {
    await newDocument(page,source)
    await sample(page).locator('.pl-peek-split').waitFor()
    await page.evaluate(()=>document.fonts.ready)
    for(let i=0;i<34+downloadLinks.length;i++){
      await key('Tab')
      if(await page.evaluate(()=>document.activeElement?.tagName==='VIDEO'))break
    }
    await active('video')
    assert.equal(await page.locator('video').evaluate(async video=>{
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))
      const box=video.getBoundingClientRect()
      const top=document.querySelector('.nav').getBoundingClientRect().bottom
      const ring=getComputedStyle(video)
      return box.top>top && box.bottom<innerHeight && ring.outlineStyle==='solid' && parseFloat(ring.outlineWidth)>=2
    }),true,'Tab reaches a visible player with a focus outline')
  } finally {
    await page.emulateMedia({reducedMotion:'reduce'})
  }
}

async function touchAndFallback(browser,source) {
  const page = await freshPage(browser,{isMobile:true,hasTouch:true,viewport:{width:375,height:812},deviceScaleFactor:2})
  const errors = []
  page.setDefaultTimeout(8000)
  try {
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',route=>{
      const url=route.request().url()
      if (url===source+'media/walkthrough.mp4') return route.fulfill({status:404,body:''})
      if (url.startsWith(source) || /^(blob:|data:)/.test(url)) return route.continue()
      errors.push('Outside preview '+new URL(url).origin)
      return route.abort()
    })
    await page.goto(source)
    const touch = selector=>page.locator(selector).tap()
    const widget=sample(page)
    await widget.locator('[data-preview="3"]').tap()
    assert.match(await widget.locator('[data-lab="preview-output"]').textContent(),/46$/)
    await touch('[data-locale]')
    await widget.locator('.pl-peek[lang="ru"]').waitFor()
    assert.match(await widget.locator('[data-lab="preview-output"]').textContent(),/Серый 46$/)
    if (shots) {
      await page.evaluate(()=>document.fonts.ready)
      await page.screenshot({path:join(shots,'touch-375-ru.png'),scale:'css'})
    }
    await touch('.nav__toggle')
    await touch('#navigation [href="#studio-setup"]')
    await page.waitForURL(url=>url.hash==='#studio-setup')
    await page.waitForFunction(()=>Math.abs(document.getElementById('studio-setup').getBoundingClientRect().top-document.querySelector('.nav').offsetHeight-24)<2)
    assert.equal(await page.locator('#setup-title').innerText(),'Скачать Studio Next')
    assert.equal(await page.locator('.nav__toggle').getAttribute('aria-expanded'),'false')
    await touch('.nav__toggle')
    await touch('#navigation [href="#pixel-lab"]')
    await page.waitForFunction(()=>Math.abs(document.getElementById('pixel-lab').getBoundingClientRect().top)<2)
    await touch('#pixel-lab [href="#challenge"]')
    await page.waitForFunction(()=>Math.abs(document.getElementById('challenge').getBoundingClientRect().top)<2)
    await touch('[data-guess="0"]')
    assert.match(await page.locator('[data-result]').textContent(),/Верно/)
    await touch('[data-next]')
    await touch('[data-guess="1"]')
    assert.match(await page.locator('[data-result]').textContent(),/Верно.*1593/)
    await touch('.nav__toggle')
    await touch('#navigation [href="#map"]')
    await page.waitForURL(url=>url.hash==='#map')
    await page.waitForFunction(()=>Math.abs(document.getElementById('map').getBoundingClientRect().top)<2)
    assert.equal(await page.locator('.nav__toggle').getAttribute('aria-expanded'),'false')
    await page.goBack()
    await widget.locator('.pl-peek[lang="ru"]').waitFor()
    await page.reload()
    await widget.locator('.pl-peek[lang="ru"]').waitFor()
    await touch('[data-play]')
    await page.locator('[data-video-error]').waitFor()
    assert.match(await page.locator('[data-video-error]').textContent(),/Браузер/)
    await touch('[data-locale]')
    assert.match(await page.locator('[data-video-error]').textContent(),/unavailable/)
    await touch('#pixel-lab [data-lesson]')
    await page.locator('[data-lab="reveal"]').tap()
    assert.equal(await page.locator('[data-lab="output"]').textContent(),'157')
    assert.deepEqual(errors,[])
    console.log('Touch viewport, smooth navigation, Russian refresh and unavailable-video fallback passed.')
  } finally {await page.close()}
}

async function exercise(browser,source,sizes) {
  const onDisk = source.startsWith('file:')
  const failures = []
  const page = await freshPage(browser,{reducedMotion:'reduce',viewport:{width:sizes[0][0],height:sizes[0][1]}})
  if (onDisk) await page.context().setOffline(true)
  page.context().on('serviceworker',()=>failures.push('Unexpected service worker'))
  page.setDefaultTimeout(8500)
  await page.route('**/*',async route=>{
    const url = route.request().url()
    if (/^(blob:|data:)/.test(url) || (onDisk?url.startsWith('file:'):url.startsWith(source))) return route.continue()
    failures.push('Outside preview '+new URL(url).origin)
    await route.abort()
  })
  page.on('pageerror',e=>failures.push(e.message))
  page.on('console',m=>{if(m.type()==='error')failures.push(m.text().slice(0,160))})
  page.on('response',r=>{if(r.status()>=400)failures.push('HTTP '+r.status()+' '+r.request().resourceType())})
  const shot = async name=>{
    if (shots) await page.screenshot({path:join(shots,(onDisk?'':'http-')+name+'.png'),animations:'disabled'})
  }
  try {
    for (const [width,height] of sizes) {
      console.log((onDisk?'file':'http')+' '+width+' × '+height)
      await page.setViewportSize({width,height})
      await newDocument(page,source)
      await sample(page).locator('[data-preview="0"]').waitFor()
      await layout(page)
      if (width===1440 || width<400 || width===768 || width===1024) await shot(width+'-hero')
      await links(page,source)
      await previewLab(page)
      if (width===1440 || width===390) {
        await challenge(page,source,shot,width)
        await faqAndDownloads(page)
        await menuAndPlayback(page)
        await page.locator('.nav .brand').click()
        for (const id of ['editions','downloads','studio-setup','build','map','pixel-lab','challenge','video','privacy']) {
          await page.evaluate(id=>document.getElementById(id).scrollIntoView(),id)
          await page.locator('img.receipt').evaluate(el=>el.decode())
          await shot(width+'-'+id)
        }
        await keyboardEntry(page,source)
        await checkThumbnail(page,source)
      }
      assert.deepEqual(failures,[])
    }
    await checkPath(page,source)
    await page.goto(source)
    await page.setViewportSize({width:1024,height:768})
    await page.evaluate(()=>{document.documentElement.style.fontSize='125%'})
    await layout(page)
    await shot('enlarged')
    if (!onDisk) {
      assert.deepEqual(await page.evaluate(()=>[localStorage.length,sessionStorage.length,document.cookie]),[0,0,''])
    }
    assert.deepEqual(failures,[])
  } finally {
    if (failures.length) console.error(failures)
    await page.close()
  }
}

async function main() {
  if (shots) mkdirSync(shots)
  const browser = await chromium.launch({executablePath:process.env.RMX_BROWSER,headless:true,timeout:30000,
    args:['--disable-background-networking','--disable-component-update']})
  try {
    await exercise(browser,local,layouts)
    console.log('Offline previews, layout, language, challenge, private sharing, downloads, FAQ, video chapters, fresh lesson and receipt map passed.')
    if (served) {
      await preview(async url=>{
        await exercise(browser,url,[layouts[0],layouts[6]])
        await touchAndFallback(browser,url)
      })
      console.log('Loopback subpath, response ranges, language, storage and demo links passed.')
    }
  } finally {await browser.close()}
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
