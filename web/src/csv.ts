/** One quoted CSV cell. A value a spreadsheet would read as a formula is made plain text. */
export const csv = (value: string) => '"' + (/^[\s]*[=+@-]|^[\t\r\n]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"';
