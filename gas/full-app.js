import { handle } from './server.js';

export function showApplication() {
  if (PropertiesService.getScriptProperties().getProperty('TEST_MODE') !== 'isolated') {
    return HtmlService.createHtmlOutput('TRANSPORT_ONLY');
  }
  return HtmlService.createHtmlOutputFromFile('Application')
    .setTitle('ระบบจัดการคะแนนรายวิชา')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

export function dispatchApplication(contents) {
  return handle({ postData: { contents } }, { isolatedOnly: true });
}
