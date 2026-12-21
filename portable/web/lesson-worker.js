// SPDX-License-Identifier: MIT
import {t,useLanguage} from './language.js'
// One manually requested lesson per dedicated worker. The parser receives
// strings only. There is no project, file, profile or server API here.
import {runLesson} from './lessons.js'

self.onmessage=({data:{language,source,input,locale='en'}})=>{
  try {
    useLanguage(locale)
    const stdout=runLesson(language,source,input,null,locale)
    self.postMessage({stdout,stderr:'',exit_code:0})
  } catch(error) {
    const stderr=String(error?.message||t('Could not read this example.','Не удалось разобрать пример.')).slice(0,1000)
    self.postMessage({stdout:'',stderr,exit_code:1})
  }
}
