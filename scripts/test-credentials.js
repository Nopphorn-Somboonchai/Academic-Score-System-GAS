import { randomBytes } from 'node:crypto';
import { passwordVerifier } from '../gas/auth.js';

if (!process.stdout.isTTY) {
  process.stderr.write('เรียกคำสั่งนี้จากหน้าต่างเทอร์มินัลส่วนตัวโดยตรง\n');
  process.exitCode = 1;
} else {
  const password = randomBytes(24).toString('base64url');
  const salt = randomBytes(16).toString('hex');
  const key = randomBytes(32).toString('hex');
  const verifier = passwordVerifier(password, salt);
  process.stdout.write([
    'ค่าทดสอบสำหรับเจ้าของเท่านั้น เก็บไว้ในเครื่องและห้ามบันทึกลง Git',
    'รหัสผ่านทดสอบ = ' + password,
    'PASSWORD_SALT = ' + salt,
    'PASSWORD_VERIFIER = ' + verifier,
    'SESSION_KEY = ' + key,
  ].join('\n') + '\n');
}
