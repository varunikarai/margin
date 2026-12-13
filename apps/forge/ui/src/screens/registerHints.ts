/**
 * Hints the register page shows beside the parser's problems. Pure, no Forge imports, unit tested.
 * The parser's own messages (backend/core/registerCsv.ts) are unchanged.
 */

/**
 * A row with more columns than the header is nearly always a comma inside a value: a decimal comma
 * ("9,5") or a name with a comma in it. The parser can only count the columns; this says why and
 * the two ways out. Undefined when no row has too many columns.
 */
export function splitValueHint(errors: { line: number; message: string }[]): string | undefined {
  const tooMany = errors.some((e) => {
    const m = /expected (\d+) columns, found (\d+)/.exec(e.message);
    return !!m && Number(m[2]) > Number(m[1]);
  });
  return tooMany
    ? 'A row with more columns than the header usually has a comma inside a value: a decimal comma (9,5) or a name with a comma in it. Write 9.5 with a decimal point, or put the value in double quotes ("Feed pump, spare").'
    : undefined;
}
