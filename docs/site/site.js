/* SPDX-License-Identifier: MIT */
(() => {
  'use strict'
  const one = selector => document.querySelector(selector)
  const all = selector => Array.from(document.querySelectorAll(selector))
  const html = document.documentElement
  const locale = one('[data-locale]')
  const nav = one('#navigation')
  const header = one('.nav')
  const toggle = one('.nav__toggle')
  const compact = matchMedia('(max-width:760px)')
  const sample = one('.sample')
  const initialTitle = document.title
  // A file: page already has the complete bundle. Browsers can ignore the
  // download attribute between opaque local origins and open the file instead.
  if (location.protocol === 'file:') {
    for (const link of all('a[download]')) {
      const demo = link.download.endsWith('.html')
      const label = link.querySelector('span') || link
      label.textContent = demo ? 'Open offline demo' : 'Open MP4'
      label.dataset.ru = demo ? 'Открыть демо' : 'Открыть MP4'
      link.removeAttribute('download')
      link.dataset.local = ''
      if (demo) link.dataset.lesson = 'map'
    }
  }
  const copy = all('[data-ru]').map(el => [el, el.textContent])
  const labels = ['label','title','alt'].flatMap(type => {
    const attr = type === 'label' ? 'aria-label' : type
    const ru = 'data-' + type + '-ru'
    return all('[' + ru + ']').map(el => [el, attr, el.getAttribute(attr), el.getAttribute(ru)])
  })
  const lessons = all('[data-lesson]').map(el => [el, el.getAttribute('href').split('#')[0]])
  const requestedLanguage = () => new URL(location.href).searchParams.get('lang') === 'ru' ? 'ru' : 'en'
  const preview = pixelSample(sample, requestedLanguage())

  function labelComparison(ru) {
    // The component draws a fresh header and slider when the language changes.
    const slider = sample.querySelector('.pl-peek-split')
    const mode = sample.querySelector('.pl-peek-mode')
    if (!slider || !mode || mode.tagName === 'LABEL') return
    const hint = document.createElement('label')
    hint.className = mode.className
    hint.htmlFor = slider.id = 'compare-scene'
    hint.textContent = ru ? 'Двигайте границу' : 'Slide to compare'
    slider.title = ru
      ? 'Мышью или стрелками сравните цветное изображение с чёрно-белым'
      : 'Drag or use the arrow keys to compare color and grayscale'
    slider.removeAttribute('aria-label')
    mode.replaceWith(hint)
  }

  function setLanguage(lang) {
    const ru = lang === 'ru'
    html.lang = lang
    document.title = ru ? 'ReverseMaxxing · Локальная среда для реверс-инжиниринга' : initialTitle
    locale.textContent = ru ? 'EN' : 'RU'
    locale.title = ru ? 'English' : 'Русский'
    locale.lang = ru ? 'en' : 'ru'
    locale.setAttribute('aria-label', locale.title)
    for (const [el, english] of copy) el.textContent = ru ? el.dataset.ru : english
    for (const [el, attr, english, russian] of labels) el.setAttribute(attr, ru ? russian : english)
    for (const [link, path] of lessons) {
      const lab = link.dataset.lesson === 'lab'
      link.setAttribute('href', path + (lab ? ru ? '#lab-ru' : '' : '#' + lang))
    }
    one('[data-width-link]').hash = ru ? 'lang=ru' : ''
    preview.setLanguage(lang)
    labelComparison(ru)
    renderChallenge()
    clipboardStatus.textContent = ''
    fallback.hidden = true
  }
  // Both rounds use Pixel Lab's palette, scene and integer arithmetic.
  // A change in the green term need not change the final quotient.
  const answers = one('[data-answers]')
  const guesses = all('[data-guess]')
  const next = one('[data-next]')
  const result = one('[data-result]')
  const rows = all('.trace tbody tr')
  const clipboardStatus = one('[data-copy-status]')
  const fallback = one('.share textarea')
  let green = 131
  let prediction = null
  const phrase = (en, ru) => html.lang === 'ru' ? ru : en
  function renderChallenge() {
    const revealed = prediction !== null
    one('[data-question] strong').textContent = green
    const values = rows.map((row, i) => {
      const {sum, gray} = preview.sky(row.querySelector('canvas'), green + i)
      row.cells[1].textContent = green + i
      row.cells[2].textContent = sum
      row.cells[3].textContent = !i || revealed ? gray : '?'
      return gray
    })
    answers.hidden = revealed
    next.hidden = !revealed
    result.textContent = ''
    if (!revealed) return
    const correct = values[1] - values[0] === prediction
    result.textContent = (correct ? phrase('Correct. ', 'Верно. ') : phrase('Look at the division. ', 'Посмотрите на деление. ')) +
      (green === 131
        ? phrase('Integer division drops the remainder. Both 1581 and 1587 divided by 10 give 158.',
          'При целочисленном делении остаток отбрасывается. И 1581, и 1587 при делении на 10 дают 158.')
        : phrase('The sum reaches 1593. Dividing by 10 now gives 159, one shade brighter.',
          'Сумма достигла 1593. После деления на 10 получаем 159. Небо стало на тон светлее.'))
    next.textContent = green === 131 ? phrase('Try green 133', 'Попробовать 133') : phrase('Start again', 'Начать заново')
  }
  for (const button of guesses) button.addEventListener('click', () => {
    prediction = Number(button.dataset.guess)
    renderChallenge()
    next.focus()
  })
  next.addEventListener('click', () => {
    green = green === 131 ? 132 : 131
    prediction = null
    renderChallenge()
    guesses[0].focus()
  })

  // Never include the current file path, host, query string or lesson state.
  const publicPage = one('link[rel=canonical]').href
  one('.share').hidden = false
  one('[data-copy]').addEventListener('click', async () => {
    const link = publicPage + phrase('', '?lang=ru') + '#challenge'
    fallback.hidden = true
    clipboardStatus.textContent = ''
    try {
      await navigator.clipboard.writeText(link)
      clipboardStatus.textContent = phrase('Link copied. Answers stay private.', 'Ссылка скопирована без ответов.')
    } catch {
      clipboardStatus.textContent = phrase('Select and copy this public link.', 'Скопируйте эту общедоступную ссылку.')
      fallback.hidden = false
      fallback.value = link
      fallback.focus()
      fallback.select()
    }
  })
  setLanguage(requestedLanguage())
  addEventListener('popstate', () => {
    if (requestedLanguage() !== html.lang) setLanguage(requestedLanguage())
  })
  locale.hidden = false
  locale.addEventListener('click', () => {
    const lang = html.lang === 'ru' ? 'en' : 'ru'
    setLanguage(lang)
    const next = new URL(location.href)
    if (lang === 'ru') next.searchParams.set('lang', lang)
    else next.searchParams.delete('lang')
    // A file:// origin can disallow history updates. The page still switches in place.
    try { history.replaceState(null, '', next) } catch {}
  })

  html.setAttribute('data-compact', '')
  toggle.hidden = false
  function menu(open) {
    toggle.setAttribute('aria-expanded', String(open))
    nav.toggleAttribute('data-open', open)
    if (open) nav.querySelector('a').focus()
  }
  toggle.addEventListener('click', () => menu(!nav.hasAttribute('data-open')))
  compact.addEventListener('change', () => {
    const hidingNav = compact.matches && nav.contains(document.activeElement)
    const hidingButton = !compact.matches && document.activeElement === toggle
    menu(false)
    if (hidingNav) toggle.focus()
    if (hidingButton) nav.querySelector('a').focus()
  })
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && nav.hasAttribute('data-open')) {
      menu(false)
      toggle.focus()
    }
  })
  for (const name of ['click', 'focusin']) {
    document.addEventListener(name, event => {
      if (nav.hasAttribute('data-open') && !nav.contains(event.target) && !toggle.contains(event.target)) menu(false)
    })
  }
  const sections = all('#navigation a').map(link => [link, one(link.hash)])
  for (const [link, section] of sections) {
    section.tabIndex = -1
    link.addEventListener('click', () => {
      menu(false)
      section.focus({preventScroll:true})
    })
  }
  let pending = false
  function currentSection() {
    pending = false
    const bottom = scrollY + innerHeight >= html.scrollHeight - 2
    // Downloads sits inside Editions. The challenge and video belong to Pixel Lab.
    const line = header.offsetHeight + 25
    const current = bottom ? sections.at(-1) : sections.findLast(([,section]) => section.getBoundingClientRect().top <= line)
    for (const [link] of sections) {
      if (link === current?.[0]) link.setAttribute('aria-current','location')
      else link.removeAttribute('aria-current')
    }
  }
  for (const name of ['scroll', 'resize']) {
    addEventListener(name, () => {
      if (!pending) requestAnimationFrame(currentSection)
      pending = true
    }, {passive:true})
  }
  currentSection()

  const video = one('video')
  const chapters = all('[data-time]')
  const status = one('[data-video-error]')
  let waiting
  function updateTime() {
    const active = chapters.filter(button => Number(button.dataset.time) <= video.currentTime).at(-1)
    for (const button of chapters) {
      if (button === active) button.setAttribute('aria-current','time')
      else button.removeAttribute('aria-current')
    }
  }
  function failed() { status.hidden = false }
  function play(seconds) {
    status.hidden = true
    if (waiting) video.removeEventListener('loadedmetadata', waiting)
    waiting = () => {
      video.currentTime = seconds
      updateTime()
      waiting = null
    }
    if (video.readyState >= 1) waiting()
    else video.addEventListener('loadedmetadata', waiting, {once:true})
    video.play().catch(error => { if (error.name !== 'AbortError') failed() })
  }
  one('[data-play]').addEventListener('click', event => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    const link = event.currentTarget
    play(0)
    // Let the link's #video navigation finish before moving keyboard focus
    // from the section to its player. Keep focus if the user moved elsewhere.
    requestAnimationFrame(() => {
      if (document.activeElement === link || document.activeElement === one('#video')) {
        video.focus({preventScroll:true})
      }
    })
  })
  for (const button of chapters) button.addEventListener('click', () => {
    play(Number(button.dataset.time))
    const box = video.getBoundingClientRect()
    if (box.top < header.offsetHeight || box.bottom > innerHeight) video.scrollIntoView({block:'nearest'})
  })
  video.addEventListener('timeupdate', updateTime)
  video.addEventListener('playing', () => { status.hidden = true })
  video.addEventListener('error', failed)
  video.querySelector('source').addEventListener('error', failed)
  if (!video.canPlayType('video/mp4')) failed()

  function pixelSample(host,locale) {
/* GENERATED PIXEL PREVIEW · tools/site.mjs --refresh */
const weightedSum = (r,g,b)=>r*3 + g*6 + b
const grayValue = (r,g,b)=>Math.floor(weightedSum(r,g,b)/10)
const twoTone = (gray,cutoff)=>gray>=cutoff?255:0
const channel = value=>Number.isInteger(value)&&value>=0&&value<=255
const textFor = language=>(en,ru)=>language==='ru'?ru:en
// Original, indexed pixel painting. Sampling reads only this in-memory palette.
// A channel change recolors every pixel that shares the selected ink.
const width=192,height=96
const orange=[240,130,75],sunlight=[255,207,104],water=[49,142,155],evergreen=[30,50,70]
const presets=[{x:43,y:23},{x:123,y:32},{x:99,y:72},{x:22,y:53}]
function landscape() {
  const palette=[orange,sunlight,water,evergreen,
    [78,56,109],[111,65,117],[147,77,114],[178,86,105],[204,97,92],[227,112,81],
    [244,142,78],[252,155,75],[254,174,81],[254,190,89],[254,175,117],
    [254,205,127],[254,222,148],[255,237,161],[246,156,117],
    [174,92,107],[150,81,114],[113,71,107],[89,65,103],[67,61,94],
    [51,64,89],[40,65,84],[19,36,55],[13,24,40],[24,44,62],
    [88,182,176],[117,199,171],[194,199,152],[225,176,116],[252,168,84],
    [57,158,166],[42,123,145],[37,102,128],[32,84,109],[26,66,89],
    [253,184,112],[205,114,89],[59,91,104],[36,75,90]]
  const cells=new Uint8Array(width*height)
  function span(y,x,right,index) {
    if(y<0||y>=height||right<0||x>=width)return
    cells.fill(index,width*y+Math.max(0,x),width*y+Math.min(width,right+1))
  }
  function block(x,y,w,h,index) {
    for(let row=y;row<y+h;row++)span(row,x,x+w-1,index)
  }
  let seed=503
  const random=n=>{seed=(seed*16807)%2147483647;return seed%n}
  // Long cloud shadows and light bands above the ridge.
  const sky=[4,5,6,7,8,9,0,10,11,12,13]
  for(let i=0;i<sky.length;i++) {
    const y=[0,3,6,10,14,18,22,28,32,36,41][i]
    block(0,y,width,52-y,sky[i])
    for(let j=0;j<8;j++){
      const x=random(width)
      span(y-1,x,x+random(12),sky[i])
    }
  }
  function cloud(x,y,w,shadow,shine) {
    block(x,y,w,1,shine)
    block(x+6,y-1,w-8,1,shadow)
    block(x+12,y-2,w-19,1,shadow)
    block(x+18,y-3,Math.max(2,w-31),1,shadow)
    span(y+1,x-6,x+3,shine)
    span(y-1,x+w+4,x+w+9,shine)
  }
  cloud(6,10,58,6,0)
  cloud(146,15,55,7,18)
  cloud(38,20,37,8,14)
  cloud(79,11,31,6,9)
  cloud(-18,26,56,9,14)
  cloud(75,30,25,10,15)
  cloud(153,27,24,10,15)
  const cx=123,cy=32
  for(const [r,index] of [[18,11],[16,12],[14,13],[12,1],[11,16],[10,17]]) {
    for(let y=-r;y<=r;y++) {
      const dx=Math.round(Math.sqrt(r*r-y*y))
      span(cy+y,cx-dx,cx+dx,index)
    }
  }
  for(let y=cy-2;y<cy+11;y++){
    const dx=Math.round(Math.sqrt(121-(y-cy)**2))
    span(y,cx-dx,cx+dx,1)
  }
  span(35,90,121,12);span(36,96,128,12)
  span(38,124,147,13);span(39,116,153,13)
  function ridge(points,index,sunny=null) {
    for(let i=1;i<points.length;i++) {
      const [x0,y0]=points[i-1],[x1,y1]=points[i]
      for(let x=x0;x<x1;x++) {
        const y=Math.round(y0+(y1-y0)*(x-x0)/(x1-x0))+(random(5)===0?1:0)
        block(x,y,1,61-y,index)
        if(sunny!==null&&y1>y0) block(x,y,1,Math.min(61-y,random(3)+Math.floor((x-x0)/2)),sunny)
      }
    }
  }
  ridge([[0,37],[20,41],[45,29],[52,34],[64,30],[89,45],[97,41],[115,48],[129,45],[137,46],[150,39],[177,46],[192,36]],19,40)
  ridge([[0,30],[26,41],[38,36],[42,38],[51,32],[74,47],[87,43],[107,51],[132,48],[141,44],[147,45],[166,34],[175,39],[192,32]],20,19)
  ridge([[0,35],[12,28],[30,43],[34,40],[53,48],[63,45],[88,55],[118,53],[132,51],[144,47],[166,46],[192,37]],21,20)
  ridge([[0,38],[25,48],[42,45],[61,53],[74,56],[112,57],[141,54],[165,48],[174,47],[192,41]],22)
  // Water washes from the horizon down into the foreground.
  for(const [y,index] of [[60,31],[62,30],[64,29],[67,34],[69,2],[75,35],[80,36],[86,37],[93,38]]) {
    block(0,y,width,96-y,index)
  }
  for(let j=0;j<140;j++){
    const y=60+random(36), x=random(width)
    span(y,x,x+random(9),y<65?29:y<74?34:y<84?2:35)
  }
  for(let y=60;y<96;y++) {
    const w=9+random(15)+Math.round((y-60)/4), left=cx-12-random(w-8)
    span(y,left,left+w+12,y<66?13:y<70?33:y<77?32:31)
    const x=cx-8+random(11)
    span(y,x,x+random(10)+1,y<72?17:y<79?1:32)
    if(y%2)span(y,x-18,x-13,15)
    if(y%4===1)span(y,x+13,x+19,1)
  }
  // Pines and their interrupted reflections.
  function tree(x,y,h,index) {
    const tip=y-h, trunk=Math.max(1,Math.floor(h/15))
    block(x,tip,trunk,h,index)
    for(let i=2;i<h-2;i++) {
      const half=Math.floor(i/5)
      const spread=i%4===0?Math.ceil(half/2):half
      span(tip+i,x-spread-random(2),x+spread+trunk-1+random(2),index)
    }
  }
  for(let x=0;x<width;x+=2) {
    const h=4+Math.floor(Math.abs(x-114)/9)+random(4)
    tree(x,60,h,24)
  }
  for(let x=0;x<width;x+=3) {
    const h=2+Math.floor(Math.abs(x-114)/13)+random(5)
    tree(x,60,h,25)
    if(random(3)!==1)block(x,60,2,random(4),37)
  }
  for(let x=0;x<85;x++){
    const y=64-Math.floor(x/31)
    block(x,60,1,y-59,3)
    if(x%3===0)tree(x,y,Math.floor((85-x)/5)+random(7)+2,3)
    if(x%4!==1)block(x,y+1,1,Math.floor((85-x)/8)+random(4),38)
  }
  for(let x=146;x<width;x++) {
    const y=61+Math.floor((x-146)/8)
    block(x,60,1,y-59,3)
    if(x%3===0)tree(x,y,Math.floor((x-146)/4)+random(5)+2,3)
    if(x%4!==1)block(x,y+1,1,Math.floor((x-146)/6)+random(4),37)
  }
  tree(20,66,34,3)
  tree(30,65,25,3)
  tree(180,67,34,3)
  tree(171,67,21,3)
  for(let j=0;j<120;j++){
    const y=62+random(28),x=random(width)
    if(x<76||x>154)span(y,x,x+random(10),y<72?35:36)
  }
  // A lit cabin and a trail of lantern light.
  block(42,59,22,9,26);block(42,60,8,5,40)
  for(let i=0;i<7;i++) {
    span(53+i,46-i,59+i,28)
    span(54+i,46-i,46+i,26)
  }
  block(55,53,2,4,26)
  block(44,61,2,3,1);block(47,61,2,3,16)
  block(54,61,3,2,16);block(60,61,2,2,1)
  for(let i=0;i<7;i++)span(69+i*2,43+random(6),46+random(9),[13,1,33,40,40,35,38][i])
  // Frame the view with foreground trees.
  for(let x=0;x<width;x++) {
    const k=Math.min(x,width-x+8), y=72+Math.floor(k*.36)+random(4)
    if(y<height)block(x,y,1,height-y,26)
    if(y+5<height)block(x,y+5,1,height-y-5,27)
  }
  for(const [x,y,h] of [[2,82,68],[11,85,54],[26,85,33],[36,91,18],[177,87,21],[187,80,49],[193,79,56]])tree(x,y,h,27)
  for(const [x,y] of [[77,16],[69,19],[83,22]]) {
    block(x-2,y,2,1,3);block(x+1,y,2,1,3);block(x,y+1,1,1,3)
  }
  block(41,22,6,3,0);block(21,52,3,4,3);block(97,72,6,1,2)
  return {palette,cells}
}
const painting = landscape()
const inkAt = ({x,y})=>painting.cells[y*width+x]
function lessonSwatches() {
  return presets.map(pos=>[...painting.palette[inkAt(pos)]])
}
function drawScene(canvas,id,point,inputs,split) {
  const pixel=id==='pixel'
  const ctx=canvas.getContext('2d')
  if(!ctx)return
  const image=ctx.createImageData(width,height)
  const index=inkAt(point)
  const colors=painting.palette.map((color,i)=>{
    const rgb=pixel&&i===index ? inputs:color
    const g=!pixel&&i===index ? inputs[0]:grayValue(...rgb)
    const out=pixel?g:twoTone(g,inputs[1])
    return [pixel?rgb:[g,g,g],[out,out,out]]
  })
  const border=Math.round(width*split/100)
  for(let i=0;i<painting.cells.length;i++) {
    const [r,g,b]=colors[painting.cells[i]][i%width>=border?1:0]
    const j=i*4
    image.data[j]=r
    image.data[j+1]=g
    image.data[j+2]=b
    image.data[j+3]=255
  }
  ctx.putImageData(image,0,0)
}

// DOM helpers deliberately use text nodes for all samples and reports.
function el(name,cls,...parts) {
  const node=document.createElement(name)
  if(cls)node.className='pl-'+cls
  for(const part of parts)if(part!=null)node.append(part)
  return node
}
function tag(node,action) {node.dataset.lab=action;return node}
function label(node,text) {node.setAttribute('aria-label',text);return node}
function active(node,yes) {node.setAttribute('aria-pressed',String(yes));return node}
function group(title,cls,...parts) {
  const node=label(el('div',cls,...parts),title)
  node.setAttribute('role','group')
  return node
}
function button(action,caption,run,...parts) {
  const node=tag(label(el('button','',...(parts.length?parts:[caption])),caption),action)
  node.type='button'
  node.onclick=run
  return node
}
const glyphs = {
  mark:'M 0 63 L 28 9 H 48 L 20 63 Z M 31 63 L 59 9 H 76 L 88 45 H 68 L 65 36 L 51 63 Z M 80 49 H 94 L 94 63 H 80 Z',
  right:'M4 12h15m-6-6 6 6-6 6',left:'M20 12H5m6-6-6 6 6 6',
  reset:'M4 5v6h6M4 11a8 8 0 1 1 1.6 6',
  map:'M3 3h6v6H3Zm12 12h6v6h-6ZM9 6h9v6M6 9v9h6',
  save:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  eye:'M2 12q10-15 20 0-10 15-20 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  done:'m4 12 5 5L20 6',
  sample:'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5M8 12h8m-4-4v8',
  language:'M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20m0 0q-8 10 0 20 8-10 0-20M2 12h20'
}
function icon(kind) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  const path=document.createElementNS(svg.namespaceURI,'path')
  path.setAttribute('d',glyphs[kind])
  svg.classList.add('pl-'+kind)
  svg.setAttribute('viewBox',kind==='mark'?'0 0 94 72':'0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  svg.append(path)
  return svg
}
function color(rgb) {return 'rgb('+rgb.join(',')+')'}
function dot(rgb) {
  const chip=el('span','dot')
  chip.style.backgroundColor=color(rgb)
  chip.setAttribute('aria-hidden','true')
  return chip
}
// A small interactive view of the same lesson for the offline homepage.
// It shares the rendered pixels, palettes and arithmetic.
function mountPixelPreview(host,locale='en') {
  let lang=locale==='ru'?'ru':'en'
  let selected=2
  let split=75
  let resize
  const root=el('section','peek')
  host.classList.add('pl-peek-root')
  host.replaceChildren(root)
  function render() {
    const t=textFor(lang)
    root.lang=lang
    label(root,t('Grayscale filter preview','Пример фильтра яркости'))
    const canvas=tag(el('canvas','art'),'preview-canvas')
    canvas.width=width
    canvas.height=height
    canvas.setAttribute('role','img')
    const divider=el('span','wipe-line')
    const point=el('span','pin')
    const frame=el('div','peek-art',canvas,divider,point)
    const sample=tag(el('output','peek-value'),'preview-output')
    const code=el('div','peek-file',icon('sample'),el('code','','pixel.c'),
      el('span','peek-mode',t('Grayscale','Яркость')))
    const names=[t('Sky','Небо'),t('Sun','Солнце'),t('Lake','Озеро'),t('Pines','Сосны')]
    const palette=group(t('Pick a color','Выберите цвет'),'palette',...presets.map((pos,i)=>{
      const rgb=painting.palette[inkAt(pos)]
      const button=el('button','',dot(rgb),names[i])
      button.type='button'
      button.dataset.preview=String(i)
      button.onclick=()=>{selected=i;update()}
      button.onkeydown=e=>{
        if(!['ArrowLeft','ArrowRight'].includes(e.key))return
        e.preventDefault()
        selected=(i+(e.key==='ArrowRight'?1:3))%4
        update()
        palette.children[selected].focus({preventScroll:true})
      }
      return button
    }))
    const slider=label(el('input','peek-split'),t('Compare the original and grayscale','Сравните оригинал и оттенки серого'))
    slider.type='range'
    slider.min=0
    slider.max=100
    slider.oninput=()=>{split=Number(slider.value);draw()}
    frame.append(slider)
    function draw() {
      // The scene covers this resizable frame. Convert the handle's position
      // in the visible area back to the uncropped picture around the sample.
      const pos=presets[selected]
      const visible=frame.clientHeight?Math.min(1,frame.clientWidth*height/(frame.clientHeight*width)):1
      const origin=(pos.x+.5)*100/width
      const boundary=split===0||split===100?split:origin*(1-visible)+split*visible
      drawScene(canvas,'pixel',pos,painting.palette[inkAt(pos)],boundary)
      divider.style.left=split+'%'
      slider.value=String(split)
      slider.setAttribute('aria-valuetext',t(split+'% color',split+'% в цвете'))
    }
    function update() {
      const values=painting.palette[inkAt(presets[selected])]
      const n=grayValue(...values)
      const pos=presets[selected]
      point.style.left=(pos.x+.5)*100/width+'%'
      point.style.top=(pos.y+.5)*100/height+'%'
      canvas.style.objectPosition=point.style.left+' '+point.style.top
      label(canvas,t('Sunset over a lake, shown in color and grayscale.',
        'Закат над озером в цвете и оттенках серого.'))
      for(let i=0;i<4;i++)active(palette.children[i],i===selected)
      sample.replaceChildren(
        el('span','peek-rgb',dot(values),'RGB '+values.join(' · ')),icon('right'),
        el('span','peek-bright',dot([n,n,n]),t('Gray ','Серый '),el('strong','',String(n))))
      draw()
    }
    root.replaceChildren(code,frame,el('div','peek-inspector',palette,sample))
    resize?.disconnect()
    resize=new ResizeObserver(draw)
    resize.observe(frame)
    update()
  }
  render()
  return {setLanguage(next){if(lang!==next&&['en','ru'].includes(next)){lang=next;render()}},
    destroy(){resize.disconnect();root.remove();host.classList.remove('pl-peek-root')}}
}
/* END GENERATED PIXEL PREVIEW */
    return {
      ...mountPixelPreview(host,locale),
      sky(canvas, green) {
        const [red,,blue] = orange
        const rgb = [red, green, blue]
        drawScene(canvas,'pixel',presets[0],rgb,100)
        return {sum:weightedSum(...rgb), gray:grayValue(...rgb)}
      }
    }
  }
})()
