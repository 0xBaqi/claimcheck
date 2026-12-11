// Reads an uploaded or attached file into worksheets of text cells.

import { parseCsv } from './csv.js';
import { readXlsx } from './xlsx.js';

export const SUPPORTED = /\.(csv|xlsx|txt)$/i;

export async function readTable(fileName, data) {
  const name = String(fileName ?? '');
  if (/\.xlsx$/i.test(name)) return readXlsx(data);
  if (/\.xls$/i.test(name)) throw new Error('Old .xls workbooks are not supported. Save the file as .xlsx or CSV.');
  if (/\.(csv|txt)$/i.test(name) || typeof data === 'string') {
    const text = typeof data === 'string' ? data : new TextDecoder('utf-8').decode(data);
    return [{ name: name || 'Pasted', grid: parseCsv(text) }];
  }
  throw new Error(`${name} is not a CSV or .xlsx file.`);
}
