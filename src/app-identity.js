// App identity shown in the header, footer and page titles. The school name is data, not code:
// teachers set it in Settings (Settings.schoolName) and the public lookup returns it with results.
import { settings } from './api/store.js';

export const APP_TITLE = 'ระบบจัดการคะแนนรายวิชา';

let publicSchoolName = '';

export function setPublicSchoolName(name) {
  publicSchoolName = typeof name === 'string' ? name.trim().slice(0, 120) : '';
}

export function getSchoolName() {
  return settings()?.schoolName || publicSchoolName || '';
}
