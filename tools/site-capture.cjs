// SPDX-License-Identifier: MIT
// node tools/site-capture.cjs --out <new folder>
// --all adds a GIF and the short, portrait and full lesson films.
// --gif or --stills limits the output. --social creates the sharing card.
// Chromium, FFmpeg and ffprobe must be installed locally.
// Capture the real local lesson. Only the pointer is drawn over the UI.
// Chapter titles occupy a separate strip. Every state comes from a real input
// or click and its result is checked before the next action.
const fs = require('node:fs')
const assert = require('node:assert/strict')
const {join,resolve} = require('node:path')
const {tmpdir} = require('node:os')
const {pathToFileURL} = require('node:url')
const {execFileSync} = require('node:child_process')
const {createHash} = require('node:crypto')
const root = resolve(__dirname,'..')
const {freshPage} = require('./browser/profile.cjs')
const {chromium} = require(require.resolve('playwright-core',{paths:[join(root,'tools/browser')]}))
const demo = join(root,'docs/demo/index.html')
const demoURL = pathToFileURL(demo).href
const sha = f => createHash('sha256').update(fs.readFileSync(f)).digest('hex')
const ffmpeg = args => execFileSync('ffmpeg',['-hide_banner','-loglevel','error','-n','-threads','2','-filter_threads','2','-filter_complex_threads','2',...args])
const format = n => String(n).padStart(5,'0')
const frames = (dir,name) => join(dir,name+'-%05d.png')

async function open(browser,viewport,deviceScaleFactor,errors) {
  const page = await freshPage(browser,{offline:true,acceptDownloads:true,reducedMotion:'reduce',viewport,deviceScaleFactor})
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',r=>{if(!/^(file:|data:|blob:)/.test(r.url()))errors.push('Nonlocal request')})
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,120))})
  page.setDefaultTimeout(8000)
  return page
}

async function pointer(page,touch) {
  await page.evaluate(touch=>{
    const cursor=document.createElement('div')
    cursor.style.cssText='position:fixed;left:0;top:0;width:24px;height:30px;z-index:99;pointer-events:none;transform-origin:0 0;transform:translate(-40px,-40px);filter:drop-shadow(0 1px 2px #000a)'
    if(touch) {
      cursor.style.cssText+=';border-radius:50%;height:24px;border:2px solid white;background:#c2f75a85'
    } else {
      cursor.innerHTML='<svg viewBox="0 0 26 31" width="24" height="30"><path fill="white" stroke="#070907" stroke-width="1.8" stroke-linejoin="round" d="M2 2L22 18H13L17 27L12 29L8 20L2 26Z"/></svg>'
    }
    document.body.append(cursor)
    const move=e=>{
      const d=touch?14:2
      cursor.style.transform='translate('+(e.clientX-d)+'px,'+(e.clientY-d)+'px) scale('+(e.buttons ? .83:1)+')'
      cursor.style.opacity=touch&&!e.buttons?'0':'1'
    }
    for(const event of ['pointermove','pointerdown','pointerup'])addEventListener(event,move,true)
  },touch)
}

async function camera(browser,dir,options,errors) {
  const {width,height,dpr=1,fps=24,touch=false}=options
  const page=await open(browser,{width,height},dpr,errors)
  const field=id=>typeof id==='string'?page.locator('[data-lab="'+id+'"]'):id
  const text=id=>field(id).textContent()
  await page.goto(demoURL)
  await field('root').waitFor()
  await page.evaluate(()=>document.fonts.ready)
  await pointer(page,touch)
  const clip=options.clip||{x:0,y:0,width,height}
  const output=join(dir,'raw-')
  let index=0,x=clip.x+width*.19,y=clip.y+clip.height*.19
  await page.mouse.move(x,y)
  const hold=async(n=1)=>{
    assert.ok(n>0&&Number.isInteger(n),'Invalid reading time at '+index/fps+'s')
    const first=output+format(index)+'.png'
    const png=await page.screenshot({path:first,clip,animations:'disabled'})
    assert.equal(png.readUInt32BE(16),Math.round(clip.width*dpr))
    assert.equal(png.readUInt32BE(20),Math.round(clip.height*dpr))
    index++
    for(let i=1;i<n;i++)fs.linkSync(first,output+format(index++)+'.png')
  }
  const to=seconds=>hold(Math.round(seconds*fps)-index)
  const ease=t=>.5-.5*Math.cos(Math.PI*t)
  const glide=async(id,seconds=.55,fx=.5,fy=.5)=>{
    const box=await field(id).boundingBox()
    assert.ok(box,'Missing '+id)
    const a=x,b=y,tx=box.x+box.width*fx,ty=box.y+box.height*fy
    assert.ok(tx>clip.x&&tx<clip.x+clip.width&&ty>clip.y&&ty<clip.y+clip.height,
      'Control outside recording area: '+id+' at '+[tx,ty].join(','))
    const n=touch && id!=='canvas' ? 0 : Math.round(seconds*fps)
    if(n===0){x=tx;y=ty;await page.mouse.move(x,y)}
    for(let f=1;f<=n;f++){
      const k=ease(f/n)
      x=a+(tx-a)*k
      y=b+(ty-b)*k
      await page.mouse.move(x,y)
      await hold()
    }
  }
  const click=async(id,seconds,fx,fy)=>{
    await glide(id,seconds,fx,fy)
    await page.mouse.down()
    await hold(touch?4:2)
    await page.mouse.up()
  }
  const type=async(value,spacing=4)=>{
    for(const key of value){
      await page.keyboard.press(key)
      await hold(spacing)
    }
  }
  const step=i=>field('step').nth(i-1)
  const checkResult=async observed=>{
    assert.equal(await text('output'),'158')
    assert.equal(await field('evidence').getAttribute('data-observed'),String(observed))
    if(!observed)assert.match(await text('compare-note'),/1581.*1587.*same whole part/)
  }
  return {page,field,text,step,glide,click,hold,to,type,checkResult,count:()=>index,clip,fps,ease}
}

async function gif(cam) {
  const {page,field,step,glide,click,hold,to,type,checkResult,text}=cam
  await field('green-value').press('ArrowUp')
  assert.equal(await field('green-value').inputValue(),'131')
  await to(.44)
  await click('answer',.5)
  await type('158',2)
  await to(1.63)
  await page.keyboard.press('Enter')
  await checkResult(true)
  await to(2.13)
  await glide('canvas',.52,.51)
  await page.mouse.down()
  await glide('canvas',.68,.85)
  await glide('canvas',.75,.28)
  await glide('canvas',.69,.71)
  await page.mouse.up()
  assert.equal(await field('wipe').inputValue(),'71')
  await to(4.94)
  await click(step(2),.46)
  assert.equal(await text('equation'),'131 × 6 = 786')
  await to(6.13)
  await click('ir',.37)
  assert.equal(await text('reference'),'LLVM IR snapshot')
  await to(7.5)
}

function encodeGif(dir,file,fps) {
  const input=['-framerate',String(fps),'-i',frames(dir,'raw')]
  const palette=join(dir,'palette.png')
  ffmpeg([...input,'-vf','palettegen=max_colors=240:stats_mode=full','-frames:v','1',palette])
  ffmpeg([...input,'-i',palette,'-filter_complex','[0:v][1:v]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle',
    '-map_metadata','-1','-loop','0',file])
}

const intro = [
  [0, 'Change a pixel. Follow the code.', 'Sky selected · Set Green to 131'],
  [4, 'Predict the shade of gray.', 'Keep the whole part of the weighted average.'],
  [8, 'Check the result against the image.', 'Drag the divider to compare color and grayscale.'],
  [12, 'Where does green enter the calculation?', 'Step 2 · Line 5 in the C source multiplies green by 6.'],
  [16, 'Increase green by one. What changes?', 'Compare · Green goes from 131 to 132.'],
  [22, 'The sum changes. The answer stays at 158.', 'Both 1,581 and 1,587 give 158 after integer division by 10.']
]
const short = [
  [0, 'Can two different colors give the same gray?', 'Pixel Lab · Start with Green at 131.'],
  [4, 'The first shade is 158.', 'Drag to compare the original and filtered image.'],
  [7.5, 'Now try Green at 132.', 'Does the answer change?'],
  [11, 'Still 158. The last step explains why.', '1,581 ÷ 10 and 1,587 ÷ 10 have the same whole part.']
]
const lesson = [
  [0, 'Can two different colors give the same gray?', 'Try it in Pixel Lab with the sky pixel selected.'],
  [4, 'Raise Green to 131.', 'Keep Red at 240 and Blue at 75.'],
  [8, 'Predict the weighted average.', 'Red has three parts, green has six and blue has one.'],
  [13, 'The answer is 158.', 'This input matches a recorded run of the C function.'],
  [17, 'Compare the two sides of the image.', 'Drag the divider. The selected pixel stays in place.'],
  [22, 'Follow the green channel into C.', 'Step 2 · On line 5, 131 × 6 gives 786.'],
  [27, 'Add all three contributions.', 'Step 3 · Red 720, green 786 and blue 75 add up to 1,581.'],
  [31, 'The division drops the fractional part.', 'Step 4 · 1,581 divided by 10 gives 158 with a remainder of 1.'],
  [35, 'Increase green by one.', 'Compare changes Green from 131 to 132.'],
  [39, 'Will the shade change?', 'Try the same prediction again.'],
  [43, 'The final shade is still 158.', 'This second result is calculated locally.'],
  [47, 'Find the first difference.', 'The green term changed from 786 to 792.'],
  [51, 'The new sum is 1,587.', 'The remainder is now 7. The whole part is still 158.'],
  [55, 'Look for udiv in the compiler snapshot.', 'It implements the division on line 7 of the C source.'],
  [58, 'Save both calculations.', 'The Markdown report includes the inputs and steps.']
]

// Pan over the captured viewport, snapping the crop to whole device pixels.
async function panTo(cam,y,n) {
  const start=cam.clip.y
  const unit=cam.clip.width===432?2:4
  for(let i=1;i<=n;i++){
    cam.clip.y=Math.round((start+(y-start)*cam.ease(i/n))/unit)*unit
    await cam.hold()
  }
}

async function trace(cam,duration) {
  const {page,field,step,glide,click,hold,to,type,checkResult,text}=cam
  const compact=duration===15,long=duration===60
  const pan=(y,n=20)=>panTo(cam,y,n)
  assert.equal(await text('sample'),'RGB 240, 130, 75')
  if(compact){
    await field('green-value').press('ArrowUp')
  } else {
    await to(long?3.7:.85)
    await click('green-value',long ? .9 : .72)
    await to(long?5.3:2.16)
    await page.keyboard.press('ArrowUp')
  }
  assert.equal(await field('green-value').inputValue(),'131')
  await to(long ? 8.25 : compact ? .22 : 3.65)
  await click('answer',compact ? .4 : .68,.34)
  await to(long?10.15:compact?1:4.85)
  await type('158',long?7:4)
  await to(long?11.95:compact?2:5.96)
  await click('check',compact ? .44 : .62)
  await checkResult(true)
  await to(long?16.52:compact?3.85:7.68)
  await glide('canvas',compact ? .61 : .85,.51)
  await page.mouse.down()
  await glide('canvas',long?1.06:.74,.85)
  await glide('canvas',long?1.42:.82,.26)
  await glide('canvas',long?1.17:.72,.72)
  await page.mouse.up()
  assert.equal(await field('wipe').inputValue(),'72')
  if(!compact){
    await to(long?21.7:11.64)
    await click(step(2),.61)
    assert.equal(await text('reference'),'pixel.c:5')
    assert.match(await text('equation'),/131 × 6 = 786/)
    await to(long?23.4:13.5)
    await glide(field('line').nth(1),.58,.79)
  }
  if(long){
    await to(26.7)
    await click(step(3),.61)
    assert.equal(await text('reference'),'pixel.c:6')
    await to(30.75)
    await click(step(4),.46)
    assert.equal(await text('reference'),'pixel.c:7')
    assert.match(await text('equation'),/1581 ÷ 10 → 158/)
  }
  await to(long?34.72:compact?6.97:15.69)
  await click('compare',compact ? .5 : .76)
  assert.equal(await field('green-value').inputValue(),'132')
  assert.match(await text('compare-note'),/131 → 132/)
  await to(long?39.22:compact?8.57:17.76)
  await type('158',long?7:4)
  await to(long?41.88:compact?9.55:19.06)
  await click('check',compact ? .43 : .65)
  await checkResult(false)
  assert.equal(await text('reference'),'pixel.c:5')
  assert.match(await text('previous-step'),/131 × 6 = 786/)
  assert.match(await text('equation'),/132 × 6 = 792/)
  if(long){
    await to(45.92)
    await click('first-change')
    assert.equal(await text('reference'),'pixel.c:5')
    await to(47.3)
    await pan(316,18)
  }
  await to(long?50.55:compact?10.69:21.48)
  await click(step(4),compact ? .42 : .55)
  assert.match(await text('previous-step'),/1581 ÷ 10 → 158/)
  assert.match(await text('equation'),/1587 ÷ 10 → 158/)
  if(!compact){
    if(!long){
      await to(23.5)
      await pan(316,15)
    }
    await to(long?54.5:24.55)
    await click('ir',.56)
    assert.equal(await text('reference'),'LLVM IR snapshot')
    await page.locator('[data-source="7"][aria-current="step"]').first().waitFor()
  }
  if(long){
    await to(57.03)
    await pan(192,13)
    const fileEvent=page.waitForEvent('download')
    await click('save',.77)
    const download=await fileEvent
    assert.equal(download.suggestedFilename(),'ReverseMaxxing-pixel.md')
    const report=fs.readFileSync(await download.path(),'utf8')
    assert.match(report,/First · 240, 131, 75 → 158 · Matches a recorded C run/)
    assert.match(report,/Current · 132 × 6 = 792/)
    assert.match(report,/No matching recorded C run/)
  }
  await to(duration)
}

function style() {
  const font=(name,file)=>'@font-face{font-family:'+name+';font-weight:100 900;src:url(data:font/woff2;base64,'+
    fs.readFileSync(join(root,'shared/fonts',file+'UIMixVar.woff2')).toString('base64')+')}'
  const mark='data:image/svg+xml;base64,'+fs.readFileSync(join(root,'port/mark.svg')).toString('base64')
  return font('Inter','Inter')+font('Mono','JetBrainsMono')+
    '*{box-sizing:border-box}body{margin:0;color:#f4f6ef;background:#0f1210;font-family:Inter,sans-serif}'+
    'i{background:center/contain no-repeat url("'+mark+'");width:49px;height:40px;display:block}'+
    'b{display:flex;align-items:center;gap:13px;letter-spacing:-1.25px;font-size:29px;font-weight:690}'+
    'h1,p{margin:0}h1{font-weight:610;font-size:39px;line-height:1.2;letter-spacing:-1.2px}'+
    'p{font-size:24px;color:#bdc6bd;line-height:1.2;margin-top:8px}'+
    'small{color:#c2f75a;font:500 19px Mono;letter-spacing:1.25px}'+
    'main{display:flex;height:100%;padding:0 72px;align-items:center;position:relative;border-bottom:2px solid #30372f}'+
    'aside{min-width:333px;border-right:2px solid #343b34;margin-right:46px}'+
    'aside small{display:block;margin:7px 0 0 62px}header{border-top:6px solid #c2f75a;position:absolute;top:0;left:0}'+
    'section{white-space:nowrap}html,body{height:100%}'
}

async function titles(browser,dir,cues,duration,errors,vertical=false) {
  const viewport=vertical?{width:1080,height:340}:{width:1600,height:150}
  const page=await open(browser,viewport,1,errors)
  let css=style()
  if(vertical){
    css+='main{display:block;padding:78px 76px 0}aside{display:flex;border:0;align-items:center;gap:26px;margin:0}'+
      'aside small{font-size:25px;margin:0}b{font-size:35px}section{white-space:normal}h1{font-size:57px;line-height:1.08;letter-spacing:-2.2px;margin-top:22px}p{font-size:33px;margin-top:13px}'
  }
  await page.setContent('<!doctype html><style>'+css+'</style><main><header></header><aside><b><i></i>ReverseMaxxing</b>'+
    '<small></small></aside><section><h1></h1><p></p></section></main>')
  for(let i=0;i<cues.length;i++){
    const [start,heading,detail]=cues[i], end=cues[i+1]?.[0]??duration
    const fits=await page.evaluate(async({heading,detail,i,count})=>{
      const q=s=>document.querySelector(s)
      q('header').style.width=((i+1)/count*100)+'%'
      q('small').textContent='PIXEL LAB  /  '+String(i+1).padStart(2,'0')
      q('h1').textContent=heading
      q('p').textContent=detail
      await document.fonts.ready
      return q('section').getBoundingClientRect().right < innerWidth-36 &&
        q('section').getBoundingClientRect().bottom < innerHeight-10
    },{heading,detail,i,count:cues.length})
    assert.ok(fits,'Caption outside frame: '+heading)
    const file=join(dir,'title-'+format(start*24)+'.png')
    await page.screenshot({path:file})
    for(let n=start*24+1;n<end*24;n++)fs.linkSync(file,join(dir,'title-'+format(n)+'.png'))
  }
  await page.close()
}

function encodeMovie(dir,file,duration,vertical) {
  const inputs=['-framerate','24','-i',frames(dir,'title'),'-framerate','24','-i',frames(dir,'raw')]
  const stack='[0:v][1:v]vstack=inputs=2'
  ffmpeg([...inputs,'-filter_complex',stack,'-an','-c:v','libx264','-threads','3','-preset','fast','-crf','16',
    '-pix_fmt','yuv420p','-map_metadata','-1','-movflags','+faststart','-fflags','+bitexact',file])
  const info=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-of','json',file],{encoding:'utf8'}))
  const stream=info.streams[0]
  assert.equal(info.streams.length,1)
  assert.equal(stream.codec_name,'h264')
  assert.equal(Number(stream.duration),duration)
  assert.equal(Number(stream.nb_frames),duration*24)
  assert.equal(stream.width,vertical?1080:1600)
  assert.equal(stream.height,vertical?1920:1000)
  console.log(stream.codec_name,stream.width,stream.height,'duration',duration,'frames',stream.nb_frames)
}

const verticalTitles = [
  [0, 'Two colors. One shade?', 'Start with the sky pixel.'],
  [2.5, 'Raise Green to 131.', 'Red and blue stay the same.'],
  [5, 'Predict the shade of gray.', 'Keep the whole part of the average.'],
  [9, 'Check the result.', 'Drag the divider to compare both sides.'],
  [13.5, 'Raise Green to 132.', 'Choose Compare to change one input.'],
  [16.5, 'Will 158 still work?', 'Try the same answer again.'],
  [20, 'The answer is still 158.', 'The green term rises from 786 to 792.'],
  [23.5, 'Why the same shade?', 'Both sums give 158 after integer division.'],
  [27, 'Find the division in IR.', 'Look for udiv on the highlighted line.']
]

async function verticalTrace(cam) {
  const {page,field,step,glide,click,hold,to,type,checkResult,text}=cam
  const pan=(y,n=20)=>panTo(cam,y,n)
  assert.equal(await text('sample'),'RGB 240, 130, 75')
  await to(1.9)
  await pan(178)
  await click('green-value')
  await to(3.22)
  await page.keyboard.press('ArrowUp')
  assert.equal(await field('green-value').inputValue(),'131')
  await to(4.25)
  await pan(456)
  await to(5.65)
  await click('answer')
  await type('158',6)
  await to(7.2)
  await click('check')
  await checkResult(true)
  await to(8.95)
  await pan(166)
  await glide('canvas',0,.51)
  await page.mouse.down()
  await glide('canvas',.82,.85)
  await glide('canvas',.96,.26)
  await glide('canvas',.83,.72)
  await page.mouse.up()
  assert.equal(await field('wipe').inputValue(),'72')
  await to(13.3)
  await pan(458)
  await to(14.75)
  await click('compare')
  assert.equal(await field('green-value').inputValue(),'132')
  assert.match(await text('compare-note'),/131 → 132/)
  await to(16.85)
  await type('158',6)
  await to(18.52)
  await click('check')
  await checkResult(false)
  assert.match(await text('previous-step'),/131 × 6 = 786/)
  assert.match(await text('equation'),/132 × 6 = 792/)
  await to(19.95)
  await pan(682)
  await to(23.5)
  await click(step(4))
  assert.match(await text('previous-step'),/1581 ÷ 10 → 158/)
  assert.match(await text('equation'),/1587 ÷ 10 → 158/)
  await to(26.2)
  await pan(980)
  await click('ir')
  assert.equal(await text('reference'),'LLVM IR snapshot')
  await page.locator('[data-source="7"][aria-current="step"]').first().waitFor()
  await to(30)
}

async function stills(browser,out,errors) {
  const page=await open(browser,{width:768,height:920},1,errors)
  await page.goto(demoURL+'#en')
  await page.locator('.edges g').first().waitFor()
  await page.evaluate(()=>document.fonts.ready)
  assert.equal(await page.locator('.total b').textContent(),'857¢')
  await page.locator('.editor').first().screenshot({path:join(out,'receipt.png')})
  await page.goto('about:blank')
  await page.setViewportSize({width:1280,height:804})
  await page.goto(demoURL+'#en')
  await page.locator('.edges g').first().waitFor()
  await page.evaluate(()=>document.fonts.ready)
  await page.screenshot({path:join(out,'receipt-map.png')})
  await page.goto('about:blank')
  await page.setViewportSize({width:1360,height:892})
  await page.goto(demoURL)
  const lab=id=>page.locator('[data-lab="'+id+'"]')
  const capture=async name=>{
    await page.mouse.move(2,2)
    await page.evaluate(()=>document.fonts.ready)
    await page.screenshot({path:join(out,name+'.png'),animations:'disabled'})
  }
  await lab('green-value').press('ArrowUp')
  await lab('answer').fill('158')
  await lab('check').click()
  const slide=await lab('canvas').boundingBox()
  await page.mouse.move(slide.x+slide.width*.51,slide.y+slide.height/2)
  await page.mouse.down()
  await page.mouse.move(slide.x+slide.width*.73,slide.y+slide.height/2,{steps:16})
  await page.mouse.up()
  await lab('step').nth(1).click()
  assert.equal(await lab('output').textContent(),'158')
  assert.equal(await lab('equation').textContent(),'131 × 6 = 786')
  await capture('pixel-lab')
  await lab('compare').click()
  await lab('answer').fill('158')
  await lab('check').click()
  await page.setViewportSize({width:1360,height:1024})
  assert.equal(await lab('output').textContent(),'158')
  assert.equal(await lab('green-value').inputValue(),'132')
  await capture('comparison')
  await lab('step').nth(3).click()
  await lab('ir').click()
  assert.equal(await lab('reference').textContent(),'LLVM IR snapshot')
  await capture('compiler')
  await page.goto('about:blank')
  await page.setViewportSize({width:420,height:890})
  await page.goto(demoURL)
  await lab('green-value').press('ArrowUp')
  await capture('mobile')
  await page.close()
}

async function record(browser,out,duration,cues,filename,errors,posterOnly=false) {
  const dir=fs.mkdtempSync(join(tmpdir(),'rmx-capture-'))
  try {
    const vertical=duration===30
    const options=vertical
      ? {width:432,height:1640,dpr:2.5,touch:true,clip:{x:0,y:0,width:432,height:632}}
      : {width:1280,height:1024,dpr:1.25,clip:{x:0,y:192,width:1280,height:680}}
    if(cues)await titles(browser,dir,cues,duration,errors,vertical)
    const cam=await camera(browser,dir,cues?options:{width:1000,height:722,fps:16},errors)
    if(!cues)await gif(cam)
    else if(vertical)await verticalTrace(cam)
    else await trace(cam,duration)
    assert.equal(cam.count(),duration*cam.fps)
    await cam.page.close()
    assert.deepEqual(errors,[])
    const file=join(out,filename)
    if(duration===28){
      // Join the same two layers used in frame 230 of the introduction.
      ffmpeg(['-i',join(dir,'title-00230.png'),'-i',join(dir,'raw-00230.png'),'-filter_complex','vstack',
        '-frames:v','1','-map_metadata','-1','-fflags','+bitexact',join(out,'preview.png')])
    }
    if(posterOnly)return
    if(cues)encodeMovie(dir,file,duration,vertical)
    else encodeGif(dir,file,cam.fps)
    console.log(filename,fs.statSync(file).size,'bytes',sha(file))
  }finally{
    fs.rmSync(dir,{recursive:true,force:true})
  }
}

async function main() {
  const {values}=require('node:util').parseArgs({options:{
    out:{type:'string'},all:{type:'boolean'},social:{type:'boolean'},stills:{type:'boolean'},gif:{type:'boolean'}
  }})
  if(!values.out||[values.social,values.stills,values.gif,values.all].filter(Boolean).length>1)
    throw Error('Use --out <new directory> with optional --all, --gif, --stills or --social.')
  const out=resolve(values.out)
  if(fs.existsSync(out))throw Error('Choose a new output directory. Existing captures are retained.')
  if(values.social)return require('./brand.cjs').render(out,true)
  for(const tool of ['ffmpeg','ffprobe'])execFileSync(tool,['-version'])
  const before=sha(demo)
  fs.mkdirSync(out,{recursive:true})
  const browser=await chromium.launch({headless:true,executablePath:process.env.RMX_BROWSER,timeout:30000,
    args:['--disable-background-networking','--disable-component-update','--no-first-run']})
  try {
    console.log('Demo SHA-256',before,'Chromium',browser.version())
    const errors=[]
    if(!values.gif){
      await stills(browser,out,errors)
      await record(browser,out,28,intro,'walkthrough.mp4',errors,values.stills)
    }
    if(values.gif||values.all)await record(browser,out,7.5,null,'pixel-lab.gif',errors)
    if(values.all){
      await record(browser,out,15,short,'social-15s.mp4',errors)
      await record(browser,out,30,verticalTitles,'vertical-30s.mp4',errors)
      await record(browser,out,60,lesson,'walkthrough-60s.mp4',errors)
    }
    assert.deepEqual(errors,[])
    assert.equal(sha(demo),before,'The demo changed during capture.')
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e.stack);process.exitCode=1})
