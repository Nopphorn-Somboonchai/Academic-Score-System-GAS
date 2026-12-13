# ระบบคะแนนวิชาฟิสิกส์

ระบบสำหรับครูจัดการรายวิชา นักเรียน รายการประเมิน และคะแนน พร้อมหน้าตรวจคะแนนสำหรับนักเรียน หน้าเว็บใช้งานจริงอยู่บน Vercel Hobby ส่วน Backend เป็น Google Apps Script กับ Google Sheets ส่วนตัว (GAS-OD18) และมี GitHub Pages สำหรับทดสอบการเชื่อมต่อโดยไม่มีข้อมูลอ่อนไหว

## ทดลองในเครื่อง

ใช้ Node.js 24 กับ Microsoft Edge เปิด PowerShell 7 ในโฟลเดอร์โครงการ

```powershell
npm.cmd ci --ignore-scripts
$env:POC_PASSWORD = Read-Host 'รหัสผ่านใช้เฉพาะการทดสอบ' -MaskInput
try { npm.cmd run dev } finally { Remove-Item Env:POC_PASSWORD }
```

ถ้าเครื่องมีเพียง Windows PowerShell 5.1 (ไม่มีคำสั่ง `pwsh`) ให้ใช้ชุดนี้แทน

```powershell
$s = Read-Host 'Test password' -AsSecureString
$env:POC_PASSWORD = [Net.NetworkCredential]::new('', $s).Password
try { npm.cmd run dev } finally { Remove-Item Env:POC_PASSWORD }
```

เปิดที่อยู่ในเครื่องที่ Vite แสดง เลือกเมนู **ครูผู้สอน** แล้วเข้าสู่ระบบด้วยรหัสผ่านทดสอบ ระบบเริ่มด้วยข้อมูลสมมติ 4 รายวิชา 5 ห้อง นักเรียน 200 คน รหัส `10001`–`10200` และปิดหน้าตรวจคะแนน หลังครูเปิด Portal ในหน้าตั้งค่า นักเรียนสมมติใช้รหัสเหล่านี้ตรวจคะแนนได้ การเริ่มเซิร์ฟเวอร์ใหม่จะคืนข้อมูลตั้งต้น

รัน `npm.cmd test` และ `npm.cmd run test:browser` เพื่อตรวจการทำงานในเครื่อง รัน `npm.cmd run build` เพื่อสร้างเว็บ และ `npm.cmd run build:gas` เพื่อสร้าง `Code.gs`

## ติดตั้งและตรวจสภาพแวดล้อมทดสอบ

ทำตาม [คู่มือติดตั้งภาษาไทย](SETUP_GUIDE.md) เพื่อสร้างฐานข้อมูลสิบแท็บ ตั้งค่า Apps Script และตรวจการเชื่อมต่อแยกจากการทดสอบเข้าสู่ระบบ การตั้ง Vercel การทดลองหนึ่งห้อง การเปลี่ยนเป็นชีตจริง และการย้อนกลับอยู่ใน [หัวข้อ 11](SETUP_GUIDE.md#11-ส่งมอบรุ่น-10-บน-vercel-ทดลองแบบจำกัดและเปิดใช้งานจริง) หน้าเว็บบน Vercel เปิดแอปเต็มรูปแบบเฉพาะเมื่อตั้ง `VITE_FULL_APP=true` และ `VITE_GAS_TRANSPORT_URL` เป็น URL `/exec` ของ Apps Script ใน Environment Variables แบบ Production ดู [สถานะโครงการ](PROJECT_STATE.md) สำหรับผลทดสอบจริงและรายการที่ยังต้องตรวจ

© Since 2026 PHYSICS M.6 · By Mr. Nopphorn Somboonchai
