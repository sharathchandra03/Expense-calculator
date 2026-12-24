/**
 * Safe CSV cell encoding. Text that starts with =, +, - or @ (after optional
 * whitespace) is prefixed with an apostrophe so spreadsheets never evaluate
 * user-controlled or bank-imported text as a formula. Real numbers are left
 * untouched so negative amounts remain numeric.
 */
export function csvCell(value: unknown): string {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : ''
  let text = String(value ?? '').replace(/\r?\n/g, '\n')
  if (/^[\s]*[=+\-@\t\r]/.test(text)) text = `'${text}`
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export function csvRow(values: unknown[]): string {
  return values.map(csvCell).join(',')
}
