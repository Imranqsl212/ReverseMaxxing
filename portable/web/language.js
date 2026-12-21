// SPDX-License-Identifier: MIT
// Only an explicit selection is stored. The project format is language-neutral.
let current='en'
export const language=()=>current
export const t=(english,russian)=>current==='ru'?russian:english
export function useLanguage(value) {
  if(!['ru','en'].includes(value))throw Error('Unsupported Reader language')
  current=value
}

export async function languagePreference(value) {
  if(value!==undefined&&!['ru','en'].includes(value))throw Error('Unsupported Reader language')
  const response=await fetch('profile/language',{
    method:'POST',cache:'no-store',credentials:'omit',redirect:'error',
    headers:{'X-RMX-Reader':'1'},body:value,signal:AbortSignal.timeout?.(3500),
  })
  if(!response.ok)throw Error(t('Could not save the display language.','Не удалось сохранить язык интерфейса.'))
  const choice=await response.text()
  if(!['ru','en'].includes(choice))throw Error('Unsupported Reader language')
  return choice
}

// Bind only the original, static UI. Never translate a user's note,
// file name or lesson output, even if its text happens to match a label.
const labels=new Map([
  ['Stop reading','Остановить чтение'],
  ['Preview notes report','Отчёт по заметкам'],
  ['Notes report','Отчёт по заметкам'],
  ['Only the preview is exported. Original files, file names, project settings and other files’ notes stay private.',
    'В отчёт попадает только текст ниже. В нём нет исходных файлов, их названий, настроек проекта и заметок из других файлов.'],
  ['Include from the current file','Заметки из текущего файла'],
  ['Selected note','Выбранная заметка'],
  ['All notes','Все заметки'],
  ['Address names','Имена по адресам'],
  ['Note text','Текст заметок'],
  ['Plain text preview','Предпросмотр текста'],
  ['Select text','Выделить текст'],
  ['Download .txt','Скачать .txt'],
  ['Close','Закрыть'],
  ['Compare notes from a project or manifest with this file','Сравнить заметки проекта или манифеста с текущим файлом'],
  ['Review notes…','Сверить заметки…'],
  ['Review shared notes','Сверка заметок'],
  ['Choose changes for this file only. Each checked replacement updates the name, text and bookmark together. You can undo this batch in History.',
    'Выберите изменения для текущего файла. При замене одновременно меняются имя, текст и закладка. Весь набор можно отменить в истории.'],
  ['Types of changes','Типы изменений'],
  ['All changes','Все изменения'],
  ['New notes','Новые заметки'],
  ['Replacements','Замены'],
  ['Select new on this page','Выбрать новые на странице'],
  ['Clear selection','Снять выделение'],
  ['Apply selection','Применить выбранные'],
  ['Previous','Назад'],
  ['Next','Далее'],
  ['Reader settings','Настройки Reader'],
  ['Interface language','Язык интерфейса'],
  ['This device remembers the language you select. Project files and notes stay in memory until you export them.','На устройстве запоминается выбранный язык. До экспорта файлы проекта и заметки остаются в памяти.'],
  ['You can opt in to saving personal course progress from Playground. That record never includes your programs, notes or practice code.','В Playground можно включить сохранение личного прогресса. Файлы, заметки и код примеров в эту запись не входят.'],
  ['Done','Готово'],
  ['End session','Завершить сеанс'],
  ['Project edits','Изменения проекта'],
  ['Find in project · Ctrl+Shift+F','Поиск в проекте · Ctrl+Shift+F'],
  ['Find in project','Поиск в проекте'],
  ['Ctrl+Shift+F · Search all files and notes','Ctrl+Shift+F · Поиск по всем файлам и заметкам'],
  ['Name, note or 0x address','Имя, заметка или адрес 0x'],
  ['All entries','Все записи'],
  ['Bookmarks','Закладки'],
  ['Search in','Область поиска'],
  ['Save project as…','Сохранить проект как…'],
  ['Save a complete project, including all original files','Сохранить весь проект с оригиналами файлов'],
  ['Linked copy','Связанная копия'],
  ['Unlink','Отвязать'],
  ['Download JSON','Скачать JSON'],
  ['Ctrl+Shift+S · Save a project copy. Ctrl+S asks before updating this copy.','Ctrl+Shift+S · Сохранить копию проекта. Перед обновлением этой копии Ctrl+S запрашивает подтверждение.'],
  ['Undo project edit','Отменить изменение проекта'],
  ['Redo project edit','Повторить изменение проекта'],
  ['History','История'],
  ['Project history','История проекта'],
  ['Remove note','Удалить заметку'],
  ['Use Ctrl+Z and Ctrl+Shift+Z outside text fields for project undo and redo. Text fields keep the browser shortcuts.','Вне полей ввода Ctrl+Z отменяет изменение проекта, Ctrl+Shift+Z возвращает его. В текстовых полях действуют команды браузера.'],
  ['Restore project names, notes and files added after the first file. Lesson progress and files on disk stay unchanged. Up to 80 edits stay in this tab until you close the project.','Восстановите имя проекта, заметки и файлы, добавленные после первого. Прогресс уроков и файлы на диске не изменятся. Во вкладке хранится до 80 изменений до закрытия проекта.'],
  ["ReverseMaxxing Reader. Browse a program map, explore a file and keep notes on this computer.", "ReverseMaxxing Reader. Карта программы, структура файлов и заметки в автономном рабочем пространстве."],
  ["ReverseMaxxing — my files", "ReverseMaxxing — мои файлы"],
  ["Workspace", "Рабочее пространство"],
  ["Files and notes · Alt+1", "Файлы и заметки · Alt+1"],
  ["Files", "Файлы"],
  ["Six programming lessons · Alt+2", "Шесть уроков программирования · Alt+2"],
  ["Program map · Alt+3", "Карта программы · Alt+3"],
  ["Map", "Карта"],
  ["Export project", "Экспорт проекта"],
  ["Open…", "Открыть…"],
  ["I saved the file", "Файл сохранён"],
  ["Dismiss message", "Закрыть сообщение"],
  ["Dismiss", "Закрыть"],
  ["Local to this computer", "Локально на этом компьютере"],
  ["What’s inside", "Что внутри"],
  ["a program", "программы"],
  ['Change a pixel, predict the result and see how a C function gets there. Or open a file and keep notes by address.', 'Измените цвет пикселя, предскажите результат и проследите за расчётом в функции на C. Или откройте файл и сделайте заметки по адресам.'],
  ['Predict a result','Предсказать результат'],
  ["Choose file", "Выбрать файл"],
  ["Start a lesson", "Начать урок"],
  ["Explore the map", "Открыть пример"],
  ["1.5 manifest", "Манифест 1.5"],
  ["Close project", "Закрыть проект"],
  ["Choose file or project", "Выбрать файл или проект"],
  ["Drop a file here", "Перетащите файл сюда"],
  ["PE · ELF · Mach-O · Project, manifest or map JSON", "PE · ELF · Mach-O · Проект, манифест или карта JSON"],
  ["Project", "Проект"],
  ["Project files", "Файлы проекта"],
  ["+ Add file", "+ Добавить файл"],
  ["Save file names, sizes, SHA-256 and notes without the files or lessons", "Сохранить имена, размеры, SHA-256 и заметки без файлов и уроков"],
  ["Save manifest", "Сохранить манифест"],
  ["Includes original metadata, layout and updated notes", "Включает исходные метаданные, раскладку и обновлённые заметки"],
  ["Section sizes in memory", "Размеры секций в памяти"],
  ["File details", "Данные файла"],
  ["Sections", "Секции"],
  ["Symbols", "Символы"],
  ["Notes", "Заметки"],
  ["Search this list", "Поиск по списку"],
  ["Name or address", "Имя или адрес"],
  ["Find · Ctrl+F", "Найти · Ctrl+F"],
  ["Bookmarks only", "Только закладки"],
  ["Create a note at an address · Alt+N", "Создать заметку по адресу · Alt+N"],
  ["+ Note", "+ Заметка"],
  ["File records", "Записи файла"],
  ["Select an address", "Выберите адрес"],
  ["Rename this address · F2", "Изменить имя по адресу · F2"],
  ["Add a name", "Дать имя"],
  ["Note", "Заметка"],
  ["What matters here?", "Что здесь важно?"],
  ["Bookmark", "Закладка"],
  ["Export the project to keep your changes. The JSON includes original files and notes.", "Чтобы сохранить изменения, экспортируйте проект. JSON содержит исходные файлы и заметки."],
  ["Keyboard", "Клавиатура"],
  ["Alt+1 · Files", "Alt+1 · Файлы"],
  ["Alt+3 · Map", "Alt+3 · Карта"],
  ["Ctrl+O · Open", "Ctrl+O · Открыть"],
  ["Ctrl+S · Export", "Ctrl+S · Экспорт"],
  ["Ctrl+F · Search this list", "Ctrl+F · Поиск в списке"],
  ["Arrow keys select a row. Enter opens the note. Escape returns to the list. F2 changes a name. Alt+N adds a note at an address.", "Стрелки выбирают запись. Enter открывает заметку. Escape возвращает к списку. F2 меняет имя. Alt+N добавляет заметку по адресу."],
  ["New note", "Новая заметка"],
  ["Address", "Адрес"],
  ["Name in this project", "Имя в проекте"],
  ["Start with a Latin letter or _. Digits are allowed after that. The name appears on the map and in lists. The original file stays intact.", "Начните с латинской буквы или _. Дальше можно использовать и цифры. Имя появится на карте и в списках. Исходный файл останется прежним."],
  ["Cancel", "Отмена"],
  ["Add", "Добавить"],
  ["Programming lessons", "Уроки программирования"],
  ["Personal course", "Личный курс"],
  ["Save progress without the project name, files, notes or settings", "Экспорт прогресса без имени проекта, файлов, заметок и настроек"],
  ["Export lessons only", "Только уроки в JSON"],
  ["Merge lessons…", "Объединить уроки…"],
  ["Merge lessons", "Объединить уроки"],
  ["Choose a lessons-only JSON to review before merging", "Выбрать JSON только с уроками для сравнения"],
  ["Keep every completed exercise and the higher attempt count for each. Files and notes stay unchanged.",
    "Сохранятся все зачёты и большее число попыток по каждому заданию. Файлы и заметки не изменятся."],
  ["Current exercise", "Текущее задание"],
  ["From the file", "Из файла"],
  ["Use the exercise and numbers from the file", "Использовать задание и числа из файла"],
  ["Merge", "Объединить"],
  ["Open an edited example", "Открыть изменённый учебный пример"],
  ["Remember progress", "Запомнить прогресс"],
  ["Playground · Practice editor", "Playground · Учебный редактор"],
  ["Example language", "Язык учебного примера"],
  ["Back to lesson", "К уроку"],
  ["Example code", "Код учебного примера"],
  ["Edited", "Изменён"],
  ["Restore the original code and lesson values", "Вернуть исходный текст и числа урока"],
  ["Reset", "Сбросить"],
  ["In this window only", "Только в памяти окна"],
  ["Run and check", "Выполнение и проверка"],
  ["Input", "Входные данные"],
  ["Use the values from the lesson", "Подставить числа из урока"],
  ["From lesson", "Из урока"],
  ["Run", "Запустить"],
  ["Stop", "Стоп"],
  ["Output", "Вывод"],
  ["This checks only the output for these inputs. It does not count as a lesson answer.", "Сверяем только вывод для этих чисел. Пример не засчитывается как ответ в уроке."],
  ["A teaching subset of Java and Rust runs in this browser without the JVM or rustc.", "Учебное подмножество Java и Rust работает в браузере без JVM и rustc."],
  ["The project and profile exclude code and inputs.", "Код и ввод не входят в проект и профиль."],
  ["Program map", "Карта программы"],
  ["On this device", "На этом устройстве"],
  ["Files are never run", "Файлы не запускаются"],
  ["ReverseMaxxing Reader 2.0.0 RC 1 · build 19", "ReverseMaxxing Reader 2.0.0 RC 1 · сборка 19"],
])
export function bindMarkup(doc) {
  const bindings=[]
  const walker=doc.createTreeWalker(doc.documentElement,NodeFilter.SHOW_TEXT)
  while(walker.nextNode()){
    const node=walker.currentNode,source=node.data,key=source.trim()
    if(labels.has(key))bindings.push(()=>{
      if(node.isConnected)node.data=source.replace(key,t(key,labels.get(key)))
    })
  }
  for(const attr of ['title','aria-label','placeholder','content']){
    for(const node of doc.querySelectorAll('['+attr+']')){
      const value=node.getAttribute(attr)
      if(labels.has(value))bindings.push(()=>node.setAttribute(attr,t(value,labels.get(value))))
    }
  }
  return ()=>{
    doc.documentElement.lang=current
    for(const apply of bindings)apply()
  }
}
