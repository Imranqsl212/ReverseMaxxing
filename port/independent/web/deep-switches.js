// SPDX-License-Identifier: MIT
import {canonicalRva} from './deep-model.js'
import {previewSites,referenceScope} from './deep-references.js'

const selectors=['eax','ecx','edx','ebx','esp','ebp','esi','edi',
  'r8d','r9d','r10d','r11d','r12d','r13d','r14d','r15d']
const requireValue=test=>{if(!test)throw Error('Invalid choice record')}
const address=n=>typeof n==='string'&&canonicalRva(n)===n&&!n.startsWith('-')
const rva=n=>'0x'+n.toString(16)
function bytes(row){
  requireValue(typeof row?.bytes==='string'&&/^[0-9a-f]{2}( [0-9a-f]{2}){0,14}$/.test(row.bytes))
  return row.bytes.split(' ').map(x=>parseInt(x,16))
}
function offset(raw){
  let n=0n
  for(let i=raw.length-1;i>=0;i--)n=n*256n+BigInt(raw[i])
  return BigInt.asIntN(8*raw.length,n)
}
function relative(listing,site,kind){
  const row=listing.get(site),raw=bytes(row)
  const code={ja:7,je:4,jne:5}[kind]
  requireValue(row.mnemonic===kind&&Number.isInteger(code))
  const small=raw.length===2&&raw[0]===0x70+code
  requireValue(small||raw.length===6&&raw[0]===15&&raw[1]===0x80+code)
  const following=BigInt(site)+BigInt(raw.length)
  return [rva(following),rva(following+offset(raw.slice(small?1:2)))]
}

function comparison(listing,start,register,value,guard){
  const row=listing.get(start),raw=bytes(row)
  const index=selectors.indexOf(register)
  requireValue(row.mnemonic==='cmp'&&index>=0&&index!==4&&Number.isInteger(value)&&value>=0&&value<=127)
  requireValue(BigInt(start)+BigInt(raw.length)===BigInt(guard))
  if(index>=8)requireValue(raw.shift()===0x41)
  requireValue(raw[1]===0xf8+(index&7)&&raw[2]===value)
  requireValue(raw.length===3&&raw[0]===0x83||raw.length===6&&raw[0]===0x81&&raw.slice(3).every(x=>x===0))
}

function checkedBranch(listing,branch){
  requireValue(branch?.kind==='relative-jump-table'&&branch.entry_size===4&&typeof branch.selector_preserved==='boolean'&&
    Number.isInteger(branch.maximum)&&branch.maximum>=1&&branch.maximum<64&&Array.isArray(branch.entries)&&
    branch.entries.length===branch.maximum+1&&address(branch.table)&&BigInt(branch.table)%4n===0n&&
    [branch.site,branch.comparison,branch.guard,branch.default].every(site=>address(site)&&listing.has(site))&&
    /^(notrack )?jmp$/.test(listing.get(branch.site).mnemonic))
  comparison(listing,branch.comparison,branch.register,branch.maximum,branch.guard)
  const [lea,other]=relative(listing,branch.guard,'ja')
  requireValue(other===branch.default&&BigInt(other)>BigInt(branch.site))
  let next=lea
  for(const op of ['lea','mov','movsxd','add']){
    const row=listing.get(next),raw=bytes(row)
    requireValue(row.mnemonic===op)
    next=rva(BigInt(next)+BigInt(raw.length))
    if(op==='lea')requireValue(raw.length===7&&BigInt(next)+offset(raw.slice(3))===BigInt(branch.table))
  }
  requireValue(next===branch.site)
  for(const [i,arm] of branch.entries.entries()){
    requireValue(arm?.value===i&&Number.isInteger(arm.displacement)&&arm.displacement>=-(2**31)&&arm.displacement<2**31&&
      address(arm.target)&&listing.has(arm.target)&&BigInt(arm.target)>BigInt(branch.site)&&
      BigInt(branch.table)+BigInt(arm.displacement)===BigInt(arm.target))
    const check=arm.refinement
    if(check!=null){
      requireValue(branch.selector_preserved&&address(check.site)&&address(check.comparison)&&
        listing.has(check.site)&&listing.has(check.comparison))
      if(check.comparison!==arm.target){
        const row=listing.get(arm.target)
        requireValue(row.mnemonic==='mov'&&BigInt(arm.target)+BigInt(bytes(row).length)===BigInt(check.comparison))
      }
      comparison(listing,check.comparison,branch.register,check.value,check.site)
      const op=listing.get(check.site).mnemonic
      requireValue(op==='je'||op==='jne')
      const [following,yes]=relative(listing,check.site,op)
      requireValue(check.taken===((i===check.value)===(op==='je'))&&listing.has(following)&&listing.has(yes)&&
        following!==yes&&check.target===(check.taken?yes:following))
    }
  }
  return branch
}

export function choices(input){
  const data=input.preview?.switches
  if(data==null)return []
  requireValue(referenceScope(input)&&Array.isArray(data)&&data.length<=4)
  const {listing}=previewSites(input.preview)
  requireValue(new Set(data.map(x=>x.site)).size===data.length)
  return data.map(item=>checkedBranch(listing,item))
}

export function createSwitches(React,{t,button,tag,number}){
  const {createElement:h,useState}=React
  function Branch({entry,preview,jump,suggested}){
    const [selection,choose]=useState(String(suggested??0))
    const rows=entry.entries
    const arm=rows[Number(selection)]||{target:entry.default}
    const next=arm.refinement
    const target=next?.target||arm.target
    const first=preview.edges.find(x=>x.site===target)
    const link=(caption,site,kind)=>button(caption+' · '+site,()=>jump(site,true),tag('choice-'+kind,{
      className:'dpa-link','data-site':site,'aria-label':caption+' · RVA '+site}))
    return h('section',tag('choices',{className:'dpa-switch','data-site':entry.site}),
      h('div',{className:'dpa-head'},
        h('h4',null,t('Branch by value','Переход по значению')),
        h('small',null,t('Values','Значения'),' ',number(rows.length),' · ',t('Destinations','Адреса'),' ',
          number(new Set(rows.map(row=>row.target)).size))),
      suggested!=null&&h('p',tag('choice-context',{className:'dpa-dim'}),
        t('Value in the selected record','Значение в выбранной записи'),' · ',number(suggested),'. ',
        t('Compare the same number here. Its transfer to the handler has not been established.',
          'Здесь можно сверить такое же число. Передача значения обработчику не установлена.')),
      h('div',{className:'dpa-actions'},
        h('label',null,h('code',null,entry.register),
          h('select',tag('choice-value',{value:selection,onChange:event=>choose(event.target.value),
            'aria-label':t('Unsigned input','Беззнаковое значение')+' · '+entry.register}),
          ...rows.map(x=>h('option',{key:x.value,value:String(x.value)},number(x.value)+' → '+x.target)),
          h('option',{value:'other'},'> '+number(entry.maximum)+' → '+entry.default))),
        link(t('First target','Первый адрес'),arm.target,'target')),
      h('div',{'aria-live':'polite','aria-atomic':true},
        next&&h('div',{className:'dpa-site'},
          link(entry.register+' = '+number(next.value)+'?',next.comparison,'again'),
          link(next.taken?t('Jump','Переход'):t('Continue','Дальше по коду'),next.site,'condition'),
          link(t('Next target','Следующий адрес'),target,'next')),
        first?.name&&h('p',null,t('Call here','Вызов по этому адресу'),' · ',h('code',null,first.name))),
      h('details',null,
        h('summary',null,t('Bounds and table','Границы и таблица'),' · RVA ',entry.table),
        h('div',{className:'dpa-actions'},
          link(t('Compare','Сравнение'),entry.comparison,'compare'),
          link(t('Above limit','Выше границы'),entry.guard,'guard'),
          link(t('Jump through table','Переход по таблице'),entry.site,'jump')),
        h('p',{className:'dpa-dim'},t('Signed 32-bit offsets in read-only ELF data. The active choice is unknown.',
          'Знаковые 32-битные смещения в доступных только для чтения данных ELF. Фактический выбор неизвестен.'))))
  }
  return function Switches(input){
    if(!input.preview?.switches)return null
    let rows
    try{rows=choices(input)}
    catch{return h('p',{className:'dpa-warn'},t('Table does not match this listing.',
      'Таблица не совпадает с этим листингом.'))}
    const {proposal,preview}=input
    const suggested=proposal&&rows.length===1&&proposal.module===preview.module&&
      proposal.rva===preview.rva&&proposal.digest===preview.digest&&proposal.count===rows[0].entries.length&&
      Number.isSafeInteger(proposal.value)&&proposal.value>=0&&proposal.value<proposal.count?proposal.value:null
    return rows.map(entry=>h(Branch,{entry,preview,jump:input.jump,suggested,
      key:preview.fingerprint+entry.site+':'+String(suggested)}))
  }
}
