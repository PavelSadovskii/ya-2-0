// Offline iCalendar (.ics) parser for JKU Linz (KUSSS / jku.at) and Apple Calendar exports

const BYDAY_MAP = { MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6, SU: 7 };

function unfoldIcsLines(text) {
  return text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

function parseIcsDateTime(raw) {
  // Formats: 20261012T083000Z or 20261012T083000 or 20261012
  const m = String(raw || '').match(/(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2}))?/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const hh = m[4] ? Number(m[4]) : 9;
  const mm = m[5] ? Number(m[5]) : 0;
  const isUtc = String(raw).endsWith('Z');
  const d = isUtc
    ? new Date(Date.UTC(year, month, day, hh, mm))
    : new Date(year, month, day, hh, mm);
  const jsDay = d.getDay();
  const isoDay = jsDay === 0 ? 7 : jsDay;
  const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  return { isoDay, timeStr };
}

function unescapeIcsText(s) {
  return String(s || '')
    .replace(/\\n/gi, ' ')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

export function parseIcsTimetable(icsText) {
  const lines = unfoldIcsLines(icsText);
  const events = [];
  let cur = null;

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      cur = {};
      continue;
    }
    if (line === 'END:VEVENT') {
      if (cur && cur.summary && cur.start) {
        const startInfo = parseIcsDateTime(cur.start);
        const endInfo = cur.end ? parseIcsDateTime(cur.end) : null;
        if (startInfo) {
          let days = [startInfo.isoDay];
          if (cur.rrule) {
            const byDayMatch = cur.rrule.match(/BYDAY=([A-Z,]+)/);
            if (byDayMatch) {
              const mapped = byDayMatch[1]
                .split(',')
                .map((code) => BYDAY_MAP[code.slice(-2)])
                .filter(Boolean);
              if (mapped.length) days = mapped;
            }
          }
          days.forEach((dayId) => {
            events.push({
              title: unescapeIcsText(cur.summary),
              day: dayId,
              startTime: startInfo.timeStr,
              endTime: endInfo ? endInfo.timeStr : '',
              location: unescapeIcsText(cur.location || '')
            });
          });
        }
      }
      cur = null;
      continue;
    }
    if (!cur) continue;

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const keyPart = line.slice(0, colonIdx).toUpperCase();
    const valPart = line.slice(colonIdx + 1);
    const baseKey = keyPart.split(';')[0];

    if (baseKey === 'SUMMARY') cur.summary = valPart;
    else if (baseKey === 'DTSTART') cur.start = valPart;
    else if (baseKey === 'DTEND') cur.end = valPart;
    else if (baseKey === 'LOCATION') cur.location = valPart;
    else if (baseKey === 'RRULE') cur.rrule = valPart;
  }

  // Deduplicate recurring identical classes (same day + startTime + title)
  const seen = new Set();
  return events
    .filter((ev) => {
      const k = `${ev.day}|${ev.startTime}|${ev.title.toLowerCase()}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => a.day - b.day || a.startTime.localeCompare(b.startTime));
}
