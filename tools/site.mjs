// SPDX-License-Identifier: MIT
// Static, relocatable site. No install, hosting account or external assets.
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {lstatSync,mkdirSync,readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {dirname,extname,join,resolve,posix} from 'node:path'
import {fileURLToPath} from 'node:url'

const source = fileURLToPath(new URL('../',import.meta.url))
const folder = 'ReverseMaxxing-site'
const names = [
  'index.html','site.js','site.css','PRIVACY.md','README.md','LICENSE',
  'width/index.html','width/width.js','width/width.css','width/studio.js',
  'width/observations.js','width/VERIFY.md','width/fixture.py','width/share.png',
  'width/selected.json','width/observations.csv','width/width_verify.py',
  'demo/index.html','fonts/InterUIMixVar.woff2','fonts/JetBrainsMonoUIMixVar.woff2',
  'fonts/Inter-OFL.txt','fonts/JetBrainsMono-OFL.txt','media/mark.svg','media/favicon.svg',
  'media/studio.png','media/preview.png','media/receipt.png','media/social.png','media/walkthrough.mp4'
].sort()
const type = name => ({
  '.js':'text/javascript; charset=utf-8','.html':'text/html; charset=utf-8',
  '.css':'text/css; charset=utf-8','.png':'image/png','.mp4':'video/mp4',
  '.woff2':'font/woff2','.svg':'image/svg+xml'
}[extname(name)] || 'text/plain; charset=utf-8')
function need(ok, message) {
  if (!ok) throw Error(message)
}
function regular(root, name) {
  let current = root
  for (const part of name.split('/')) {
    current = join(current, part)
    need(!lstatSync(current).isSymbolicLink(), 'Expected a regular path for '+name)
  }
  need(lstatSync(current).isFile(), 'Expected a file for '+name)
  return readFileSync(current)
}
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
// Reuse only the painted scene, controls and arithmetic. A native element
// avoids the subframe scaling problems seen in high-density mobile browsers.
// Keep the local page self-contained even when opened directly from disk.
function previewAssets(refresh) {
  const slice = /\/\* BEGIN PIXEL PREVIEW \*\/\n([\s\S]*?)\n\/\* END PIXEL PREVIEW \*\//g
  const marker = /\/\* GENERATED PIXEL PREVIEW · tools\/site\.mjs --refresh \*\/[\s\S]*?\/\* END GENERATED PIXEL PREVIEW \*\//g
  const text = path => regular(source,path).toString().replaceAll('\r\n','\n')
  // A classic script also works from an offline file: URL. Keep every
  // operation, bound and validation rule in the Studio implementation.
  const model = text('port/independent/web/width-model.js')
  const bundle = [
    '// Generated from port/independent/web/width-model.js via node tools/site.mjs --refresh',
    "(() => {\n'use strict'",
    model.replace(/^export /gm,''),
    'window.RMX_WIDTH_COMPARE = {method, compare, exportRecord}',
    '})()', ''
  ].join('\n')
  const entry = 'docs/width/studio.js'
  if (refresh) writeFileSync(join(source,entry),bundle)
  else need(text(entry) === bundle,'Refresh shared Studio comparison via node tools/site.mjs --refresh')
  for (const ext of ['js','css']) {
    const full = text('port/independent/web/playground-lab.'+ext)
    const parts = Array.from(full.matchAll(slice), m => m[1])
    need(parts.length === (ext === 'js' ? 4 : 3),'Incomplete Pixel Lab preview source')
    const file = 'docs/site/site.'+ext
    const original = text(file)
    need(Array.from(original.matchAll(marker)).length===1,'Expected one generated preview in '+file)
    const generated = [
      '/* GENERATED PIXEL PREVIEW · tools/site.mjs --refresh */',
      parts.join('\n').replace(/^export function /gm,'function '),
      '/* END GENERATED PIXEL PREVIEW */'
    ].join('\n')
    const expected = original.replace(marker,()=>generated)
    if (refresh && original!==expected) writeFileSync(join(source,file),expected)
    else need(original===expected,'Refresh shared preview via node tools/site.mjs --refresh')
  }
}
function website() {
  for (const script of ['build-demo.mjs','lesson-proof.mjs']) {
    execFileSync(process.execPath,[join(source,'tools',script),'--check'],{cwd:source,timeout:30000})
  }
  const files = new Map()
  for (const name of names) {
    const relative = name === 'width/width_verify.py' ? 'tools/width_verify.py' :
      name === 'LICENSE' ? name : (/^(demo|width)\//.test(name) ? 'docs/' : 'docs/site/') + name
    let content = regular(source, relative)
    if (name.startsWith('fonts/')) need(content.equals(regular(source,'shared/'+name)), 'Stale website font or notice')
    if (name === 'media/mark.svg') need(content.equals(regular(source,'port/mark.svg')), 'Stale mark')
    if (name === 'index.html' || name === 'README.md') {
      content = Buffer.from(content.toString('utf8').replaceAll('../demo/index.html','demo/index.html')
        .replaceAll('../width/index.html','width/index.html').replaceAll('../../LICENSE','LICENSE'))
    }
    if (name === 'width/index.html' || name === 'width/width.css') {
      content = Buffer.from(content.toString('utf8').replaceAll('../site/','../'))
    }
    if (name === 'width/VERIFY.md' || name === 'width/width.js') {
      content = Buffer.from(content.toString('utf8').replaceAll('../../tools/width_verify.py','width_verify.py'))
    }
    files.set(name,content)
  }
  const page = files.get('index.html').toString()
  const anchors = new Set(Array.from(page.matchAll(/\bid="([^"]+)"/g), m => m[1]))
  // Only the canonical metadata and explicit navigation leave the bundle.
  // Never allow remote scripts, styles, fonts or images to sneak into a build.
  const publicURL = 'https://imranqsl212.github.io/ReverseMaxxing/'
  const repository = 'https://github.com/Imranqsl212/ReverseMaxxing'
  const docs = ['docs/BUILD.md','docs/README.md','CONTRIBUTING.md']
  const external = new Set([repository,...docs.map(name=>repository+'/blob/main/'+name)])
  const tag = 'v2.0.0-rc.2'
  const downloads = repository+'/releases/download/'+tag+'/'
  external.add(repository+'/releases/tag/'+tag)
  for (const file of ['SHA256SUMS','ReverseMaxxing-Reader-source.zip','ReverseMaxxing-site.zip']) {
    external.add(downloads+file)
  }
  const studio = 'studio-v2.0.0-next.21'
  external.add(repository+'/releases/tag/'+studio)
  for (const file of ['ReverseMaxxing-Studio-Next-macos-arm64.zip',
    'ReverseMaxxing-Studio-Next-windows-x86_64.zip','ReverseMaxxing-Studio-Next-linux-x86_64.tar.gz',
    'SHA256SUMS.txt','ReverseMaxxing-source.zip']) {
    external.add(repository+'/releases/download/'+studio+'/'+file)
  }
  for (const system of ['Reader-macOS','Windows','Linux']) {
    for (const arch of ['x64','arm64']) external.add(downloads+'ReverseMaxxing-'+system+'-'+arch+'.zip')
  }
  for (const name of docs) need(regular(source,name).length, 'Missing documentation '+name)
  const canonical = '<link rel="canonical" href="'+publicURL+'">'
  need(page.includes(canonical) && page.includes('property="og:url" content="'+publicURL+'"'),'Wrong canonical URL')
  const image = 'media/social.png'
  for (const tag of ['property="og:image"','name="twitter:image"']) {
    need(page.includes(tag+' content="'+publicURL+image+'"'),'Wrong social image URL')
  }
  const local = page.replace(canonical,'').replace(/<a\b[^>]*?\shref="(https?:[^"]+)"[^>]*>/gi, (tag,url)=>{
    need(external.has(url), 'Unexpected outside link '+url)
    return ''
  })
  const paths = [
    image,
    ...Array.from(local.matchAll(/(?:src|href|poster)="([^"]+)"/g), m => m[1]),
    ...Array.from(files.get('site.css').toString().matchAll(/url\("([^"]+)"\)/g), m => m[1]),
    ...Array.from(files.get('README.md').toString().matchAll(/\]\(([^)]+)\)/g), m => m[1])
  ]
  const width = files.get('width/index.html').toString('utf8')
  const widthURL = publicURL + 'width/'
  need(width.includes('property="og:url" content="'+widthURL+'"') &&
       width.includes('property="og:image" content="'+widthURL+'share.png"'), 'Wrong width social metadata')
  paths.push('width/share.png')
  const canonicalWidth = '<link rel="canonical" href="'+widthURL+'">'
  need(width.includes(canonicalWidth),'Wrong width canonical URL')
  const widthLinks = [
    ...width.replace(canonicalWidth,'').matchAll(/(?:src|href|poster)="([^"]+)"/g),
    ...files.get('width/width.css').toString('utf8').matchAll(/url\("([^"]+)"\)/g),
    ...files.get('width/VERIFY.md').toString('utf8').matchAll(/\]\(([^)]+)\)/g)
  ]
  for (const [,url] of widthLinks) {
    if (url.startsWith('#')) {
      need(width.includes('id="' + url.slice(1) + '"'),'Missing width section ' + url)
      continue
    }
    need(!/^(?:[a-z]+:|\/)/i.test(url),'Unexpected nonlocal width resource')
    paths.push(posix.join('width',url))
  }
  for (const path of paths) {
    const [resource,id] = path.split('#')
    const name = resource === 'index.html?lang=ru' ? 'index.html' : resource
    if (name) need(files.has(name), 'Outside site or missing asset '+path)
    if ((!name || name === 'index.html') && id) need(anchors.has(id), 'Missing section '+id)
  }
  for (const name of names) {
    if (name !== 'index.html') need(paths.some(p=>p.split('#')[0] === name), 'Unlinked asset '+name)
    need(files.get(name).length > 0,'Empty file '+name)
  }
  return files
}

// Reuse the same deterministic writer as the project archives. Independently
// read the result with zipfile and compare the member order and payloads.
function archive(output, writing) {
  const python = process.env.RMX_PYTHON || (process.platform === 'win32' ? 'python' : 'python3')
  const script = [
    'import pathlib, sys, zipfile',
    'sys.path.insert(0, sys.argv[1])',
    'import archives',
    'folder = pathlib.Path(sys.argv[2]) / sys.argv[3]',
    'dest = folder.with_suffix(".zip")',
    'if sys.argv[4] == "write":',
    '    archives.write_zip(folder, dest)',
    '    archives.receipt(dest)',
    'def require(test):',
    '    if not test: raise ValueError("Invalid website archive")',
    'with zipfile.ZipFile(dest) as z:',
    '    expected = {folder.name + "/" + n: (mode,data,path) for path,n,mode,data in archives.entries(folder)}',
    '    require(z.namelist() == list(expected))',
    '    for info in z.infolist():',
    '        mode,data,path = expected[info.filename]',
    '        require(info.date_time == (2024,1,1,0,0,0) and info.external_attr >> 16 == mode)',
    '        value = path.read_bytes() if data is None else data',
    '        require(info.file_size == len(value) and z.read(info) == value)'
  ].join('\n')
  execFileSync(python,['-I','-B','-X','utf8','-c',script,join(source,'tools/mac'),output,folder,writing?'write':'check'],
    {timeout:30000,encoding:'utf8',cwd:source})
}
function check(files, output) {
  const root = join(output,folder)
  need(lstatSync(output).isDirectory() && lstatSync(root).isDirectory(),'Expected a staged directory')
  const dirs = ['demo','fonts','media','width']
  const expected = [...files.keys(),...dirs].sort()
  const found = readdirSync(root)
  for (const dir of dirs) {
    const path = join(root,dir)
    need(lstatSync(path).isDirectory(),'Expected a regular directory for '+dir)
    found.push(...readdirSync(path).map(file=>dir+'/'+file))
  }
  found.sort()
  need(JSON.stringify(expected) === JSON.stringify(found),'Unexpected files in staging directory')
  for (const [name,data] of files) need(regular(root,name).equals(data),'Stale staged file '+name)
  const zip = folder+'.zip'
  const id = digest(regular(output,zip))
  need(regular(output,zip+'.sha256').toString().replace(/\r\n/g,'\n') === id+'  '+zip+'\n','Checksum mismatch')
  archive(output,false)
  console.log(id+'  '+zip)
}
function stage(files, output) {
  mkdirSync(output,{recursive:true})
  need(lstatSync(output).isDirectory() && readdirSync(output).length === 0,'Choose a fresh empty output directory')
  for (const [name,data] of files) {
    const path = join(output,folder,name)
    mkdirSync(dirname(path),{recursive:true})
    writeFileSync(path,data,{mode:0o644,flag:'wx'})
  }
  archive(output,true)
  check(files,output)
}

// Only serve the validated snapshot, never the caller's working directory.
function serve(files, base, port) {
  const server = createServer((req,res) => {
    const stop = code => {res.writeHead(code);res.end()}
    if (!['GET','HEAD'].includes(req.method)) return stop(405)
    const path = req.url.split('?')[0]
    if (path !== '/' && path === base.slice(0,-1)) {
      res.writeHead(308, {'Location':base})
      return res.end()
    }
    if (!path.startsWith(base)) return stop(404)
    const leaf = path.slice(base.length)
    const name = leaf === 'width/' ? 'width/index.html' : leaf || 'index.html'
    const data = files.get(name)
    if (!data) return stop(404)
    const headers = {'Content-Type':type(name),'X-Content-Type-Options':'nosniff','Accept-Ranges':'bytes',
      'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}
    let body = data
    if (req.headers.range) {
      const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range)
      if (!range || (!range[1] && !range[2])) return stop(416)
      const start = range[1] ? Number(range[1]) : Math.max(0, data.length-Number(range[2]))
      const end = range[1] && range[2] ? Math.min(Number(range[2]),data.length-1) : data.length-1
      if (start > end || start >= data.length) {
        res.setHeader('Content-Range','bytes */'+data.length)
        return stop(416)
      }
      headers['Content-Range'] = 'bytes '+start+'-'+end+'/'+data.length
      body = data.subarray(start,end+1)
    }
    headers['Content-Length'] = body.length
    res.writeHead(req.headers.range?206:200,headers)
    res.end(req.method==='HEAD'?undefined:body)
  })
  server.listen(port,'127.0.0.1',()=>console.log('Preview http://127.0.0.1:'+server.address().port+base))
}
function cli(raw) {
  const usage = 'Use --out <fresh-dir>, --check [dir], --refresh or --serve [dir] [--base /project/] [--port 8080].'
  const [action,...args] = raw
  if (action==='--help') return console.log(usage)
  if (action==='--refresh') {
    need(!args.length,usage)
    previewAssets(true)
    return console.log('Updated embedded Pixel Lab preview.')
  }
  need(['--out','--check','--serve'].includes(action),usage)
  const output = args.length && !args[0].startsWith('--') ? resolve(args.shift()) : null
  let base = '/', port = 8080
  if (action === '--serve') {
    while (args.length) {
      const key = args.shift()
      const value = args.shift() ?? ''
      if (key === '--base') {
        need(/^\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*$/.test(value),'Use a prefix such as /project/')
        base = value
      } else if (key === '--port') {
        need(/^\d+$/.test(value) && Number(value)<=65535,'Invalid port')
        port = Number(value)
      } else throw Error(usage)
    }
  }
  need(!args.length && (action !== '--out' || output),usage)
  previewAssets(false)
  const files = website()
  if (action === '--out') stage(files,output)
  else if (output) check(files,output)
  console.log('Validated '+files.size+' static files.')
  if (action === '--serve') serve(files,base,port)
}
try { cli(process.argv.slice(2)) }
catch(error) {
  console.error('Site build failed. '+(error.stderr?.toString().trim() || error.message))
  process.exitCode = 1
}
