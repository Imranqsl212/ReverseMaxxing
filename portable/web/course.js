// SPDX-License-Identifier: MIT
import {t,language as displayLanguage} from './language.js'
// The build embeds the exact same lesson implementation as Studio. Reader
// supplies an in-memory project adapter and an optional, numbers-only profile.
import {mountPlayground,openSession,normalizeProgress,emptyProgress,buildExercise,lessonDocument,
  readLessonDocument,mergeProgress,lessonCatalog} from './playground.js'
import {worksheetLanguages,createWorksheet,checkWorksheet} from './worksheet.js'
import {createLab} from './lab.js'
import {fitsField} from './project.js'

const key='rmxPlaygroundV1'
const empty=()=>({revision:0,progress:null})
const path='/projects/reader/playground'
const conflict=()=>Object.assign(Error(t('A newer progress record is available.','Появилась новая версия прогресса.')),{status:409})
const snapshot=record=>{
  if (record?.revision===0 && record.progress===null) return empty()
  if (!Number.isSafeInteger(record?.revision) || record.revision<0) throw Error(t('Unknown lesson data version.','Неизвестная версия данных урока.'))
  return {revision:record.revision,progress:normalizeProgress(record.progress,displayLanguage())}
}
function withCourse(layout,record) {
  const next={...layout,[key]:record}
  if(!fitsField(JSON.stringify(next),200000))throw Error(t('There is no room for lesson progress in project settings. Export lessons separately.',
    'Нет места для урока в настройках проекта. Экспортируйте уроки отдельно.'))
  return next
}

async function profile(action,body,prior) {
  const headers={'X-RMX-Reader':'1','Content-Type':'application/json'}
  if(prior?.tag)headers['If-Match']=prior.tag
  const response=await fetch('profile/'+action,{
    method:'POST',cache:'no-store',credentials:'omit',redirect:'error',headers,
    body:body===undefined?undefined:JSON.stringify(body),keepalive:true,signal:AbortSignal.timeout?.(12000),
  })
  if (response.status===409||response.status===412) throw conflict()
  if (response.status===423) throw Error(t('Lesson progress is locked. Close other Reader windows and retry or export the lessons as JSON.',
    'Запись прогресса заблокирована. Закройте другие окна Reader и повторите попытку или экспортируйте уроки в JSON.'))
  if (!response.ok) throw Error(t('Personal storage is unavailable. Export progress as JSON.','Личное сохранение недоступно. Экспортируйте прогресс в JSON.'))
  return {...snapshot(await response.json()),tag:response.headers.get('ETag')}
}

export function createCourses({host,caption,remember,notify,lock,edited,update,personalChanged}) {
  const personal={record:empty(),ready:false,enabled:false,available:true,paused:false,dirty:false,changes:0}
  const lab=createLab({worksheetLanguages,createWorksheet,checkWorksheet,buildExercise})
  let active=null
  const canPause=()=>active&&!active.project&&personal.enabled&&active.session.state.status==='save-error'
  function status(){
    if (!active) return
    const project=active.project
    remember.hidden=!!project || !personal.available || personal.paused
    remember.textContent=canPause()?t('Keep in this tab','Оставить в окне'):
      personal.enabled?t('Remove from device','Удалить с устройства'):t('Remember progress','Запомнить прогресс')
    remember.title=canPause()?t('Continue here without changing the stored course.','Продолжить без изменений сохранённого курса.'):
      personal.enabled?t('Delete the saved numbers for your personal course','Удалить только сохранённые числа личного курса'):
      t('Remember the lesson, exercise, attempts and practice numbers on this device','Сохранять номер урока, задания, попытки и выбранные числа на этом устройстве')
    const mode=project?'project':personal.enabled?'device':'temporary'
    host.dataset.storage=mode
    const summary=project?t('Lessons in “','Уроки проекта «')+project.name+t('”. Export JSON to resume later.','». Экспортируйте JSON, чтобы продолжить позже.'):
      canPause()?t('Could not save. Retry or keep this course in the tab.','Не удалось сохранить. Повторите запись или оставьте курс в окне.'):
      active.session.state.status==='conflict'?t('Another window changed this course. Merge progress or export a separate copy.',
        'Курс изменился в другом окне. Объедините прогресс или экспортируйте отдельную копию.'):
      personal.paused?t('Saving paused in this tab. Export lessons before closing.','Сохранение в этом окне приостановлено. Перед закрытием экспортируйте уроки.'):
      personal.enabled?t('Personal course. This device stores only exercise numbers, attempts and values.','Личный курс. На устройстве сохраняются только номера заданий, попытки и числа.'):
      personal.available?t('Personal course in this window. Export JSON or remember progress on this device.','Личный курс в памяти окна. Экспортируйте JSON или включите сохранение чисел на этом устройстве.'):
      t('Profile unavailable. You can still study in this window and export progress as JSON.','Профиль недоступен. Продолжайте в памяти окна и экспортируйте прогресс в JSON.')
    if(caption.textContent!==summary)caption.textContent=summary
    update()
  }
  async function loadPersonal(){
    try {
      personal.record=await profile('open')
      personal.enabled=!!personal.record.progress
    } catch {
      personal.available=false
    }
    personal.ready=true
  }
  function dispose(){
    if (!active) return
    const {detach,view}=active
    active=null
    detach()
    view.destroy()
  }
  async function show(project){
    if (active && project===active.project) {status();return}
    if (!project && !personal.ready) await loadPersonal()
    const read=()=>snapshot(project?project.layout[key]??empty():personal.record)
    // Reject unsupported embedded progress without mutating the rest of a project.
    const origin=read()
    const start=origin.progress||emptyProgress()
    dispose()
    const language=lab.useProject(!!project)
    // A settings change can switch the personal course between memory and
    // disk without remounting a lesson and losing an unsubmitted answer.
    // The view counts its own writes. The service still checks disk revisions.
    let initial=true,viewRevision=origin.revision
    const ctx={projectId:'reader',language:displayLanguage(),worksheetLanguages:lab.languages,openWorksheet:lab.open,
      savedLabel:()=>project?t('In project','В проекте'):
        personal.enabled?t('On device','На устройстве'):t('In memory','В памяти'),
      savedDescription:()=>project?
        t('Progress is in this project. Export it before closing the window.','Прогресс добавлен в этот проект. Экспортируйте его перед закрытием окна.'):
        personal.enabled?t('The device remembers the lesson, attempts and practice values.','На устройстве сохранены номер урока, попытки и числа.') :
        personal.paused||!personal.available?t('Export these lessons before closing the tab.','Перед закрытием окна экспортируйте уроки.'):
        t('Progress stays in this window. Export lessons or choose Remember progress before closing.','Прогресс хранится в этом окне. Перед закрытием экспортируйте уроки или выберите «Запомнить прогресс».'),
      initial:{worksheet:{lesson:start.lesson,exercise:start.exercise,inputs:start.inputs,language}},
      api:async(request,options)=>{
      if (request!==path) throw Error(t('Unknown section.','Неизвестный раздел.'))
      if (options.method==='GET') {
        if (!project && personal.enabled && !initial) {
          personal.record=await profile('open')
          personal.enabled=!!personal.record.progress
        }
        initial=false
        const record=read()
        viewRevision=record.revision
        return record
      }
      if (options.method!=='PUT') throw Error(t('Unsupported action.','Неподдерживаемая операция.'))
      const next=snapshot(JSON.parse(options.body))
      if (next.revision!==(project?read().revision:viewRevision)) throw conflict()
      if (project) {
        next.revision++
        project.layout=withCourse(project.layout,next)
        return read()
      } else if (personal.enabled) {
        const changes=personal.changes
        personal.record=await profile('save',{revision:personal.record.revision,progress:next.progress},personal.record)
        if(changes===personal.changes)personal.dirty=false
      } else {
        next.revision++
        personal.record=next
      }
      return {...read(),revision:++viewRevision}
    }}
    const session=openSession(ctx)
    const detach=session.subscribe(kind=>{
      if (kind==='progress') {
        if (project) edited()
        else {
          personal.changes++
          personal.dirty=true
          personalChanged()
        }
      }
      if (active) status()
    })
    active={session,project,ctx,detach,view:mountPlayground(host,ctx)}
    status()
  }
  async function settle(session){
    await session.flush()
    if (['loading','saving','merging'].includes(session.state.status)) {
      await new Promise(resolve=>{
        const detach=session.subscribe(()=>{
          if (['loading','saving','merging'].includes(session.state.status)) return
          detach()
          resolve()
        })
      })
    }
    if (session.state.status!=='saved') throw Error(t('Wait for the lesson to save or export progress.','Дождитесь сохранения урока или экспортируйте прогресс.'))
  }
  remember.onclick=async()=>{
    if (!active || active.project || !personal.available) return
    const pause=canPause()
    if(pause){
      if(!confirm(t('Pause automatic saving in this tab? Keep the stored copy and export this course before closing.',
        'Приостановить запись в этом окне? Сохранённая копия останется на месте. Перед закрытием экспортируйте текущие уроки.')))return
    }else if (personal.enabled && !confirm(t('Delete personal progress on this device? This tab will keep it until you close it. Projects and saved JSON files will stay intact.','Удалить личный прогресс с этого устройства? В текущем окне он останется до закрытия. Проекты и сохранённые JSON не изменятся.'))) return
    lock(true)
    try {
      const {session}=active
      if(pause){
        // The failed request may have reached the device. Do not delete
        // or retry it. Preserve this tab's newer progress independently.
        personal.enabled=false
        personal.paused=true
        await session.retry()
        status()
        notify(t('Saving paused in this tab. Export lessons, then merge them after you reopen Reader.',
          'Запись в этом окне приостановлена. Экспортируйте уроки, затем объедините их после перезапуска Reader.'))
        return
      }
      await settle(session)
      const progress=normalizeProgress(session.state.progress,displayLanguage())
      if (!personal.enabled) {
        personal.record=await profile('save',{revision:0,progress})
        personal.enabled=true
      } else {
        await profile('forget',personal.record.revision,personal.record)
        personal.record={revision:0,progress}
        personal.enabled=false
      }
      personal.dirty=false
      active.view.setLanguage(displayLanguage())
      status()
      if(personal.enabled)notify()
      else notify(t('Personal progress removed from this device.','Личный прогресс удалён с устройства.'))
    } catch (error) {
      notify(error.status===409?t('Another window changed the profile. Export this course as JSON and reopen Reader.','Профиль изменён в другом окне. Сохраните текущие уроки в JSON и откройте Reader заново.'):error.message,true)
    } finally {lock(false)}
  }
  // A quick export must include edits waiting in the short autosave queue.
  function forExport(project) {
    if (!active || active.project!==project) return project
    const {state}=active.session
    if (!state.progress) throw Error(t('Wait for lessons to load.','Подождите, пока откроются уроки.'))
    const saved=project.layout[key]
    const progress=normalizeProgress(state.progress,displayLanguage())
    const revision=Math.max(1,state.revision+(JSON.stringify(saved?.progress)===JSON.stringify(progress)?0:1))
    return {...project,layout:withCourse(project.layout,{revision,progress})}
  }

  // A lessons-only import is independent of opening a project. The open
  // file list, notes, drafts and all other settings stay attached.
  function previewMerge(text) {
    const {project,session}=active
    const original=session.state.progress
    const locale=displayLanguage()
    const incoming=readLessonDocument(text,locale)
    const keep=mergeProgress(incoming,original)
    const resume=mergeProgress(original,incoming)
    const description=progress=>{
      const name=lessonCatalog(locale).find(row=>row.id===progress.lesson).name
      const inputs=progress.inputs.length?' · '+progress.inputs.join(', '):''
      return name+' · '+t('Exercise ','Задание ')+(progress.exercise+1)+inputs
    }
    const target=project?t('Project “','Проект «')+project.name+t('”','»'):
      personal.enabled?t('Personal course on this device','Личный курс на этом устройстве'):
      t('Personal course in this tab','Личный курс в памяти окна')
    const sameCounters=JSON.stringify(keep)===JSON.stringify(original)
    const samePosition=JSON.stringify(keep)===JSON.stringify(resume)
    const total=row=>row.attempts.reduce((sum,value)=>sum+value,0)
    return {
      target,sameCounters,samePosition,attempts:total(original),total:total(keep),
      completed:original.completed.length,after:keep.completed.length,
      current:description(original),incoming:description(incoming),
      async apply(useIncoming) {
        if(active?.session!==session || session.state.progress!==original || session.state.status!=='saved')
          throw Error(t('The course changed. Review the file again.','Курс изменился. Сравните уроки заново.'))
        if(sameCounters&&(!useIncoming||samePosition))return
        const progress=useIncoming?resume:keep
        if(project)withCourse(project.layout,{revision:session.state.revision+1,progress})
        session.update(progress)
        await session.flush()
        if(session.state.status!=='saved')throw Error(t('Changes are in this tab. Check the save status or export lessons before closing.',
          'Изменения в памяти окна. Проверьте запись или экспортируйте уроки перед закрытием.'))
      },
    }
  }
  return {
    show,dispose,forExport,previewMerge,
    end(){dispose();lab.clearAll();personal.record=empty();personal.dirty=false},
    translate(){
      lab.translate()
      if(!active)return
      active.ctx.language=displayLanguage()
      active.view.setLanguage(displayLanguage())
      status()
    },
    lessonsOnly(){
      const state=active?.session.state
      if(!state?.progress)throw Error(t('Wait for lessons to load.','Подождите, пока откроются уроки.'))
      return lessonDocument(state.progress,displayLanguage())
    },
    exported(){if (active && !active.project) personal.dirty=false},
    personalActive(){return active?.project===null},
    personalDirty(){return personal.dirty},
    unsaved(){return personal.dirty||lab.unsaved()},
    hasDrafts:lab.unsaved,
    projectDrafts:lab.modifiedProject,
    forgetProjectDrafts:lab.clearProject,
    flush(){if (active) void active.session.flush()},
    async beforeReplace(){
      // A project being opened must not strand a failed or pending personal
      // save. Stay on the active lesson until its local writer has settled.
      if (active) await settle(active.session)
    },
  }
}
