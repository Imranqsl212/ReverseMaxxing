// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {referenceGroups} from '../port/independent/web/deep-references.js'

function fixture(){
  const instructions=[
    ['0x1000','mov','b9 03 00 00 00'],['0x1005','lea','4c 8d 05 0d 00 00 00'],
    ['0x100c','lea','48 8d 15 ed 1f 00 00'],['0x1013','call','e8 02 00 00 00'],['0x1018','ret','c3']
  ].map(([rva,mnemonic,bytes])=>({rva,address:rva,mnemonic,bytes,text:mnemonic}))
  const run={source:'0x1000',site:'0x1013',kind:'direct',target:'0x101a',target_origin:'candidate',name:'add_entries'}
  const addr=(i,rva,kind,register,slot)=>({site:instructions[i].rva,address:instructions[i].address,
    bytes:instructions[i].bytes,kind,rva,register,origin:'fixture',
    via:{kind:'direct',symbol:run.name,target:run.target,site:run.site,slot}})
  const callback=addr(1,'0x1019','code-address','r8',5)
  const ref=addr(2,'0x3000','table-label','rdx',3)
  Object.assign(ref,{label:'show-lesson',file_offset:'0x2040',origin:'ELF RELRO · R_X86_64_RELATIVE',
    record:{count:3,count_site:'0x1000',callback_site:'0x1005',callback:'0x1019',
            file_offset:'0x2040',relocation_offset:'0x2218',stride:32,position:1,slot:'0x3020',
            target:'0x2040',offset:8,value:2,values:[0,2,1]}})
  const preview={module:'1'.repeat(64),rva:'0x1000',address:'0x1000',imagebase:'0x0',
    status:'preview',partial:true,unwind:true,extent:{rva:'0x1000',end:'0x1019'},limits:[],
    digest:'3'.repeat(64),fingerprint:'4'.repeat(64),instructions,edges:[run],references:[callback]}
  return {preview,ref,reply:{...preview,references:[callback,ref]}}
}

test('A label in a relocated table shares its registration with a checked code pointer',()=>{
  const {preview,reply}=fixture()
  const group=referenceGroups(preview,reply,'show-lesson')
  assert.equal(group.matches,1)
  assert.equal(group.rejected,0)
  const [label,callback]=group.groups[0].items
  assert.equal(label.checked,true)
  assert.equal(label.record.position,1)
  assert.equal(label.record.value,2)
  assert.equal(callback.rva,label.record.callback)
  assert.equal(referenceGroups(preview,reply,'move-lesson').matches,0)
  assert.equal(referenceGroups(preview).matches,0)
})

test('Disagreement in the count, row, observed callback, selector or data address hides the association',()=>{
  for(const change of [{count:9},{count_site:'0x100c'},{offset:10},{offset:32},{stride:40},{position:2},
      {position:1.2},{value:1},{values:[0,2,2]},{slot:'0x3010'},{target:'not data'},{callback:'0x101a'},
      {callback_site:'0x1000'},{file_offset:'0x1111'},{relocation_offset:null}]){
    const {preview,reply,ref}=fixture()
    Object.assign(ref.record,change)
    const group=referenceGroups(preview,reply,'show-lesson')
    assert.equal(group.matches,0,JSON.stringify(change))
    assert.equal(group.rejected,1)
    assert.equal(group.groups[0].items.length,1)
  }
})

test('A table cannot take the place of code, or refer to a handler absent from the baseline',()=>{
  for(const mutate of [({ref})=>{ref.record=null},({ref})=>{ref.rva='0x3080';ref.record.slot='0x30a0'},
      ({ref})=>{ref.via=null},({preview})=>{preview.references=[]},({reply})=>{reply.references.shift()},
      ({reply})=>{reply.references.push(reply.references[0])},({ref})=>{ref.kind='checked-label'}]){
    const value=fixture()
    mutate(value)
    assert.equal(referenceGroups(value.preview,value.reply,'show-lesson').matches,0)
  }
})
