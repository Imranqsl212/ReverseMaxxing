// SPDX-License-Identifier: MIT
// Generate a single offline HTML file shared by Studio, Reader and the website.
import {readFileSync as read,writeFileSync,mkdirSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import assets from '../port/map-assets.cjs'

const root = fileURLToPath(new URL('../',import.meta.url))
const text=file=>read(root+file,'utf8').replace(/\r\n/g,'\n')
const font=(family,file)=>'@font-face{font-family:'+family+';font-weight:100 900;font-display:swap;src:url(data:font/woff2;base64,'+read(root+'shared/fonts/'+file+'.woff2').toString('base64')+') format("woff2")}'
const fonts=font('RMXUI','InterUIMixVar')+font('RMXMono','JetBrainsMonoUIMixVar')
const licenses=['Inter','JetBrainsMono'].map(n=>text('shared/fonts/'+n+'-OFL.txt')).join('\n')
const lab=text('port/independent/web/playground-lab.js').replace(/^export function /gm,'function ')
const styles=text('port/independent/web/playground-lab.css')

// The historical #ru and #en URLs (including the Reader iframe) open the map.
// Preserve each view in memory while switching samples. No project identifiers,
// answers, filenames or custom colors are written into browser storage or URLs.
function routeLessons(){
  const atlas=document.getElementById('atlas')
  const painter=document.getElementById('painter')
  const preview=document.getElementById('preview-frame')
  let map,lab,peek,usingMap,language
  const currentMapLang=()=>atlas.shadowRoot?.querySelector('.map-shell')?.lang
  const name=(showMap,lang)=>showMap?'#'+lang:lang==='ru'?'#lab-ru':'#lab'
  const change=showMap=>{location.hash=name(showMap,language)}
  function setLanguage(lang) {
    if(lang!=='en'&&lang!=='ru')return
    language=lang
    document.documentElement.lang=lang
    document.title='ReverseMaxxing · '+(usingMap?(lang==='ru'?'Карта программы':'Program map'):'Pixel Lab')
    if(usingMap&&map&&currentMapLang()!==lang)atlas.shadowRoot.querySelector('.language')?.click()
    if(!usingMap&&lab)lab.setLanguage(lang)
    const hash=name(usingMap,lang)
    if(window.top===window&&location.hash!==hash&&(location.hash||hash!=='#lab')) {
      try {history.replaceState(null,'',hash)} catch {location.hash=hash}
    }
  }
  function show(showMap,lang) {
    const previous=usingMap
    usingMap=showMap
    preview.hidden=true
    atlas.hidden=!showMap
    painter.hidden=showMap
    if(showMap&&!map) {
      map=mountResultMap(atlas,null,{language:lang,close:window.top===window?()=>change(false):null})
      atlas.shadowRoot.addEventListener('click',e=>{
        if(e.target.closest('.language'))setLanguage(currentMapLang())
      })
    }
    if(!showMap&&!lab)lab=mountLearningLab(painter,{language:lang,onLanguage:setLanguage,openMap:()=>change(true)})
    setLanguage(lang)
    if(previous!==undefined&&previous!==showMap) {
      if(showMap)atlas.shadowRoot.querySelector('.top button')?.focus()
      else painter.querySelector('[data-lab="map"]')?.focus()
    }
  }
  function route() {
    const hash=location.hash
    if(hash==='#preview'||hash==='#preview-ru') {
      language=hash==='#preview-ru'?'ru':'en'
      document.documentElement.lang=language
      atlas.hidden=painter.hidden=true
      preview.hidden=false
      if(!peek)peek=mountPixelPreview(preview,language)
      else peek.setLanguage(language)
      return
    }
    show(hash==='#ru'||hash==='#en',hash==='#ru'||hash==='#lab-ru'?'ru':'en')
  }
  window.RMXMap=Object.freeze({
    open(graph,navigation) {
      if(!usingMap)show(true,language)
      map.open(graph,navigation)
    },
    setLanguage
  })
  window.addEventListener('hashchange',route)
  route()
}

const script=['(()=>{',assets(),lab,'('+routeLessons.toString()+')()','})()'].join('\n')
const doc='<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
 '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; img-src data:; font-src data:; base-uri \'none\'; form-action \'none\'">'+
 '<title>ReverseMaxxing · Pixel Lab</title><meta name="description" content="Predict a pixel value, follow the C source and inspect a recorded compiler trace. Two interactive examples, available offline.">'+
 '<meta name="theme-color" content="#090b09"><link rel="icon" href="data:image/svg+xml;base64,'+read(root+'port/mark.svg').toString('base64')+'">'+
 '<style>'+fonts+'html,body,#painter,#preview-frame{height:100%;margin:0;color:#e6ede1;background:#090b09}body>[hidden]{display:none!important}\n'+styles+'</style></head>\n'+
 '<body><div id="painter" hidden></div><div id="atlas" hidden></div><div id="preview-frame" hidden></div><noscript>Enable JavaScript to use the offline lessons. Для работы уроков включите JavaScript.</noscript>'+
 '<script>\n'+script.replace(/<\/script/ig,'<\\/script')+'\n</script>'+
 '<template id="font-licenses">'+licenses.replaceAll('&','&amp;').replaceAll('<','&lt;')+'</template></body></html>\n'
const output=root+'docs/demo/index.html'
if(process.argv.includes('--check')){
  if(read(output,'utf8')!==doc)throw new Error('Run node tools/build-demo.mjs to regenerate the demo.')
}else{
  mkdirSync(root+'docs/demo',{recursive:true})
  writeFileSync(output,doc)
}
console.log('Offline demo',Buffer.byteLength(doc),'bytes')
