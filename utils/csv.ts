export interface CsvAttachmentMetadata {
  text: string;
  rowCount: number;
  columnCount: number;
  delimiter: string;
}

const DELIMITER_CANDIDATES = [',', ';', '\t', '|'] as const;

const normalizeCsvText = (text: string) =>
  text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

export const parseCsvText = (text: string, delimiter: string): string[][] => {
  const normalized = normalizeCsvText(text);
  if (!normalized) {
    return [];
  }

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index];

    if (char === '"') {
      if (inQuotes && normalized[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
      continue;
    }

    if (char === delimiter && !inQuotes) {
      row.push(cell);
      cell = '';
      continue;
    }

    if (char === '\n' && !inQuotes) {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      continue;
    }

    cell += char;
  }

  row.push(cell);
  rows.push(row);

  const lastRow = rows[rows.length - 1];
  if (normalized.endsWith('\n') && lastRow?.length === 1 && lastRow[0] === '') {
    rows.pop();
  }

  return rows;
};

const countFieldsForDelimiter = (line: string, delimiter: string) => {
  if (!line) {
    return 0;
  }
  return parseCsvText(line, delimiter)[0]?.length ?? 0;
};

export const detectCsvDelimiter = (text: string): string => {
  const normalized = normalizeCsvText(text);
  const sampleLines = normalized
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 5);

  if (sampleLines.length === 0) {
    return ',';
  }

  let bestDelimiter = ',';
  let bestScore = -1;

  for (const delimiter of DELIMITER_CANDIDATES) {
    const fieldCounts = sampleLines.map((line) => countFieldsForDelimiter(line, delimiter));
    const matchingLines = fieldCounts.filter((count) => count > 1).length;
    if (matchingLines === 0) {
      continue;
    }

    const widestRow = Math.max(...fieldCounts);
    const score = matchingLines * 100 + widestRow;
    if (score > bestScore) {
      bestScore = score;
      bestDelimiter = delimiter;
    }
  }

  return bestDelimiter;
};

export const buildCsvAttachmentMetadata = (text: string): CsvAttachmentMetadata => {
  const normalizedText = normalizeCsvText(text);
  const delimiter = detectCsvDelimiter(normalizedText);
  const rows = parseCsvText(normalizedText, delimiter);

  return {
    text: normalizedText,
    rowCount: rows.length,
    columnCount: rows.reduce((max, row) => Math.max(max, row.length), 0),
    delimiter,
  };
};

export const buildCsvPreviewRows = (
  text: string,
  delimiter: string,
  maxRows: number,
  maxColumns: number
) =>
  parseCsvText(text, delimiter)
    .slice(0, maxRows)
    .map((row) =>
      row.slice(0, maxColumns).map((cell) => cell.trim())
    );
