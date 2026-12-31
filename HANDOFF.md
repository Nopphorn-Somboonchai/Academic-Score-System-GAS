# ส่งต่องานจาก GAS-04 ไป GAS-05

## แผน GAS-05 ที่เจ้าของกำหนด (12 ธันวาคม 2569)

ตามคำสั่งเจ้าของ ให้ทำ **GAS-05.01 Environment & Hosting** ให้จบในเฟสเดียวและหยุดก่อน 05.02 รายการตรวจด้านล่างเป็นเกณฑ์ปิด 05.01 ร่วมกัน

| งานหรือจุดอนุมัติ | ผลที่ต้องได้ก่อนเดินหน้าตามลำดับ |
| --- | --- |
| **GAS-05.01 Environment & Hosting** | **CLOSED — PASS** วันที่ตรวจรับ 12 ธันวาคม 2569 ใช้ Apps Script HTML Service สำหรับชุดทดสอบข้อมูลสมมติและ GitHub Pages สำหรับตรวจการเชื่อมต่อ |
| **GAS-05.02 Full API Integration** | **CLOSED — PASS WITH NOTES** วันที่ 13 ธันวาคม 2569 เจ้าของยืนยันผลบน `/dev` ครบ หมายเหตุคือ GAS-BUG-001 ส่งต่อ 05.03 และ GAS-FR-001 เป็นงานอนาคต |
| **GAS-05.03 Teacher Functional Test** | **CLOSED — PASS WITH NOTES** วันที่ 13 ธันวาคม 2569 OWNER UI ACCEPTANCE 10/10, GAS-BUG-001 FIXED & VERIFIED, GAS-BUG-002 NOT REPRODUCIBLE ไม่แก้ซอร์ส, GAS-FR-001 เป็นงานอนาคต |
| ◆ **OWNER UI ACCEPTANCE** | **PASS 10/10** บันทึกเมื่อ 13 ธันวาคม 2569 |
| **GAS-05.04 Student Portal & Security** | **CLOSED — PASS WITH NOTES** วันที่ 13 ธันวาคม 2569 Owner Live Verification 9/9 Portal OFF แก้ GAS-BUG-003 SEC-01 ยอมรับความเสี่ยง (OD15) SEC-02 คงนโยบายเดิม (OD16) SEC-03–05 เป็นความเสี่ยงคงเหลือ |
| ◆ **OWNER DECISIONS OD18–OD19** | อนุมัติ 13 ธันวาคม 2569 ย้ายหน้าเว็บใช้งานจริงไป Vercel Hobby และเหลือสองเฟสด้านล่าง [ทะเบียนการตัดสินใจ](DECISIONS.md) |
| **GAS-05.05+05.06 Migration & Readiness** | **IMPLEMENTED LOCALLY — WAITING FOR OWNER COMMIT APPROVAL** แก้ `src/api/config.js` และ `vite.config.js` ปรับเอกสารห้าไฟล์ ทดสอบในเครื่องผ่าน จากนั้นเจ้าของตั้ง Backend บนชีตทดลอง ตั้ง Vercel ตรวจ R1–R10 และทดลองหนึ่งห้อง P1–P4 ตาม [คู่มือหัวข้อ 11 ก–ค](SETUP_GUIDE.md#11-ส่งมอบรุ่น-10-บน-vercel-ทดลองแบบจำกัดและเปิดใช้งานจริง) ผ่านครบแล้วปิดเฟสทันที |
| ◆ **OWNER PRODUCTION APPROVAL** | เจ้าของพิจารณาผล R1–R10 และ P1–P4 รวมเงื่อนไข Vercel Hobby และ Privacy Gate (GAS-OD15) แล้วอนุมัติการเปิดใช้งานจริงก่อนเริ่ม 05.07 |
| **GAS-05.07 Production & Handover** | ระงับ Full API เปลี่ยนเป็นชีตจริงและรหัสผ่านใหม่ตามลำดับในคู่มือหัวข้อ 11 ง ตรวจ S1–S4 ติดป้าย `v1.0` ส่งมอบและเปิดช่องทางรับแจ้ง Bug ย้อนกลับตามหัวข้อ 11 จ |
| ◆ **PROJECT CLOSED — V1.0** | ปิดโครงการเมื่อ 05.07 ผ่านและบันทึกหลักฐานกับสถานะส่งมอบครบ |

ใช้ขนาดทดสอบตาม GAS-OD14 สูงสุด 4 รายวิชา ไม่เกิน 150 คนต่อวิชา รวมไม่เกิน 200 คน ใช้ข้อมูลสมมติในงานของผู้ช่วย และขออนุมัติจากเจ้าของก่อน Commit, Push หรือ Deploy ตาม [คำสั่งโครงการ](AGENTS.md) และ [ทะเบียนการตัดสินใจ](DECISIONS.md)

### เกณฑ์ปิด GAS-05.01 Environment & Hosting

- บันทึกโฮสต์ที่ใช้ทดสอบระบบเต็มรูปแบบและข้อจำกัดสำหรับโฮสต์ใช้งานจริง โดยแยกขอบเขตการตรวจการเชื่อมต่อ การทดสอบข้อมูลสมมติ และการเปิดใช้งานจริง หากต้องการใช้ GitHub Pages กับรหัสผ่าน โทเคน หรือคะแนน ให้เก็บคำตอบจาก GitHub Support ที่ครอบคลุมกรณีนั้นก่อนเปิดใช้ ระหว่างรอให้ใช้ Pages สำหรับ `app.info` เท่านั้น หากเลือกโฮสต์อื่น ให้บันทึกเหตุผล หลักฐานเรื่องนโยบาย และวิธีจำกัดสิทธิ์
- เจ้าของตั้งค่า Google ด้วยตนเองตาม [คู่มือติดตั้งภาษาไทย](SETUP_GUIDE.md) ตรวจว่า Apps Script ที่ใช้ทดสอบระบบแยกจากปลายทาง Pages ใช้ Sheets ส่วนตัวที่มีข้อมูลสมมติและสิบแท็บ ใช้ `TEST_MODE=isolated` เฉพาะโครงการทดสอบ และ Portal เริ่มที่ OFF ตรวจการเข้าถึงชีตจากหน้าต่างไม่ระบุตัวตนและบันทึกผล `initializeDatabase` กับ `runSyntheticDiagnostics` ของชุดที่จะใช้ทดสอบ
- ยืนยันรายการค้างจากการตรวจการเชื่อมต่อ ได้แก่ Script Properties ของปลายทาง Pages ว่างจริง และสถานะ `GAS_TRANSPORT_URL` ใน Actions Variables กับผลรันเวิร์กโฟลว์ตามการอนุมัติ ตรวจจากเบราว์เซอร์ว่าอ่าน `app.info` หลังเปลี่ยนเส้นทางได้และคำสั่งนอกขอบเขตถูกปฏิเสธด้วย `TRANSPORT_ONLY` ตรวจเส้นทางจากโฮสต์ทดสอบที่เลือกไปยัง GAS โดยใช้คำขอตรวจการเชื่อมต่อก่อนเปิดคำสั่งระบบใน 05.02
- จดแหล่งหลักฐาน วันที่ รุ่นที่ตรวจ และผลผ่านหรือค้างลงในสถานะโครงการ ใช้ชื่อการตั้งค่าและรหัสผลลัพธ์โดยไม่บันทึกรหัสผ่าน โทเคน ค่าการตั้งค่าส่วนตัว หรือข้อมูลนักเรียนลงใน Git, URL, บันทึก หรือไฟล์ build เมื่อโฮสต์และการตรวจจริงผ่านครบ ให้ปิด 05.01 ครั้งเดียวและส่งหลักฐานต่อ 05.02 หากข้อใดยังค้าง ให้คงสถานะ 05.01 พร้อมระบุผู้ดำเนินการและสิ่งที่ต้องยืนยัน

### ส่งต่องาน GAS-05.01

**CLOSED — PASS** เจ้าของยืนยันผล `/dev` ผ่าน API รุ่น 1 หัวตาราง 10/10 และ Portal ปิด ชุดวินิจฉัยผ่าน และ Google บังคับ Sign in เมื่อเปิดทั้ง `/dev` และชีตโดยไม่ลงชื่อเข้าใช้ เจ้าของยืนยันว่า Script Properties ของปลายทาง Pages ว่าง หลักฐานการเชื่อมต่อจาก Edge และงาน GitHub Actions เดิมผ่านแล้ว [สถานะโครงการ](PROJECT_STATE.md) [ผล GitHub Actions](https://github.com/Nopphorn-Somboonchai/Academic-Score-System-GAS/actions/runs/48929157820)

เจ้าของ Push คอมมิตปิด GAS-05.01 `aaa9bc2` แล้ว ยืนยันจาก `origin/main` เมื่อ 13 ธันวาคม 2569 เอกสารบันทึกสถานะหลัง Push อยู่ในเครื่อง

### ส่งต่องาน GAS-05.02

**CLOSED — PASS WITH NOTES** เจ้าของยืนยันเมื่อ 13 ธันวาคม 2569 ว่า Reload แล้ว Login ใหม่พบข้อมูลเดิม, Logout ผ่าน, คำขอ `admin.data` ที่ไม่มีโทเคนผ่าน `google.script.run` ในบริบท `userHtmlFrame` ได้ `UNAUTHORIZED` และ `/dev` ใน Incognito ถูกบังคับ Sign in ผลหน้าเว็บ การเข้าสู่ระบบ แดชบอร์ด การอ่านเขียน Sheets และ Portal OFF ยืนยันไว้ก่อนแล้ว ไม่ต้องตรวจ 05.02 ซ้ำ [สถานะโครงการ](PROJECT_STATE.md)

### ขยายอายุเซสชันครูเป็น 10 ชั่วโมง (31 ธันวาคม 2569)

**COMMITTED & PUSHED BY OWNER APPROVAL (NOT DEPLOYED)** ตาม GAS-OD20 แก้ `gas/auth.js` และชุดทดสอบ รายละเอียดและผลตรวจอยู่ใน PROJECT_STATE.md งานที่เหลือของเจ้าของ: วาง `dist-gas/Code.gs` ในโครงการ Apps Script ที่ใช้งาน และออก **New version** บน deployment เดิม (การ Push ไป Vercel ไม่อัปเดต Backend) จากนั้นเข้าสู่ระบบใหม่ และตรวจว่าใช้งานเกิน 15 นาทีแล้วยังบันทึกได้ ย้อนกลับโดยเลือกรุ่นก่อนหน้าใน Manage deployments

### เพิ่ม Checklist เลือกนักเรียนหลายคนเพื่อปิด/ถอน/เปิดใช้งานในรายวิชาแบบกลุ่ม (31 ธันวาคม 2569)

**COMMITTED & PUSHED BY OWNER APPROVAL (NOT DEPLOYED)** งานแยกฝั่งหน้าเว็บ ไม่เปลี่ยนสถานะหรือ Roadmap ของ GAS-05.05+05.06 ไม่แก้ Backend `gas/` เพิ่ม Checklist ในตารางทะเบียนนักเรียน (จำรายการข้ามตัวกรองภายในรายวิชาเดียวกัน), แถบทำรายการแบบกลุ่มตรึงด้านล่าง (`ปิดในรายวิชา`, `ถอนออกจากรายวิชา`, `เปิดใช้งานในรายวิชา`, คง `ออกจากโรงเรียน` ไว้ทำทีละคน) และกล่องยืนยันแสดงรายชื่อทั้งหมดพร้อมคัดกรองคนที่มีคะแนนในกรณีถอนออกและปุ่มสลับไป `ปิดในรายวิชา` (`src/services/student-service.js`, `src/pages/students.js`, `src/styles/pages.css`, `src/styles/print.css`) พร้อม Unit/E2E tests (`tests/unit/roster-bulk.test.js`, `tests/e2e/workflow.spec.js`) ผลตรวจ: `npm.cmd test` 229/229, `npm.cmd run test:browser` 18/18 (ข้ามชุดถ่ายภาพ 9), Build ทั้ง 5 ชุดผ่าน (`dist-gas/Code.gs` SHA-256 คงเดิม) รายละเอียดและข้อจำกัดอยู่ใน [สถานะโครงการ](PROJECT_STATE.md) ยังไม่ได้ Deploy

### อัปเดตโลโก้ทั้งระบบตามภาพใหม่ (31 ธันวาคม 2569)

**COMMITTED & PUSHED BY OWNER APPROVAL (NOT DEPLOYED)** งานแยกฝั่งหน้าเว็บ ไม่เปลี่ยนสถานะหรือ Roadmap ของ GAS-05.05+05.06 อัปเดตไอคอนทั้งหมดใน `public/` (`favicon.ico`, `favicon-32x32.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`, `manifest.webmanifest`), `src/assets/brand-icon.png` และเพิ่มการแสดงโลโก้ภาพในหน้าโหลดเต็มจอ (`src/components/loading-host.js`, `src/auth/teacher-runtime.js`, `src/main.js`, `src/styles/design.css`) ผลตรวจ: `npm.cmd test` 222/222, `npm.cmd run test:browser` 17/17 (ข้ามชุดถ่ายภาพ 9), Build ทั้ง 5 ชุดผ่าน (`dist-gas/Code.gs` SHA-256 คงเดิม) รายละเอียดและข้อจำกัดอยู่ใน [สถานะโครงการ](PROJECT_STATE.md) ยังไม่ได้ Deploy

### ขยายความสูงตารางกรอกคะแนนลงด้านล่าง 20 / 30 / 50 คน (30 ธันวาคม 2569)

**COMMITTED & PUSHED BY OWNER APPROVAL (NOT DEPLOYED)** งานแยกฝั่งหน้าเว็บ ไม่เปลี่ยนสถานะหรือ Roadmap ของ GAS-05.05+05.06 เพิ่มแถบปุ่มแคปซูล `20 คน / 30 คน / 50 คน` (ค่าเริ่มต้น `20 คน`, จำค่าใน `localStorage` คีย์ `kt-score-table-rows`) เหนือตารางบันทึกคะแนนใน `src/components/score-table.js`, `src/pages/score-entry.js`, `src/styles/pages.css` และ `src/styles/print.css` พร้อม Unit/E2E tests ผลตรวจ: `npm.cmd test` 222/222, `npm.cmd run test:browser` 17/17 (ข้ามชุดถ่ายภาพ 9), Build ทั้งสี่ชุดผ่าน (`dist-gas/Code.gs` SHA-256 คงเดิม) รายละเอียดและข้อจำกัดอยู่ใน [สถานะโครงการ](PROJECT_STATE.md) ยังไม่ได้ Deploy

### ไอคอนเว็บแอป Academic Score (14 ธันวาคม 2569)

**IMPLEMENTED LOCALLY — WAITING FOR OWNER APPROVAL** งานแยก ไม่เปลี่ยนสถานะหรือ Roadmap ของ GAS-05.05+05.06 เพิ่มไอคอนและ `manifest.webmanifest` ใน `public/` ลิงก์ใน `index.html` ไอคอนที่หัวเว็บ (`src/assets/brand-icon.png`, `src/main.js`, `src/styles/design.css`) และ `publicDir: false` ใน `gas/vite.config.js` ผลตรวจและข้อจำกัดอยู่ใน [สถานะโครงการ](PROJECT_STATE.md) ภาพต้นฉบับสองไฟล์ที่รากคลังยังไม่ถูกติดตามใน Git

### ส่งต่องาน GAS-05.05+05.06 Migration & Readiness

**IMPLEMENTED LOCALLY — WAITING FOR OWNER COMMIT APPROVAL (13 ธันวาคม 2569)** ตาม GAS-OD18 และ GAS-OD19 ยังไม่ได้ Commit, Push หรือ Deploy Portal ยังปิด ผลทดสอบและรายละเอียดอยู่ใน [สถานะโครงการ](PROJECT_STATE.md)

- **แก้ซอร์สสองไฟล์** `src/api/config.js` เปิดแอปเต็มรูปแบบบน production build เฉพาะเมื่อ `VITE_FULL_APP=true` และ `VITE_GAS_TRANSPORT_URL` ผ่านการตรวจรูปแบบ URL `/exec` เดิม นอกนั้นเป็น Transport-only ตามเดิม `vite.config.js` ใช้ base `/` เมื่อ build บน Vercel (`VERCEL=1`) และคง `/Academic-Score-System-GAS/` สำหรับกรณีอื่น ไม่แก้ Backend, Auth, Schema หรือ UI
- **ผลในเครื่อง** Node 220/220, Edge 16/16 (ข้ามชุดถ่ายภาพ 9), Build ทั้งสี่ชุดผ่าน และตรวจหน้าเว็บแบบ Vercel ใน Edge กับ API จำลองผ่าน 22/22
- **Backend สำหรับ Deploy** `dist-gas/Code.gs` จากรอบนี้มี GAS-BUG-003 และ `doPost`
- **ไฟล์สำรองสมมติขนาด OD14** อยู่ที่ `audit/v1.0-pilot/synthetic-backup-od14.json` ในเครื่องเท่านั้น (Git ไม่ติดตาม) ใช้กับ R7 และการทดลอง
- **สิ่งที่เจ้าของต้องทำต่อ** อนุมัติ Commit และ Push แล้วทำคู่มือหัวข้อ 11 ก–ค ส่งผล R1–R10 ค่า S และผล P1–P4

### เตรียมส่งมอบรุ่น 1.0 (บันทึกก่อน GAS-OD18)

ข้อความด้านล่างเป็นสถานะก่อนเจ้าของเลือก Vercel P1 และ P2 ปิดด้วย GAS-OD18 ส่วน P3 วัดในการทดลองของ 05.05+05.06

**WAITING FOR OWNER DECISION P1–P3 (13 ธันวาคม 2569)** ไม่มีการแก้ซอร์ส Blocker คือโฮสต์ใช้งานจริง (P1) สิทธิ์ `MYSELF` ที่นักเรียนเปิดไม่ได้ (P2) และเวลาค้นบน GAS จริงที่ยังไม่รู้ (P3) รายละเอียดและผลจำลองอยู่ใน [สถานะโครงการ](PROJECT_STATE.md) ขั้นตอนทดลอง เปิดใช้งาน และย้อนกลับอยู่ใน [คู่มือหัวข้อ 11](SETUP_GUIDE.md#11-ส่งมอบรุ่น-10-บน-vercel-ทดลองแบบจำกัดและเปิดใช้งานจริง) Portal ยังปิด ห้ามใช้ข้อมูลจริงจนกว่าเจ้าของอนุมัติเปิดใช้งาน

### ส่งต่องาน GAS-05.04

**CLOSED — PASS WITH NOTES (13 ธันวาคม 2569)** เจ้าของตรวจบน `/dev` ผ่าน 9/9 รายการ แถว `system` ใน `Settings` ยืนยัน `portalEnabled=false` และ `restoring=false` Portal ปิดอยู่ ยังไม่ได้ Commit, Push หรือ Deploy และยังไม่เริ่ม GAS-05.05 ซึ่งต้องได้รับอนุมัติจากเจ้าของก่อน

- **ผลในเครื่อง** Node 220/220, Build ทั้งสี่ชุดผ่าน, Edge 16/16 ทั้งที่เก็บข้อมูลในหน่วยความจำและบนอะแดปเตอร์ Sheets, `Application.html` ใน iframe จำลองผ่านทั้งชุดเดิมและชุด Portal ใหม่ ชุดทดสอบใหม่ `tests/portal-security.test.js` ครอบคลุม Portal ความเป็นส่วนตัว สิทธิ์ เซสชัน การล็อกรหัสผ่าน Fail Closed การกู้คืน และ OD03
- **GAS-BUG-003 FIXED** บทที่ปิดใช้งานแต่ยังมีรายการประเมิน active แสดงรหัสภายในแทนชื่อบทใน Portal แก้ใน `publicLookup` ของ `gas/application.js`
- **OWNER DECISIONS (13 ธันวาคม 2569)** SEC-01 ACCEPTED RESIDUAL RISK ตาม [GAS-OD15](DECISIONS.md) คงการค้นด้วยเลขประจำตัวอย่างเดียว ไม่เพิ่ม PIN, Rate Limiting หรือการยืนยันตัวนักเรียน และไม่ถือเป็นการอนุมัติด้านกฎหมายหรือความเป็นส่วนตัวของโรงเรียน SEC-02 KEEP EXISTING POLICY ตาม [GAS-OD16](DECISIONS.md) ไม่แก้ซอร์ส ไม่ได้รันทดสอบซ้ำเพราะไม่มีการแก้ รายละเอียดอยู่ใน [สถานะโครงการ](PROJECT_STATE.md)
- **ก่อนใช้ข้อมูลจริง** ให้ผู้รับผิดชอบของโรงเรียนพิจารณาความเสี่ยงของ GAS-OD15 ด้านกฎหมายและความเป็นส่วนตัว เปิด Portal เฉพาะช่วงที่ใช้ และปิด Portal ก่อนเปิดห้องหรือรายวิชาอีกครั้งตาม GAS-OD16 รายละเอียดอยู่ใน [สถานะโครงการ](PROJECT_STATE.md)
- **Commit** ไฟล์แปดไฟล์ตามรายการใน [สถานะโครงการ](PROJECT_STATE.md) รอคำอนุมัติจากเจ้าของ

### ส่งต่องาน GAS-05.03

**CLOSED — PASS WITH NOTES (13 ธันวาคม 2569)** GAS-BUG-002 ปิดเป็น NOT REPRODUCIBLE หลังเจ้าของตรวจซ้ำบน `/dev` ผ่าน ไม่ได้แก้ซอร์ส ข้อความด้านล่างเป็นบันทึกก่อนปิด

**อัปเดต 13 ธันวาคม 2569 — WAITING FOR OWNER DIAGNOSTIC (GAS-BUG-002)** เจ้าของตรวจรับหน้าจอครูบน `/dev` ผ่าน 10/10 และยืนยัน GAS-BUG-001 แสดงประวัติจริงแล้ว บันทึกเป็น VERIFIED — CLOSED

GAS-BUG-002 ยังทำซ้ำไม่ได้ในเครื่อง ทั้งแอปในเครื่อง การไล่ความกว้าง 360–1440 พิกเซล และ `Application.html` ใน iframe sandbox คลิกโลโก้แล้วกลับ `#/teacher` ทุกครั้ง จึงยังไม่แก้โค้ดตามเงื่อนไขให้ยืนยันสาเหตุก่อน เจ้าของรันคำสั่งตรวจหนึ่งชุดตาม [คู่มือหัวข้อ 9 ส่วน GAS-BUG-002](SETUP_GUIDE.md#ตรวจ-gas-bug-002--คลิกโลโก้แล้วไม่กลับแดชบอร์ด) และบอกหน้าที่เปิดอยู่ตอนคลิก จากนั้นผู้ช่วยแก้ เพิ่ม Regression Test และส่งให้เจ้าของตรวจเฉพาะข้อนี้ก่อนปิด 05.03 รายละเอียดอยู่ใน [สถานะโครงการ](PROJECT_STATE.md)

ส่วนด้านล่างเป็นสถานะก่อนเจ้าของตรวจรับหน้าจอ

**WAITING FOR OWNER UI ACCEPTANCE** Commit และ Push ตามอนุมัติของเจ้าของ ยังไม่ Deploy และยังไม่เริ่ม GAS-05.04

- **GAS-BUG-001 แก้แล้วในเครื่อง** `recent()` ใน `gas/database.js` อ่านย้อนจากท้ายกริดจนพบข้อมูล แทนการถือว่าแถวสุดท้ายของกริดคือข้อมูล ไม่พบ Blocker ด้านความปลอดภัยหรือความถูกต้องของข้อมูล รายละเอียดและผลทดสอบอยู่ใน [สถานะโครงการ](PROJECT_STATE.md)
- **ทดสอบงานครู** Node 204/204 และ Edge 15/15 ทั้งบนที่เก็บข้อมูลในหน่วยความจำและบนอะแดปเตอร์ Sheets ตัวจริงกับชีตจำลอง (`SYNTHETIC_STORE=sheets`) ข้ามชุดถ่ายภาพ 9 รายการตามค่าปริยาย
- **สิ่งที่เจ้าของต้องทำ** แทน `Code.gs` บน `/dev` แล้วตรวจประวัติการใช้งานและหน้าจอครูตาม [คู่มือหัวข้อ 9](SETUP_GUIDE.md#9-ตรวจรับหน้าจอครูสำหรับ-gas-0503) คง Portal OFF ห้ามกดกู้คืนบนชีตทดสอบ และส่งผลผ่านหรือไม่ผ่านรายแถว
- **GAS-FR-001 จดจำรหัสผ่าน** บันทึกเป็น Future Enhancement ไม่ Implement ห้ามเก็บรหัสผ่านแบบ Plaintext ใน Local Storage

ไฟล์ที่แก้ในรอบ 05.03 คือ `gas/database.js`, `tests/fake-sheets-service.js` (ใหม่), `tests/sheets-store.test.js`, `tests/system-adapter.js`, `tests/e2e/gas-html-app.spec.js`, `tests/e2e/workflow.spec.js`, `SETUP_GUIDE.md`, `PROJECT_STATE.md` และ `HANDOFF.md`

**Commit — เจ้าของอนุมัติ Commit และ Push เมื่อ 13 ธันวาคม 2569** รวมงาน 05.02 และ 05.03 ในคอมมิตเดียว ผล OWNER UI ACCEPTANCE ยังรอเจ้าของ ไม่รวม Deploy หรือการเริ่ม GAS-05.04

## หลักฐานส่งต่อจาก GAS-04

**GAS-04 ปิดงานพัฒนาและการประกันคุณภาพทางเทคนิคแล้ว (CLOSED — PASS WITH NOTES)** ผลทดสอบจริง 31/31 รายการผ่าน โดยมี `UNAVAILABLE` เมื่อส่งคำขอเขียนคะแนนพร้อมกันที่ระดับ 20 และ 30 รายการ ข้อมูลถูกต้องครบทั้งสามระดับ ผลรวม `PASS_WITH_LOAD_NOTES` [ผลและเวลาที่วัดได้](PROJECT_STATE.md)

ณ จุดปิด GAS-04 คอมมิตแก้ GAS คือ `93c0e2c` และหน้าเว็บทดสอบใช้คอมมิต V6 `d79dec8` ผลการยืนยันสิทธิ์มาจากเว็บแอป GAS ที่ให้เฉพาะเจ้าของเข้าถึงและใช้ชีตสมมติส่วนตัว [คู่มือติดตั้งภาษาไทย](SETUP_GUIDE.md)

## ข้อความสำหรับถาม GitHub Support

> โครงการการศึกษาใช้ GitHub Pages ฟรีเป็นหน้าเว็บ และใช้ Google Apps Script กับ Google Sheets ส่วนตัวเป็นระบบเบื้องหลัง เบราว์เซอร์จะส่งรหัสผ่านผู้ดูแลตรงไปยัง Apps Script ผ่าน HTTPS และรับโทเคนอายุสั้น หน้านักเรียนจะส่งรหัสนักเรียนและแสดงคะแนนรายบุคคล ขอให้ช่วยยืนยันว่ากรณีใดทำได้ตามข้อกำหนด GitHub Pages โดยแยกกรณีรหัสผ่านและข้อมูลนักเรียนจริง กรณีรหัสผ่านกับโทเคนสมมติ และการทดสอบการเชื่อมต่อที่ไม่มีข้อมูลอ่อนไหว

ยังไม่มีหมายเลขคำร้องหรือคำตอบจากผู้ให้บริการ ส่งข้อความได้จากบัญชีเจ้าของที่ [GitHub Support](https://support.github.com/contact) ขณะรอคำตอบให้ใช้ GitHub Pages ตรวจการเชื่อมต่อเท่านั้น [ข้อจำกัด GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits#usage-limits)

ขอบเขตคอมมิตปิด GAS-04 มีเพียง `PROJECT_STATE.md` และ `HANDOFF.md` เก็บไฟล์หลักฐานฉบับเต็มไว้ในเครื่องและใช้ผลสรุปในเอกสาร

## ส่งต่องาน GAS-03 รอบใหม่ (ย้ายหน้าจอจากระบบเดิม) — รอเจ้าของตรวจ

ทำครบตามแผนฉบับปรับปรุง 3 ในเครื่องแล้ว ยังไม่ Commit, Push หรือ Deploy และยังไม่เริ่ม GAS-05 ผลตรวจและข้อจำกัดอยู่ใน [สถานะโครงการ](PROJECT_STATE.md) ภาพหน้าจออยู่ที่ `audit/gas-03-reaudit/port/`

สิ่งที่เจ้าของต้องตัดสินใจหรือทำต่อ
1. ตรวจภาพหน้าจอและลองใช้ในเครื่องด้วย `npm.cmd run dev` (ตั้ง `POC_PASSWORD` ก่อน)
2. อนุญาตหรือไม่ให้ Commit ชุดนี้ (ไฟล์ใหม่จำนวนมากใน `src/`, `tests/unit/`, `tests/e2e/`, `scripts/measure-speed.js` และ dependencies ใหม่)
3. ก่อนทดสอบบน Google ต้องล้างสเปรดชีตทดสอบเดิมและเริ่มต้นใหม่ เพราะโครงสร้างข้อมูลและไฟล์สำรองเปลี่ยนเป็นรุ่น 2 ขั้นตอนอยู่ใน [คู่มือติดตั้ง](SETUP_GUIDE.md)
4. ตัดสินว่า ExportPresets จะผูกกับรายวิชา (แบบที่ทำ) หรือเป็นของทั้งระบบตามแผนเดิม

การตัดสินใจของเจ้าของ 2026-12-11
- ExportPresets ผูกกับรายวิชาตามที่ทำไว้ แก้แผนข้อ 4.3.8 ให้ตรงแล้ว (ข้อ 4 ข้างบนปิดแล้ว)
- ทดลองในเครื่องด้วย `npm.cmd run dev` ก่อน การทดสอบบน Google รอขั้นถัดไปหลังได้รับอนุญาต Commit

บันทึกส่งต่อ 2026-12-12 ก่อน GAS-05.01
- สถานะ: `main` และ `origin/main` อยู่ที่ `f66a198` Pages เผยแพร่หน้าเว็บรุ่นใหม่แล้ว ปลายทางการเชื่อมต่อตอบ `app.info` และ `TRANSPORT_ONLY` ถูกต้อง รายละเอียดใน PROJECT_STATE.md หัวข้ออัปเดต 2026-12-12
- แก้ SETUP_GUIDE.md: ส่วนล้างสเปรดชีตข้อ 5, หัวข้อ 4 ข้อ 5–7 และแถวแก้ปัญหา Variables/Secrets ให้ตรงกับโค้ดรุ่น `f66a198` รอเจ้าของตรวจ
- ไม่ได้แก้ Source Code ไม่ได้ Commit, Push หรือ Deploy ไม่ได้เริ่ม GAS-05

รายการค้าง ณ จุดส่งต่อก่อน GAS-05.01
1. ตรวจการแก้ SETUP_GUIDE.md, PROJECT_STATE.md และ HANDOFF.md แล้วอนุญาต Commit หรือสั่งแก้
2. ยืนยันว่าตั้ง `GAS_TRANSPORT_URL` ใน Variables และสั่งงาน `GAS-01 synthetic Pages PoC` ใหม่แล้ว
3. เลือกแนวทาง Hosting (A/B/C) ก่อนพิจารณาอนุมัติ GAS-05
4. ทำรายการตรวจที่ค้างในหัวข้อ 5 ของ SETUP_GUIDE (หน้าต่างไม่ระบุตัวตน, Script Properties ของโครงการปลายทางว่าง)
