import { assignmentInstant, beijingDateTime } from './assignmentTime.js';
export function filePreviewAccess({ published = true, availableFrom = null }, localTime) {
  const at = localTime ? Date.parse(assignmentInstant(localTime)) : Date.now();
  if (!Number.isFinite(at)) return { visible: false, label: 'Choose a valid preview time' };
  if (!published) return { visible: false, label: 'Hidden from students — unpublished' };
  const opens = availableFrom ? Date.parse(assignmentInstant(beijingDateTime(availableFrom))) : null;
  if (opens !== null && !Number.isFinite(opens)) return { visible: false, label: 'Opening time is invalid' };
  if (opens !== null && at < opens) return { visible: false, label: 'Scheduled — not available yet' };
  return { visible: true, label: 'Available to students' };
}
