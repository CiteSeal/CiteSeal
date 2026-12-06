/**
 * The text of a formula in an Excel 97–2003 workbook (.xls), as Excel writes it: "=SUM(C2:C13)", "='Bank 2023'!B4*2",
 * "=[Book2.xls]Rates!$A$1". The file keeps a formula compiled, as a list of tokens ("parsed things", Ptgs) in reverse
 * Polish order: operands are pushed, and each operator or function takes its operands off the stack. Read back, they
 * give the formula the author typed, in Excel's own English form (commas between arguments, a point for decimals),
 * which is how an .xlsx keeps it too. The parentheses are those the author wrote: the file keeps each pair as a token
 * of its own (PtgParen), so none is added or dropped. Spaces the author typed between tokens are kept; a line break
 * typed in a formula is written as a space, since a sheet's text keeps one formula to a line.
 *
 * Nothing here guesses. A token this reader does not know, one whose bytes run past the end, a reference to a name or
 * sheet the workbook does not have, a function index outside Excel's table, or a stack that does not come out with
 * exactly one formula on it: any of these and the formula is not read at all (null), so that the reader can say the
 * cell's formula could not be read rather than show a formula the file does not hold. The same goes for a relative
 * reference wherever this reader cannot be sure what it is relative to (a defined name, a data validation rule, a
 * chart's series).
 *
 * Written from Microsoft's published specification, [MS-XLS] 2.5.198 (Formulas), for BIFF8 (Excel 97–2003), and for
 * BIFF5 (Excel 5.0/95), whose tokens differ in size and in how they address cells and sheets. The table of built-in
 * functions is [MS-XLS] 2.5.198.17 (Ftab), with the number of arguments of each one that has a fixed number; that of
 * Excel 4.0 macro commands is 2.5.198.4 (Cetab).
 */

/** Error values, by their code ([MS-XLS] 2.5.99 BErr). */
export const ERRORS: Readonly<Record<number, string>> = {
  0x00: '#NULL!',
  0x07: '#DIV/0!',
  0x0f: '#VALUE!',
  0x17: '#REF!',
  0x1d: '#NAME?',
  0x24: '#NUM!',
  0x2a: '#N/A',
};

/**
 * Excel's built-in functions by index ([MS-XLS] 2.5.198.17 Ftab), ten to a line. "-" is an index no function has. A
 * function written "ROUND/2" always takes that many arguments, which is how many a PtgFunc token passes it; one
 * without a count takes a varying number, given by its PtgFuncVar token.
 */
const FTAB = `
COUNT IF ISNA/1 ISERROR/1 SUM AVERAGE MIN MAX ROW COLUMN
NA/0 NPV STDEV DOLLAR FIXED SIN/1 COS/1 TAN/1 ATAN/1 PI/0
SQRT/1 EXP/1 LN/1 LOG10/1 ABS/1 INT/1 SIGN/1 ROUND/2 LOOKUP INDEX
REPT/2 MID/3 LEN/1 VALUE/1 TRUE/0 FALSE/0 AND OR NOT/1 MOD/2
DCOUNT/3 DSUM/3 DAVERAGE/3 DMIN/3 DMAX/3 DSTDEV/3 VAR DVAR/3 TEXT/2 LINEST
TREND LOGEST GROWTH GOTO/1 HALT RETURN PV FV NPER PMT
RATE MIRR/3 IRR RAND/0 MATCH DATE/3 TIME/3 DAY/1 MONTH/1 YEAR/1
WEEKDAY/1 HOUR/1 MINUTE/1 SECOND/1 NOW/0 AREAS/1 ROWS/1 COLUMNS/1 OFFSET ABSREF/2
RELREF/2 ARGUMENT SEARCH TRANSPOSE/1 ERROR STEP/0 TYPE/1 ECHO SET.NAME CALLER/0
DEREF/1 WINDOWS SERIES DOCUMENTS ACTIVE.CELL/0 SELECTION/0 RESULT ATAN2/2 ASIN/1 ACOS/1
CHOOSE HLOOKUP/3 VLOOKUP/3 LINKS INPUT ISREF/1 GET.FORMULA/1 GET.NAME SET.VALUE/2 LOG
EXEC CHAR/1 LOWER/1 UPPER/1 PROPER/1 LEFT RIGHT EXACT/2 TRIM/1 REPLACE/4
SUBSTITUTE CODE/1 NAMES DIRECTORY FIND CELL ISERR/1 ISTEXT/1 ISNUMBER/1 ISBLANK/1
T/1 N/1 FOPEN FCLOSE/1 FSIZE/1 FREADLN/1 FREAD/2 FWRITELN/2 FWRITE/2 FPOS
DATEVALUE/1 TIMEVALUE/1 SLN/3 SYD/4 DDB/4 GET.DEF REFTEXT TEXTREF INDIRECT REGISTER
CALL ADD.BAR ADD.MENU ADD.COMMAND ENABLE.COMMAND CHECK.COMMAND RENAME.COMMAND SHOW.BAR DELETE.MENU DELETE.COMMAND
GET.CHART.ITEM DIALOG.BOX/1 CLEAN/1 MDETERM/1 MINVERSE/1 MMULT/2 FILES IPMT PPMT COUNTA
CANCEL.KEY FOR WHILE/1 BREAK NEXT INITIATE/2 REQUEST/2 POKE/3 EXECUTE/2 TERMINATE/1
RESTART HELP GET.BAR PRODUCT FACT/1 GET.CELL GET.WORKSPACE/1 GET.WINDOW GET.DOCUMENT DPRODUCT/3
ISNONTEXT/1 GET.NOTE NOTE STDEVP VARP DSTDEVP/3 DVARP/3 TRUNC/1 ISLOGICAL/1 DCOUNTA/3
DELETE.BAR UNREGISTER/1 - - USDOLLAR FINDB SEARCHB REPLACEB/4 LEFTB RIGHTB
MIDB/3 LENB/1 ROUNDUP/2 ROUNDDOWN/2 ASC/1 DBCS/1 RANK - - ADDRESS
DAYS360 TODAY VDB ELSE ELSE.IF END.IF/0 FOR.CELL MEDIAN SUMPRODUCT SINH/1
COSH/1 TANH/1 ASINH/1 ACOSH/1 ATANH/1 DGET/3 CREATE.OBJECT VOLATILE LAST.ERROR CUSTOM.UNDO
CUSTOM.REPEAT FORMULA.CONVERT GET.LINK.INFO TEXT.BOX INFO/1 GROUP GET.OBJECT DB/4 PAUSE -
- RESUME FREQUENCY/2 ADD.TOOLBAR DELETE.TOOLBAR - RESET.TOOLBAR EVALUATE/1 GET.TOOLBAR GET.TOOL
SPELLING.CHECK ERROR.TYPE/1 APP.TITLE WINDOW.TITLE SAVE.TOOLBAR ENABLE.TOOL PRESS.TOOL REGISTER.ID GET.WORKBOOK AVEDEV
BETADIST GAMMALN/1 BETAINV BINOMDIST/4 CHIDIST/2 CHIINV/2 COMBIN/2 CONFIDENCE/3 CRITBINOM/3 EVEN/1
EXPONDIST/3 FDIST/3 FINV/3 FISHER/1 FISHERINV/1 FLOOR/2 GAMMADIST/4 GAMMAINV/3 CEILING/2 HYPGEOMDIST/4
LOGNORMDIST/3 LOGINV/3 NEGBINOMDIST/3 NORMDIST/4 NORMSDIST/1 NORMINV/3 NORMSINV/1 STANDARDIZE/3 ODD/1 PERMUT/2
POISSON/3 TDIST/3 WEIBULL/4 SUMXMY2/2 SUMX2MY2/2 SUMX2PY2/2 CHITEST/2 CORREL/2 COVAR/2 FORECAST/3
FTEST/2 INTERCEPT/2 PEARSON/2 RSQ/2 STEYX/2 SLOPE/2 TTEST/4 PROB DEVSQ GEOMEAN
HARMEAN SUMSQ KURT SKEW ZTEST LARGE/2 SMALL/2 QUARTILE/2 PERCENTILE/2 PERCENTRANK
MODE TRIMMEAN/2 TINV/2 - MOVIE.COMMAND GET.MOVIE CONCATENATE POWER/2 PIVOT.ADD.DATA GET.PIVOT.TABLE
GET.PIVOT.FIELD GET.PIVOT.ITEM RADIANS/1 DEGREES/1 SUBTOTAL SUMIF COUNTIF/2 COUNTBLANK/1 SCENARIO.GET OPTIONS.LISTS.GET
ISPMT/4 DATEDIF/3 DATESTRING/1 NUMBERSTRING/2 ROMAN OPEN.DIALOG SAVE.DIALOG VIEW.GET GETPIVOTDATA HYPERLINK
PHONETIC/1 AVERAGEA MAXA MINA STDEVPA VARPA STDEVA VARA BAHTTEXT/1 THAIDAYOFWEEK/1
THAIDIGIT/1 THAIMONTHOFYEAR/1 THAINUMSOUND/1 THAINUMSTRING/1 THAISTRINGLENGTH/1 ISTHAIDIGIT/1 ROUNDBAHTDOWN/1 ROUNDBAHTUP/1 THAIYEAR/1 RTD
CUBEVALUE CUBEMEMBER CUBEMEMBERPROPERTY/3 CUBERANKEDMEMBER HEX2BIN HEX2DEC/1 HEX2OCT DEC2BIN DEC2HEX DEC2OCT
OCT2BIN OCT2HEX OCT2DEC/1 BIN2DEC/1 BIN2OCT BIN2HEX IMSUB/2 IMDIV/2 IMPOWER/2 IMABS/1
IMSQRT/1 IMLN/1 IMLOG2/1 IMLOG10/1 IMSIN/1 IMCOS/1 IMEXP/1 IMARGUMENT/1 IMCONJUGATE/1 IMAGINARY/1
IMREAL/1 COMPLEX IMSUM IMPRODUCT SERIESSUM/4 FACTDOUBLE/1 SQRTPI/1 QUOTIENT/2 DELTA GESTEP
ISEVEN/1 ISODD/1 MROUND/2 ERF ERFC/1 BESSELJ/2 BESSELK/2 BESSELY/2 BESSELI/2 XIRR
XNPV/3 PRICEMAT YIELDMAT INTRATE RECEIVED DISC PRICEDISC YIELDDISC TBILLEQ/3 TBILLPRICE/3
TBILLYIELD/3 PRICE YIELD DOLLARDE/2 DOLLARFR/2 NOMINAL/2 EFFECT/2 CUMPRINC/6 CUMIPMT/6 EDATE/2
EOMONTH/2 YEARFRAC COUPDAYBS COUPDAYS COUPDAYSNC COUPNCD COUPNUM COUPPCD DURATION MDURATION
ODDLPRICE ODDLYIELD ODDFPRICE ODDFYIELD RANDBETWEEN/2 WEEKNUM AMORDEGRC AMORLINC CONVERT/3 ACCRINT
ACCRINTM WORKDAY NETWORKDAYS GCD MULTINOMIAL LCM FVSCHEDULE/2 CUBEKPIMEMBER CUBESET CUBESETCOUNT/1
IFERROR/2 COUNTIFS SUMIFS AVERAGEIF AVERAGEIFS`;

/**
 * Excel 4.0 macro commands by index ([MS-XLS] 2.5.198.4 Cetab), as "index:NAME" for those that have one. They are
 * called in a macro sheet's formulas by a PtgFuncVar token whose index has its top bit set.
 */
const CETAB = `
0:BEEP 1:OPEN 2:OPEN.LINKS 3:CLOSE.ALL 4:SAVE 5:SAVE.AS 6:FILE.DELETE 7:PAGE.SETUP 8:PRINT 9:PRINTER.SETUP 10:QUIT
11:NEW.WINDOW 12:ARRANGE.ALL 13:WINDOW.SIZE 14:WINDOW.MOVE 15:FULL 16:CLOSE 17:RUN 22:SET.PRINT.AREA
23:SET.PRINT.TITLES 24:SET.PAGE.BREAK 25:REMOVE.PAGE.BREAK 26:FONT 27:DISPLAY 28:PROTECT.DOCUMENT 29:PRECISION
30:A1.R1C1 31:CALCULATE.NOW 32:CALCULATION 34:DATA.FIND 35:EXTRACT 36:DATA.DELETE 37:SET.DATABASE 38:SET.CRITERIA
39:SORT 40:DATA.SERIES 41:TABLE 42:FORMAT.NUMBER 43:ALIGNMENT 44:STYLE 45:BORDER 46:CELL.PROTECTION
47:COLUMN.WIDTH 48:UNDO 49:CUT 50:COPY 51:PASTE 52:CLEAR 53:PASTE.SPECIAL 54:EDIT.DELETE 55:INSERT 56:FILL.RIGHT
57:FILL.DOWN 61:DEFINE.NAME 62:CREATE.NAMES 63:FORMULA.GOTO 64:FORMULA.FIND 65:SELECT.LAST.CELL
66:SHOW.ACTIVE.CELL 67:GALLERY.AREA 68:GALLERY.BAR 69:GALLERY.COLUMN 70:GALLERY.LINE 71:GALLERY.PIE
72:GALLERY.SCATTER 73:COMBINATION 74:PREFERRED 75:ADD.OVERLAY 76:GRIDLINES 77:SET.PREFERRED 78:AXES 79:LEGEND
80:ATTACH.TEXT 81:ADD.ARROW 82:SELECT.CHART 83:SELECT.PLOT.AREA 84:PATTERNS 85:MAIN.CHART 86:OVERLAY 87:SCALE
88:FORMAT.LEGEND 89:FORMAT.TEXT 90:EDIT.REPEAT 91:PARSE 92:JUSTIFY 93:HIDE 94:UNHIDE 95:WORKSPACE 96:FORMULA
97:FORMULA.FILL 98:FORMULA.ARRAY 99:DATA.FIND.NEXT 100:DATA.FIND.PREV 101:FORMULA.FIND.NEXT 102:FORMULA.FIND.PREV
103:ACTIVATE 104:ACTIVATE.NEXT 105:ACTIVATE.PREV 106:UNLOCKED.NEXT 107:UNLOCKED.PREV 108:COPY.PICTURE 109:SELECT
110:DELETE.NAME 111:DELETE.FORMAT 112:VLINE 113:HLINE 114:VPAGE 115:HPAGE 116:VSCROLL 117:HSCROLL 118:ALERT
119:NEW 120:CANCEL.COPY 121:SHOW.CLIPBOARD 122:MESSAGE 124:PASTE.LINK 125:APP.ACTIVATE 126:DELETE.ARROW
127:ROW.HEIGHT 128:FORMAT.MOVE 129:FORMAT.SIZE 130:FORMULA.REPLACE 131:SEND.KEYS 132:SELECT.SPECIAL
133:APPLY.NAMES 134:REPLACE.FONT 135:FREEZE.PANES 136:SHOW.INFO 137:SPLIT 138:ON.WINDOW 139:ON.DATA
140:DISABLE.INPUT 142:OUTLINE 143:LIST.NAMES 144:FILE.CLOSE 145:SAVE.WORKBOOK 146:DATA.FORM 147:COPY.CHART
148:ON.TIME 149:WAIT 150:FORMAT.FONT 151:FILL.UP 152:FILL.LEFT 153:DELETE.OVERLAY 155:SHORT.MENUS
159:SET.UPDATE.STATUS 161:COLOR.PALETTE 162:DELETE.STYLE 163:WINDOW.RESTORE 164:WINDOW.MAXIMIZE 166:CHANGE.LINK
167:CALCULATE.DOCUMENT 168:ON.KEY 169:APP.RESTORE 170:APP.MOVE 171:APP.SIZE 172:APP.MINIMIZE 173:APP.MAXIMIZE
174:BRING.TO.FRONT 175:SEND.TO.BACK 185:MAIN.CHART.TYPE 186:OVERLAY.CHART.TYPE 187:SELECT.END 188:OPEN.MAIL
189:SEND.MAIL 190:STANDARD.FONT 191:CONSOLIDATE 192:SORT.SPECIAL 193:GALLERY.3D.AREA 194:GALLERY.3D.COLUMN
195:GALLERY.3D.LINE 196:GALLERY.3D.PIE 197:VIEW.3D 198:GOAL.SEEK 199:WORKGROUP 200:FILL.GROUP 201:UPDATE.LINK
202:PROMOTE 203:DEMOTE 204:SHOW.DETAIL 206:UNGROUP 207:OBJECT.PROPERTIES 208:SAVE.NEW.OBJECT 209:SHARE
210:SHARE.NAME 211:DUPLICATE 212:APPLY.STYLE 213:ASSIGN.TO.OBJECT 214:OBJECT.PROTECTION 215:HIDE.OBJECT
216:SET.EXTRACT 217:CREATE.PUBLISHER 218:SUBSCRIBE.TO 219:ATTRIBUTES 220:SHOW.TOOLBAR 222:PRINT.PREVIEW
223:EDIT.COLOR 224:SHOW.LEVELS 225:FORMAT.MAIN 226:FORMAT.OVERLAY 227:ON.RECALC 228:EDIT.SERIES 229:DEFINE.STYLE
240:LINE.PRINT 243:ENTER.DATA 249:GALLERY.RADAR 250:MERGE.STYLES 251:EDITION.OPTIONS 252:PASTE.PICTURE
253:PASTE.PICTURE.LINK 254:SPELLING 256:ZOOM 259:INSERT.OBJECT 260:WINDOW.MINIMIZE 265:SOUND.NOTE 266:SOUND.PLAY
267:FORMAT.SHAPE 268:EXTEND.POLYGON 269:FORMAT.AUTO 272:GALLERY.3D.BAR 273:GALLERY.3D.SURFACE 274:FILL.AUTO
276:CUSTOMIZE.TOOLBAR 277:ADD.TOOL 278:EDIT.OBJECT 279:ON.DOUBLECLICK 280:ON.ENTRY 281:WORKBOOK.ADD
282:WORKBOOK.MOVE 283:WORKBOOK.COPY 284:WORKBOOK.OPTIONS 285:SAVE.WORKSPACE 288:CHART.WIZARD 289:DELETE.TOOL
290:MOVE.TOOL 291:WORKBOOK.SELECT 292:WORKBOOK.ACTIVATE 293:ASSIGN.TO.TOOL 295:COPY.TOOL 296:RESET.TOOL
297:CONSTRAIN.NUMERIC 298:PASTE.TOOL 302:WORKBOOK.NEW 305:SCENARIO.CELLS 306:SCENARIO.DELETE 307:SCENARIO.ADD
308:SCENARIO.EDIT 309:SCENARIO.SHOW 310:SCENARIO.SHOW.NEXT 311:SCENARIO.SUMMARY 312:PIVOT.TABLE.WIZARD
313:PIVOT.FIELD.PROPERTIES 314:PIVOT.FIELD 315:PIVOT.ITEM 316:PIVOT.ADD.FIELDS 318:OPTIONS.CALCULATION
319:OPTIONS.EDIT 320:OPTIONS.VIEW 321:ADDIN.MANAGER 322:MENU.EDITOR 323:ATTACH.TOOLBARS 325:OPTIONS.CHART
328:VBA.INSERT.FILE 330:VBA.PROCEDURE.DEFINITION 336:ROUTING.SLIP 338:ROUTE.DOCUMENT 339:MAIL.LOGON
342:INSERT.PICTURE 343:EDIT.TOOL 344:GALLERY.DOUGHNUT 350:CHART.TREND 352:PIVOT.ITEM.PROPERTIES
354:WORKBOOK.INSERT 355:OPTIONS.TRANSITION 356:OPTIONS.GENERAL 370:FILTER.ADVANCED 373:MAIL.ADD.MAILER
374:MAIL.DELETE.MAILER 375:MAIL.REPLY 376:MAIL.REPLY.ALL 377:MAIL.FORWARD 378:MAIL.NEXT.LETTER 379:DATA.LABEL
380:INSERT.TITLE 381:FONT.PROPERTIES 382:MACRO.OPTIONS 383:WORKBOOK.HIDE 384:WORKBOOK.UNHIDE 385:WORKBOOK.DELETE
386:WORKBOOK.NAME 388:GALLERY.CUSTOM 390:ADD.CHART.AUTOFORMAT 391:DELETE.CHART.AUTOFORMAT 392:CHART.ADD.DATA
393:AUTO.OUTLINE 394:TAB.ORDER 395:SHOW.DIALOG 396:SELECT.ALL 397:UNGROUP.SHEETS 398:SUBTOTAL.CREATE
399:SUBTOTAL.REMOVE 400:RENAME.OBJECT 412:WORKBOOK.SCROLL 413:WORKBOOK.NEXT 414:WORKBOOK.PREV
415:WORKBOOK.TAB.SPLIT 416:FULL.SCREEN 417:WORKBOOK.PROTECT 420:SCROLLBAR.PROPERTIES 421:PIVOT.SHOW.PAGES
422:TEXT.TO.COLUMNS 423:FORMAT.CHARTTYPE 424:LINK.FORMAT 425:TRACER.DISPLAY 430:TRACER.NAVIGATE 431:TRACER.CLEAR
432:TRACER.ERROR 433:PIVOT.FIELD.GROUP 434:PIVOT.FIELD.UNGROUP 435:CHECKBOX.PROPERTIES 436:LABEL.PROPERTIES
437:LISTBOX.PROPERTIES 438:EDITBOX.PROPERTIES 439:PIVOT.REFRESH 440:LINK.COMBO 441:OPEN.TEXT 442:HIDE.DIALOG
443:SET.DIALOG.FOCUS 444:ENABLE.OBJECT 445:PUSHBUTTON.PROPERTIES 446:SET.DIALOG.DEFAULT 447:FILTER
448:FILTER.SHOW.ALL 449:CLEAR.OUTLINE 450:FUNCTION.WIZARD 451:ADD.LIST.ITEM 452:SET.LIST.ITEM
453:REMOVE.LIST.ITEM 454:SELECT.LIST.ITEM 455:SET.CONTROL.VALUE 456:SAVE.COPY.AS 458:OPTIONS.LISTS.ADD
459:OPTIONS.LISTS.DELETE 460:SERIES.AXES 461:SERIES.X 462:SERIES.Y 463:ERRORBAR.X 464:ERRORBAR.Y
465:FORMAT.CHART 466:SERIES.ORDER 467:MAIL.LOGOFF 468:CLEAR.ROUTING.SLIP 469:APP.ACTIVATE.MICROSOFT
470:MAIL.EDIT.MAILER 471:ON.SHEET 472:STANDARD.WIDTH 473:SCENARIO.MERGE 474:SUMMARY.INFO 475:FIND.FILE
476:ACTIVE.CELL.FONT 477:ENABLE.TIPWIZARD 478:VBA.MAKE.ADDIN 480:INSERTDATATABLE 481:WORKGROUP.OPTIONS
482:MAIL.SEND.MAILER 485:AUTOCORRECT 489:POST.DOCUMENT 491:PICKLIST 493:VIEW.SHOW 494:VIEW.DEFINE 495:VIEW.DELETE
509:SHEET.BACKGROUND 510:INSERT.MAP.OBJECT 511:OPTIONS.MENONO 517:MSOCHECKS 518:NORMAL 519:LAYOUT
520:RM.PRINT.AREA 521:CLEAR.PRINT.AREA 522:ADD.PRINT.AREA 523:MOVE.BRK 545:HIDECURR.NOTE 546:HIDEALL.NOTES
547:DELETE.NOTE 548:TRAVERSE.NOTES 549:ACTIVATE.NOTES 620:PROTECT.REVISIONS 621:UNPROTECT.REVISIONS
647:OPTIONS.ME 653:WEB.PUBLISH 667:NEWWEBQUERY 673:PIVOT.TABLE.CHART 753:OPTIONS.SAVE 755:OPTIONS.SPELL
808:HIDEALL.INKANNOTS`;

/** The built-in functions, by index: name, and how many arguments it takes when that is fixed. */
const FUNCTIONS: ({ name: string; argc?: number } | null)[] = FTAB.trim()
  .split(/\s+/)
  .map((f) => {
    if (f === '-') return null;
    const [name, argc] = f.split('/');
    return argc === undefined ? { name } : { name, argc: Number(argc) };
  });

/** The macro commands, by index. */
const COMMANDS = new Map(
  CETAB.trim()
    .split(/\s+/)
    .map((c) => {
      const colon = c.indexOf(':');
      return [Number(c.slice(0, colon)), c.slice(colon + 1)] as const;
    }),
);

/** How many functions and macro commands the tables name, for the manual and tests. */
export const FUNCTION_COUNT = FUNCTIONS.filter(Boolean).length;
export const COMMAND_COUNT = COMMANDS.size;

// ---------- What a formula can refer to ----------

/** A workbook another one's formulas refer to, or the workbook itself ([MS-XLS] 2.4.271 SupBook). */
export interface SupBook {
  /**
   * "self": this workbook; "addin": the functions of add-ins (the Analysis ToolPak's, a user's own); "external":
   * another workbook; "dde": a DDE or OLE link to another program.
   */
  kind: 'self' | 'addin' | 'external' | 'dde';
  /** For another workbook: its path as the file records it ("C:\Finance\Book2.xls"), and its file name. */
  path?: string;
  file?: string;
  /** Its sheets' names, for another workbook. */
  sheets: string[];
  /** The names its EXTERNNAME records give (add-in functions, another workbook's defined names, DDE items), in order. */
  names: string[];
}

/** A defined name ([MS-XLS] 2.4.150 Lbl): its text, and the sheet it belongs to (-1 for the whole workbook). */
export interface DefinedName {
  name: string;
  sheet: number;
}

/** What a workbook's formulas can name, read from its globals before any sheet. */
export interface FormulaBook {
  /** 8 for Excel 97–2003 (BIFF8), 5 for Excel 5.0/95 (BIFF5, BIFF7). */
  biff: 5 | 8;
  /** The sheets, in order. */
  sheets: string[];
  /** BIFF8's EXTERNSHEET: what each 3-D reference's index means, a book (into `books`) and a range of its sheets. */
  xti: { book: number; first: number; last: number }[];
  books: SupBook[];
  names: DefinedName[];
  /** How BIFF5 writes a string of single bytes, in the workbook's code page. */
  bytes: (b: Buffer) => string;
}

/**
 * Where a formula is, which decides what its relative references are relative to:
 * - "cell": a cell's own formula, whose references hold the cells they name;
 * - "shared": a formula several cells share (SHRFMLA), whose relative references are offsets from each cell;
 * - "array": an array formula over a range (ARRAY), whose references hold the cells they name, and any offsets are
 *   from the range's first cell;
 * - "name": a defined name's, "rule": a data validation's, "chart": a chart series': only references fixed in place
 *   are read, since what a relative one there is relative to is not something this reader can be sure of.
 */
export interface FormulaPlace {
  kind: 'cell' | 'shared' | 'array' | 'name' | 'rule' | 'chart';
  /** The cell the formula belongs to (rows and columns from 0), for offsets. */
  row: number;
  col: number;
  /** The sheet it is on (-1 for a name of the whole workbook), which decides when a defined name is written with its sheet. */
  sheet: number;
}

// ---------- Writing references ----------

/** A column's letters: 0 is A, 255 is IV. */
const columnName = (index: number): string => {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
};

/**
 * Whether Excel writes a sheet's or a book's name as it is in a reference, or in single quotes: plainly when it is a
 * word of letters, digits, underscores and points that does not start with a digit and could not be read as a cell
 * ("A1", "R1C1"), and in quotes otherwise, a quote in it doubled.
 */
const plain = (name: string) =>
  /^[\p{L}_][\p{L}\p{N}_.]*$/u.test(name) && !/^[A-Za-z]{1,3}\d+$/.test(name) && !/^[Rr]\d*[Cc]?\d*$/.test(name);
const quoted = (text: string, simple: boolean) => (simple ? text : `'${text.replace(/'/g, "''")}'`);

/** Why a formula is not read: caught where the formula is read, never shown. */
class Unreadable extends Error {}
const stop = (): never => {
  throw new Unreadable();
};

/** A number as Excel writes it in a formula: at most 15 significant digits, an exponent as "1E+21". */
function numberText(n: number): string {
  if (!Number.isFinite(n)) return stop();
  return String(Number(n.toPrecision(15))).replace(
    /e([+-])(\d+)$/,
    (_m, sign: string, digits: string) => `E${sign}${digits.padStart(2, '0')}`,
  );
}

/**
 * The text of the formula `rgce` holds, with `extra` the bytes the file keeps after it (array constants and the
 * cells a PtgMemArea names), at `place` in `book`; null when it cannot be read with certainty (see the top of this
 * file).
 */
export function formulaText(rgce: Buffer, extra: Buffer, place: FormulaPlace, book: FormulaBook): string | null {
  try {
    return decompile(rgce, extra, place, book);
  } catch (err) {
    if (err instanceof Unreadable || err instanceof RangeError) return null;
    throw err;
  }
}

interface Item {
  text: string;
  /** A defined or external name, which a user-defined function call takes as its first operand. */
  name?: boolean;
}

function decompile(rgce: Buffer, extra: Buffer, place: FormulaPlace, book: FormulaBook): string {
  const biff8 = book.biff === 8;
  const maxRow = biff8 ? 0xffff : 0x3fff;
  const stack: Item[] = [];
  let at = 0;
  let extraAt = 0;
  // Spaces the author typed, kept for the token they go before: before it, before its "(", before its ")".
  let before = '';
  let open = '';
  let close = '';
  const need = (n: number) => {
    if (at + n > rgce.length) stop();
  };
  const needExtra = (n: number) => {
    if (extraAt + n > extra.length) stop();
  };
  const u8 = () => (need(1), rgce[at++]);
  const u16 = () => (need(2), (at += 2), rgce.readUInt16LE(at - 2));
  const i16 = () => (need(2), (at += 2), rgce.readInt16LE(at - 2));
  const u32 = () => (need(4), (at += 4), rgce.readUInt32LE(at - 4));
  const pop = (): Item => stack.pop() ?? stop();
  const popMany = (n: number): Item[] => {
    if (n > stack.length) stop();
    return stack.splice(stack.length - n, n);
  };
  const push = (text: string, name = false) => {
    stack.push({ text: before + text, ...(name ? { name } : {}) });
    before = '';
  };
  /** Spaces typed before the operator or function just met, taken once. */
  const spaces = () => {
    const s = before;
    before = '';
    return s;
  };

  /** A cell, from a row and a column field each with whether it is relative; `offsets` when they are offsets. */
  const cell = (row: number, col: number, rowRel: boolean, colRel: boolean, offsets: boolean) => {
    let r = row;
    let c = col;
    if (offsets) {
      // An offset from the cell, signed: 16 bits of row (14 in BIFF5) and 8 of column. Excel's references wrap at the
      // edges of the sheet, as these do.
      if (rowRel) r = (place.row + (biff8 ? (row << 16) >> 16 : (row << 18) >> 18)) & maxRow;
      if (colRel) c = (place.col + ((col << 24) >> 24)) & 0xff;
    } else if ((rowRel || colRel) && !['cell', 'array'].includes(place.kind)) stop();
    if (r > maxRow || c > 0xff) stop();
    return { r, c, rowRel, colRel };
  };
  type Cell = ReturnType<typeof cell>;
  const cellText = (x: Cell) => `${x.colRel ? '' : '$'}${columnName(x.c)}${x.rowRel ? '' : '$'}${x.r + 1}`;
  /** An area as Excel writes it: "A1:B2", or a whole column "A:B" or a whole row "1:2" where it spans the sheet. */
  const areaText = (a: Cell, b: Cell) => {
    if (a.c === 0 && b.c === 0xff && !(a.r === 0 && b.r === maxRow))
      return `${a.rowRel ? '' : '$'}${a.r + 1}:${b.rowRel ? '' : '$'}${b.r + 1}`;
    if (a.r === 0 && b.r === maxRow && !(a.c === 0 && b.c === 0xff))
      return `${a.colRel ? '' : '$'}${columnName(a.c)}:${b.colRel ? '' : '$'}${columnName(b.c)}`;
    return `${cellText(a)}:${cellText(b)}`;
  };

  /** A reference's row and column fields: BIFF8 keeps the flags with the column, BIFF5 with the row. */
  const readCell = (offsets: boolean): Cell => {
    if (biff8) {
      const row = u16();
      const col = u16();
      return cell(row, col & 0x3fff, (col & 0x8000) !== 0, (col & 0x4000) !== 0, offsets);
    }
    const row = u16();
    const col = u8();
    return cell(row & 0x3fff, col, (row & 0x8000) !== 0, (row & 0x4000) !== 0, offsets);
  };
  const readArea = (offsets: boolean): [Cell, Cell] => {
    if (biff8) {
      const r1 = u16();
      const r2 = u16();
      const c1 = u16();
      const c2 = u16();
      return [
        cell(r1, c1 & 0x3fff, (c1 & 0x8000) !== 0, (c1 & 0x4000) !== 0, offsets),
        cell(r2, c2 & 0x3fff, (c2 & 0x8000) !== 0, (c2 & 0x4000) !== 0, offsets),
      ];
    }
    const r1 = u16();
    const r2 = u16();
    const c1 = u8();
    const c2 = u8();
    return [
      cell(r1 & 0x3fff, c1, (r1 & 0x8000) !== 0, (r1 & 0x4000) !== 0, offsets),
      cell(r2 & 0x3fff, c2, (r2 & 0x8000) !== 0, (r2 & 0x4000) !== 0, offsets),
    ];
  };

  /** A sheet or range of sheets as a 3-D reference writes it, with its "!": "Sheet2!", "'Q1:Q4'!", "[Book2.xls]Rates!". */
  const sheetsText = (first: number, last: number, sheets: string[], file?: string): string => {
    // 0xFFFF: a sheet deleted since; 0xFFFE: the workbook as a whole, which a cell reference cannot be.
    if (first === 0xffff || last === 0xffff) return file === undefined ? '#REF!' : stop();
    const a = sheets[first] ?? stop();
    const b = sheets[last] ?? stop();
    const names = first === last ? a : `${a}:${b}`;
    const simple = plain(a) && plain(b);
    return file === undefined
      ? `${quoted(names, simple)}!`
      : `${quoted(`[${file}]${names}`, simple && /^[\p{L}\p{N}_.]+$/u.test(file))}!`;
  };
  const prefix3d = (): string => {
    if (!biff8) {
      const ixals = i16();
      need(8);
      at += 8;
      const first = u16();
      const last = u16();
      // A negative index: this workbook's own sheets. A positive one names another workbook by an EXTERNSHEET
      // record of its own, which is not read here.
      if (ixals >= 0) stop();
      return sheetsText(first, last, book.sheets);
    }
    const xti = book.xti[u16()] ?? stop();
    const sb = book.books[xti.book] ?? stop();
    if (sb.kind === 'self') return sheetsText(xti.first, xti.last, book.sheets);
    if (sb.kind === 'external') return sheetsText(xti.first, xti.last, sb.sheets, sb.file ?? stop());
    return stop();
  };
  /** A defined name as a formula writes it: with its sheet when it is that sheet's own and the formula is elsewhere. */
  const nameText = (n: DefinedName) =>
    n.sheet >= 0 && n.sheet !== place.sheet
      ? `${quoted(book.sheets[n.sheet] ?? stop(), plain(book.sheets[n.sheet] ?? ''))}!${n.name}`
      : n.name;

  /** A string as BIFF8 keeps it in a token: count, then whether its characters are one byte or two. */
  const shortString = (): string => {
    if (!biff8) {
      const cch = u8();
      need(cch);
      at += cch;
      return book.bytes(rgce.subarray(at - cch, at));
    }
    const cch = u8();
    const wide = u8() & 1;
    const size = cch * (wide ? 2 : 1);
    need(size);
    at += size;
    return wide ? rgce.toString('utf16le', at - size, at) : rgce.toString('latin1', at - size, at);
  };
  const literal = (s: string) => `"${s.replace(/"/g, '""')}"`;

  /** An array constant, from the bytes after the formula ([MS-XLS] 2.5.198.8 PtgExtraArray): "{1,2;3,4}". */
  const arrayConstant = (): string => {
    if (!biff8) return stop();
    needExtra(3);
    const cols = extra[extraAt] + 1;
    const rows = extra.readUInt16LE(extraAt + 1) + 1;
    extraAt += 3;
    // Each value is at least 9 bytes but a string's, which is at least 4: no more of them than that fits.
    if (rows * cols * 4 > extra.length - extraAt) stop();
    const lines: string[] = [];
    for (let r = 0; r < rows; r++) {
      const values: string[] = [];
      for (let c = 0; c < cols; c++) {
        needExtra(1);
        const type = extra[extraAt++];
        if (type === 0x01) {
          needExtra(8);
          values.push(numberText(extra.readDoubleLE(extraAt)));
          extraAt += 8;
        } else if (type === 0x02) {
          needExtra(3);
          const cch = extra.readUInt16LE(extraAt);
          const wide = extra[extraAt + 2] & 1;
          const size = cch * (wide ? 2 : 1);
          extraAt += 3;
          needExtra(size);
          values.push(literal(extra.toString(wide ? 'utf16le' : 'latin1', extraAt, extraAt + size)));
          extraAt += size;
        } else if (type === 0x04 || type === 0x10) {
          needExtra(8);
          const v = extra[extraAt];
          values.push(type === 0x04 ? (v === 1 ? 'TRUE' : v === 0 ? 'FALSE' : stop()) : (ERRORS[v] ?? stop()));
          extraAt += 8;
        } else stop();
      }
      lines.push(values.join(','));
    }
    return `{${lines.join(';')}}`;
  };

  /** A function call: its name, and its arguments off the stack. */
  const call = (name: string, args: Item[]) => {
    const sp = spaces() + open;
    const cl = close;
    open = '';
    close = '';
    push(`${sp}${name}(${args.map((a) => a.text).join(',')}${cl})`);
  };

  const binary: Record<number, string> = {
    0x03: '+',
    0x04: '-',
    0x05: '*',
    0x06: '/',
    0x07: '^',
    0x08: '&',
    0x09: '<',
    0x0a: '<=',
    0x0b: '=',
    0x0c: '>=',
    0x0d: '>',
    0x0e: '<>',
    0x0f: ' ',
    0x10: ',',
    0x11: ':',
  };

  while (at < rgce.length) {
    const ptg = rgce[at++];
    // Tokens 0x20 to 0x7F come in three classes (reference, value, array) that read alike.
    const id = ptg >= 0x20 && ptg < 0x80 ? (ptg & 0x1f) | 0x20 : ptg;
    if (binary[id] !== undefined) {
      const right = pop();
      const left = pop();
      push(`${left.text}${spaces()}${binary[id]}${right.text}`);
      continue;
    }
    switch (id) {
      case 0x12: // PtgUplus
      case 0x13: {
        // PtgUminus
        const x = pop();
        push(`${spaces()}${id === 0x12 ? '+' : '-'}${x.text}`);
        break;
      }
      case 0x14: // PtgPercent
        push(`${pop().text}${spaces()}%`);
        break;
      case 0x15: {
        // PtgParen: the parentheses the author typed.
        const x = pop();
        const sp = spaces() + open;
        push(`${sp}(${x.text}${close})`);
        open = '';
        close = '';
        break;
      }
      case 0x16: // PtgMissArg: an argument left out, as in IF(A1,,2).
        push('');
        break;
      case 0x17: // PtgStr
        push(literal(shortString()));
        break;
      case 0x19: {
        // PtgAttr: no text of its own but a SUM of one argument, and spaces the author typed.
        const kind = u8();
        if (kind === 0x40 || kind === 0x41) {
          const type = u8();
          const count = u8();
          if (type === 0x00) before += ' '.repeat(count);
          else if (type === 0x01) before += count ? ' ' : '';
          else if (type === 0x02) open += ' '.repeat(count);
          else if (type === 0x03) open += count ? ' ' : '';
          else if (type === 0x04) close += ' '.repeat(count);
          else if (type === 0x05) close += count ? ' ' : '';
          else if (type !== 0x06) stop(); // 0x06: spaces before the formula's "=", which is not written with it.
        } else if (kind === 0x04) {
          // CHOOSE's jump table: how far to each of its choices, which the tokens that follow say anyway.
          const count = u16();
          need((count + 1) * 2);
          at += (count + 1) * 2;
        } else if (kind === 0x10) {
          u16();
          call('SUM', [pop()]);
        } else if ([0x01, 0x02, 0x08, 0x20, 0x21].includes(kind)) {
          // Volatile, IF's and CHOOSE's jumps, an assignment in a macro: nothing to write.
          u16();
        } else stop();
        break;
      }
      case 0x1c: // PtgErr
        push(ERRORS[u8()] ?? stop());
        break;
      case 0x1d: {
        // PtgBool
        const v = u8();
        push(v === 1 ? 'TRUE' : v === 0 ? 'FALSE' : stop());
        break;
      }
      case 0x1e: // PtgInt
        push(String(u16()));
        break;
      case 0x1f: // PtgNum
        need(8);
        push(numberText(rgce.readDoubleLE(at)));
        at += 8;
        break;
      case 0x20: // PtgArray: its values are kept after the formula.
        need(7);
        at += 7;
        push(arrayConstant());
        break;
      case 0x21: {
        // PtgFunc: a built-in function of a fixed number of arguments.
        const f = FUNCTIONS[u16()] ?? stop();
        if (f.argc === undefined) stop();
        call(f.name, popMany(f.argc!));
        break;
      }
      case 0x22: {
        // PtgFuncVar: a function of a varying number of arguments, a macro command, or one the user or an add-in made.
        const count = u8();
        const argc = count & 0x7f;
        const tab = u16();
        const args = popMany(argc);
        // A macro command's dialog-box form, which Excel writes with a question mark ("FONT?").
        const prompt = count & 0x80 ? '?' : '';
        if (prompt && !(tab & 0x8000)) stop();
        if (tab === 0x00ff) {
          // A user-defined or add-in function: its name comes first, as an operand of its own.
          const [fn, ...rest] = args;
          if (!fn?.name) stop();
          call(fn.text, rest);
        } else if (tab & 0x8000) call(`${COMMANDS.get(tab & 0x7fff) ?? stop()}${prompt}`, args);
        else call((FUNCTIONS[tab] ?? stop()).name, args);
        break;
      }
      case 0x23: {
        // PtgName: a defined name.
        const index = biff8 ? u32() : u16();
        if (!biff8) {
          need(12);
          at += 12;
        }
        push(nameText(book.names[index - 1] ?? stop()), true);
        break;
      }
      case 0x24: // PtgRef
        push(cellText(readCell(false)));
        break;
      case 0x25: {
        // PtgArea
        const [a, b] = readArea(false);
        push(areaText(a, b));
        break;
      }
      case 0x26: {
        // PtgMemArea: the cells an expression after it refers to, worked out ahead. The expression is the text.
        need(6);
        at += 6;
        needExtra(2);
        const count = extra.readUInt16LE(extraAt);
        extraAt += 2;
        needExtra(count * (biff8 ? 8 : 6));
        extraAt += count * (biff8 ? 8 : 6);
        break;
      }
      case 0x27: // PtgMemErr
      case 0x28: // PtgMemNoMem
        need(6);
        at += 6;
        break;
      case 0x29: // PtgMemFunc
      case 0x2e: // PtgMemAreaN
      case 0x2f: // PtgMemNoMemN
        need(2);
        at += 2;
        break;
      case 0x2a: // PtgRefErr: a reference to cells deleted since.
        need(biff8 ? 4 : 3);
        at += biff8 ? 4 : 3;
        push('#REF!');
        break;
      case 0x2b: // PtgAreaErr
        need(biff8 ? 8 : 6);
        at += biff8 ? 8 : 6;
        push('#REF!');
        break;
      case 0x2c: // PtgRefN: relative parts are offsets from the cell.
        if (place.kind !== 'shared' && place.kind !== 'array') stop();
        push(cellText(readCell(true)));
        break;
      case 0x2d: {
        // PtgAreaN
        if (place.kind !== 'shared' && place.kind !== 'array') stop();
        const [a, b] = readArea(true);
        push(areaText(a, b));
        break;
      }
      case 0x39: {
        // PtgNameX: a name in another workbook, an add-in's function, or a name of this workbook's.
        if (!biff8) stop();
        const xti = book.xti[u16()] ?? stop();
        const index = u32();
        const sb = book.books[xti.book] ?? stop();
        if (sb.kind === 'self') push(nameText(book.names[index - 1] ?? stop()), true);
        else if (sb.kind === 'addin') push(sb.names[index - 1] ?? stop(), true);
        else if (sb.kind === 'external') {
          const file = sb.file ?? stop();
          push(`${quoted(file, /^[\p{L}_][\p{L}\p{N}_.]*$/u.test(file))}!${sb.names[index - 1] ?? stop()}`, true);
        } else stop();
        break;
      }
      case 0x3a: {
        // PtgRef3d
        const sheets = prefix3d();
        push(`${sheets}${cellText(readCell(false))}`);
        break;
      }
      case 0x3b: {
        // PtgArea3d
        const sheets = prefix3d();
        const [a, b] = readArea(false);
        push(`${sheets}${areaText(a, b)}`);
        break;
      }
      case 0x3c: // PtgRefErr3d
      case 0x3d: {
        // PtgAreaErr3d
        const sheets = prefix3d();
        const size = id === 0x3c ? (biff8 ? 4 : 3) : biff8 ? 8 : 6;
        need(size);
        at += size;
        push(`${sheets === '#REF!' ? '' : sheets}#REF!`);
        break;
      }
      default:
        // PtgExp and PtgTbl belong only to a cell's own formula, which the reader resolves before this; anything
        // else is a token this reader does not know.
        stop();
    }
  }
  if (stack.length !== 1) stop();
  return stack[0].text;
}
