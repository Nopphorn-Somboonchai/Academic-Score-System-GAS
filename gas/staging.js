import { decodeRows, headers, tabs } from './database.js';
import { handle } from './server.js';

export function showEnvironment() {
  return HtmlService.createHtmlOutputFromFile('Environment').setTitle('ตรวจสภาพแวดล้อม GAS-05.01');
}

export function checkEnvironment() {
  const info = handle({ postData: {
    contents: JSON.stringify({ version: 1, action: 'app.info', payload: {} }),
  } });
  if (!info.ok || info.data.apiVersion !== 1 || info.data.transportOnly !== false) {
    return { ok: false, code: 'ISOLATED_API_REQUIRED' };
  }

  try {
    const sheetId = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
    if (!/^[\w-]{20,}$/.test(sheetId ?? '')) return { ok: false, code: 'SHEET_NOT_CONFIGURED' };

    const result = Sheets.Spreadsheets.Values.batchGet(sheetId, {
      ranges: tabs.map(tab => tab === 'Settings' ? tab + '!A1:B2' : tab + '!A1:B1'),
      valueRenderOption: 'UNFORMATTED_VALUE',
    });
    const ranges = result.valueRanges ?? [];
    const checkedTabs = tabs.filter((_, index) => headers.every(
      (header, column) => ranges[index]?.values?.[0]?.[column] === header,
    )).length;
    if (checkedTabs !== tabs.length) return { ok: false, code: 'INVALID_SCHEMA', checkedTabs };

    const [settings] = decodeRows(ranges[0].values, 'Settings');
    const portalOff = settings?.id === 'system' && settings.portalEnabled === false && settings.restoring === false;
    return portalOff
      ? { ok: true, apiVersion: info.data.apiVersion, checkedTabs, portalOff }
      : { ok: false, code: 'PORTAL_NOT_READY', checkedTabs };
  } catch {
    return { ok: false, code: 'SHEET_CHECK_FAILED' };
  }
}
