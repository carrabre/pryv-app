import {
  buildCsvAttachmentMetadata,
  buildCsvPreviewRows,
  detectCsvDelimiter,
} from '@/utils/csv';

describe('csv utils', () => {
  it('detects delimiters and counts rows and columns', () => {
    const metadata = buildCsvAttachmentMetadata(
      'name;email;note\n"Ada Lovelace";ada@example.com;"likes, commas"'
    );

    expect(metadata).toEqual({
      text: 'name;email;note\n"Ada Lovelace";ada@example.com;"likes, commas"',
      rowCount: 2,
      columnCount: 3,
      delimiter: ';',
    });
  });

  it('defaults to comma when the delimiter is ambiguous', () => {
    expect(detectCsvDelimiter('name,email\nAda,ada@example.com')).toBe(',');
  });

  it('truncates preview rows and columns without breaking quoted values', () => {
    expect(
      buildCsvPreviewRows(
        'name,email,note,city\n"Ada Lovelace",ada@example.com,"likes, commas",London\nBob,bob@example.com,plain,Paris',
        ',',
        2,
        3
      )
    ).toEqual([
      ['name', 'email', 'note'],
      ['Ada Lovelace', 'ada@example.com', 'likes, commas'],
    ]);
  });
});
