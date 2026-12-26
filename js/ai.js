// Gemini API integration for:
// 1) Cascading Goal Decomposition (Year -> Progressive Milestones -> Active Daily/Weekly step)
// 2) Voice Audio Transcription fallback for Quick Inbox on iOS

const GEMINI_MODEL = 'gemini-2.5-flash';

export async function decomposeGoalWithAI({ apiKey, goalText, currentLevel, sphereName }) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('Укажите Gemini API Key в разделе «Настройки», чтобы включить ИИ-разбор целей.');
  }

  const prompt = `Ты опытный коуч по саморазвитию и методике прогрессивной нагрузки.
Пользователь поставил цель (на год или долгий срок): "${goalText}".
${currentLevel ? `Текущая точка / стартовый уровень: "${currentLevel}".` : ''}
${sphereName ? `Сфера жизни: "${sphereName}".` : ''}

Построй пошаговую ЛЕСТНИЦУ ЦЕЛЕЙ (4–6 ступеней), где первая ступень — посильный регулярный шаг на день или неделю прямо сейчас, каждая следующая плавно повышает нагрузку/регулярность, а последняя ступень — сама итоговая цель года.
Важно: ежедневные/еженедельные шаги должны быть мягче годовой цели, но напрямую вести к ней (например, к «50 отжиманий за 1 подход» ведёт «5×10 → 5×11 → 5×15 → 3×25 → 1×50»; к «1 видео в день» ведёт «1 видео в неделю (снять + смонтировать) → 2 видео/нед → 4 видео/нед → 1 видео/день»).

Верни СТРОГО валидный JSON без пояснений и без markdown-обёртки:
{
  "yearTitle": "Краткая формулировка итоговой цели года",
  "horizon": "day" | "week",
  "scheduleDays": [1, 3, 5],
  "stages": [
    {
      "label": "Короткий этап (напр. Неделя 1 · База)",
      "detail": "Конкретное описание (напр. 5 подходов × 10 раз)",
      "cadence": "day" | "week",
      "sets": 5,
      "reps": 10,
      "unit": "раз",
      "setLabels": ["опционально названия шагов, если это не одинаковые подходы"]
    }
  ],
  "starterTasks": [
    { "title": "Конкретная задача для старта", "horizon": "day" | "week" | "month" }
  ]
}
Где scheduleDays — массив чисел от 1 (Пн) до 7 (Вс), равномерно распределяющий занятия по неделе (например, 3 раза в неделю → [1,3,5], 5 раз в неделю → [1,2,3,4,5], каждый день → [1,2,3,4,5,6,7]).`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.4,
        responseMimeType: 'application/json'
      }
    })
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Ошибка Gemini API (${resp.status}): ${errText.slice(0, 180) || 'проверьте ключ и интернет'}`);
  }

  const data = await resp.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const cleaned = text.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(cleaned);
  if (!parsed || !Array.isArray(parsed.stages) || parsed.stages.length === 0) {
    throw new Error('ИИ вернул пустой план. Попробуйте переформулировать цель.');
  }
  return parsed;
}

export async function transcribeAudioWithGemini({ apiKey, blob }) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('Для расшифровки аудио через ИИ добавьте Gemini API Key в Настройках.');
  }

  const base64 = await blobToBase64(blob);
  const mimeType = blob.type || 'audio/mp4';

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            { text: 'Расшифруй эту голосовую заметку на русском языке в короткий, аккуратный текст задачи без лишних комментариев и кавычек.' },
            { inline_data: { mime_type: mimeType, data: base64 } }
          ]
        }
      ]
    })
  });

  if (!resp.ok) {
    throw new Error(`Ошибка расшифровки Gemini (${resp.status})`);
  }

  const data = await resp.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
  if (!text) throw new Error('Не удалось распознать речь.');
  return text;
}

export async function parseTimetableWithGemini({ apiKey, file }) {
  if (!apiKey || !apiKey.trim()) {
    throw new Error('Для распознавания фото или PDF расписания добавьте Gemini API Key в Настройках.');
  }
  const base64 = await blobToBase64(file);
  const mimeType = file.type || (file.name?.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');

  const prompt = `Распознай расписание занятий университета (например, JKU Linz / KUSSS) с этого изображения или PDF.
Верни СТРОГО валидный JSON-массив без markdown и пояснений:
[
  {
    "title": "Название предмета / пары",
    "day": 1,
    "startTime": "08:30",
    "endTime": "10:00",
    "location": "Аудитория (если указана, иначе пустая строка)"
  }
]
Где day — день недели числом от 1 (Пн) до 7 (Вс). Если время не указано точно, поставь ближайшее разумное.`;

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            { text: prompt },
            { inline_data: { mime_type: mimeType, data: base64 } }
          ]
        }
      ],
      generationConfig: {
        temperature: 0.2,
        responseMimeType: 'application/json'
      }
    })
  });

  if (!resp.ok) {
    const errText = await resp.text().catch(() => '');
    throw new Error(`Ошибка Gemini (${resp.status}): ${errText.slice(0, 160)}`);
  }

  const data = await resp.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(cleaned);
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('Не удалось найти пары на этом файле. Попробуйте более чёткий скриншот или файл .ics из KUSSS.');
  }
  return parsed.map((ev) => ({
    title: String(ev.title || 'Пара').trim(),
    day: Math.min(7, Math.max(1, Number(ev.day) || 1)),
    startTime: String(ev.startTime || '09:00').trim(),
    endTime: String(ev.endTime || '').trim(),
    location: String(ev.location || '').trim()
  }));
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = String(reader.result || '');
      resolve(result.split(',')[1] || '');
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}
