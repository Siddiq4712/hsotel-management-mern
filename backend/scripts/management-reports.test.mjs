import assert from 'node:assert/strict';
import test from 'node:test';
import ExcelJS from 'exceljs';
import { exportReportTables, reportCsv, reportPdf, reportWorkbook } from '../services/managementReports.js';

test('all export formats use the same filtered and sorted report rows', async () => {
  const report = { summary: [['Month', '2026-12']], rows: [
    { Student: 'Alice', Department: 'CSE', Present: 12 },
    { Student: 'Ben', Department: 'EEE', Present: 16 },
    { Student: 'Carol', Department: 'CSE', Present: 20 },
    { Student: 'David', Department: 'CSE', Present: 3 },
  ] };
  const tables = exportReportTables(report, { filters: { Department: { values: ['CSE'] }, Present: { min: 10 } },
    sort: { field: 'Present', order: 'descend' } });
  assert.deepEqual(tables[1].rows, [
    ['Student', 'Department', 'Present'], ['Carol', 'CSE', 20], ['Alice', 'CSE', 12],
  ]);
  assert.match(reportCsv(tables).toString(), /"Carol","CSE","20"\r\n"Alice","CSE","12"$/);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await reportWorkbook(tables));
  assert.equal(workbook.getWorksheet('Report').getCell('A2').value, 'Carol');
  assert.equal(workbook.getWorksheet('Report').getCell('C3').value, 12);
  assert.match((await reportPdf(tables, 'Attendance Report')).subarray(0, 8).toString(), /^%PDF-/);
});

test('CSV protects formula-shaped strings and retains numeric negative amounts', () => {
  const csv = reportCsv([{ rows: [['=1+1', -25, 'Hello, "world"']] }]).toString();
  assert.equal(csv, '\uFEFF"\'=1+1","-25","Hello, ""world"""');
});
