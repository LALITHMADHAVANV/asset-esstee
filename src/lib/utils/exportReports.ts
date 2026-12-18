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

export interface PdfReportSection {
  title: string;
  subtitle?: string;
  summary?: string;
  rows: Record<string, string | number | boolean | null | undefined>[];
}

function escapePdfHtml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildPdfTableHtml(
  columns: ExportColumn[],
  rows: Record<string, string | number | boolean | null | undefined>[]
): string {
  const headHtml = columns.map((c) => `<th>${escapePdfHtml(c.header)}</th>`).join('');
  const bodyHtml = rows
    .map(
      (r) =>
        `<tr>${columns.map((c) => `<td>${escapePdfHtml(r[c.key] ?? '—')}</td>`).join('')}</tr>`
    )
    .join('');

  return `<table><thead><tr>${headHtml}</tr></thead><tbody>${bodyHtml}</tbody></table>`;
}

function openPdfPrintDocument(
  title: string,
  subtitle: string,
  bodyContentHtml: string,
  landscape: boolean,
  compact: boolean
): void {
  if (typeof window === 'undefined') return;

  const html = `<!DOCTYPE html>
<html>
<head>
  <title>${escapePdfHtml(title)}</title>
  <style>
    @page { size: ${landscape ? 'A4 landscape' : 'A4 portrait'}; margin: 10mm; }
    body { font-family: Arial, sans-serif; color: #1e293b; padding: 16px; margin: 0; }
    h1 { font-size: 16px; margin: 0 0 4px; color: #0f172a; }
    .meta { font-size: 10.5px; color: #64748b; margin: 0 0 14px; }
    .section { margin-bottom: 18px; page-break-inside: auto; }
    .section-hdr { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; background: #f1f5f9; border: 1px solid #cbd5e1; border-bottom: none; padding: 7px 10px; border-radius: 6px 6px 0 0; }
    .section-title { font-size: 12px; font-weight: 700; color: #0f172a; }
    .section-sub { font-size: 10px; color: #64748b; margin-top: 2px; }
    .section-summary { font-size: 10px; font-weight: 700; color: #334155; white-space: nowrap; }
    table { width: 100%; border-collapse: collapse; font-size: ${compact ? '9.2px' : '11px'}; }
    th, td { border: 1px solid #cbd5e1; padding: ${compact ? '4.5px 6px' : '7px 9px'}; text-align: left; vertical-align: top; word-break: break-word; }
    th { background: #f8fafc; font-weight: 700; text-transform: uppercase; font-size: ${compact ? '8.5px' : '10px'}; color: #475569; }
    tr:nth-child(even) td { background: #f8fafc; }
    tr { page-break-inside: avoid; }
    @media print { body { padding: 0; } }
  </style>
</head>
<body>
  <h1>${escapePdfHtml(title)}</h1>
  <p class="meta">${escapePdfHtml(subtitle)} &bull; Generated ${escapePdfHtml(new Date().toLocaleString('en-IN'))}</p>
  ${bodyContentHtml}
</body>
</html>`;

  const popup = window.open('', '_blank', 'width=1120,height=780');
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

/**
 * Opens a clean print/PDF view for tabular CMMS reports.
 */
export function exportToPdfReport(
  title: string,
  subtitle: string,
  columns: ExportColumn[],
  rows: Record<string, string | number | boolean | null | undefined>[]
): void {
  const tableHtml = buildPdfTableHtml(columns, rows);
  openPdfPrintDocument(title, subtitle, tableHtml, columns.length > 8, columns.length > 8);
}

/**
 * Opens a print/PDF report mirroring multi-section grouped dashboard tables.
 */
export function exportGroupedPdfReport(
  title: string,
  subtitle: string,
  columns: ExportColumn[],
  sections: PdfReportSection[]
): void {
  const sectionsHtml = sections
    .filter((s) => s.rows.length > 0)
    .map((s) => {
      const subHtml = s.subtitle ? `<div class="section-sub">${escapePdfHtml(s.subtitle)}</div>` : '';
      const sumHtml = s.summary ? `<div class="section-summary">${escapePdfHtml(s.summary)}</div>` : '';
      return `<div class="section">
        <div class="section-hdr">
          <div>
            <div class="section-title">${escapePdfHtml(s.title)}</div>
            ${subHtml}
          </div>
          ${sumHtml}
        </div>
        ${buildPdfTableHtml(columns, s.rows)}
      </div>`;
    })
    .join('');

  openPdfPrintDocument(title, subtitle, sectionsHtml, columns.length > 7, columns.length > 7);
}
