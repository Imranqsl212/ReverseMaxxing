'use strict'
const fs=require('node:fs')
const path=require('node:path')
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8').replace(/\r\n/g,'\n')
function assets() {
  const c=read('receipt.c')
  const view=read('map-view.js').replace('__RMX_RECEIPT__',()=>JSON.stringify(c))
    .replace('__RMX_MAP_CSS__',()=>JSON.stringify(read('map.css')))
  return read('map-model.js')+'\n'+view
}
module.exports=assets
if(require.main===module)process.stdout.write(assets()+'\n'+read('guide.js'))
