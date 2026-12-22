// SPDX-License-Identifier: MIT
// A bounded, per-library reading list. All paths, names, notes and text stay
// in the library. An entry never authorizes reading a different project.
export const positionsKey='rmx-reading-v1'
const key=v=>typeof v==='string'&&/^[a-f0-9]{32}$/.test(v)
const symbol=v=>typeof v==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]{0,15})$/.test(v)
const tabs=['Source','ASM','P-code','Graph']
const limit=24
const clean=row=>key(row?.project)&&key(row.file)&&symbol(row.address)?
  {project:row.project,file:row.file,address:row.address,tab:tabs.includes(row.tab)?row.tab:'Source'}:null

export function readingList(storage,report){
  let recent=[], enabled=true
  try{
    const raw=storage.getItem(positionsKey)
    const saved=raw&&raw.length<8000?JSON.parse(raw):null
    if(saved?.version===1&&typeof saved.enabled==='boolean'){
      enabled=saved.enabled
      if(enabled&&Array.isArray(saved.recent)){
        const seen=new Set()
        for(const input of saved.recent.slice(0,limit)){
          const row=clean(input)
          if(row&&!seen.has(row.project)){seen.add(row.project);recent.push(row)}
        }
      }
    }
  }catch{/* An unreadable preference must not block opening a file. */}
  function save(){
    try{storage.setItem(positionsKey,JSON.stringify({version:1,enabled,recent}))}
    catch(e){report?.(e)}
  }
  const position=project=>recent.find(row=>row.project===project)
  return {
    get enabled(){return enabled},
    setEnabled(value){
      enabled=Boolean(value)
      if(!enabled)recent=[]
      save()
    },
    get(project,file){
      const row=position(project)
      if(row&&(!file||row.file===file))return {...row}
    },
    resume(project){
      const row=position(project?.id)
      const found=row&&project.binaries?.find(item=>item.id===row.file)
      if(found?.status==='ready'&&found.project_id===row.project)return {...row}
    },
    remember(value){
      const row=clean(value)
      if(!enabled||!row)return
      const previous=recent[0]
      if(previous&&Object.keys(row).every(k=>previous[k]===row[k]))return
      recent=[row,...recent.filter(other=>other.project!==row.project)].slice(0,limit)
      save()
    },
    first(projects,count=6){
      if(!recent.length)return projects.slice(0,count)
      const records=new Map(projects.map(row=>[row.id,row]))
      const first=[]
      for(const {project} of recent){
        if(records.has(project)){first.push(records.get(project));records.delete(project)}
        if(first.length===count)return first
      }
      for(const row of records.values()){
        first.push(row)
        if(first.length===count)break
      }
      return first
    }
  }
}
