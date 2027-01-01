// SPDX-License-Identifier: MIT
// Real Chromium and React, with a local, deterministic API fixture.
// Install port and tools/browser with npm ci before running.
const assert=require('node:assert/strict')
const {createServer}=require('node:http')
const {readFileSync}=require('node:fs')
const {resolve,join}=require('node:path')
const root=resolve(__dirname,'../..')
const deps=resolve(process.env.RMX_UI_DEPS||join(root,'port/node_modules'))
const esbuild=require(join(deps,'esbuild'))
const {chromium}=require(require.resolve('playwright-core',{paths:[join(root,'tools/browser')]}))
const web=join(root,'port/independent/web')
const react=esbuild.buildSync({entryPoints:[join(web,'react.js')],bundle:true,write:false,
  platform:'browser',format:'esm',nodePaths:[deps],define:{'process.env.NODE_ENV':'"production"'}}).outputFiles[0].contents
const pageSource=`<!doctype html><html><body><div id="root"></div><script type="module">
import {React,createRoot} from '/react.js'
import {createInspector} from '/web/deep-inspector.js'
const h=React.createElement,root=createRoot(document.getElementById('root'))
const row={module:'1'.repeat(64),rva:'0x10'}
const body={parameters:[{index:0,name:'count',size:4}]}
let russian=false
const t=(en,ru)=>russian?ru:en
const button=(text,click,props)=>h('button',{...props,type:'button',onClick:click},text)
const api=async(path,options)=>{
  const request=JSON.parse(options.body)
  window.requests.push({path,request})
  const input=request.inputs['0']
  if(input==='99')await new Promise(resolve=>window.release=resolve)
  if(input==='13')throw Error('Fixture rejected input')
  if(!input)return {value:null,partial:true,reasons:['input-required'],steps:[]}
  const n=Number(input)+1, value={bits:32,decimal:String(n),signed:String(n),
    hex:'0x'+n.toString(16),binary:'0b'+n.toString(2).padStart(32,'0')}
  return {value,partial:false,reasons:[],steps:[{opcode:'INT_ADD',address:'0x100',
    inputs:[{hex:'0x'+Number(input).toString(16)},{hex:'0x1'}],value}]}
}
const {ValuePreview}=createInspector(React,{t,api,button,tag:(key,props)=>props,
  label:String,number:String,size:String})
window.requests=[];window.jumps=[]
function render(){root.render(h(ValuePreview,{path:'/deep/project',row,body,
  selection:{operation:'0x100:0'},jump:(...args)=>window.jumps.push(args)}))}
window.russian=()=>{russian=true;render()}
window.openCompare=async()=>{const {mount}=await import('/compare-fixture.js');mount(root,React)}
render()
</script></body></html>`

async function main(){
  const server=createServer((req,res)=>{
    const path=new URL(req.url,'http://localhost').pathname
    if(path==='/'){res.setHeader('Content-Type','text/html');return res.end(pageSource)}
    res.setHeader('Content-Type','text/javascript')
    if(path==='/react.js')return res.end(react)
    if(path==='/compare-fixture.js')return res.end(readFileSync(join(__dirname,'studio24-compare-fixture.js')))
    if(/^\/web\/[a-z0-9-]+\.js$/.test(path)){
      try{return res.end(readFileSync(join(web,path.slice(5))))}catch{}
    }
    res.statusCode=404;res.end()
  })
  await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve)})
  let browser
  try{
    browser=await chromium.launch({executablePath:process.env.RMX_BROWSER,headless:true})
    const page=await browser.newPage(),errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    await page.goto('http://127.0.0.1:'+server.address().port+'/')
    const input=page.getByRole('textbox'),calculate=page.getByRole('button',{name:'Calculate'})
    await calculate.click()
    await page.getByText('No result for these inputs.').waitFor()
    await input.fill('41');await calculate.click()
    await page.getByText('0x2a',{exact:true}).first().waitFor()
    await page.getByRole('button',{name:'INT_ADD · 0x100'}).click()
    assert.deepEqual(await page.evaluate(()=>window.jumps),[['address','0x100']])
    const sent=await page.evaluate(()=>window.requests.at(-1))
    assert.equal(sent.path,'/deep/project/value-preview')
    assert.equal(sent.request.rva,'0x10')
    await input.fill('99');await calculate.click()
    await page.waitForFunction(()=>!!window.release)
    await input.fill('2');await calculate.click()
    await page.getByText('0x3',{exact:true}).first().waitFor()
    await page.evaluate(()=>window.release())
    await page.waitForTimeout(100)
    assert.equal(await page.getByText('0x64',{exact:true}).count(),0)
    await input.fill('13');await calculate.click()
    await page.getByRole('alert').getByText('Fixture rejected input').waitFor()
    await page.evaluate(()=>window.russian())
    await page.getByRole('button',{name:'Рассчитать'}).waitFor()
    await page.evaluate(()=>window.openCompare())
    await page.getByRole('button',{name:'Compare',exact:true}).click()
    await page.getByRole('combobox').last().selectOption('b'.repeat(32))
    await page.getByRole('button',{name:'Compare function inventories'}).click()
    await page.getByText('removed',{exact:true}).waitFor()
    await page.getByRole('button',{name:'Other only'}).click()
    await page.getByText('added',{exact:true}).waitFor()
    await page.getByRole('button',{name:/Inspect evidence/}).click()
    await page.getByText('Explain changes',{exact:true}).click()
    await page.getByText('First recorded difference at offset').waitFor()
    await page.getByRole('button',{name:'Compare listings'}).click()
    await page.getByText('int current(void)',{exact:true}).waitFor()
    await page.getByText('int other(void)',{exact:true}).waitFor()
    await page.getByRole('button',{name:'Instructions'}).click()
    await page.getByText('0x100  01  RET',{exact:true}).waitFor()
    await page.getByRole('button',{name:'Performance',exact:true}).click()
    await page.getByRole('heading',{name:'Performance dashboard'}).waitFor()
    await page.getByText('Peak Python memory',{exact:true}).first().waitFor()
    await page.getByText('Recent samples',{exact:false}).click()
    await page.getByRole('columnheader',{name:'Python CPU'}).waitFor()
    assert.deepEqual(errors,[])
    console.log('Проверки панели значений, сравнения и производительности в Chromium пройдены.')
  }finally{
    if(browser)await browser.close()
    await new Promise(resolve=>server.close(resolve))
  }
}
main().catch(error=>{console.error(error);process.exitCode=1})
