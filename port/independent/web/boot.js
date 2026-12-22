// Profiles created before the bilingual UI used Russian body text even
// when only the section names were in English. Preserve those preferences.
const root=document.getElementById('root')
try {
  const record=JSON.parse(localStorage.getItem('rmx-display-v1')||'null')
  if(record && record.locale!=='en') {
    document.documentElement.lang='ru'
    root.textContent='Открываю локальную библиотеку…'
  }
}catch{}
root.removeAttribute('role')
import('./app.js').catch(error=>{
  root.setAttribute('role','alert')
  root.textContent=document.documentElement.lang==='ru'?
    'Не удалось открыть Studio. Закройте приложение и проверьте установку.':
    'Studio could not start. Quit the app and check the installation.'
  console.error('Studio startup failed',error?.name)
})
