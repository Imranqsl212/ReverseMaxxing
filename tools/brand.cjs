// SPDX-License-Identifier: MIT
// node tools/brand.cjs --out <new folder>
// Use the original Pixel Lab canvas, bundled fonts and shared product mark.
// The PNG app icons additionally require macOS and Swift with AppKit.
const assert = require('node:assert/strict')
const {execFileSync} = require('node:child_process')
const fs = require('node:fs')
const {tmpdir} = require('node:os')
const {join,resolve} = require('node:path')
const {pathToFileURL} = require('node:url')
const {parseArgs} = require('node:util')
const {freshPage} = require('./browser/profile.cjs')
const {chromium} = require(require.resolve('playwright-core',{paths:[join(__dirname,'browser')]}))
const root = resolve(__dirname,'..')
const mark = fs.readFileSync(join(root,'port/mark.svg'),'utf8')

function font(family,id) {
  const data=fs.readFileSync(join(root,'shared/fonts',id+'UIMixVar.woff2')).toString('base64')
  return '@font-face{font-family:'+family+';font-weight:100 900;src:url(data:font/woff2;base64,'+data+') format("woff2")}'
}

function icons(out) {
  if(process.platform!=='darwin') {
    console.log('Skipping app icons. Run on macOS with Swift and AppKit to include the two PNGs.')
    return
  }
  const temp=fs.mkdtempSync(join(tmpdir(),'rmx-icons-'))
  try {
    const icons=join(temp,'Icon.iconset')
    fs.mkdirSync(icons)
    execFileSync('xcrun',['swift','-module-cache-path',join(temp,'cache'),join(root,'port/icon.swift'),icons])
    fs.copyFileSync(join(icons,'icon_128x128.png'),join(out,'app-icon-128.png'))
    fs.copyFileSync(join(icons,'icon_512x512@2x.png'),join(out,'app-icon.png'))
  }finally{fs.rmSync(temp,{recursive:true,force:true})}
}

const base=font('Inter','Inter')+font('Jet','JetBrainsMono')+`
*{box-sizing:border-box}
body{margin:0;background:#0a0c0d;color:#fafcf6;font-family:Inter;font-feature-settings:"ss01"}
main{position:relative;overflow:hidden;height:100vh;width:100vw}
svg{display:block;width:100%;height:auto}
canvas{position:absolute;image-rendering:pixelated;right:0;top:0;width:100%;height:100%}
section{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;align-items:flex-start}
h1,p{padding:0;margin:0;font-weight:580;letter-spacing:-.048em;line-height:1.04}
.mono{font-family:Jet;font-weight:440;letter-spacing:0;font-size:18px}
i{font-style:normal;color:#c2f75a}
.lock{display:flex;align-items:center;gap:19px;font-size:44px;letter-spacing:-.047em;font-weight:590}
header{width:64px}
.banner section{padding-left:83px}
.banner h1{font-size:101px;margin-top:26px;font-weight:580;letter-spacing:-.058em}
.banner header{width:92px}
.banner p{font-size:40px;letter-spacing:-.035em;font-weight:440;color:#d7ded5;margin-top:22px}
.og section{padding:63px 66px;justify-content:space-between}
.og h1{font-size:86px;line-height:1.04}
.og .mono{color:#dbe1d9;font-size:24px;letter-spacing:-.02em;font-weight:440}
.badge{border:1px solid #494e47;border-radius:9px;display:flex;background:#1c1f1e;color:white;font-size:28px;align-items:center;overflow:hidden;height:60px;white-space:nowrap;font-weight:550}
.badge span{padding:0 20px}
.badge b{display:flex;align-items:center;background:#c2f75a;color:#10140b;font-weight:650;height:100%;padding:0 21px}
`

async function render(out,socialOnly=false) {
  if(fs.existsSync(out))throw Error('Choose a new output directory. Existing files are retained.')
  fs.mkdirSync(out,{recursive:true})
  const browser=await chromium.launch({headless:true,executablePath:process.env.RMX_BROWSER,timeout:30000,
    args:['--disable-background-networking','--disable-component-update','--no-first-run']})
  try {
    const page=await freshPage(browser,{offline:true,reducedMotion:'reduce'})
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{if(!/^(file:|data:|blob:)/.test(r.url()))errors.push('Nonlocal request')})
    page.setDefaultTimeout(8000)
    await page.goto(pathToFileURL(join(root,'docs/demo/index.html')).href)
    const rgb=await page.locator('canvas[data-lab="canvas"]').evaluate(canvas=>{
      const {width,height}=canvas
      if(width!==192||height!==96)throw Error('Unexpected Pixel Lab canvas dimensions')
      return Array.from(canvas.getContext('2d').getImageData(0,0,width,height).data)
    })
    assert.equal(rgb.length,192*96*4)
    await page.goto('about:blank')
    const set=async(width,height,html)=>{
      await page.setViewportSize({width,height})
      await page.setContent('<!doctype html><meta charset="utf-8"><style>'+base+'</style>'+html)
      await page.evaluate(()=>document.fonts.ready)
    }
    const sizes=[['banner',1600,424,5], ['social',1280,640,7], ['open-graph',1200,630,7]]
    for(const [name,w,h,step] of sizes) {
      if(socialOnly&&name!=='social')continue
      const hero=name==='banner'
      const head='<header>'+mark+'</header>'
      const copy=hero?head+'<h1>ReverseMaxxing</h1><p>Change a pixel. <i>Follow the code.</i></p>':'<div class="lock">'+head+'ReverseMaxxing</div><h1>Change a pixel.<br><i>Follow the code.</i></h1><p class="mono">C → LLVM IR &nbsp; / &nbsp; Pixel Lab</p>'
      await set(w,h,'<main class="'+(hero?'banner':'og')+'"><canvas width="'+w+'" height="'+h+'"></canvas><section>'+copy+'</section></main>')
      await page.evaluate(({rgb,w,h,s,hero})=>{
        const ctx=document.querySelector('canvas').getContext('2d')
        const offsetX=w-(hero?161:155)*s, offsetY=hero?-25:-14, boundary=hero?w-168:w-113
        const edge=hero?855:w*.535
        for(let y=0;y<96;y++)for(let x=0;x<192;x++){
          const left=x*s+offsetX,top=y*s+offsetY
          const kink=Math.floor((h-top)/(s*7))*s*3
          const d=left-edge-kink
          const ran=(Math.sin((x+2)*275+y*425.9)*13579)%1
          if(d<0 && (d<-130||Math.abs(ran)>.035))continue
          if(d>=0 && d<110 && Math.abs(ran)>.09+d/110)continue
          const offset=(y*192+x)*4,c=rgb.slice(offset,offset+3)
          const g=Math.floor((3*c[0]+6*c[1]+c[2])/10)
          ctx.fillStyle=left<boundary?'rgb('+c.join(',')+')':'rgb('+g+','+g+','+g+')'
          if(d<0)ctx.fillStyle=Math.abs(ran)<.01?'#91b551':'#28312d'
          ctx.fillRect(left,top,s,s)
        }
        const x=offsetX+123*s,y=offsetY+32*s
        ctx.fillStyle='rgba(255,255,255,.88)';ctx.fillRect(boundary,0,2,h)
        const r=s*4+2,ln=s*2+5
        for(const [col,a,b] of [['#151616',5,0],['#fff',3,1]]){
          ctx.fillStyle=col
          for(const z of [-1,1])for(const t of [-1,1]){
           ctx.fillRect(x+z*(r-b),y+t*(r-b),-z*ln,-t*a)
           ctx.fillRect(x+z*(r-b),y+t*(r-b),-z*a,-t*ln)
          }
        }
      },{rgb,w,h,s:step,hero})
      const png=await page.screenshot({path:join(out,name+'.png')})
      assert.equal(png.readUInt32BE(16),w)
      assert.equal(png.readUInt32BE(20),h)
      console.log(name,w,h,png.length,'bytes')
    }
    if(!socialOnly){
      const badges=[['license','License','MIT'],['edition','Reader','Go 1.26.4'],['demo','Pixel Lab','Offline']]
      for(const [id,a,b] of badges){
        await set(610,90,'<div style="display:inline-block"><div class="badge"><span>'+a+'</span><b>'+b+'</b></div></div>')
        await page.addStyleTag({content:'body{background:transparent}'})
        await page.locator('.badge').screenshot({path:join(out,id+'.png'),omitBackground:true})
      }
      fs.writeFileSync(join(out,'mark.svg'),mark)
      fs.copyFileSync(join(root,'docs/site/media/favicon.svg'),join(out,'favicon.svg'))
    }
    assert.deepEqual(errors,[])
  }finally{await browser.close()}
  if(!socialOnly)icons(out)
}

module.exports={render}
if(require.main===module){
  const {values}=parseArgs({options:{out:{type:'string'}}})
  if(!values.out)throw Error('Use node tools/brand.cjs --out <new directory>.')
  render(resolve(values.out)).catch(e=>{console.error(e.stack);process.exitCode=1})
}
