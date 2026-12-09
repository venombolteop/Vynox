const kolkata = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

/** Display wall-clock time only; elapsed times, storage and scheduling are unchanged. */
export function formatIst(value: Date | number, precision: 'second' | 'minute' | 'date' = 'second') {
  const time = typeof value === 'number' ? new Date(value) : value;
  if (!Number.isFinite(time.getTime())) return 'Not available';
  const parts = Object.fromEntries(kolkata.formatToParts(time).map(part => [part.type, part.value]));
  const date = parts.year + '-' + parts.month + '-' + parts.day;
  const clock = parts.hour + ':' + parts.minute;
  return date + (precision === 'date' ? '' : ' ' + clock + (precision === 'second' ? ':' + parts.second : '')) + ' IST';
}
