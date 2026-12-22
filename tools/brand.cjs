// SPDX-License-Identifier: MIT
// node tools/brand.cjs --out <new folder>
// Use the actual Studio comparison view, bundled typeface and shared product mark.
// The PNG app icons additionally require macOS and Swift with AppKit.
const assert = require('node:assert/strict')
const {execFileSync} = require('node:child_process')
const fs = require('node:fs')
const {tmpdir} = require('node:os')
const {join,resolve} = require('node:path')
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

const base=font('Inter','Inter')+`
*{box-sizing:border-box}
body{margin:0;background:#0a0c0d;color:#fafcf6;font-family:Inter;font-feature-settings:"ss01"}
main{position:relative;overflow:hidden;height:100vh;width:100vw}
svg{display:block;width:100%;height:auto}

section{position:absolute;top:50%;transform:translateY(-50%);left:5.2%;display:flex;flex-direction:column;align-items:flex-start}
h1,p{padding:0;margin:0;line-height:1.04}
h1{margin:28px 0 24px;font-weight:590;letter-spacing:-.043em;font-size:104px}
p{font-size:40px;letter-spacing:-.026em;font-weight:440;color:#d7ded5;line-height:1.16}
header{width:92px}
picture{display:block;position:absolute;overflow:hidden;border-left:1px solid #292d2b}
picture img{display:block;position:absolute;max-width:none}
.banner picture{left:56%;top:0;right:0;bottom:0;mask-image:linear-gradient(transparent,#000 22%,#000 88%,transparent)}
.og h1{font-size:6.32vw;margin:31px 0 28px}
.og header{width:7.6vw}
.og p{font-size:3.45vw;line-height:1.19}
.og picture{left:56%;top:9.5%;right:0;bottom:9.5%;border:1px solid #292d2b;border-right:0;border-radius:18px 0 0 18px}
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
    // Keep the original pixels in the source image. The crop shows the
    // generated pseudocode for the bundled museum tickets example.
    const screenshot=fs.readFileSync(join(root,'assets/studio.png'))
    assert.equal(screenshot.readUInt32BE(16),1360,'Review the crop for the new Studio width.')
    assert.equal(screenshot.readUInt32BE(20),740,'Review the crop for the new Studio height.')
    const image='data:image/png;base64,'+screenshot.toString('base64')
    const set=async(width,height,html)=>{
      await page.setViewportSize({width,height})
      await page.setContent('<!doctype html><meta charset="utf-8"><style>'+base+'</style>'+html)
      await page.evaluate(()=>document.fonts.ready)
    }
    const sizes=[['banner',1600,424],['social',1280,640],['open-graph',1200,630]]
    for(const [name,w,h] of sizes) {
      if(socialOnly&&name!=='social')continue
      const hero=name==='banner'
      const scale=hero?1.72:h*.81/380
      const cropY=hero?428:295
      const panel='<picture><img alt="" src="'+image+'" style="width:'+1360*scale+'px;left:-'+825*scale+'px;top:-'+cropY*scale+'px"></picture>'
      const copy='<section><header>'+mark+'</header><h1>ReverseMaxxing</h1>'+
        '<p>A local reverse engineering'+(hero?' ':'<br>')+'workbench.</p></section>'
      await set(w,h,'<main class="'+(hero?'banner':'og')+'">'+panel+copy+'</main>')
      await page.evaluate(async()=>{
        await document.querySelector('img').decode()
        const bounds=selector=>document.querySelector(selector).getBoundingClientRect()
        if(bounds('section').right+24>bounds('picture').left)throw Error('Studio obscures the title.')
      })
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
