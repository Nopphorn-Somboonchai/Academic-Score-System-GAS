# แผนย้าย Frontend จาก Baseline มาใช้กับ Backend GAS (GAS-03 แก้ไขรอบเดียว)

สถานะ: **ฉบับปรับปรุง 3 — รอ Owner Approve** ยังไม่มีการแก้ Source Code, Commit, Push หรือ Deploy

**สิ่งที่เปลี่ยนจากฉบับ 2 (ตามคำตอบ Owner)**
- นักเรียน 1 คนเรียนได้หลายวิชา: ข้อ B8 เปลี่ยน Schema เป็นการลงทะเบียนรายวิชา (หัวข้อ 4)
- ความเร็ว: ข้อ B9 ให้แต่ละคำสั่งอ่านเฉพาะแท็บที่ใช้ (หัวข้อ 7–8)
- ขนาดระบบ: 4 วิชา, ไม่เกิน 150 คนต่อวิชา, รวมไม่เกิน 200 คน
- Dependencies: เลือก A ทั้ง 3 เรื่อง
- รหัสวิชาซ้ำข้ามภาคเรียนได้
- Owner ยอมรับ: Portal เปิด/ปิดพร้อมกันทุกวิชา และ Backup ครอบคลุมทั้งระบบ

- Baseline: Physics-Score-System `125d1649db6bf89901c6a8bc64eebae529ba109b`
- ตำแหน่งที่อ่านโค้ดเดิม: `h:/06-Projects/Physics6-Score-System` (HEAD `f95798c`, ไม่ต่างจาก Baseline, อ่านอย่างเดียว)

## 1. Owner Decisions

| ID (เสนอ) | Decision | สถานะ |
|---|---|---|
| GAS-OD08 | คง Backend `gas/` และสร้าง Frontend ใหม่โดยย้ายโค้ดจาก Baseline | อนุมัติแล้ว |
| GAS-OD09 | อนุญาตให้คัดลอกโค้ดจาก Physics-Score-System เข้า Repo Public นี้ โดยตรวจทุกไฟล์ว่าไม่มี Config, key, อีเมล หรือข้อมูลจริงติดมา | อนุมัติแล้ว |
| GAS-OD10 | Dependencies: `chart.js` 4.6.2, `xlsx` 0.20.3 (จาก `cdn.sheetjs.com`), `@fontsource` (Sarabun, Inter, JetBrains Mono) | อนุมัติแล้ว (ทางเลือก A ทั้ง 3 เรื่อง) |
| GAS-OD11 | ใช้ E2E specs เดิม (ปรับตาม Owner Decisions) เป็นเกณฑ์ตรวจรับ GAS-03 | อนุมัติแล้ว |
| GAS-OD12 | ครู 1 คนสอนหลายรายวิชา; ทุกรายวิชามีรหัสวิชาและชื่อวิชา; รหัสวิชาซ้ำข้ามภาคเรียนได้ | อนุมัติแล้ว |
| GAS-OD13 | นักเรียน 1 คนเรียนได้หลายวิชา (ลงทะเบียนรายวิชา); Portal ON/OFF ของทั้งระบบ; Backup/Restore ของทั้งระบบ | อนุมัติแล้ว; รูปแบบ Schema ในหัวข้อ 4.2 **รอ Approve** |
| GAS-OD14 | ขนาดระบบ: สูงสุด 4 รายวิชา, ไม่เกิน 150 คนต่อวิชา, รวมไม่เกิน 200 คน | อนุมัติแล้ว (แทนตัวเลข 150 คนใน D007) |

ทั้งหมดจะบันทึกลง DECISIONS.md เมื่อเริ่มงาน

## 2. ขอบเขต

ทำครั้งเดียวจบในรอบแก้ GAS-03 ไม่มี Phase ย่อย

**ทำ**
- แทนที่ `src/` ทั้งหมดด้วยโค้ดที่ย้ายจาก Baseline
- เปลี่ยนชั้น Service จาก Firebase มาเรียก GAS API
- ตัดส่วน Draft/Publish ตาม D009–D011
- รองรับหลายรายวิชาและการลงทะเบียนรายวิชาตาม OD12–OD13
- เปลี่ยน Design เป็นแบบ Figma ตาม D027–D036
- แก้ Backend เฉพาะ 9 จุดในหัวข้อ 7

**ไม่ทำ**
- ไม่แตะ Auth, Session, Lock, Revision, รูปแบบ Backup, Portal gate, Sheet store, `dispatcher.js`, `server.js` และ `runtime.js`
- ไม่เพิ่ม Feature นอกจากที่ Owner สั่ง
- ไม่เริ่ม GAS-05

## 3. แผนรายไฟล์: ไฟล์เดิม → ไฟล์ใหม่

ประเภทการกระทำ:
- **คัดลอก** = ใช้แทบตรงตัว
- **ปรับ** = ใช้ Markup และ Logic เดิม แต่เปลี่ยน import/service และตัดส่วน publish
- **เขียนใหม่** = เขียนใหม่บน GAS API โดยเก็บ interface เดิม
- **ตัด** = ไม่ย้ายมา

### 3.1 Entry, Router, Auth, API

| ไฟล์เดิม (บรรทัด) | ไฟล์ใหม่ | การกระทำ | รายละเอียด |
|---|---|---|---|
| `src/main.js` (464) | `src/main.js` | ปรับ | ตัด Firebase init และฟอนต์ Orbitron/Rajdhani; คง Header/Footer, Developer Credit (D017), theme, zones, mobile menu และ loading |
| `src/router.js` (234) | `src/router.js` | ปรับ | ตัด route `/publish` (D011); คง hash routing และ `/privacy` |
| `src/auth/auth-guard.js` (133) | เดิม | ปรับ | เหลือ 2 สถานะ: teacher (มี session) / anonymous |
| `src/auth/auth-service.js` (462) | เดิม | เขียนใหม่ (~80 บรรทัด) | ใช้ `admin.login`, `admin.session`, `admin.logout`; ตัด email และ reset password (D008) |
| `src/auth/teacher-runtime.js` (516) | เดิม | ปรับ | เปลี่ยน Firestore listeners เป็นการโหลด Store; **ส่ง `activeCourseId` จากตัวเลือกรายวิชาแทนค่า env** (หัวข้อ 4) |
| `src/config/firebase.js`, `firebase-lite.js` | — | ตัด | รวมถึง `VITE_ACTIVE_COURSE_ID` |
| — | `src/api/config.js` | ใหม่ | URL ของ GAS และโหมด `local-poc` (ย้ายจาก `src/main.js` ปัจจุบัน) |
| — | `src/api/client.js` | ใหม่ (~150 บรรทัด) | Request envelope, token, timeout, `operationId`, การติดตาม `revision` และ map error code เป็นข้อความไทย |
| — | `src/api/store.js` | ใหม่ (~250 บรรทัด) | Cache ของ `admin.data`, รายวิชาที่เลือก (`activeCourseId` ใน sessionStorage), อัปเดตแถวในเครื่องหลังบันทึก และ refetch เมื่อ conflict |

### 3.2 Pages

| ไฟล์เดิม (บรรทัด) | การกระทำ | สิ่งที่ต้องปรับ |
|---|---|---|
| `pages/login.js` (580) | ปรับ | ฟอร์มเหลือช่องรหัสผ่านช่องเดียว (D008); ช่องค้นหาของนักเรียนคงเดิม |
| `pages/teacher-dashboard.js` (301) | ปรับ | การ์ด 4 ใบของรายวิชาที่เลือก; ตัดตัวเลข "เผยแพร่แล้ว"; เพิ่มรายการรายวิชาทั้งหมดให้กดเลือก (หัวข้อ 4) |
| `pages/students.js` (2292) | ปรับ | ค้นหา, กรองห้อง, แสดงที่ปิดใช้งาน, ปิดใช้งานรายคน, นำเข้า CSV/Excel และสถิติ; Portal ต้อง OFF ก่อนเปิดใช้นักเรียนอีกครั้ง (OD03 ซึ่ง Server ตรวจอยู่แล้ว); **เพิ่ม:** ลงทะเบียนนักเรียนที่มีอยู่แล้วเข้าวิชานี้, เพิ่มทั้งห้องเข้าวิชา, ถอนออกจากวิชา (หัวข้อ 4.3) |
| `pages/assessments.js` (2586) | ปรับ | สรุปโครงสร้าง 100/100, สัดส่วนหมวด, Band editor, Template 8 ระดับ, Grade simulator; ตัดฝั่ง "draft vs publish structure" |
| `pages/score-entry.js` (1677) | ปรับ | Matrix workbench, Bulk D023, วางจาก Excel, F2 cell dialog, undo; **ย้ายการยืนยันเกรดมาไว้ที่หน้านี้ (OD04)**; ตัดปุ่ม/สถานะ publish |
| `pages/reports.js` (818) | ปรับ | กราฟ, median/min/max; ข้อมูลจาก `reports.get` (รับ `courseId` อยู่แล้ว) |
| `pages/export.js` (1648) | ปรับ | เลือก/เรียงคอลัมน์, เลือกห้อง, Preset (บันทึก/ลบ), preview, CSV/XLSX; ใช้ `exports.data` (รับ `courseId` อยู่แล้ว) |
| `pages/settings.js` (726) | ปรับ | ข้อมูลรายวิชา (รหัสวิชา, ชื่อวิชา, ภาคเรียน, ปีการศึกษา, คะแนนเต็ม, สถานะ), สร้างรายวิชาใหม่, คัดลอกโครงสร้างจากรายวิชาเดิม (B7), ชื่อโรงเรียน (D016), สวิตช์ Portal (D012), สำรอง/ดูก่อน/กู้คืน, Audit |
| `pages/student-dashboard.js` (1098) | ปรับ | คะแนนถ่วงน้ำหนัก, สรุปหมวด, จัดกลุ่มตามบท, progress bar, แสดงรหัสวิชาและชื่อวิชา; ไม่มีชื่อนักเรียนหรือหมายเหตุ (D019); ตัดข้อความ "อัปเดตล่าสุด…เผยแพร่" (D009) |
| `pages/privacy.js` (79) | คัดลอก | หน้าสาธารณะของระบบเดิม |
| `pages/publish.js` (957) | ตัด | D011 |

### 3.3 Components

| ไฟล์เดิม | การกระทำ | หมายเหตุ |
|---|---|---|
| `score-table.js` (977) | ปรับ | เปลี่ยนเฉพาะ import ของ service |
| `teacher-menu.js`, `navigation.js` | ปรับ | ตัดเมนู "เผยแพร่คะแนน"; **เพิ่มตัวเลือกรายวิชาที่แสดง "รหัสวิชา ชื่อวิชา · ภาค/ปี"** |
| `loading-host.js`, `loading.js`, `progress.js`, `teacher-progress.js` | คัดลอก | UI13 ตาม D018 |
| `mobile-menu.js`, `zones.js`, `theme.js`, `icons.js`, `public-icons.js` | คัดลอก | |
| `chart-theme.js` | ปรับ | สีแบบ monochrome + pastel (D028/D031) |

### 3.4 Utils

| ไฟล์เดิม | การกระทำ | หมายเหตุ |
|---|---|---|
| `score-calculator.js`, `grade-calculator.js`, `report-analytics.js`, `roster-import.js`, `validation.js`, `progress-tracker.js`, `progress-constants.js` | คัดลอก | enum ของ category, status, rounding และ policy ตรงกับ `gas/domain.js` แล้ว (ตรวจแล้ว) |
| `score-grid.js` | ปรับ | เปลี่ยนชื่อ `serializeDraftEntryForFirestore` เป็น `serializeEntry` |
| `export-builder.js`, `export-serializer.js` | ปรับ | ใช้ตามตัวเลือก OD10; คงการกัน CSV formula injection |
| `audit-display.js` | ปรับ | รับรูปแบบ `{ action, at }` |
| `backup-codec.js` | ตัด | Backend เป็นเจ้าของรูปแบบ Backup (OD05) |
| `publish-diff.js` | ตัด | D011 |

### 3.5 Styles (D027–D036)

| ไฟล์เดิม | การกระทำ |
|---|---|
| `tokens.css` | เขียนใหม่จาก Figma-design-analysis.md: monochrome, pastel blocks, radius, spacing 8px, day/night |
| `fonts.css` | เขียนใหม่ตามตัวเลือก OD10 (D029); ตัด Orbitron/Rajdhani |
| `bootstrap-theme.css`, `base.css`, `components.css`, `pages.css`, `responsive.css`, `motion.css`, `print.css` | ปรับ: คง selector และ layout เดิม เปลี่ยนค่าเป็น token; ตัด glow, neon และ glass (D031); ปุ่มแบบ pill, การ์ดแบน, เส้นขอบบาง (D030); touch target 44px (D034) |

### 3.6 ไฟล์ปัจจุบันที่จะถูกแทนที่

`src/admin.js`, `src/workbench.js`, `src/ui.js`, `src/files.js`, `src/theme.css` จะถูกลบหลังย้ายเสร็จ ส่วน `api()` และ `run()` ใน `src/main.js` ย้ายไปอยู่ที่ `src/api/`

**คงไว้:** `vite.config.js` (local-api), `tests/system-adapter.js`, `tests/local-adapter.js` และ `gas/*` (ยกเว้น B1–B9)

## 4. หลายรายวิชาและการลงทะเบียนเรียน (OD12–OD14)

### 4.1 สิ่งที่พบ

**ระบบเดิมรองรับเพียง 1 รายวิชาต่อการติดตั้ง** รายวิชาถูกกำหนดตายตัวด้วย `VITE_ACTIVE_COURSE_ID` และไม่มีหน้าจอสลับวิชา

**Backend GAS ปัจจุบันรองรับหลายวิชา แต่นักเรียน 1 คนอยู่ได้วิชาเดียว** เพราะโครงสร้างเป็น:
- `Students.classroomId` → `Classrooms.courseId`
- รหัสนักเรียนเป็นคีย์หลัก

กรณีที่ใช้จริงคือ 4 วิชา, ไม่เกิน 150 คนต่อวิชา และรวมไม่เกิน 200 คน ซึ่งแปลว่านักเรียนส่วนหนึ่งเรียนหลายวิชา จึงต้องแก้ Schema (B8)

### 4.2 Schema ใหม่: การลงทะเบียนรายวิชา (B8)

| แท็บ | เดิม | ใหม่ |
|---|---|---|
| Classrooms | `courseId, name, active` | `name, active` เป็นห้องประจำ (เช่น ม.6/1) ใช้ร่วมทุกวิชา |
| Students | `classroomId, number, fullName, active, confirmation` | `classroomId, number, fullName, active, enrollments` โดย `enrollments = [{ courseId, active, confirmation }]` ไม่เกิน 4 รายการ |
| Scores | `studentId:assessmentId` | ไม่เปลี่ยน (รายการประเมินผูกกับวิชาอยู่แล้ว) |
| อื่น ๆ | | ไม่เปลี่ยน; **ยังคง 10 แท็บ (D015)** |

**กฎของข้อมูล**
- **เลขที่และห้อง:** เป็นของนักเรียน ใช้ร่วมทุกวิชา
- **`Students.active = false`:** ออกจากโรงเรียนแล้ว ปิดทุกวิชา
- **`enrollment.active = false`:** ปิดเฉพาะวิชานั้น แต่คะแนนยังเก็บไว้
- **ถอนออกจากวิชา (ลบ enrollment):** ทำได้เฉพาะเมื่อไม่มีคะแนนในวิชานั้น ถ้ามีคะแนนแล้วต้องใช้ "ปิดในวิชา" แทน
- **บันทึกคะแนน:** ทำได้เมื่อนักเรียน active และลงทะเบียนวิชาของรายการประเมินนั้นแบบ active
- **ยืนยันเกรด:** แยกรายวิชา เก็บใน `enrollment.confirmation`
- **เปิดใช้งานนักเรียนหรือ enrollment อีกครั้ง:** Portal ต้อง OFF ก่อน (OD03)

**ทำไมเลือกแบบนี้**

| แบบ | รองรับ | ข้อเสีย |
|---|---|---|
| ก. ผูกวิชากับทั้งห้อง (`Courses.classroomIds`) | ทั้งห้องเรียนวิชาเดียวกัน | วิชาเพิ่มเติมที่รวมนักเรียนบางคนจากหลายห้องทำไม่ได้ |
| **ข. รายการวิชาในแถวนักเรียน (เลือก)** | ทั้งแบบทั้งห้องและแบบคละห้อง; ยังคง 10 แท็บ | แถวนักเรียนใหญ่ขึ้นเล็กน้อย (ไม่เกิน 4 วิชา) |
| ค. แท็บ Enrollments ใหม่ | ทั่วไปที่สุด | ขัด D015 (10 แท็บ) และทุกการบันทึกต้องอ่านเพิ่มอีก 1 แท็บ |

**ข้อมูลเดิม**
- ตอนนี้มีเพียงข้อมูลสังเคราะห์
- รูปแบบ Backup จะเป็น `schemaVersion: 2` ไฟล์ Backup v1 เดิมจะกู้คืนไม่ได้
- ไม่ทำ Migration Engine (OD05)
- Sheet ที่ Owner ตั้งค่าไว้สำหรับทดสอบต้องล้างแล้ว Initialize ใหม่ตาม SETUP_GUIDE

### 4.3 การใช้งานในหน้าจอ

1. **ตัวเลือกรายวิชา:**
   - อยู่ที่ Header/เมนูครู แสดงเป็น `ว33201 ฟิสิกส์ 5 · 1/2569`
   - จำวิชาที่เลือกใน sessionStorage
   - ทุกหน้าที่ย้ายมารับ `activeCourseId` อยู่แล้ว เปลี่ยนแค่ที่มาของค่า
2. **หน้านักเรียน (ในวิชาที่เลือก):**
   - **นำเข้ารายชื่อ** โดยเลือกห้องประจำ:
     - นักเรียนใหม่จะถูกสร้างและลงทะเบียนวิชานี้
     - นักเรียนที่มีอยู่แล้วและข้อมูลตรงกัน (ห้อง, เลขที่, ชื่อ) จะถูกลงทะเบียนเพิ่ม
     - ถ้าข้อมูลไม่ตรง จะแสดงรายการให้ครูตรวจ และไม่บันทึกทั้งชุดจนกว่าจะแก้
   - **เพิ่มทั้งห้องเข้าวิชา**
   - **เลือกนักเรียนที่มีอยู่แล้วเข้าวิชา**
   - **ปิดในวิชา / ถอนออกจากวิชา**
   - **ปิดใช้งานนักเรียน (ออกจากโรงเรียน)**
3. **หน้าตั้งค่า:**
   - สร้าง, แก้ไข และปิดภาคเรียนของรายวิชา
   - ฟิลด์ที่ต้องกรอก: รหัสวิชา (ซ้ำข้ามภาคเรียนได้), ชื่อวิชา, ภาคเรียน, ปีการศึกษา, คะแนนเต็ม
   - ระบบสร้าง id ภายในให้เอง ครูไม่ต้องพิมพ์
4. **คัดลอกโครงสร้างจากรายวิชาเดิม (B7):**
   - คัดลอกบท, รายการประเมิน และนโยบายเกรดไปวิชาใหม่ในครั้งเดียว
   - ไม่คัดลอกนักเรียนหรือคะแนน
5. **Dashboard:**
   - รายการวิชาทั้งหมด พร้อมจำนวนนักเรียนและงานที่ยังไม่กรอก
   - การ์ดสรุป 4 ใบของวิชาที่เลือก
6. **Portal นักเรียน:**
   - กรอกรหัสนักเรียนแล้วเห็น**ทุกวิชาที่ลงทะเบียนแบบ active** แยกเป็นการ์ดรายวิชา
   - สวิตช์ Portal ON/OFF เป็นของทั้งระบบ (OD13)
7. **Backup/Restore:**
   - ครอบคลุมทั้งระบบ (OD13)
   - ก่อนยืนยันกู้คืน หน้าจอแสดงจำนวนวิชาและนักเรียนที่จะถูกแทนที่
8. **Preset ส่งออก:**
   - ผูกกับรายวิชา (Owner อนุมัติ 2026-12-11 แทนแบบทั้งระบบเดิม) เพราะคอลัมน์อ้างรหัสรายการประเมินของวิชานั้น
   - หน้า Export แสดงเฉพาะ Preset ของวิชาที่เลือก
   - ขนาดข้อมูลเล็ก (ไม่เกินราว 20 KB ต่อ Preset) จึงไม่ใช่ต้นเหตุความช้า ต้นเหตุหลักคือแท็บ Scores

## 5. Service เดิม → GAS API

| Service เดิม | ไฟล์ใหม่ | GAS action |
|---|---|---|
| student-service | `services/student-service.js` | อ่าน: Store; เขียน: `records.save` (Classrooms/Students), **`enrollments.set` (B8)**, นำเข้า = `roster.import` พร้อม `courseId` (≤150 แถว) |
| assessment-service | `services/assessment-service.js` | `records.save` (Courses, Chapters, Assessments, GradingPolicy), `assessments.scale`, **`course.clone` (B7)** |
| score-service | `services/score-service.js` | `scores.save` (`pendingOnly`/`confirmed` ตาม D023), `grades.confirm` (รายวิชา, หลายคน) |
| export-service | `services/export-service.js` | `records.save` (ExportPresets), **`records.delete` (B5)**, `exports.data` |
| backup-service | `services/backup-service.js` | `backup.download`, `backup.preview`, `backup.restore` |
| public-score-service | `services/public-score-service.js` | `student.lookup` |
| reports | — | `reports.get` + `report-analytics.js` |
| settings | `services/settings-service.js` | `settings.save`, `portal.set`, `audit.list` |
| publish-service | — | ตัด (D011) |

## 6. การแปลงข้อมูล Firestore → Sheets

| ระบบเดิม | GAS | วิธีแปลงใน Adapter |
|---|---|---|
| `score_drafts/{studentId}.scores[assessmentId]` | แถว Scores ละ 1 ช่อง | จัดกลุ่มตามนักเรียนให้ได้รูปเดิม และตอนบันทึกแตกกลับพร้อม `expectedVersion` รายช่อง |
| `published_*`, `public_scores` | ไม่มี | ตัด (D009/D010) |
| ห้องและนักเรียนอยู่ใต้รายวิชาเดียว | ห้องประจำ + `Students.enrollments` | หน้าเดิมเห็นเฉพาะนักเรียนที่ลงทะเบียนวิชาที่เลือก จึงได้รายการเหมือนระบบเดิม |
| `course.status` (`active`/`archived`) | `Courses.active` | `archived` ↔ `false` |
| `course.subjectCode`, `course.title` | `Courses.subjectCode` (B6), `Courses.title` | ตรงกัน |
| `student.gradeConfirmation` / `finalGrade` | `enrollments[].confirmation` | Map ชื่อฟิลด์ แยกรายวิชา |
| version รายเอกสาร | `revision` ทั้งระบบ + `version` รายแถว | `client.js` เก็บ revision ล่าสุด |
| หมายเหตุช่องคะแนน ≤200 | `privateNote` ≤500 | คงขีดจำกัด 200 ฝั่ง UI |

## 7. การแก้ Backend (9 จุด)

| # | การแก้ | เหตุผล | สถานะ |
|---|---|---|---|
| B1 | `scores.save` รับได้ครั้งละ **4,000** รายการ (เดิม 150) | ให้ Matrix บันทึกได้ในครั้งเดียว (150 คน × 25 งาน = 3,750); **ปรับจาก 3,000 ในฉบับ 2** ตามขนาดที่ Owner ยืนยัน | อนุมัติแล้ว (ตัวเลขใหม่) |
| B2 | `grades.confirm` รับ `courseId` + `studentIds` (1–150 คน) | ยืนยันเกรดทั้งห้องในครั้งเดียว และแยกรายวิชา (B8) | อนุมัติแล้ว (เพิ่ม `courseId`) |
| B3 | `student.lookup` ส่ง**ทุกวิชาที่ลงทะเบียน** แต่ละวิชามีรหัสวิชา, ชื่อวิชา, `weightedMax`, `weightedScore`, บท | ให้ Portal ตรงกับระบบเดิมและรองรับหลายวิชา; ยังไม่ส่งชื่อนักเรียนหรือหมายเหตุ (D019) | อนุมัติแล้ว (ขยายเป็นหลายวิชา) |
| B4 | สร้างแถวที่ id ซ้ำ: ตอบ `DUPLICATE_ID`; `roster.import` ตอบรายการ "สร้างใหม่ / ลงทะเบียนเพิ่ม / ข้อมูลไม่ตรง" | Bug จากการตรวจ และรองรับการนำเข้านักเรียนที่มีอยู่แล้ว (4.3) | อนุมัติแล้ว |
| B5 | `records.delete` เฉพาะ ExportPresets | ระบบเดิมลบ Preset ได้ | อนุมัติแล้ว |
| B6 | `subjectCode` (บังคับกรอก, 1–20 ตัวอักษร, ใช้อักษรไทยได้, ซ้ำข้ามภาคได้) ใน Courses | OD12 | อนุมัติแล้ว |
| B7 | `course.clone`: คัดลอก Chapters, Assessments และ GradingPolicy ไปวิชาใหม่ในครั้งเดียว | แทน "แม่แบบโครงสร้าง" เดิมซึ่งใช้กับ Backup ทั้งระบบไม่ได้ | อนุมัติแล้ว |
| **B8** | Schema การลงทะเบียนรายวิชา (4.2) และ action `enrollments.set` ({ `courseId`, `studentIds`, `mode`: ลงทะเบียน / ปิดในวิชา / ถอน }); ปรับการตรวจ `scores.save`, `reports.get`, `exports.data`, `student.lookup` และ Backup เป็น `schemaVersion: 2` | OD13 นักเรียน 1 คนเรียนได้หลายวิชา | **รอ Approve** |
| **B9** | แต่ละ action อ่านเฉพาะแท็บที่ใช้ และอ่าน AuditLogs เฉพาะ 500 แถวท้าย (หัวข้อ 8) | ข้อเสนอ Owner ข้อ 4 เรื่องความเร็ว | **รอ Approve** |

**การทดสอบ Backend:**
- ปรับ `tests/application.test.js`, `tests/contracts.test.js` และ `tests/sheets-store.test.js` ให้ครอบคลุม B1–B9
- `gas-compat` ต้องผ่าน (ES2019)
- ต้องทดสอบบน GAS จริงซ้ำเฉพาะ action ที่แก้ ซึ่ง Owner เป็นผู้ Deploy เอง

## 8. ความเร็ว: คำตอบข้อเสนอ "บันทึกเฉพาะช่องที่เปลี่ยนแปลง"

### 8.1 สิ่งที่ระบบทำอยู่ตอนนี้ (ตรวจจากโค้ด)

| ขั้น | ปัจจุบัน | ตำแหน่งในโค้ด |
|---|---|---|
| **เขียน** | **เขียนเฉพาะแถวที่เปลี่ยนอยู่แล้ว** โดยเทียบทีละแถวก่อน/หลัง แล้วส่งเฉพาะแถวที่ต่างใน `batchUpdate` ครั้งเดียว | `gas/database.js` `sheetUpdates` |
| **อ่าน** | **ทุกการบันทึกอ่านครบทั้ง 10 แท็บ** ของทุกวิชา รวม AuditLogs ที่โตขึ้นทุกครั้งที่บันทึก | `gas/application.js:257` `store.read(tabs)` |
| ต้นทุนคงที่ของ GAS | เปิด Script, รอ Lock และเรียก Sheets API ประมาณ 1–2 วินาทีต่อคำขอ ไม่ขึ้นกับขนาดข้อมูล | `gas/server.js` |

**คำตอบ:** การ "บันทึกเฉพาะช่องที่เปลี่ยน" ระบบทำอยู่แล้ว ส่วนที่ช้าขึ้นตามจำนวนวิชาคือ**การอ่าน** จึงแก้ที่การอ่านด้วย B9

### 8.2 B9: อ่านเฉพาะที่จำเป็น

| Action | อ่านเฉพาะ |
|---|---|
| `settings.save`, `portal.set` | Settings + AuditLogs (500 แถวท้าย) |
| `records.save` | Settings + แท็บที่แก้ + แท็บที่ใช้ตรวจความถูกต้อง เช่น แก้ Assessments อ่าน Courses, Chapters, Scores |
| `scores.save`, `grades.confirm` | Settings, Courses, Students, Assessments, Scores, GradingPolicy + AuditLogs (500 แถวท้าย) |
| `enrollments.set`, `roster.import`, `course.clone` | เฉพาะแท็บที่เกี่ยวข้อง |
| `backup.restore` | ทุกแท็บ (จำเป็น) |

**AuditLogs:** ใช้ตรวจว่าคำขอถูกส่งซ้ำหรือไม่ การส่งซ้ำเกิดภายในไม่กี่นาที จึงอ่านเพียง 500 แถวท้ายแทนทั้งแท็บ ต้นทุนจะไม่โตตามอายุการใช้งาน (หน้า Audit แสดง 100 รายการล่าสุดอยู่แล้ว)

**ข้อจำกัดที่ยังเหลือ (บอกตรง ๆ):**
- **`scores.save` ยังต้องอ่านแท็บ Scores ทั้งแท็บ** เพื่อตรวจ version กันข้อมูลทับกัน
  - ที่ขนาดสูงสุด (600 การลงทะเบียน × 25 งาน) มีประมาณ 15,000 แถว หรือราว 2 MB
  - B9 จึงทำให้การบันทึกอื่นเร็วขึ้นชัด แต่การบันทึกคะแนนเร็วขึ้นได้จำกัด
- **ต้นทุนคงที่ของ GAS 1–2 วินาทียังอยู่ทุกคำขอ** วิธีรับมือคือรวมการบันทึกเป็นครั้งเดียว (B1, B2, B7, B8)
- จะไม่สัญญาตัวเลขความเร็วก่อนวัด ใช้การวัดตาม 8.4 แทน

### 8.3 ฝั่งหน้าจอ

1. **โหลดครั้งเดียว:** หลัง login เรียก `admin.data` 1 ครั้ง (ทุกวิชา) ทุกหน้าและการสลับวิชาอ่านจาก Store (ปัจจุบันเรียก 30 ครั้งในการทดสอบ 1 รอบ)
2. **หลังบันทึก:** อัปเดตแถวใน Store ด้วย `version + 1` และ revision จากผลลัพธ์
3. **Matrix:** ส่งเฉพาะช่องที่แก้ (`buildDirtyRowsPayload` ของระบบเดิม) รวมในคำขอเดียว
4. **เมื่อมีชนกัน:** ถ้าได้ `VERSION_CONFLICT` ให้ refetch แล้วแจ้งผู้ใช้ ห้ามทับข้อมูลเงียบ ๆ
5. **ระหว่างรอ:** UI13 เดิม (disable ปุ่มที่กด, overlay, progress); แก้ Bug "คลิกระหว่าง busy แล้วถูกเงียบทิ้ง"
6. **ปุ่ม "รีเฟรชข้อมูล":** มีไว้ให้ครูกดเอง

### 8.4 การวัด (ส่วนหนึ่งของเกณฑ์ตรวจรับ)

**ข้อมูลสังเคราะห์ขนาดสูงสุด:** 4 วิชา, 200 คน, 600 การลงทะเบียน (150 ต่อวิชา), 25 งานต่อวิชา และคะแนนเต็มทุกช่อง

**วัดเวลาของ:**
- `admin.data`
- `scores.save` (1 ช่อง และ 1 ห้องเต็ม)
- `grades.confirm` 150 คน
- `roster.import` 150 แถว
- `records.save`

**วิธีวัด:**
- รันใน local และวัดก่อน/หลัง B9
- ให้ Owner รันสคริปต์วัดบน GAS จริงหลัง Deploy
- รายงานเป็นตัวเลขให้ Owner ตัดสิน
- ถ้า `admin.data` ช้าเกินรับได้ ทางเลือกถัดไปคือโหลดเฉพาะวิชาที่เลือก (ไม่ทำในรอบนี้ถ้าตัวเลขรับได้)

## 9. เกณฑ์ตรวจรับ (OD11)

### Unit tests (`node --test`)

| กลุ่ม | วิธีย้าย |
|---|---|
| `grade-calculator`, `score-calculator`, `score-grid`, `roster-import`, `report-analytics`, `export-builder`, `export-serializer`, `validation`, `progress-core`, `navigation`, `router`, `theme`, `icons`, `public-icons`, `zones`, `chart-theme` | คัดลอกและปรับ path |
| `*-view`, `p08-views`, `progress-pages`, `login-view-model`, `student-lookup` | ปรับตัดส่วน publish/email |
| `*-service.test.js` (Firestore mock) | เขียนใหม่บน `tests/local-adapter.js` |
| `publish-*`, `firebase-config`, `auth-errors`, `backup-codec`, `deploy-preflight` | ตัด หรือแทนด้วย test ของ `client.js` |
| **ใหม่:** parity test | ผลของ `grade-calculator.js` ต้องตรงกับ `gas/domain.js calculateGrade` บนข้อมูลชุดเดียวกัน |
| **ใหม่:** หลายรายวิชาและการลงทะเบียน | ข้อมูลไม่ปนกันระหว่างวิชา; นักเรียน 1 คนอยู่ 2–4 วิชา; ปิดในวิชาเดียวไม่กระทบวิชาอื่น; ถอนออกไม่ได้เมื่อมีคะแนน; ยืนยันเกรดแยกวิชา; clone; นำเข้ารหัสที่มีอยู่แล้ว (ตรง/ไม่ตรง); Backup v2 |
| **ใหม่:** B9 | แต่ละ action อ่านเฉพาะแท็บในรายการ; ตรวจคำขอส่งซ้ำได้ถูกต้องเมื่ออ่าน AuditLogs เพียง 500 แถวท้าย |

### E2E (Playwright, รันกับโหมด `local-poc`)

seed สังเคราะห์ใน `tests/system-adapter.js` จะมีขนาดสูงสุดตาม OD14: 4 วิชา, 200 คน, 150 คนต่อวิชา และนักเรียนบางคนเรียนหลายวิชา

| Spec เดิม | การกระทำ |
|---|---|
| `bulk-selected-students` | ย้ายครบ (D023) |
| `teacher-core-workflow` | ตัดขั้น publish; เพิ่มขั้นสลับวิชา |
| `export-reports-backup` | ใช้รูปแบบ Backup ใหม่ |
| `loading-overlays-ui`, `teacher-progress` | ย้าย (UI13) และเพิ่มกรณีหน่วงเวลา 2.5 วินาที |
| `teacher-menu`, `zones`, `responsive-a11y`, `theme-a11y`, `motion-print`, `public-header-footer` | ย้าย; ค่าสีและ contrast เปลี่ยนตาม Figma |
| `student-lookup-and-teacher-auth`, `student-portal-ui` | ปรับเป็น Portal ON/OFF, login ด้วยรหัสผ่าน และนักเรียนที่เห็นหลายวิชา |
| `teacher-login-ui`, `teacher-ui-v2` | ปรับเป็นฟอร์มรหัสผ่านช่องเดียว |

**ตรวจรับเพิ่มเติม**
- ภาพหน้าจอทุกหน้า ทั้งโหมดกลางวันและกลางคืน ที่ความกว้าง 1280 และ 390 px
- ไม่มี console error
- ไม่มี scroll แนวนอนที่ 390 px
- เปรียบเทียบฟังก์ชันกับตาราง FAIL ของรายงาน GAS-03 re-audit ทีละข้อ
- รายงานผลการวัดความเร็วตามหัวข้อ 8.4

## 10. เปรียบเทียบ Dependencies (OD10)

### 10.1 ข้อเท็จจริงที่วัดจากระบบเดิม

ระบบเดิมโหลด `chart.js` และ `xlsx` **เฉพาะตอนที่ใช้** ด้วย `import()` ใน `reports.js`, `export.js` และ `students.js` จึงไม่ทำให้หน้าแรกหรือ Portal นักเรียนช้าลง

| ส่วน | ขนาดใน Build เดิม (gzip) | โหลดเมื่อไร |
|---|---|---|
| `chart.js` | 161 KB (55 KB) | เปิดหน้ารายงานครั้งแรก |
| `xlsx` (SheetJS) | 488 KB (157 KB) | นำเข้าไฟล์ Excel หรือส่งออก XLSX ครั้งแรก |
| ฟอนต์ Sarabun ไทย + ละติน 3 น้ำหนัก | รวมประมาณ 64 KB | เมื่อหน้ามีตัวอักษรนั้น (แบ่งตามชุดอักษร) |
| โค้ดหลักของระบบเดิม (`index`) | 183 KB (58 KB) | ทุกหน้า |

ระบบเดิมรับไฟล์รายชื่อ `.csv`, `.xlsx` และ **`.xls`** (Excel แบบเก่า)

ระบบปัจจุบันมีตัวเขียน XLSX ที่เขียนเองใน `src/files.js` ซึ่ง**เขียนได้อย่างเดียว อ่านไม่ได้** และนำเข้าได้เฉพาะ CSV

### 10.2 สามเรื่องที่ต้องเลือก

**ก. การนำเข้า/ส่งออก Excel**

| | A: ใช้ SheetJS (`xlsx`) | B: ไม่เพิ่ม Dependency |
|---|---|---|
| นำเข้า `.xlsx` | ได้ | ต้องเขียนตัวอ่านเองประมาณ 200 บรรทัด (แตก zip ด้วย `DecompressionStream` + อ่าน XML) |
| นำเข้า **`.xls`** | ได้ | **ไม่ได้** ครูต้องเปิดใน Excel แล้ว Save As เป็น `.xlsx` หรือ `.csv` ก่อน |
| ไฟล์ซับซ้อน (merge cell, สูตร, วันที่, หลายชีต) | รองรับ ผ่านการใช้งานจริงมามาก | ต้องทดสอบเอง อาจพลาดกับไฟล์จริงจากระบบโรงเรียน |
| ส่งออก XLSX | โค้ดเดิมใช้ได้ทันที | ใช้ตัวเขียนเดิมของระบบปัจจุบัน (ผ่านการตรวจแล้ว) ต้องดัดแปลงโค้ดเดิมเล็กน้อย |
| ความปลอดภัย/ดูแลรักษา | **ติดตั้งจาก `cdn.sheetjs.com` ไม่ใช่ npm** เพราะเวอร์ชันบน npm (0.18.5) เก่าและมีช่องโหว่ที่ประกาศแล้ว; `npm audit`/Dependabot ไม่เตือนอัปเดตให้ ต้องตามเอง; ไฟล์ที่อ่านเป็นไฟล์ของครูเอง ความเสี่ยงจึงต่ำ | ไม่มีภาระดูแล Package แต่ต้องดูแลโค้ดที่เขียนเอง |
| ตรงกับหลัก "ย้ายโค้ด ไม่เขียนใหม่" (OD08) | ตรง | ไม่ตรง: เขียนใหม่ส่วนอ่านไฟล์ |

**ข. กราฟในหน้ารายงาน**

| | A: ใช้ Chart.js | B: SVG เขียนเอง |
|---|---|---|
| ความเหมือนระบบเดิม | ย้ายโค้ดกราฟเดิมได้ทันที | เขียนกราฟแท่งใหม่ประมาณ 200–300 บรรทัด |
| Tooltip, responsive, ย่อขยาย | มีในตัว | ต้องทำเอง |
| การเข้าถึง (screen reader) | กราฟเป็น canvas ต้องมีตารางข้อมูลประกอบ (หน้ารายงานมีตารางอยู่แล้ว) | SVG ใส่ข้อความให้ screen reader ได้ง่ายกว่า |
| ธีมกลางวัน/กลางคืน | `chart-theme.js` เดิมใช้ต่อได้ | ใช้ CSS token ได้โดยตรง |
| ขนาด | +55 KB gzip เฉพาะหน้ารายงาน | ไม่เพิ่ม |
| ตรงกับ OD08 | ตรง | ไม่ตรง |

**ค. ฟอนต์ (D029: Inter / Sarabun / JetBrains Mono หรือ fallback ที่เหมาะสม)**

| | A: `@fontsource` | B: คัดลอกไฟล์ฟอนต์เองไว้ใน `public/fonts` | C: ใช้ฟอนต์ของเครื่อง |
|---|---|---|---|
| หน้าตา | เหมือนกันทุกเครื่อง | เหมือนกันทุกเครื่อง | ต่างกันตามเครื่อง (Windows = Leelawadee UI, Mac/iPhone = Thonburi, Android = Noto Sans Thai); การตรวจรอบนี้ก็พบว่าแสดงเป็น Leelawadee UI |
| ไฟล์ที่ผู้ใช้โหลด | เท่ากับ B | เท่ากับ A | 0 KB |
| เป็น Dependency หรือไม่ | ใช่ แต่ใช้ตอน Build เท่านั้น ไม่มีโค้ดทำงานในเบราว์เซอร์ | ไม่ใช่ | ไม่ใช่ |
| ดูแลรักษา | ตรึงเวอร์ชัน มีไฟล์ license และแบ่งชุดอักษรให้แล้ว | ต้องดาวน์โหลด แบ่งชุดอักษร และเก็บ license (OFL) เอง | ไม่มี |
| ตรงกับ D029 | ตรง | ตรง | ตรงตามข้อ "fallback" แต่ Design ตาม Figma จะเพี้ยนในบางเครื่อง |

### 10.3 แบบไหนสอดคล้องกับระบบเรามากกว่า

| เกณฑ์ของโครงการ | เอนไปทาง |
|---|---|
| OD08 ย้ายโค้ดเดิม ไม่ reverse engineer | A ทุกเรื่อง |
| D018 คงฟังก์ชันเดิมใน Scope (รวมการรับไฟล์ `.xls`) | A สำหรับ Excel |
| D024 Delivery First / No Scope Creep | A (เขียนโค้ดใหม่น้อยกว่า) |
| D024 Zero Cost | เท่ากัน (ทุกแบบฟรี) |
| คำสั่ง "ไม่เพิ่ม Dependencies" ใน Directive ตรวจสอบ | B/C |
| หน้าแรกและ Portal นักเรียนเร็ว | เท่ากัน เพราะ A โหลดเฉพาะตอนใช้ |
| ภาระดูแลระยะยาว | A ต้องตามอัปเดต SheetJS เอง; B ต้องดูแลโค้ดที่เขียนเอง |

**ข้อแนะนำของผม**
- **Excel: A** เหตุผลหลักคือการรับไฟล์ `.xls` และไฟล์จริงที่ซับซ้อนจากระบบโรงเรียน ซึ่ง B ทำไม่ได้หรือเสี่ยงพลาด แต่ถ้าครูได้ไฟล์รายชื่อเป็น `.xlsx` หรือ `.csv` ที่เรียบง่ายเสมอ B ก็ใช้ได้
- **กราฟ: A** เพื่อย้ายโค้ดเดิมได้ตรง ๆ แต่ B ก็เป็นทางเลือกที่สมเหตุสมผลถ้า Owner ให้น้ำหนักกับ "ไม่เพิ่ม Dependency" มากกว่า เพราะกราฟในหน้ารายงานเป็นกราฟแท่งธรรมดา
- **ฟอนต์: A** ไฟล์ที่ผู้ใช้โหลดเท่ากับ B ทุกประการ แต่ดูแลง่ายกว่า C ไม่แนะนำ เพราะ Design จะไม่ตรง Figma

**ผลการตัดสิน:** Owner เลือก A ทั้ง 3 เรื่อง (OD10)

## 11. ลำดับการทำงาน (รอบเดียว ไม่แบ่ง Phase)

1. บันทึก OD08–OD14 ลง DECISIONS.md (OD14 แทนตัวเลขใน D007) และอัปเดต PROJECT_STATE.md / HANDOFF.md ว่า GAS-03 ถูกเปิดใหม่ (โดยไม่ทับการแก้ไขที่ Owner ค้างไว้ในสองไฟล์นั้น)
2. Backend B1–B9 พร้อม unit tests, seed ขนาดสูงสุด และสคริปต์วัดความเร็ว (วัดก่อนและหลัง B9)
3. `src/api/*`, auth, Store และตัวเลือกรายวิชา
4. คัดลอก utils/components แล้วรัน unit tests เดิม
5. ย้ายหน้าเรียงตามลำดับการใช้งาน: login → dashboard → settings (รายวิชา) → students → assessments → score-entry → reports → export → student portal → privacy
6. Styles ตาม Figma
7. ย้าย E2E และรันครบ ถ่ายภาพหน้าจอ แล้วตรวจไม่ให้มีข้อมูลจริงหรือ config หลุดเข้า Repo (grep หา apiKey, firebase, อีเมล และ `@`)
8. รายงานผลพร้อมภาพหน้าจอ แล้วหยุดรอ Owner ตรวจ **ไม่ Commit, Push หรือ Deploy จนกว่า Owner อนุญาต**

**ขนาดงานโดยประมาณ:**
- คัดลอก/ปรับประมาณ 18,000 บรรทัด
- เขียนใหม่ประมาณ 2,200 บรรทัด (services, api, auth, ตัวเลือกวิชา, การลงทะเบียน)
- Backend ประมาณ 500 บรรทัด (B1–B9) และ tests ที่ต้องปรับ

## 12. ความเสี่ยง

| ความเสี่ยง | การรับมือ |
|---|---|
| โค้ดเดิมผูกกับ Firestore หรือรายวิชาเดียวลึกกว่าที่เห็น | แยกการเรียกผ่าน `services/*` เท่านั้น; ตอนท้าย grep `firebase` และ `VITE_ACTIVE_COURSE_ID` ต้องไม่เหลือ |
| ข้อมูลปนกันระหว่างวิชา | test หลายรายวิชา (หัวข้อ 9) |
| ผลคำนวณเกรดฝั่ง Client ไม่ตรงกับ Server | parity test |
| การบันทึกคะแนนยังต้องอ่านแท็บ Scores ทั้งแท็บ (สูงสุดประมาณ 15,000 แถว) | B9 ลดการอ่านแท็บอื่นและ AuditLogs; วัดจริงตาม 8.4 และรายงานตัวเลข |
| การเปลี่ยน Schema (B8) กระทบการตรวจข้อมูลหลายจุดใน Backend | test การลงทะเบียน (หัวข้อ 9) และรัน test เดิมของ Backend ให้ผ่านทั้งหมด |
| Sheet ทดสอบเดิมใช้กับ Schema ใหม่ไม่ได้ | Owner ล้างแล้ว Initialize ใหม่ตาม SETUP_GUIDE (มีเพียงข้อมูลสังเคราะห์) และจะเพิ่มขั้นตอนนี้ใน SETUP_GUIDE |
| การคัดลอกเข้า Repo Public | ขั้นที่ 7 ในหัวข้อ 11 และใช้เฉพาะข้อมูลสังเคราะห์ |
| ขนาดงานใหญ่ในรอบเดียว | ทำตามลำดับและรัน test ทุกขั้น; ถ้าพบสิ่งที่ต้องตัดสินใจนอกแผนจะหยุดถาม Owner |

## 13. สรุปสถานะการอนุมัติ

**อนุมัติแล้ว**
- OD08–OD12 และ OD14
- ข้อจำกัดใน OD13 (Portal และ Backup ของทั้งระบบ)
- Dependencies ทางเลือก A
- Backend B1–B7 (B1 ปรับเป็น 4,000 รายการ, B2 เพิ่ม `courseId`, B3 ขยายเป็นหลายวิชา ตามขนาดและ Schema ใหม่)

**รอ Approve**
1. Schema การลงทะเบียนรายวิชาแบบ ข. (หัวข้อ 4.2) และ B8 รวมถึงการเปลี่ยน Backup เป็น `schemaVersion: 2` และการล้าง Sheet ทดสอบเดิม
2. B9 อ่านเฉพาะแท็บที่ใช้ และ AuditLogs 500 แถวท้าย (หัวข้อ 8)
3. แผนทั้งฉบับนี้ เพื่อเริ่มงานตามหัวข้อ 11 ในรอบเดียว
