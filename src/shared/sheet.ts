// How a sheet of a workbook is written as a page of text, where both the reader and the document screen need it.

/** The first line of a sheet's page: `Sheet "Name" (…)`, a quote mark in the name doubled. */
export const SHEET_HEADER = /^Sheet "((?:[^"]|"")*)"/;

/** A sheet name as a cell reference writes it: quoted when it is not a plain word. */
export const sheetRef = (name: string) =>
  /^[A-Za-z_][A-Za-z0-9_.]*$/.test(name) ? name : `'${name.replace(/'/g, "''")}'`;
