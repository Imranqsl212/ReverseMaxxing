// SPDX-License-Identifier: MIT
export const pendingAnalysis = status => ['queued','importing','analyzing'].includes(status)

// Bound a single local status/command exchange. The analysis itself continues
// under the service's own deadline, even after a browser tab has closed.
export async function statusRequest(api,path,{signal,...options}={},deadline=15000) {
  const controller=new AbortController()
  const abort=()=>controller.abort()
  if(signal?.aborted)throw signal.reason
  signal?.addEventListener('abort',abort,{once:true})
  const timer=setTimeout(abort,deadline)
  try{
    const value=await api(path,{...options,signal:controller.signal})
    // The shared API may have caught an abort while decoding a JSON response.
    if(controller.signal.aborted)throw controller.signal.reason
    if(value==null)throw Error('Missing service response')
    return value
  }finally{
    clearTimeout(timer)
    signal?.removeEventListener('abort',abort)
  }
}

export async function analysisSnapshot(api,path,signal,cachedJob) {
  const read=()=>statusRequest(api,path,{signal})
  const data=await read()
  if(!pendingAnalysis(data.status))return {data}
  if(cachedJob?.binary_id===data.id)return {data,job:cachedJob}
  // The first event can arrive before selection, or while reconnecting.
  // Ask only for the job associated with this document.
  const [job]=await statusRequest(api,'/jobs?active_for='+encodeURIComponent(data.id)+'&limit=1',{signal})
  if(job?.binary_id===data.id)return {data,job}
  // A task can finish between the two reads. Don't offer a duplicate retry
  // when the result is already available. Never rewrite the stored status.
  const latest=await read()
  return {data:latest,untracked:pendingAnalysis(latest.status)}
}

export async function analysisAction(api,{data:item,job,untracked}) {
  const stop=pendingAnalysis(item.status)&&!untracked
  // Bind Stop to exactly the task on screen. A later retry may have replaced it.
  if(stop&&(!job?.id||job.binary_id!==item.id))throw Error('No matching task')
  const path=stop?'/jobs/'+encodeURIComponent(job.id)+'/cancel':'/binaries/'+encodeURIComponent(item.id)+'/analyze'
  return statusRequest(api,path,{method:'POST',body:'{}'})
}

export function connectionMessage(error,t) {
  if(error.status===409)return t('This task changed. Check the current file status.','Состояние задачи изменилось. Проверьте состояние файла.')
  if([401,403].includes(error.status))return t('This session expired. Open Studio again.','Сеанс завершён. Запустите Studio заново.')
  return t('Cannot get a response from the local service. Retry, or reopen Studio if the problem persists.',
    'Локальная служба не отвечает. Повторите попытку. Если это не поможет, перезапустите Studio.')
}

// Only display recognized service messages. An arbitrary exception could
// include a local path, request contents or private session data.
export function analysisMessage(item,t) {
  if(item.status==='interrupted')return t('Analysis stopped. Retry to read the saved file again.',
    'Анализ остановлен. Нажмите «Повторить», чтобы снова прочитать сохранённый файл.')
  const reason=item.error
  if(reason==='The selected file has an unsupported or incomplete header.')
    return t(reason+' Check that the file is complete and supported.',
      'Заголовок файла не поддерживается или неполон. Проверьте формат и целостность файла.')
  if(reason==='This file no longer matches its saved copy.')
    return t(reason+' Import the original file again.','Файл отличается от сохранённой копии. Импортируйте исходный файл заново.')
  if(reason==='Static analysis timed out. Reopen the file to retry.')
    return t(reason,'Время анализа истекло. Повторите попытку или откройте файл заново.')
  if(reason==='Static analysis stopped. Reopen the file to retry.')
    return t(reason,'Служба анализа остановилась. Повторите попытку или откройте файл заново.')
  if(reason?.startsWith('No ASCII path for the Java classpath.'))
    return t('Java requires an ASCII installation path. Set --install-root to a writable folder without semicolons or non-ASCII characters.',
      'Для Java нужен путь из символов ASCII. Укажите через --install-root доступную для записи папку без точек с запятой и символов вне ASCII.')
  if(['PyGhidra 3.1 is unavailable.','Ghidra installation is unavailable.'].includes(reason))
    return t(reason+' Verify the installed components.','Ghidra или PyGhidra недоступна. Проверьте установленные компоненты.')
  const code=/^Could not read the selected program \(([A-Za-z_]{1,48})\)\.$/.exec(reason)?.[1]
  if(code)return t(reason+' Retry or verify the installed components.',
    'Не удалось прочитать программу ('+code+'). Повторите попытку или проверьте установленные компоненты.')
  return t('Analysis could not finish. Retry or check the installed components.',
    'Анализ не завершён. Повторите попытку или проверьте установленные компоненты.')
}
