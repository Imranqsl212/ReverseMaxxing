// SPDX-License-Identifier: MIT
// Record the local receipt lesson. A visible cursor follows actual pointer
// events. All text, prices, code and call edges come from the shipped page.
// node tools/capture-demo.cjs [--out <new directory>] [--verify]
// With no --out, replace the three documentation assets only after capture.
const {join,resolve}=require('node:path')
const {tmpdir}=require('node:os')
const {pathToFileURL}=require('node:url')
const {createHash}=require('node:crypto')
const {execFileSync}=require('node:child_process')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const {freshPage}=require('./browser/profile.cjs')
const {chromium}=require(require.resolve('playwright-core',{paths:[join(__dirname,'browser'),__dirname]}))
const docs=join(__dirname,'../docs')
const file=join(docs,'demo/index.html')
const url=pathToFileURL(file).href
const viewport={width:1280,height:782}
const fps=12
const digest=data=>createHash('sha256').update(data).digest('hex')
const screenshot=page=>page.screenshot({type:'png',animations:'disabled',scale:'css'})

async function openLesson(page,language) {
  // Hash-only navigation reuses the current view. Start each take from a
  // fresh document so the final highlighted node cannot leak into the next.
  await page.goto('about:blank')
  await page.mouse.move(0,0)
  await page.goto(url+'#'+language)
  await page.locator('.edges g').first().waitFor()
  await page.evaluate(async()=>{
    await document.fonts.ready
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))
  })
  const text=selector=>page.locator(selector).textContent()
  assert.equal(await page.locator('.map-shell').getAttribute('lang'),language)
  assert.equal(await text('.headline h1'),language==='ru'?'Путь результата':'Trace the total')
  assert.equal(await text('.inspect h2'),'discount')
  assert.equal(await text('.total b'),'857¢')
  assert.equal(await page.locator('.node').count(),6)
  assert.equal(await page.locator('.edges g').count(),5)
  assert.equal(await page.locator('[data-action="close"]').isVisible(),true)
  assert.match(await text('.snippet'),/subtotal >= 800/)
  return screenshot(page)
}

// Two passes avoid keeping hundreds of full-size decoded frames in a single
// palette-generation filter graph. Force single-threaded palette generation
// and fixed dithering so repeated takes with this toolchain are comparable.
function encode(frames) {
  const base=['-hide_banner','-loglevel','error','-threads','1',
    '-filter_threads','1','-filter_complex_threads','1',
    '-framerate',String(fps),'-i',join(frames,'%04d.png')]
  const palette=execFileSync('ffmpeg',[...base,'-vf','palettegen=max_colors=224:stats_mode=full',
    '-frames:v','1','-threads','1','-c:v','png','-f','image2pipe','pipe:1'])
  const gif=execFileSync('ffmpeg',[...base,'-threads','1','-f','image2pipe','-c:v','png','-i','pipe:0',
    '-filter_complex','[0:v][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle',
    '-map_metadata','-1','-threads','1','-loop','0','-f','gif','pipe:1'],
    {input:palette,maxBuffer:16*1024*1024})
  assert.equal(gif.toString('ascii',0,6),'GIF89a')
  assert.equal(gif.readUInt16LE(6),viewport.width)
  assert.equal(gif.readUInt16LE(8),viewport.height)
  assert.equal(gif.at(-1),0x3b)
  return gif
}

async function record(page,frames) {
  await page.evaluate(()=>{
    const cursor=document.createElement('div')
    cursor.style.cssText='position:fixed;left:0;top:0;width:26px;height:31px;z-index:99;pointer-events:none;filter:drop-shadow(0 1px 2px #000a);transform-origin:0 0'
    cursor.innerHTML='<svg viewBox="0 0 26 31" width="26" height="31"><path fill="white" stroke="#0a0c08" stroke-width="1.6" stroke-linejoin="round" d="M2 2L22 18H13L17 27L12 29L8 20L2 26Z"/></svg>'
    document.body.append(cursor)
    const move=e=>{cursor.style.transform='translate('+(e.clientX-2)+'px,'+(e.clientY-2)+'px) scale('+(e.buttons===1 ? .83 : 1)+')'}
    for(const event of ['pointermove','pointerdown','pointerup'])addEventListener(event,move,true)
  })
  const action=id=>page.locator('[data-action="'+id+'"]')
  const text=selector=>page.locator(selector).textContent()
  const home={x:508,y:553}
  let count=0,x=home.x,y=home.y
  async function hold(n=1) {
    const data=await screenshot(page)
    for(let j=0;j<n;j++)fs.writeFileSync(join(frames,String(count++).padStart(4,'0')+'.png'),data)
  }
  async function glide(tx,ty,n) {
    const x0=x,y0=y
    for(let f=1;f<=n;f++){
      const k=(1-Math.cos(f/n*Math.PI))*.5
      x=Math.round(x0+(tx-x0)*k)
      y=Math.round(y0+(ty-y0)*k)
      await page.mouse.move(x,y)
      await hold()
    }
  }
  async function click(id,reading,total,selected,duration=7) {
    const box=await action(id).boundingBox()
    assert.ok(box&&box.x>=0&&box.y>=0&&box.x+box.width<=viewport.width&&box.y+box.height<=viewport.height,
      'Missing or clipped control '+id)
    await glide(box.x+box.width*.55,box.y+box.height*.5,duration)
    await page.mouse.down()
    await hold()
    await page.mouse.up()
    assert.equal(await text('.total b'),total+'¢',id)
    assert.equal(await text('.inspect h2'),selected,id)
    if(id==='plain'||id==='code')assert.equal(await action(id).getAttribute('aria-pressed'),'true')
    await hold(reading)
  }
  await page.mouse.move(x,y)
  await hold(12)
  await click('qty-',15,729,'discount')
  assert.equal(await text('[data-action="term-discount"] b'),'0¢')
  await click('qty+',6,857,'discount',5)
  assert.equal(await text('[data-action="term-discount"] b'),'100¢')
  await click('qty+',13,1040,'discount',1)
  await click('term-shipping',15,1040,'shipping')
  assert.equal(await text('[data-action="term-shipping"] b'),'0¢')
  await click('code',10,1040,'shipping')
  assert.match(await text('.snippet'),/return net >= 1000/)
  await click('plain',5,1040,'shipping',5)
  await click('total',14,1040,'invoice')
  await click('reset',10,857,'invoice')
  await click('term-discount',6,857,'discount')
  await glide(home.x,home.y,6)
  console.log(count,'frames at',fps,'fps · 857 → 729 → 857 → 1040 → 857¢')
  return encode(frames)
}

async function take(page) {
  const ru=await openLesson(page,'ru')
  const en=await openLesson(page,'en')
  const frames=fs.mkdtempSync(join(tmpdir(),'rmx-receipt-'))
  try{
    return {'trace.png':en,'trace-ru.png':ru,'trace.gif':await record(page,frames)}
  }finally{
    fs.rmSync(frames,{recursive:true,force:true})
  }
}

async function capture() {
  const args=process.argv.slice(2)
  const verify=args.includes('--verify')
  if(verify)args.splice(args.indexOf('--verify'),1)
  if(args.length&&(args.length!==2||args[0]!=='--out'||!args[1]||args[1].startsWith('--')))
    throw Error('Use node tools/capture-demo.cjs [--out <new directory>] [--verify]')
  const output=args.length?resolve(args[1]):join(docs,'media')
  if(args.length&&fs.existsSync(output))throw Error('Choose a fresh output directory.')
  const source=digest(fs.readFileSync(file))
  const browser=await chromium.launch({executablePath:process.env.RMX_BROWSER,headless:true,timeout:30000})
  let media
  const errors=[]
  try{
    const page=await freshPage(browser,{offline:true,reducedMotion:'reduce',viewport,deviceScaleFactor:1})
    page.setDefaultTimeout(6000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',e=>{if(e.type()==='error')errors.push(e.text())})
    page.on('request',request=>{
      const u=request.url()
      if(u.split('#')[0]!==url&&!/^(data:|blob:|about:blank)/.test(u))errors.push('Unexpected request')
    })
    console.log('Chromium',browser.version(),'· Offline demo SHA-256',source)
    media=await take(page)
    assert.deepEqual(errors,[])
    if(verify){
      const second=await take(page)
      assert.deepEqual(errors,[])
      for(const name of Object.keys(media))assert.equal(digest(second[name]),digest(media[name]),name+' differs between takes')
      console.log('Two independent takes in one browser produced identical bytes for all three assets.')
    }
  }finally{await browser.close()}
  assert.equal(digest(fs.readFileSync(file)),source,'The source demo changed during recording.')
  fs.mkdirSync(output,{recursive:true})
  for(const [name,data] of Object.entries(media)){
    fs.writeFileSync(join(output,name),data)
    console.log(digest(data),name,data.length,'bytes')
  }
}
capture().catch(e=>{console.error(e);process.exitCode=1})
