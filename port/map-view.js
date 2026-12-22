// Shared by the native window, browser lesson and portable Reader.
// Imported labels and source are rendered as text only.
function mountResultMap(host, initial, options = {}) {
  const M=RMXMapModel, sample=M.receipt(__RMX_RECEIPT__), root=host.attachShadow({mode:'open'})
  let graph, selected, anchor, ru=options.language!=='en', demo, qt=4, price=225, page=0
  let destroyed=false, generation=0, focusTab='plain', chooser, reader=null
  const loaded=new Set(), t=(a,b)=>ru?a:b, $=q=>root.querySelector(q), all=q=>[...root.querySelectorAll(q)]
  function el(tag,cls,...items) {
    const n=document.createElement(tag)
    if(cls)n.className=cls
    for(const item of items) if(item!==null&&item!==undefined&&item!==false)n.append(item)
    return n
  }
  const div=(cls,...args)=>el('div',cls,...args), text=(s,cls='')=>el('span',cls,s)
  const paths={
    map:'M4 5h6v5H4z M14 3h6v5h-6z M14 16h6v5h-6z M7 10v8h7 M10 7h4',
    code:'M7 7l-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
    right:'M5 12h14m-6-6 6 6-6 6',left:'M19 12H5m6-6-6 6 6 6',
    book:'M12 6C10 4 5 4 2 5v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1zm0 0v14',
    entry:'M13 5h6v14h-6M3 12h11m-5-5 5 5-5 5',
    upload:'M4 15v5h16v-5M12 4v11m-5-6 5-5 5 5',
    save:'M4 15v5h16v-5M12 15V4M7 10l5 5 5-5',
    plus:'M5 12h14M12 5v14',minus:'M5 12h14',
    close:'M5 5l14 14M19 5 5 19',find:'M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Zm-2 6 5 5',
    reset:'M4 11a8 8 0 1 1 2 7M4 5v6h6',
    source:'M5 3h9l5 5v13H5zM14 3v6h5M9 13h6m-6 4h4',
    sum:'M6 4h13M6 20h13M14 12 6 4M14 12l-8 8',
    discount:'M4 4h8l9 9-8 8-9-9zM8 8h.1', shipping:'M2 6h12v11H9m-5 0H2V6m12 3h4l4 4v4h-2m-4 0h-2M9 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0m11 0a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
    box:'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5m-9 5v10M7 5l9 5',
    pin:'M9 14 3 21m4-11 7 7m-6-6 5-7 7 7-7 5M12 3l9 9',
    shield:'M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5zM8 12l3 3 5-6'
  }
  const svg=(tag,props={})=>{
    const item=document.createElementNS('http://www.w3.org/2000/svg',tag)
    for(const [k,v] of Object.entries(props))item.setAttribute(k,String(v))
    return item
  }
  function icon(name,size=17) {
    const s=svg('svg',{viewBox:'0 0 24 24',width:size,height:size,fill:'none',stroke:'currentColor','stroke-width':1.7,'stroke-linejoin':'round','stroke-linecap':'round','aria-hidden':'true'})
    s.append(svg('path',{d:paths[name]}))
    return s
  }
  function button(cls,content,label,click,id) {
    const b=el('button',cls,...(Array.isArray(content)?content:[content]))
    b.type='button';b.title=label;b.setAttribute('aria-label',label)
    if(id)b.dataset.action=id
    b.onclick=click
    return b
  }
  const control=(name,label,fun,id=name)=>button('tool',icon(name),label,fun,id)
  const ctl=(name,label,fun,id=name)=>button('tool labeled',[icon(name),text(label)],label,fun,id)
  function announce(message) {
    const line=$('.notice')
    if (!line || destroyed)return
    line.textContent=message;line.hidden=false
    clearTimeout(line._timer);line._timer=setTimeout(()=>{line.hidden=true},4500)
  }
  function retainFocus(key,alternate) {
    if(!key)return
    const controls=all('[data-action]')
    const enabled=id=>id&&controls.find(b=>b.dataset.action===id&&!b.disabled)
    const target=enabled(key)||enabled(alternate)||$('.node.picked')
    target?.focus({preventScroll:true})
  }
  function redraw(alternate) {
    const key=root.activeElement?.dataset.action
    draw()
    retainFocus(key,alternate)
  }
  function jump(id, scroll=false) {
    if(!graph.byID.has(id))return
    selected=graph.byID.get(id);page=0
    redraw()
    if(scroll && window.innerWidth<=830) $('.inspect').scrollIntoView({block:'nearest'})
    fetchDetail()
  }
  function open(raw,navigation=null) {
    const next=raw == null ? sample : M.model(raw, !!options.loadCode)
    demo=next===sample;graph=next;loaded.clear();generation++
    // The host supplies this callback separately. An imported graph or sample
    // replaces it, even when its node names or addresses look identical.
    reader=!demo&&!options.studio&&typeof navigation?.reader==='function'?navigation.reader:null
    const focus=navigation?.focus??options.focus
    const key=typeof focus==='string'&&/^0x[0-9a-f]{1,16}$/i.test(focus)?
      focus.toLowerCase().replace(/^0x0+(?=.)/,'0x'):focus
    selected=demo?graph.nodes[3]:graph.byID.get(key)||graph.start
    anchor=graph.start;focusTab='plain';qt=4;price=225;page=0
    render();fetchDetail()
  }
  function fetchDetail() {
    if(demo || !options.loadCode || selected.code || destroyed)return
    const node=selected,round=generation
    if(loaded.has(node.address))return
    loaded.add(node.address)
    Promise.resolve().then(()=>options.loadCode(node.address)).then(result=>{
      node.code=typeof result?.pseudocode==='string'?result.pseudocode.slice(0,40000):''
      node.unavailable=!node.code
    }).catch(()=>{node.unavailable=true}).finally(()=>{
      if (round===generation && !destroyed && selected===node) inspector()
    })
  }
  function bill() {
    const {subtotal:s,discount:d,net:n,shipping:f,handling:h,total:v}=M.calculate(qt,price)
    const c=a=>a+'¢'
    return [
      [t('Начало','Entry'),t('Вход','Start'),t('В исходном примере берут 4 товара по 225 центов. Измените количество или цену и сравните результат с исходным чеком.','The original order has 4 items at 225 cents each. Change either input to compare the new total against that order.'),qt+' × '+c(price),'entry'],
      [t('Сумма чека','Invoice'),c(v),t('Сначала считаем стоимость всех товаров. Вычитаем скидку, а потом прибавляем доставку и упаковку.','Start with the price of all items. Subtract the discount, then add shipping and packing.'),s+' − '+d+' + '+f+' + '+h+' = '+c(v),'source'],
      [t('Товары','Items'),c(s),t('У всех товаров одинаковая цена. Умножаем её на количество и получаем сумму до скидки.','Every item has the same price. Multiply it by the number of items to get the subtotal before discounts.'),qt+' × '+price+' = '+c(s),'sum'],
      [t('Скидка','Discount'),d?'−'+c(d):'0¢',d?t('Товары стоят '+c(s)+'. Это не меньше 800¢, поэтому из суммы вычитается 100¢. Скидка действует на весь заказ.', 'The items cost '+c(s)+'. That reaches the 800¢ threshold, so the order gets a single 100¢ discount.'):t('До скидки не хватает '+c(800-s)+'. Как только стоимость товаров достигнет 800¢, из суммы вычтется 100¢.', 'The order is '+c(800-s)+' short of the discount. At 800¢, the price drops by 100¢.'),s+' − '+d+' = '+c(n),'discount'],
      [t('Доставка','Shipping'),c(f),f?t('После скидки осталось '+c(n)+'. Бесплатная доставка начинается от 1000¢, поэтому прибавляем 45¢.', 'The discounted subtotal is '+c(n)+'. Shipping costs 45¢ until it reaches 1000¢.'):t('После скидки осталось '+c(n)+'. Это не меньше 1000¢, поэтому доставка бесплатна.', 'The discounted subtotal is '+c(n)+'. It reaches 1000¢, so shipping is free.'),n+(f?' < ':' ≥ ')+'1000  →  '+c(f),'shipping'],
      [t('Упаковка','Packing'),c(h),t('Упаковка для каждого товара стоит 3 цента. За все товары вместе прибавляем '+c(h)+'.','Each item needs 3 cents of packing. Together that adds '+c(h)+' to the total.'),qt+' × 3 = '+c(h),'box']
    ]
  }
  function stepper(label,name,value,min,max,step) {
    const adjust=by=>{
      const next=Math.max(min,Math.min(max,(name==='qty'?qt:price)+by))
      if(name==='qty')qt=next;else price=next
      redraw(name+(next===min?'+':'-'))
    }
    const less=control('minus',label+' −'+step,()=>adjust(-step),name+'-')
    const more=control('plus',label+' +'+step,()=>adjust(step),name+'+')
    less.disabled=value<=min;more.disabled=value>=max
    const amount=value+(name==='qty'?'':'¢')
    const total=M.calculate(qt,price).total
    const description=label+' '+amount+' · '+t('Итого ','Total ')+total+'¢'
    for(const action of [less,more]) {
      action.setAttribute('aria-description',description)
      action.setAttribute('aria-keyshortcuts','ArrowUp ArrowDown Home End')
    }
    const output=el('output','',amount)
    output.setAttribute('aria-label',label)
    const group=div('spin',text(label),div('amount',less,output,more))
    group.onkeydown=e=>{
      if(e.defaultPrevented||e.ctrlKey||e.metaKey||e.altKey||e.isComposing)return
      const change={ArrowUp:step,ArrowDown:-step,Home:min-value,End:max-value}[e.key]
      if(typeof change!=='number')return
      e.preventDefault()
      adjust(change)
    }
    return group
  }
  function pathBetween() {
    return M.route(graph,anchor.address,selected.address).map(a=>graph.byID.get(a))
  }
  function draw() {
    const bar=$('.controls')
    if (demo) {
      bar.replaceChildren(stepper(t('Количество','Quantity'),'qty',qt,1,12,1),
        stepper(t('Цена','Price'),'price',price,25,500,25),
        control('reset',t('Вернуть исходные значения','Reset example'),()=>{qt=4;price=225;redraw()}))
    } else {
      const find=ctl('find',t('Найти функцию','Find function'),()=>choose(false))
      const group=ctl('map',t('Группы','Groups')+' · '+graph.groups.length,()=>choose(true),'groups')
      bar.replaceChildren(find,group)
    }
    const board=$('.board')
    board.replaceChildren()
    const edges=svg('svg',{'class':'edges','aria-hidden':'true'})
    board.append(edges)
    const story=demo?bill():null
    const route=pathBetween()
    const trail=demo?route:[selected]
    const stamp=n=>demo?'L'+parseInt(n.address,16):n.address
    function card(n,role) {
      const snippet=story?.[graph.nodes.indexOf(n)]
      const label=snippet?.[0]||role
      const b=button('node'+(selected===n?' picked':trail.includes(n)?' via':''),
        [div('node-info',icon(snippet?.[4]||'code',15),text(label),text(stamp(n),'stamp')),
         el('strong','fn',n.name),
         div('node-value',snippet?snippet[1]:t('Связи','Links')+'  '+n.incoming.length+' → '+n.calls.length)],
        n.name+' · '+label,()=>jump(n.address,true),'node-'+n.address)
      b.dataset.id=n.address
      b.setAttribute('aria-pressed',String(selected===n))
      b.setAttribute('aria-description',snippet?snippet[1]+' · '+stamp(n):
        n.address+' · '+t('Входящих ','Incoming ')+n.incoming.length+' · '+t('Исходящих ','Outgoing ')+n.calls.length)
      return b
    }
    const lane=(cls,list,role)=>div('lane '+cls,...list.map(n=>card(n,role)))
    if(demo) {
      board.append(lane('origin',[graph.nodes[0]]),lane('center',[graph.nodes[1]]),lane('targets',graph.nodes.slice(2)))
    } else {
      const incoming=selected.incoming.filter(a=>a!==selected.address)
      const outgoing=selected.calls.filter(a=>a!==selected.address)
      const maxPage=Math.max(0,Math.ceil(Math.max(incoming.length,outgoing.length)/4)-1)
      page=Math.max(0,Math.min(maxPage,page))
      const part=(list,role,cls)=>{
        const items=list.slice(page*4,page*4+4).map(a=>graph.byID.get(a))
        const block=lane(cls,items,role)
        if(!items.length)block.append(text(!list.length?t('Нет прямых связей','No direct links'):t('На другой странице','On another page'),'no-links'))
        return block
      }
      board.append(part(incoming,t('Вызывает','Caller'),'origin'),lane('center',[selected],t('Выбрано','Selected')),part(outgoing,t('Вызов','Callee'),'targets'))
      if(maxPage){
        const prev=control('left',t('Назад','Previous'),()=>{page--;redraw('page-next')},'page-prev')
        const next=control('right',t('Дальше','Next'),()=>{page++;redraw('page-prev')},'page-next')
        prev.disabled=page===0;next.disabled=page===maxPage
        board.append(div('pagebar',prev,text((page+1)+' / '+(maxPage+1)),next))
      }
    }
    board.classList.toggle('lesson',demo)
    board.classList.toggle('paged',!!$('.pagebar'))
    const foot=$('.foot')
    foot.replaceChildren()
    if(demo){
      const x=M.calculate(qt,price)
      const terms=graph.nodes.slice(2).map((node,index)=>{
        const [label,value]=story[index+2]
        const item=button('term',[text(label),el('b','',value.replace('−',''))],node.name,()=>jump(node.address,true),'term-'+node.name)
        item.setAttribute('aria-label',label+' '+value+' · '+node.name)
        return item
      })
      const result=button('term total',[text(t('Итого','Total')),el('b','',x.total+'¢')],t('Показать итог','Show total'),()=>jump(graph.nodes[1].address,true),'total')
      result.setAttribute('aria-live','polite')
      result.setAttribute('aria-label',t('Итого ','Total ')+x.total+'¢ · '+result.title)
      foot.append(div('equation',terms[0],text('−'),terms[1],text('+'),terms[2],text('+'),terms[3],text('='),result))
    }else{
      const pin=ctl('pin',t('Начать здесь','Start here'),()=>{anchor=selected;redraw()})
      const reset=control('reset',t('Вернуться к началу','Back to start'),()=>{anchor=graph.start;jump(anchor.address)})
      const path=div('route')
      if(!route.length)path.append(text(t('Путь по вызовам не найден','No directed path found')))
      else {
        const list=route.length<=60?route:[...route.slice(0,3),null,...route.slice(-20)]
        list.forEach((n,i)=>{
          if(i)path.append(icon('right',14))
          path.append(n?button('path-step',n.name,n.name,()=>jump(n.address),'path-'+n.address):text('…'))
        })
      }
      foot.append(div('trace',div('route-head',text(t('Путь от ','Path from ')+anchor.name),pin,reset),path))
    }
    inspector()
    // A background WebKit window can suspend animation frames indefinitely.
    // Draw the new neighborhood now. ResizeObserver tracks later layout changes.
    connect()
  }
  function connect() {
    if(destroyed || !$('.board'))return
    const board=$('.board'),box=board.getBoundingClientRect(),lines=$('.edges')
    lines.replaceChildren()
    if(!box.width||!box.height)return
    lines.setAttribute('viewBox','0 0 '+box.width+' '+box.height)
    const path=pathBetween()
    const drawLine=(a,b,active)=>{
      const l=a.getBoundingClientRect(),r=b.getBoundingClientRect()
      const vertical=Math.abs(l.left-r.left)<4
      const x=(vertical?l.left+l.width/2:l.right)-box.left
      const y=(vertical?l.bottom:l.top+l.height/2)-box.top
      const endX=(vertical?r.left+r.width/2:r.left)-box.left
      const endY=(vertical?r.top:r.top+r.height/2)-box.top
      const midX=(x+endX)/2
      const d=vertical?'M'+x+' '+y+' L'+endX+' '+endY:
        'M'+x+' '+y+' C'+midX+' '+y+' '+midX+' '+endY+' '+endX+' '+endY
      const wire=svg('g',{'class':active?'active':''})
      wire.append(svg('path',{d,fill:'none','stroke-width':active?2:1.4,'stroke':'currentColor'}),
        svg('circle',{cx:x,cy:y,r:3,fill:'currentColor'}),
        svg('path',{d:vertical?'M-4 -7 L0 0 L4 -7':'M-7 -4 L0 0 L-7 4',transform:'translate('+(endX-(vertical?0:2))+' '+(endY-(vertical?2:0))+')',stroke:'currentColor','stroke-width':1.6,fill:'none'}))
      lines.append(wire)
    }
    const center=$('.center .node')
    for(const a of all('.origin .node'))drawLine(a,center,path.some(n=>n.address===a.dataset.id))
    for(const b of all('.targets .node'))drawLine(center,b,demo?selected.address===b.dataset.id:true)
  }
  function snippet(code) {
    const pre=el('pre','snippet')
    for(const group of code.split(/(\b(?:unsigned|int|if|return|else|long|void|char|double|func|var|bool)\b|\b(?:0x[\da-fA-F]+|\d+)\b)/g)) {
      if(/^\d/.test(group))pre.append(text(group,'number'))
      else if(/^(unsigned|int|if|return|else|long|void|char|double|func|var|bool)$/.test(group))pre.append(text(group,'keyword'))
      else pre.append(group)
    }
    return pre
  }
  function inspector() {
    const n=selected,i=graph.nodes.indexOf(n),details=demo?bill()[i]:null,plain=focusTab==='plain'
    const aside=$('.inspect')
    const active=root.activeElement?.dataset.action
    const index=demo?[0,2,3,4,5,1].indexOf(i):i
    function advance(by) {
      const j=(index+by+graph.nodes.length)%graph.nodes.length
      jump(graph.nodes[demo?[0,2,3,4,5,1][j]:j].address)
    }
    const tabs=div('tabs')
    for(const [key,art,title] of [['plain','book',t('Простыми словами','Explain simply')],['code','code',t('Код','Code')]]){
      const tab=button('tab',[icon(art,16),title],title,()=>{focusTab=key;inspector()},key)
      tab.setAttribute('aria-pressed',String(key===focusTab));tabs.append(tab)
    }
    const prev=control('left',t('Назад','Previous'),()=>advance(-1),'prev')
    const next=button('next',[t('Дальше','Next'),icon('right')],t('Дальше','Next'),()=>advance(1),'next')
    prev.disabled=next.disabled=graph.nodes.length===1
    const label=demo?t('Шаг ','Step '):t('Функция ','Function ')
    const count=label+String(index+1).padStart(2,'0')+' / '+String(graph.nodes.length).padStart(2,'0')
    const meta=demo?'receipt.c   ·   L'+parseInt(n.address,16):n.address
    const inCode=n.code.trim() || (n.unavailable||!options.loadCode?t('В карте нет текста этой функции.','No code was provided for this function.'):t('Открываю код…','Loading code…'))
    const panel=div('body',div('meta',icon('code'),text(meta)),el('h2','',n.name),tabs)
    if(plain){
      panel.append(el('p','explain',demo?details[2]:M.plain(n,graph,ru)))
      if(demo)panel.append(div('formula',details[3]))
      else panel.append(el('p','hint',t('Вывод по статическим связям. Порядок выполнения может отличаться.','Based on static calls. Execution order may differ.')))
    }
    if(!plain || demo || n.code) {
      const title=demo?t('Исходник','Source'):t('Псевдокод','Pseudocode')
      panel.append(div('filebar',text(title),text(demo?'C':options.studio?'Studio':'JSON')),snippet(inCode))
    }
    if(demo){
      const tip=qt===4&&price===225?
        t('Попробуйте 3 товара. Скидка исчезнет.','Try 3 items. The discount will disappear.'):
        t('Исходный чек — 857¢. Изменения действуют только в модели расчёта.','The original total is 857¢. Changes apply only to this example model.')
      panel.append(el('p','hint',tip))
    }else if(options.studio){
      const actions=div('studio-actions',ctl('code',t('Открыть в Studio','Open in Studio'),()=>options.studio(n.address),'studio'))
      if(options.ask)actions.append(
        ctl('book',t('Подготовить вопрос Codex','Draft a Codex question'),()=>options.ask(n),'ask'),
        el('p','hint',t('Вы сможете проверить вопрос до отправки.','You can review the question before sending.')))
      panel.insertBefore(actions,panel.querySelector('.filebar'))
    }else if(reader){
      const owner=reader,round=generation
      const link=ctl('right',t('Перейти к адресу','Open address'),async()=>{
        if(destroyed||generation!==round||selected!==n||!panel.isConnected)return
        link.disabled=true
        try {await owner(n.address)}
        catch {
          if(generation===round&&selected===n)announce(t('Не удалось открыть этот адрес в Reader.','Reader could not open this address.'))
        } finally {link.disabled=false}
      },'reader')
      panel.insertBefore(div('studio-actions',link),panel.querySelector('.filebar'))
    }
    aside.replaceChildren(panel,div('step',text(count),prev,next))
    retainFocus(active)
  }
  function choose(groups) {
    const title=groups?t('Связанные группы','Connected groups'):t('Найти функцию','Find a function')
    const field=el('input','lookup'),results=div('results')
    field.placeholder=t('Имя или адрес','Name or address');field.type='search'
    field.setAttribute('aria-label',field.placeholder)
    chooser.replaceChildren(div('modal-head',el('h2','',title),control('close',t('Закрыть','Close'),()=>chooser.close())),field,results)
    const list=groups?graph.groups.map(g=>g.root):graph.nodes
    function filter() {
      const search=field.value.toLowerCase().trim()
      const matches=list.filter(n=>n.name.toLowerCase().includes(search)||n.address.includes(search))
      results.replaceChildren(el('p','hint',t('Найдено ','Matches ')+matches.length+(groups?t(' · По прямым вызовам',' · Linked by direct calls'):'')))
      function add(start) {
        for(const n of matches.slice(start,start+65)){
          const desc=groups?n.group.items.length+t(' функц.',' functions'):n.address
          results.append(button('match',[text(n.name),text(desc,'addr')],n.name+' '+desc,
            ()=>{chooser.close();if(groups)anchor=n;jump(n.address)},'match-'+n.address))
        }
        if(start+65<matches.length)results.append(button('more',t('Ещё','More'),t('Ещё','More'),e=>{
          e.currentTarget.remove()
          add(start+65)
          results.querySelectorAll('.match')[start+65]?.focus()
        }))
      }
      add(0)
    }
    filter();field.oninput=filter
    field.onkeydown=e=>{
      if(e.key==='Enter'&&!e.isComposing) {
        e.preventDefault()
        results.querySelector('.match')?.click()
      }
    }
    chooser.showModal();field.focus()
  }
  async function save() {
    try{
      const content=M.serialize(graph)
      if(!window.confirm(t('Сохранить в JSON имя файла, имена функций, адреса, размеры, импорты и связи? Код и переписка в файл не войдут.','Save the file name, function names, addresses, sizes, imports and calls in JSON? Code and chat are excluded.')))return
      if(options.save)await options.save(content)
      else {
        const a=el('a','')
        const url=URL.createObjectURL(new Blob([content],{type:'application/json'}))
        a.href=url;a.download='ReverseMaxxing-map.json'
        a.click();setTimeout(()=>URL.revokeObjectURL(url),1500)
      }
    }catch(e){announce(t('Не удалось сохранить карту. Лимит 16 МиБ.','Could not save map. Limit 16 MiB.'))}
  }
  function render() {
    observer.disconnect()
    const brand=div('brand',div('mark'),el('b','', 'Reverse',text('Maxxing')))
    const file=div('file',icon('source',16),text(graph.name))
    file.title=graph.name
    const top=el('header','top',brand,file)
    const input=el('input','')
    input.type='file';input.accept='.json,application/json';input.hidden=true
    input.onchange=async()=>{
      const f=input.files[0];input.value=''
      if(!f)return
      try{
        if(f.size>M.limit)throw new Error('size')
        const data=JSON.parse(await f.text())
        if(!data)throw new Error('map')
        open(data)
      }catch{announce(t('Нужна карта rmx-map-v1 в JSON до 16 МиБ.','Choose an rmx-map-v1 JSON file up to 16 MiB.'))}
    }
    if(!options.loadCode && !options.studio) {
      if(!demo)top.append(ctl('reset',t('Пример','Example'),()=>open(null),'sample'))
      top.append(ctl('upload',t('Открыть карту','Open map'),()=>input.click(),'import'),input)
    }
    if(!demo)top.append(ctl('save',t('Экспорт','Export'),save))
    top.append(button('tool language',ru?'EN':'RU',ru?'English':'Русский',()=>{ru=!ru;render();$('.language').focus()},'language'))
    if(options.close)top.append(control('close',t('Закрыть карту','Close map'),options.close))
    const overview=demo?t('Путь результата','Trace the total'):t('Карта программы','Architecture map')
    const subtitle=demo?t('Меняйте заказ и следите за расчётом в коде.','Change the order and follow the math in the code.'):
      t('Выберите функцию или задайте начало пути.','Pick a function or set a starting point.')
    const heading=div('heading',div('headline',el('h1','',overview),el('p','',subtitle)),div('controls'))
    const board=div('board')
    const stats=div('stats',icon('map',16),text(t('Функции','Functions')+'  '+graph.nodes.length),text('·'),text(t('Связи','Calls')+'  '+graph.links))
    if(graph.warning)stats.append(text(t('Неполная карта','Partial map'),'warn'))
    stats.append(div('local',icon('shield',15),t('Локально','Local only')))
    const left=el('main','editor',heading,board,div('foot'),stats)
    const aside=el('aside','inspect')
    aside.setAttribute('aria-label',t('Объяснение','Explanation'))
    chooser=el('dialog','lookup-dialog')
    const notice=div('notice');notice.hidden=true;notice.setAttribute('role','alert')
    const shell=div('map-shell',top,div('split',left,aside),chooser,notice)
    shell.lang=ru?'ru':'en'
    root.replaceChildren(el('style','',__RMX_MAP_CSS__),shell)
    draw();observer.observe(board)
  }
  const observer=new ResizeObserver(connect)
  root.addEventListener('keydown',e=>{
    if(chooser?.open){
      e.stopPropagation()
      return
    }
    e.stopPropagation()
    if(e.defaultPrevented||e.metaKey||e.ctrlKey||e.altKey||e.isComposing)return
    if(e.key==='Escape' && options.close){e.preventDefault();options.close()}
    if(e.key==='ArrowRight'||e.key==='ArrowLeft'){
      e.preventDefault()
      $(e.key==='ArrowRight'?'.next':'[data-action="prev"]')?.click()
    }
  })
  open(initial)
  return {open, destroy(){destroyed=true;generation++;reader=null;observer.disconnect();root.replaceChildren()}}
}
