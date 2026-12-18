import ExcelJS from 'exceljs';

export interface ExportColumn {
  header: string;
  key: string;
  width?: number;
}

/**
 * Exports tabular data to a real .xlsx file using exceljs.
 */
export async function exportToExcel(
  filename: string,
  sheetName: string,
  columns: ExportColumn[],
  rows: Record<string, string | number | boolean | null | undefined>[]
): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(sheetName.slice(0, 31));

  sheet.columns = columns.map((col) => ({
    header: col.header,
    key: col.key,
    width: col.width || Math.max(col.header.length + 4, 16),
  }));

  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FF0F172A' } };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FFF1F5F9' },
  };

  rows.forEach((row) => {
    sheet.addRow(row);
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

/**
 * Opens a clean print/PDF view for tabular CMMS reports.
 */
export function exportToPdfReport(
  title: string,
  subtitle: string,
  columns: ExportColumn[],
  rows: Record<string, string | number | boolean | null | undefined>[]
): void {
  if (typeof window === 'undefined') return;
  const escapeHtml = (val: unknown) =>
    String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const headHtml = columns.map((c) => `<th>${escapeHtml(c.header)}</th>`).join('');
  const bodyHtml = rows
    .map(
      (r) =>
        `<tr>${columns.map((c) => `<td>${escapeHtml(r[c.key] ?? '—')}</td>`).join('')}</tr>`
    )
    .join('');

  const html = `<!DOCTYPE html>
<html>
<head>
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: ${columns.length > 8 ? 'A4 landscape' : 'A4 portrait'}; margin: 12mm; }
    body { font-family: Arial, sans-serif; color: #1e293b; padding: 20px; }
    h1 { font-size: 17px; margin: 0 0 4px; color: #0f172a; }
    p { font-size: 11px; color: #64748b; margin: 0 0 14px; }
    table { width: 100%; border-collapse: collapse; font-size: ${columns.length > 8 ? '9.5px' : '11px'}; }
    th, td { border: 1px solid #cbd5e1; padding: ${columns.length > 8 ? '5px 6px' : '7px 9px'}; text-align: left; vertical-align: top; word-break: break-word; }
    th { background: #f8fafc; font-weight: 700; text-transform: uppercase; font-size: 9px; color: #475569; }
    tr:nth-child(even) td { background: #f8fafc; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <h1>${escapeHtml(title)}</h1>
  <p>${escapeHtml(subtitle)} &bull; Generated ${escapeHtml(new Date().toLocaleString('en-IN'))}</p>
  <table>
    <thead><tr>${headHtml}</tr></thead>
    <tbody>${bodyHtml}</tbody>
  </table>
</body>
</html>`;

  const popup = window.open('', '_blank', 'width=1024,height=768');
  if (popup) {
    popup.document.write(html);
    popup.document.close();
    popup.focus();
    setTimeout(() => {
      popup.print();
    }, 250);
    return;
  }

  // Fallback to hidden print iframe if popups are blocked
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);
  const frameDoc = iframe.contentWindow?.document;
  if (!frameDoc) {
    iframe.remove();
    window.print();
    return;
  }
  frameDoc.open();
  frameDoc.write(html);
  frameDoc.close();
  setTimeout(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
    setTimeout(() => iframe.remove(), 1000);
  }, 250);
}
