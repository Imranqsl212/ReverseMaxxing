// Shared read-only model for the native window, browser lesson and portable Reader.
const RMXMapModel = (() => {
  const schema = 'rmx-map-v1'
  const limit = 16 * 1024 * 1024
  const isAddress = value => typeof value === 'string' && /^0x[0-9a-f]{1,16}$/i.test(value)
  const canonical = value => '0x' + value.slice(2).toLowerCase().replace(/^0+(?=.)/, '')
  const printable = value => value.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
  const label = value => printable(String(value ?? '')).trim().slice(0, 180).replace(/[\ud800-\udbff]$/,'')
  function model(raw, internal = false) {
    if (!raw || (!internal && raw.format !== schema) || !Array.isArray(raw.nodes) ||
        !raw.nodes.length || raw.nodes.length > 60000) throw new Error('map')
    const byID = new Map()
    let edges = 0, omitted = 0, textSize = 0
    for (const item of raw.nodes) {
      if (!item || !isAddress(item.address) || !Array.isArray(item.calls) ||
          (item.imports != null && !Array.isArray(item.imports)) || typeof item.name !== 'string') throw new Error('node')
      const address = canonical(item.address)
      if (byID.has(address)) throw new Error('duplicate')
      edges += item.calls.length
      if (edges > 500000 || item.imports?.length > 5000) throw new Error('size')
      const code = typeof item.code === 'string' ? item.code.slice(0, 40000) : ''
      textSize += code.length
      if (textSize > limit) throw new Error('size')
      // Keep order, duplicates and complete names for export. Only shorten the preview.
      const imports = (item.imports || []).slice()
      if (imports.some(name => typeof name !== 'string')) throw new Error('node')
      byID.set(address, { address, name: label(item.name) || address, code, imports,
        incoming: [], calls: [], size: Number.isSafeInteger(item.size) && item.size >= 0 ? item.size : 0 })
    }
    const nodes = Array.from(byID.values())
    let links = 0
    raw.nodes.forEach((item,i) => {
      const source = nodes[i], out = new Set()
      for (const key of item.calls) {
        if (!isAddress(key)) throw new Error('edge')
        const target = canonical(key)
        if (byID.has(target)) out.add(target)
        else omitted++
      }
      source.calls = Array.from(out)
      for (const target of out) byID.get(target).incoming.push(source.address)
      links += out.size
    })
    const entry = isAddress(raw.entrypoint) && byID.get(canonical(raw.entrypoint))
    const start = entry || nodes.find(n => /^_*(?:w?main|w?winmain)$/i.test(n.name)) || nodes[0]
    // Weakly connected components describe the observed calls, not source modules.
    const groups = []
    for (const first of nodes) {
      if (first.group) continue
      const group = { root: first, items: [first] }
      first.group = group
      for (let i=0; i<group.items.length; i++) {
        const n = group.items[i]
        if (n === start || (group.root !== start && n.calls.length > group.root.calls.length)) group.root = n
        for (const addr of [...n.calls, ...n.incoming]) {
          const next = byID.get(addr)
          if (next.group) continue
          next.group = group
          group.items.push(next)
        }
      }
      groups.push(group)
    }
    groups.sort((a,b) => Number(b===start.group)-Number(a===start.group) || b.items.length-a.items.length)
    return {byID, nodes, links, groups, start, hasEntry: Boolean(entry), name:label(raw.name) || 'program',
      warning:omitted + (Number.isSafeInteger(raw.warning) && raw.warning>0 ? raw.warning : 0)}
  }

  function route(graph, from, to) {
    if (!graph.byID.has(from) || !graph.byID.has(to)) return []
    const prev = new Map([[from,null]]), queue = [from]
    for (let i=0; i<queue.length && !prev.has(to); i++) {
      for (const key of graph.byID.get(queue[i]).calls) {
        if (!prev.has(key)) { prev.set(key,queue[i]); queue.push(key) }
      }
    }
    if (!prev.has(to)) return []
    const path = []
    for (let k=to;k;k=prev.get(k)) path.push(k)
    return path.reverse()
  }

  function serialize(graph) {
    const out = {format:schema, name:graph.name, entrypoint:graph.hasEntry ? graph.start.address : null,
      warning:graph.warning, nodes:graph.nodes.map(({address,name,calls,imports,size})=>({address,name,calls,imports,size}))}
    const data = JSON.stringify(out)
    if (new TextEncoder().encode(data).length > limit) throw new Error('size')
    return data
  }
  // The six functions in receipt.c. IDs are source line numbers, never binary addresses.
  function receipt(c) {
    const names = ['main','invoice','line_total','discount','shipping','handling']
    const blocks = names.map(name => {
      const m = new RegExp('^(?:STEP unsigned|int) '+name+'\\([^]*?^}', 'm').exec(c)
      if (!m) throw new Error('source')
      const line = c.slice(0,m.index).split('\n').length
      return { name, address:'0x'+line.toString(16), code:m[0].replace(/^STEP /,'') }
    })
    for (const node of blocks) {
      const body = node.code.slice(node.code.indexOf('{'))
      node.calls = blocks.filter(other=>body.includes(other.name+'(')).map(other=>other.address)
    }
    return model({format:schema,nodes:blocks,entrypoint:blocks[0].address,name:'receipt.c'})
  }
  function calculate(q,p) {
    if (![q,p].every(Number.isInteger) || q<1 || q>12 || p<25 || p>500) throw new RangeError('receipt')
    const subtotal = q*p, discount = subtotal>=800 ? 100 : 0, net = subtotal-discount
    const shipping = net>=1000 ? 0 : 45, handling = q*3
    return {subtotal, discount, net, shipping, handling, total:net+shipping+handling}
  }
  function plain(node, graph, ru) {
    const t = (a,b) => ru?a:b
    const rows = []
    if (node === graph.start && graph.hasEntry) rows.push(t('Здесь начинается программа.','The program starts here.'))
    const caller = graph.byID.get(node.incoming[0])
    if (caller) rows.push(t('Эту функцию вызывает ','It is called by ')+caller.name+
      (node.incoming.length>1?t(' и ещё ',' and ')+(node.incoming.length-1)+t(' функций.',' more functions.'):'.'))
    if (node.calls.length) {
      const children=node.calls.slice(0,3).map(id=>graph.byID.get(id).name).join(', ')
      rows.push(t('Часть работы выполняют ','It delegates work to ')+children+(node.calls.length>3?'…':'.'))
    } else rows.push(t('Прямых вызовов других функций этого файла не видно.','No direct calls to other functions in this file are visible.'))
    if (node.imports.length) {
      const sample=label(node.imports[0])
      rows.push(t('Импортов · ','Imports · ')+node.imports.length+' · '+sample+
        (node.imports.length>1||sample.length<node.imports[0].length?'…':'.'))
    }
    // Explain only an observed return expression. Never evaluate an input string.
    const text = node.code.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\*[^]*?\*\/|\/\/[^\n]*/g, ' ')
    const decimal = n=>/^0x/i.test(n)&&n.length<=12?String(Number(n)):n
    // A conditional is described only when both return values are literal numbers.
    const check = /\breturn\s+\(?\s*([a-z_]\w*)\s*(>=|<=|==|!=|<|>)\s*(0x[\da-f]+|\d+)\s*\)?\s*\?\s*(0x[\da-f]+|\d+)\s*:\s*(0x[\da-f]+|\d+)\s*;/i.exec(text)
    if(check) {
      const [,name,op,bound,yes,no] = check
      const words={'>=':t('не меньше','is at least'),'<=':t('не больше','is at most'),'==':t('равно','equals'),'!=':t('не равно','differs from'),'>':t('больше','exceeds'),'<':t('меньше','is less than')}
      rows.unshift(t('Если ','If ')+name+' '+words[op]+' '+decimal(bound)+t(', эта строка вернёт ',', this line returns ')+decimal(yes)+t('. Иначе вернёт ','. Otherwise it returns ')+decimal(no)+'.')
    }
    const bits = /\breturn\s+\(?\s*([a-zA-Z_]\w*|\d+)\s*([+*/%\-])\s*(0x[\da-f]+|[a-zA-Z_]\w*|\d+)\s*\)?\s*;/i.exec(text)
    if (!check && bits) {
      const [,a,op,b]=bits
      const meaning={'+':t('складывает','adds'),'-':t('вычитает','subtracts'),'*':t('умножает','multiplies'),'/':t('делит','divides'),'%':t('берёт остаток от деления','takes the remainder of')}[op]
      const rhs=decimal(b)
      const join=({'+':t(' и ',' and '),'-':t(' из ',' from '),'*':t(' на ',' by '),'/':t(' на ',' by '),'%':t(' на ',' divided by ')})[op]
      rows.unshift(t('В строке return код ','In a return statement, the code ')+meaning+' '+(op==='-'?rhs:a)+join+(op==='-'?a:rhs)+'.')
    }
    return rows.join(' ')
  }
  return {schema,limit,model,route,serialize,receipt,calculate,plain}
})()
