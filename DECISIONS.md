# Approved project decisions

ทะเบียนนี้บันทึก Final Approved Project Plan V5 และ Owner Decisions เพิ่มเติม ทุกข้อมีสถานะ **APPROVED** ข้อจำกัดช่วงเริ่มต้นเป็นบันทึกตามลำดับเวลา การอนุมัติภายหลังมีผลตามขอบเขตที่ Owner ระบุ

## V5 approved decisions

| ID | Approved decision |
|---|---|
| GAS-D001 | แยก Repository ใหม่ Academic-Score-System-GAS |
| GAS-D002 | Repository ใหม่เป็น Public / Repo เดิมไม่เปลี่ยน |
| GAS-D003 | GitHub Pages Hosting ทั้ง Student และ Admin |
| GAS-D004 | Google Apps Script + Google Sheets |
| GAS-D005 | Script Properties และ .gitignore |
| GAS-D006 | Hosting Policy / API / CORS Proof of Concept |
| GAS-D007 | ครู 1 คน / นักเรียน 150 คน |
| GAS-D008 | Password Only Login + Server Session |
| GAS-D009 | ตัด Draft / Published / Public Score Storage |
| GAS-D010 | Single Score System |
| GAS-D011 | ตัด Publish Page / Service / Filters |
| GAS-D012 | Student Portal ON/OFF |
| GAS-D013 | Server-side Portal Enforcement |
| GAS-D014 | Default OFF / Fail Closed / OFF ระหว่าง Restore |
| GAS-D015 | Google Sheets 10 Tabs |
| GAS-D016 | เพิ่มเฉพาะ School Name ใน Settings |
| GAS-D017 | Developer Credit คงเดิมทุกประการ |
| GAS-D018 | คง D023 / UI13 Logic และฟังก์ชันเดิมใน Scope |
| GAS-D019 | Privacy Filtering และ Private Google Sheets |
| GAS-D020 | Codex Primary / Antigravity Continuation / Claude Support |
| GAS-D021 | One Active Writer / Token Efficiency |
| GAS-D022 | Roadmap 6 Phases GAS-00 ถึง GAS-05 |
| GAS-D023 | Mandatory Quality Gates และ Definition of Done |
| GAS-D024 | Zero Cost / Delivery First / No Scope Creep |
| GAS-D025 | ไม่ย้ายข้อมูลนักเรียนจริงจาก Repo เดิม |
| GAS-D026 | เริ่มเฉพาะ GAS-00 Audit Only |
| GAS-D027 | ใช้ Figma-inspired Design จากไฟล์แนบแทน D022 Visual Design |
| GAS-D028 | Monochrome Core + Pastel Color Blocks |
| GAS-D029 | ใช้ Inter / Sarabun / JetBrains Mono หรือ fallback ที่เหมาะสม |
| GAS-D030 | Pill Buttons / Flat Cards / Hairline Borders |
| GAS-D031 | นำ Neon / Glow / Glassmorphism ออก |
| GAS-D032 | Day / Night แบบ Monochrome Extension |
| GAS-D033 | Centralized CSS Tokens และ Shared Components Migration |
| GAS-D034 | รักษา Data Workbench Density และ Accessibility |
| GAS-D035 | เพิ่ม DESIGN.md เป็น Source of Truth ด้าน Design |
| GAS-D036 | รวม Design Migration ใน GAS-03 ไม่เพิ่ม Phase |

## Additional Owner Decisions

| ID | Approved decision |
|---|---|
| GAS-OD01 | Baseline Commit: อนุมัติ 125d1649db6bf89901c6a8bc64eebae529ba109b เป็น Baseline ของ Repository ใหม่ |
| GAS-OD02 | Hosting Policy & Technical PoC: คง GitHub Pages เป็น Hosting เป้าหมาย ตรวจ Policy และทดสอบด้วยข้อมูลสมมติเท่านั้น ห้ามใช้รหัสผ่านจริงหรือข้อมูลนักเรียนจริงจนกว่าจะผ่าน Gate |
| GAS-OD03 | Student Reactivation: บังคับ Student Portal OFF ก่อน Reactivate นักเรียน ให้ครูตรวจสอบคะแนนก่อนเปิดระบบอีกครั้ง |
| GAS-OD04 | Grade Confirmation: รักษาการยืนยันเกรดเดิม โดยย้ายไปยังหน้ากรอกคะแนนหรือหน้าที่มีอยู่แล้ว ไม่สร้าง Publish System หรือหน้าใหม่ |
| GAS-OD05 | Database Contract: ยอมรับข้อเสนอ 10 Tabs, Single Score, Atomic Batch เท่าที่จำเป็น และ Backup Format ใหม่ โดยไม่เพิ่ม Migration Engine |
| GAS-OD06 | Audit Acceptance: ยอมรับผล GAS-00 เป็น PASS WITH NOTES และอนุมัติให้ปิด Phase โดยไม่ Audit ซ้ำ |
| GAS-OD07 | Next Phase Authorization: อนุมัติให้จัดทำ OWNER DIRECTIVE สำหรับ GAS-01 Foundation & API Proof of Concept แบบจำกัด Scope โดยยังไม่อนุญาตให้เริ่ม GAS-02 หรือ Production |
| GAS-OD08 | GAS-03 Re-audit (11 ธันวาคม 2569): คง Backend `gas/` และสร้าง Frontend ใหม่โดยย้ายโค้ดจาก Baseline ไม่ reverse engineer จากภาพหน้าจอ แผนรายไฟล์อยู่ใน audit/gas-03-reaudit/PORTING-PLAN.md |
| GAS-OD09 | อนุญาตให้คัดลอกโค้ดจาก Physics-Score-System เข้า Repository นี้ โดยตรวจทุกไฟล์ว่าไม่มี Config, key, อีเมล หรือข้อมูลจริงติดมา |
| GAS-OD10 | Dependencies ฝั่ง Frontend: `chart.js` 4.6.2, `xlsx` 0.20.3 จาก cdn.sheetjs.com และ `@fontsource` (Sarabun, Inter, JetBrains Mono) โหลด chart.js และ xlsx เฉพาะเมื่อใช้งาน |
| GAS-OD11 | ใช้ E2E specs ของระบบเดิม ปรับตาม Owner Decisions เป็นเกณฑ์ตรวจรับ GAS-03 |
| GAS-OD12 | ครู 1 คนสอนหลายรายวิชา ทุกรายวิชามีรหัสวิชาและชื่อวิชา รหัสวิชาซ้ำข้ามภาคเรียนได้ |
| GAS-OD13 | นักเรียน 1 คนลงทะเบียนได้หลายรายวิชา (Students.enrollments, ห้องเป็นห้องประจำ, ยังคง 10 แท็บ) Student Portal ON/OFF และ Backup/Restore เป็นของทั้งระบบ Backup ใช้ schemaVersion 2 |
| GAS-OD14 | ขนาดระบบ: สูงสุด 4 รายวิชา ไม่เกิน 150 คนต่อวิชา รวมไม่เกิน 200 คน แทนตัวเลข 150 คนใน GAS-D007 การแก้ Backend B1–B9 ตามแผนได้รับอนุมัติ |
| GAS-OD15 | SEC-01 Student Lookup (13 ธันวาคม 2569): คงการค้นคะแนนด้วยเลขประจำตัวนักเรียนอย่างเดียวตาม Requirements เดิม เพื่อให้นักเรียนช่วยค้นคะแนนให้เพื่อนที่ไม่มีโทรศัพท์ได้ ยอมรับเป็น Residual Risk ว่าระบบยืนยันไม่ได้ว่าผู้ค้นคือเจ้าของเลข และผู้ที่รู้หรือไล่เดาเลขจะเห็นห้อง เลขที่ และคะแนนของผู้อื่นขณะ Portal เปิด ไม่เพิ่ม PIN, Rate Limiting ของ `student.lookup`, Student Authentication หรือ Google Account Login และไม่เปลี่ยน Schema คง Privacy Filtering และ Server-side Portal Enforcement เดิมทั้งหมด การยอมรับนี้เป็นการยอมรับความเสี่ยงทางเทคนิคเท่านั้น ไม่ใช่การอนุมัติด้านกฎหมายหรือความเป็นส่วนตัวของโรงเรียน |
| GAS-OD16 | SEC-02 Reactivation Scope (13 ธันวาคม 2569): คง GAS-OD03 ตามเดิม บังคับ Portal OFF ก่อนเปิดใช้นักเรียนหรือการลงทะเบียนอีกครั้ง ไม่ขยายไปยังห้องเรียนและรายวิชา ไม่แก้ซอร์สโค้ด ความเสี่ยงคงเหลือคือการเปิดห้องเรียนหรือรายวิชาที่ปิดไว้อีกครั้งขณะ Portal เปิดจะแสดงคะแนนของห้องหรือวิชานั้นทันที ครูควรปิด Portal ก่อนเปิดห้องหรือรายวิชาอีกครั้งถ้าต้องการตรวจคะแนนก่อน |
| GAS-OD17 | GAS-05.04 Closure (13 ธันวาคม 2569): รับผล Owner Live Verification บน `/dev` PASS 9/9 และปิด GAS-05.04 Student Portal & Security เป็น CLOSED — PASS WITH NOTES Portal คงเป็น OFF คงบันทึก SEC-03, SEC-04 และ SEC-05 เป็นความเสี่ยงคงเหลือ ให้พิจารณาความเสี่ยงด้าน Privacy ก่อนใช้ข้อมูลจริง GAS-FR-001 ยังเป็น Future Enhancement ไม่อนุญาตให้เริ่ม GAS-05.05 หรือ Commit, Push, Deploy จนกว่าเจ้าของอนุมัติ |
| GAS-OD18 | Production Hosting (13 ธันวาคม 2569): หน้าเว็บใช้งานจริงย้ายจาก GitHub Pages ไป Vercel Hobby แทน GAS-D003 และแทนข้อเสนอ P1 ที่ใช้ Apps Script HTML Service เป็นโฮสต์ GitHub คงเป็นคลังซอร์ส Google Apps Script คงเป็น Backend API แบบ `doPost` (build `dist-gas`, Execute as Me, Anyone) Private Google Sheets คงเป็นฐานข้อมูล Authentication, Schema, Business Logic และ UI คงเดิม ต้องเข้าเงื่อนไขการใช้งาน Vercel Hobby ไม่มีค่าใช้จ่าย GitHub Pages คงเป็นปลายทางตรวจการเชื่อมต่อ `app.info` เท่านั้น ผลตรวจรับ GAS-05.01–05.04 คงไว้ตามสภาพแวดล้อมที่ทดสอบจริง |
| GAS-OD19 | Final Delivery Plan V1.0 (13 ธันวาคม 2569): เหลือสองเฟส คือ GAS-05.05+05.06 Migration & Readiness (รวม Performance และ Classroom Pilot) และ GAS-05.07 Production & Handover อนุมัติแก้ซอร์สเฉพาะ `src/api/config.js` (เปิดแอปเต็มรูปแบบบน production build เมื่อ `VITE_FULL_APP=true` และ URL `/exec` ผ่านการตรวจรูปแบบเดิม) และ `vite.config.js` (base `/` เมื่อ build บน Vercel) กับเอกสารห้าไฟล์ ก่อนเปลี่ยนจากชีตทดลองเป็นชีตจริงต้องระงับ Full API ชั่วคราว ตรวจ Script Properties, Backup, `AUTH_STATE` และฐานข้อมูลปลายทาง ห้าม Initialize ซ้ำบนชีตที่สร้างระบบไว้แล้ว คง Privacy Gate ตาม GAS-OD15 ก่อนใช้ข้อมูลจริง Commit, Push และ Deploy ต้องได้รับอนุมัติแยก |
| GAS-OD20 | Session Lifetime (31 ธันวาคม 2569): ขยายอายุเซสชันครูจาก 15 นาทีเป็น 10 ชั่วโมงนับจากเวลาเข้าสู่ระบบ เพราะครูถูกออกจากระบบระหว่างกรอกคะแนนและต้องกรอกใหม่ ไม่ต่ออายุอัตโนมัติ คงหนึ่งเซสชันต่อครั้ง การออกจากระบบ และการล็อกรหัสผ่านตามเดิม ความเสี่ยงคงเหลือคือหน้าจอที่เปิดทิ้งไว้ใช้งานได้นานขึ้น และ SEC-04 นานขึ้นเป็นไม่เกิน 10 ชั่วโมง ให้ครูกดออกจากระบบหรือล็อกจอเมื่อลุกจากเครื่อง |

## Design reference

[Figma-design-analysis.md](Figma-design-analysis.md) คือเอกสารอ้างอิง V5 ที่ Owner ให้มา ให้คงการปรับใช้สำหรับระบบนี้ ได้แก่ Monochrome Night Mode, ตัวอักษรภาษาไทยด้วย Sarabun หรือ fallback ที่เหมาะสม และความหนาแน่นกับการเข้าถึงของ Data Workbench จัดทำ DESIGN.md ใน GAS-03 เป็นเอกสารหลักของการปรับใช้

## GAS-01 implementation context

Approved stack is GitHub Pages and Actions, GAS, private Google Sheets, Vite, Bootstrap 5, Vanilla JavaScript, hash routing, server-side password verification, expiring sessions, Script Properties, Node Test Runner and Playwright. clasp is optional and requires authorization.

GAS-OD18 replaces GitHub Pages with Vercel Hobby as the production frontend host. Pages remains a transport-only connectivity check.

Production database tabs are Settings, Courses, Classrooms, Students, Chapters, Assessments, Scores, GradingPolicy, ExportPresets and AuditLogs. FND-03 uses three synthetic ranges and one fixture. Its 0–100 validation bound is a fixture limit.
