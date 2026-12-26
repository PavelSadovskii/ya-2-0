export const WEEKDAYS = [
  { id: 1, short: 'Пн', full: 'Понедельник', acc: 'понедельник' },
  { id: 2, short: 'Вт', full: 'Вторник', acc: 'вторник' },
  { id: 3, short: 'Ср', full: 'Среда', acc: 'среду' },
  { id: 4, short: 'Чт', full: 'Четверг', acc: 'четверг' },
  { id: 5, short: 'Пт', full: 'Пятница', acc: 'пятницу' },
  { id: 6, short: 'Сб', full: 'Суббота', acc: 'субботу' },
  { id: 7, short: 'Вс', full: 'Воскресенье', acc: 'воскресенье' }
];

export function getIsoWeekday(date = new Date()) {
  const d = date.getDay();
  return d === 0 ? 7 : d;
}

export function distributeWeekdays(timesPerWeek) {
  const map = {
    1: [7],
    2: [2, 5],
    3: [1, 3, 5],
    4: [1, 2, 4, 5],
    5: [1, 2, 3, 4, 5],
    6: [1, 2, 3, 4, 5, 6],
    7: [1, 2, 3, 4, 5, 6, 7]
  };
  return [...(map[timesPerWeek] || [1, 3, 5])];
}

export function formatScheduleLabel(days) {
  const sorted = [...new Set((days || []).map(Number))].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b);
  if (sorted.length === 7) return 'Каждый день';
  if (sorted.length === 0) return 'Без расписания';
  const names = sorted.map((id) => WEEKDAYS.find((w) => w.id === id)?.short).join(', ');
  return `${sorted.length}×/нед · ${names}`;
}

export function todayKey() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createInitialState() {
  const today = todayKey();
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    settings: {
      theme: 'ocean',
      wallpaperBlur: 14,
      wallpaperDim: 0.42,
      hasCustomWallpaper: false,
      geminiApiKey: '',
      githubToken: '',
      gistId: '',
      lastSyncAt: ''
    },
    spheres: [
      { id: 'sp_health', name: 'Здоровье', color: '#34d399' },
      { id: 'sp_uni', name: 'Учёба в универе', color: '#60a5fa' },
      { id: 'sp_lang', name: 'Языки (EN / DE)', color: '#a78bfa' },
      { id: 'sp_detectit', name: 'Detectit', color: '#f97316' },
      { id: 'sp_blog', name: 'Блог и видео', color: '#38bdf8' },
      { id: 'sp_sleep', name: 'Сон и энергия', color: '#818cf8' },
      { id: 'sp_career', name: 'Карьера и портфолио', color: '#2dd4bf' },
      { id: 'sp_finance', name: 'Финансы', color: '#fbbf24' },
      { id: 'sp_reading', name: 'Чтение и кругозор', color: '#c084fc' },
      { id: 'sp_mind', name: 'Ментальный фокус', color: '#4ade80' },
      { id: 'sp_social', name: 'Отношения и окружение', color: '#fb7185' },
      { id: 'sp_order', name: 'Порядок и быт', color: '#94a3b8' }
    ],
    // Cascading Goals: Year target -> progressive milestones -> active daily/weekly step
    goals: [
      {
        id: 'g_pushups',
        sphereId: 'sp_health',
        yearTitle: 'Отжиматься 50 раз за один подход',
        horizon: 'day', // current active cadence: day | week | month
        scheduleDays: [1, 3, 5], // 3 раза в неделю: Пн, Ср, Пт
        currentStageIndex: 0,
        stages: [
          { id: 'st_p1', label: 'Неделя 1 · База (5 подходов)', detail: '10 · 9 · 8 · 8 · 6 раз', cadence: 'day', sets: 5, reps: 10, setTargets: [10, 9, 8, 8, 6], unit: 'раз' },
          { id: 'st_p2', label: 'Неделя 2 · Рост +1', detail: '11 · 10 · 9 · 9 · 8 раз', cadence: 'day', sets: 5, reps: 11, setTargets: [11, 10, 9, 9, 8], unit: 'раз' },
          { id: 'st_p3', label: 'Месяц 2 · Укрепление', detail: '14 · 12 · 11 · 10 · 9 раз', cadence: 'day', sets: 5, reps: 14, setTargets: [14, 12, 11, 10, 9], unit: 'раз' },
          { id: 'st_p4', label: 'Месяц 4 · Объём', detail: '20 · 17 · 15 · 13 · 11 раз', cadence: 'day', sets: 5, reps: 20, setTargets: [20, 17, 15, 13, 11], unit: 'раз' },
          { id: 'st_p5', label: 'Месяц 8 · Сила', detail: '30 · 24 · 20 · 16 · 14 раз', cadence: 'day', sets: 5, reps: 30, setTargets: [30, 24, 20, 16, 14], unit: 'раз' },
          { id: 'st_p6', label: 'Цель года', detail: '1 подход × 50 раз', cadence: 'day', sets: 1, reps: 50, setTargets: [50], unit: 'раз' }
        ],
        // Per-day completion of sets: { 'YYYY-MM-DD': [true, true, false, false, false] }
        dailyProgress: {
          [today]: [true, true, false, false, false]
        },
        actualLogs: {},
        levelHistory: [
          { date: today, note: 'Старт: 10 · 9 · 8 · 8 · 6 раз' }
        ]
      },
      {
        id: 'g_blog',
        sphereId: 'sp_blog',
        yearTitle: 'Выкладывать 1 видео в блог каждый день',
        horizon: 'week',
        scheduleDays: [6, 7], // Сб — съёмка, Вс — монтаж
        currentStageIndex: 0,
        stages: [
          { id: 'st_b1', label: 'Месяц 1 · Старт ритма', detail: 'Снять 1 видео и смонтировать 1 видео в неделю', cadence: 'week', sets: 2, reps: 1, unit: 'этап', setLabels: ['Снять видео', 'Смонтировать'] },
          { id: 'st_b2', label: 'Месяц 3 · Ускорение', detail: '2 видео в неделю', cadence: 'week', sets: 2, reps: 1, unit: 'видео', setLabels: ['Видео #1', 'Видео #2'] },
          { id: 'st_b3', label: 'Месяц 6 · Поток', detail: '4 видео в неделю', cadence: 'week', sets: 4, reps: 1, unit: 'видео', setLabels: ['Пн', 'Ср', 'Пт', 'Вс'] },
          { id: 'st_b4', label: 'Цель года', detail: '1 видео каждый день', cadence: 'day', sets: 1, reps: 1, unit: 'видео', setLabels: ['Опубликовано'] }
        ],
        dailyProgress: {
          [today]: [true, false]
        },
        levelHistory: [
          { date: today, note: 'Старт: 1 съёмка + 1 монтаж в неделю' }
        ]
      },
      {
        id: 'g_squats',
        sphereId: 'sp_health',
        yearTitle: 'Приседать 100 раз за тренировку уверенно',
        horizon: 'day',
        scheduleDays: [2, 4, 6], // 3 раза в неделю: Вт, Чт, Сб
        currentStageIndex: 0,
        stages: [
          { id: 'st_s1', label: 'Сейчас · База', detail: '3 подхода × 15 раз', cadence: 'day', sets: 3, reps: 15, unit: 'раз' },
          { id: 'st_s2', label: 'Месяц 2', detail: '4 подхода × 20 раз', cadence: 'day', sets: 4, reps: 20, unit: 'раз' },
          { id: 'st_s3', label: 'Цель года', detail: '4 подхода × 25 раз (100)', cadence: 'day', sets: 4, reps: 25, unit: 'раз' }
        ],
        dailyProgress: {
          [today]: [true, false, false]
        },
        levelHistory: []
      },
      {
        id: 'g_walk',
        sphereId: 'sp_health',
        yearTitle: 'Ходьба по дорожке 60 минут без усталости',
        horizon: 'day',
        scheduleDays: [1, 2, 3, 4, 5], // 5 дней в неделю: Пн–Пт
        currentStageIndex: 0,
        stages: [
          { id: 'st_w1', label: 'Сейчас', detail: '30 мин на дорожке', cadence: 'day', sets: 1, reps: 30, unit: 'мин', setLabels: ['30 мин'] },
          { id: 'st_w2', label: 'Месяц 2', detail: '45 мин на дорожке', cadence: 'day', sets: 1, reps: 45, unit: 'мин', setLabels: ['45 мин'] },
          { id: 'st_w3', label: 'Цель года', detail: '60 мин с наклоном', cadence: 'day', sets: 1, reps: 60, unit: 'мин', setLabels: ['60 мин'] }
        ],
        dailyProgress: {
          [today]: [false]
        },
        levelHistory: []
      },
      {
        id: 'g_english',
        sphereId: 'sp_lang',
        yearTitle: 'Английский язык: свободный разговорный и чтение',
        horizon: 'day',
        scheduleDays: [1, 2, 3, 4, 5], // 5 дней в неделю
        currentStageIndex: 0,
        stages: [
          { id: 'st_en1', label: 'Месяц 1 · Ритм', detail: 'Английский: 20 мин (слова + слушание)', cadence: 'day', sets: 2, reps: 10, unit: 'мин', setLabels: ['Слова 10м', 'Аудио 10м'] },
          { id: 'st_en2', label: 'Месяц 3 · Практика', detail: 'Английский: 30 мин (подкаст + пересказ)', cadence: 'day', sets: 2, reps: 15, unit: 'мин', setLabels: ['Подкаст 15м', 'Речь 15м'] },
          { id: 'st_en3', label: 'Цель года', detail: 'Свободно говорить и смотреть контент без субтитров', cadence: 'day', sets: 1, reps: 40, unit: 'мин', setLabels: ['40 мин'] }
        ],
        dailyProgress: { [today]: [false, false] },
        levelHistory: []
      },
      {
        id: 'g_german',
        sphereId: 'sp_lang',
        yearTitle: 'Немецкий язык: уверенный уровень для учёбы и жизни',
        horizon: 'day',
        scheduleDays: [1, 2, 3, 4, 5], // 5 дней в неделю
        currentStageIndex: 0,
        stages: [
          { id: 'st_de1', label: 'Месяц 1 · База', detail: 'Немецкий: 20 мин (грамматика + карточки)', cadence: 'day', sets: 2, reps: 10, unit: 'мин', setLabels: ['Грамматика', 'Карточки'] },
          { id: 'st_de2', label: 'Месяц 3 · Чтение', detail: 'Немецкий: 30 мин (статья + упражнения)', cadence: 'day', sets: 2, reps: 15, unit: 'мин', setLabels: ['Чтение 15м', 'Практика 15м'] },
          { id: 'st_de3', label: 'Цель года', detail: 'Уверенная устная и письменная речь на немецком', cadence: 'day', sets: 1, reps: 40, unit: 'мин', setLabels: ['40 мин'] }
        ],
        dailyProgress: { [today]: [false, false] },
        levelHistory: []
      },
      {
        id: 'g_detectit',
        sphereId: 'sp_detectit',
        yearTitle: 'Успешно подготовиться к Detectit',
        horizon: 'day',
        scheduleDays: [1, 2, 4, 5], // 4 раза в неделю
        currentStageIndex: 0,
        stages: [
          { id: 'st_dt1', label: 'Этап 1 · Теория и разбор', detail: 'Detectit: 1 фокус-блок (30 мин разбор заданий)', cadence: 'day', sets: 1, reps: 30, unit: 'мин', setLabels: ['30 мин разбор'] },
          { id: 'st_dt2', label: 'Этап 2 · Практика', detail: 'Detectit: 2 фокус-блока (пробные задания на время)', cadence: 'day', sets: 2, reps: 25, unit: 'мин', setLabels: ['Блок 1', 'Блок 2'] },
          { id: 'st_dt3', label: 'Финал', detail: 'Полный пробный тест Detectit с разбором ошибок', cadence: 'week', sets: 2, reps: 1, unit: 'тест', setLabels: ['Пробник', 'Разбор ошибок'] }
        ],
        dailyProgress: { [today]: [false] },
        levelHistory: []
      },
      {
        id: 'g_uni',
        sphereId: 'sp_uni',
        yearTitle: 'Учёба в универе: закрывать предметы вовремя без авралов',
        horizon: 'day',
        scheduleDays: [1, 3, 5], // 3 раза в неделю
        currentStageIndex: 0,
        stages: [
          { id: 'st_u1', label: 'Текущий семестр', detail: 'Универ: 2 фокус-блока (лекции + домашка)', cadence: 'day', sets: 2, reps: 25, unit: 'мин', setLabels: ['Конспекты', 'Задания'] },
          { id: 'st_u2', label: 'Перед сессией', detail: 'Универ: повторение билетов и слабых тем', cadence: 'day', sets: 3, reps: 25, unit: 'мин', setLabels: ['Тема 1', 'Тема 2', 'Тест'] }
        ],
        dailyProgress: { [today]: [false, false] },
        levelHistory: []
      },
      {
        id: 'g_sleep',
        sphereId: 'sp_sleep',
        yearTitle: 'Стабильный режим сна и высокий уровень энергии',
        horizon: 'day',
        scheduleDays: [1, 2, 3, 4, 5],
        currentStageIndex: 0,
        stages: [
          { id: 'st_sl1', label: 'Месяц 1 · Вечерний стоп', detail: 'Отбой до 00:00 + без телефона за 30 мин', cadence: 'day', sets: 2, reps: 1, unit: 'шаг', setLabels: ['Без экрана 30м', 'Сон до 00:00'] },
          { id: 'st_sl2', label: 'Цель года', detail: 'Подъём и отбой в одно время 7.5–8 ч сна', cadence: 'day', sets: 2, reps: 1, unit: 'шаг', setLabels: ['Отбой вовремя', 'Подъём вовремя'] }
        ],
        dailyProgress: { [today]: [false, false] },
        levelHistory: []
      },
      {
        id: 'g_career',
        sphereId: 'sp_career',
        yearTitle: 'Сильное портфолио, 3 кейса и стажировка / работа',
        horizon: 'week',
        scheduleDays: [2, 4],
        currentStageIndex: 0,
        stages: [
          { id: 'st_ca1', label: 'Этап 1 · База', detail: '45 мин над проектом / CV (2×/нед)', cadence: 'day', sets: 1, reps: 45, unit: 'мин', setLabels: ['45 мин проект'] },
          { id: 'st_ca2', label: 'Этап 2 · Отклики', detail: 'Проект + 3 целевых отклика в неделю', cadence: 'week', sets: 2, reps: 1, unit: 'шаг', setLabels: ['Кейс', 'Отклики'] }
        ],
        dailyProgress: { [today]: [false] },
        levelHistory: []
      },
      {
        id: 'g_finance',
        sphereId: 'sp_finance',
        yearTitle: 'Финансовая подушка на 6 месяцев и полный контроль бюджета',
        horizon: 'week',
        scheduleDays: [7],
        currentStageIndex: 0,
        stages: [
          { id: 'st_fi1', label: 'Ритм недели', detail: '10 мин учёт трат + отложить % в подушку', cadence: 'week', sets: 2, reps: 1, unit: 'шаг', setLabels: ['Учёт трат', 'Отложить %'] }
        ],
        dailyProgress: { [today]: [false, false] },
        levelHistory: []
      },
      {
        id: 'g_reading',
        sphereId: 'sp_reading',
        yearTitle: 'Прочитать 15 сильных книг за год',
        horizon: 'day',
        scheduleDays: [1, 2, 3, 4, 5],
        currentStageIndex: 0,
        stages: [
          { id: 'st_rd1', label: 'Месяц 1', detail: 'Читать 15 страниц в день', cadence: 'day', sets: 1, reps: 15, setTargets: [15], unit: 'стр' },
          { id: 'st_rd2', label: 'Месяц 4', detail: 'Читать 25 страниц + 3 тезиса по книге', cadence: 'day', sets: 1, reps: 25, setTargets: [25], unit: 'стр' }
        ],
        dailyProgress: { [today]: [false] },
        levelHistory: []
      },
      {
        id: 'g_mind',
        sphereId: 'sp_mind',
        yearTitle: 'Спокойный фокус и минимум лишнего скроллинга',
        horizon: 'day',
        scheduleDays: [1, 3, 5],
        currentStageIndex: 0,
        stages: [
          { id: 'st_mn1', label: 'База', detail: '20 мин прогулка без телефона или 5 мин дыхание', cadence: 'day', sets: 1, reps: 20, unit: 'мин', setLabels: ['Фокус / прогулка'] }
        ],
        dailyProgress: { [today]: [false] },
        levelHistory: []
      },
      {
        id: 'g_social',
        sphereId: 'sp_social',
        yearTitle: 'Тёплая связь с близкими и сильное окружение',
        horizon: 'week',
        scheduleDays: [3, 7],
        currentStageIndex: 0,
        stages: [
          { id: 'st_so1', label: 'Ритм недели', detail: 'Позвонить близким + 1 живая встреча', cadence: 'week', sets: 2, reps: 1, unit: 'шаг', setLabels: ['Звонок близким', 'Встреча'] }
        ],
        dailyProgress: { [today]: [false, false] },
        levelHistory: []
      },
      {
        id: 'g_order',
        sphereId: 'sp_order',
        yearTitle: 'Чистая комната и порядок в цифровых файлах',
        horizon: 'day',
        scheduleDays: [1, 2, 3, 4, 5],
        currentStageIndex: 0,
        stages: [
          { id: 'st_or1', label: 'Ежедневный сброс', detail: '10 мин вечерний порядок (стол + вещи)', cadence: 'day', sets: 1, reps: 10, unit: 'мин', setLabels: ['10 мин порядок'] }
        ],
        dailyProgress: { [today]: [false] },
        levelHistory: []
      }
    ],
    // Tasks with Sphere + Horizon (day/week/month/year) + Kanban status (todo/doing/done)
    tasks: [
      { id: 't_1', title: 'Написать сценарий для видео этой недели', sphereId: 'sp_blog', horizon: 'day', status: 'doing', priority: 'high', createdAt: today },
      { id: 't_2', title: 'Пройти 30 минут на дорожке вечером', sphereId: 'sp_health', horizon: 'day', status: 'todo', priority: 'normal', createdAt: today },
      { id: 't_uni_1', title: 'Универ: разобрать конспект последней лекции и закрыть ДЗ', sphereId: 'sp_uni', horizon: 'day', status: 'todo', priority: 'high', createdAt: today },
      { id: 't_en_1', title: 'Английский: выучить 15 слов и послушать подкаст 10 мин', sphereId: 'sp_lang', horizon: 'day', status: 'todo', priority: 'normal', createdAt: today },
      { id: 't_de_1', title: 'Немецкий: разобрать 1 тему грамматики + повторить карточки', sphereId: 'sp_lang', horizon: 'day', status: 'todo', priority: 'normal', createdAt: today },
      { id: 't_dt_1', title: 'Подготовка к Detectit: прорешать тренировочный блок и выписать ошибки', sphereId: 'sp_detectit', horizon: 'day', status: 'todo', priority: 'high', createdAt: today },
      { id: 't_3', title: 'Смонтировать и выложить ролик #1', sphereId: 'sp_blog', horizon: 'week', status: 'todo', priority: 'high', createdAt: today },
      { id: 't_uni_2', title: 'Универ: составить список всех дедлайнов и экзаменов на месяц', sphereId: 'sp_uni', horizon: 'week', status: 'todo', priority: 'normal', createdAt: today },
      { id: 't_dt_2', title: 'Detectit: пройти полный пробный вариант на время', sphereId: 'sp_detectit', horizon: 'week', status: 'todo', priority: 'high', createdAt: today },
      { id: 't_4', title: 'Сдать базовые анализы и проверить витамин D', sphereId: 'sp_health', horizon: 'month', status: 'todo', priority: 'normal', createdAt: today },
      { id: 't_5', title: 'Сформировать финансовую подушку на 6 месяцев', sphereId: 'sp_finance', horizon: 'year', status: 'doing', priority: 'high', createdAt: today },
      { id: 't_career_1', title: 'Обновить резюме (CV) и оформить 1 учебный проект как кейс', sphereId: 'sp_career', horizon: 'month', status: 'todo', priority: 'normal', createdAt: today },
      { id: 't_fin_1', title: 'Пересмотреть платные подписки и подвести итог трат за неделю', sphereId: 'sp_finance', horizon: 'week', status: 'todo', priority: 'normal', createdAt: today },
      { id: 't_read_1', title: 'Выбрать следующую книгу на месяц и прочитать первые 15 страниц', sphereId: 'sp_reading', horizon: 'week', status: 'todo', priority: 'normal', createdAt: today }
    ],
    // Imported University timetable (JKU Linz .ics / Photo / PDF / manual)
    uniSchedule: [],
    // Daily routines (auto-reset each day via lastResetDate)
    rituals: {
      lastResetDate: today,
      items: [
        { id: 'r_1', title: 'Стакан воды после пробуждения', period: 'morning', done: true },
        { id: 'r_2', title: 'Разминка 10 минут', period: 'morning', done: false },
        { id: 'r_3', title: 'Чтение 20 страниц', period: 'evening', done: false },
        { id: 'r_4', title: 'Записать итог дня и план на завтра', period: 'evening', done: false }
      ]
    },
    // Habit activity map by date YYYY-MM-DD -> 0..3 intensity
    habitLog: {
      [today]: 2
    },
    // Reusable Shopping items: active = true means currently in "Актуальные покупки", active = false means in reusable catalog
    shopping: [
      { id: 'sh_1', name: 'Яйца (10 шт)', category: 'Продукты', active: true },
      { id: 'sh_2', name: 'Куриная грудка', category: 'Продукты', active: true },
      { id: 'sh_3', name: 'Авокадо', category: 'Продукты', active: true },
      { id: 'sh_4', name: 'Молоко', category: 'Продукты', active: false },
      { id: 'sh_5', name: 'Овсянка', category: 'Продукты', active: false },
      { id: 'sh_6', name: 'Гречка', category: 'Продукты', active: false },
      { id: 'sh_7', name: 'Кофе в зёрнах', category: 'Продукты', active: false },
      { id: 'sh_8', name: 'Витамин D3', category: 'Аптека', active: false },
      { id: 'sh_9', name: 'Средство для стирки', category: 'Дом', active: false }
    ],
    // Reusable checklists (resettable templates)
    checklists: [
      {
        id: 'cl_trip',
        title: 'Собрать рюкзак в поездку',
        items: [
          { id: 'cli_1', text: 'Паспорт и документы', done: false },
          { id: 'cli_2', text: 'Зарядка для iPhone и пауэрбанк', done: false },
          { id: 'cli_3', text: 'Наушники', done: false },
          { id: 'cli_4', text: 'Сменная футболка и носки', done: false }
        ]
      },
      {
        id: 'cl_video',
        title: 'Чек-лист выпуска видео',
        items: [
          { id: 'clv_1', text: 'Проверить свет и звук микрофона', done: false },
          { id: 'clv_2', text: 'Отснять основной дубль', done: false },
          { id: 'clv_3', text: 'Смонтировать и добавить субтитры', done: false },
          { id: 'clv_4', text: 'Сделать обложку и заголовок', done: false }
        ]
      }
    ],
    // Quick Voice / Text Inbox
    inbox: [
      { id: 'in_1', text: 'Подобрать микрофон-петличку для съёмок видео', createdAt: today }
    ],
    // Evening reflection by date
    reflections: {}
  };
}
