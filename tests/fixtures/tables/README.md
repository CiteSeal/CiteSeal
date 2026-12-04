# Two pages with a table, for the real recognizer

Pictures of invented pages, made for `tests/forensics.test.ts` ("tables in a picture, read by the real recognizer").
They hold no real data: a parts inventory and a schedule of site visits, with made-up part numbers, sites and crews.

| File | What it is | Size |
|---|---|---|
| `parts-inventory.png` | A title, a line of text, a **ruled** table of 7 rows by 5 columns (header row, six parts, one blank Qty cell), and a note under it | 1240 × 900, 8-bit grayscale |
| `visit-schedule.png` | A title, a line of text, a table of 7 rows by 5 columns with **no lines at all** (header row, six visits, one blank Status cell), and a note under it | 1240 × 900, 8-bit grayscale |

## How they were made

Drawn once with Python's Pillow (`PIL.ImageDraw`) on a white 1240 × 900 canvas, in Arial (title at 44 px and the table's
header row in Arial Bold; table text 32 px; the line under the title and the note 28 px), black on white, with no noise or skew. The rows are 62 px apart, which is how closely
real tables are set: a table whose rows stand far enough apart (more than two lines of space between them) is read as
separate lines by the table finder, and so is a header set that far above the first row. The files are committed as they
are; making them again will not give the same bytes, and nothing needs to.

## SHA-256

```
2a46b35db07e631ae28e0e4a8874c0cbbc69bb8bfce60e48d0794891d5868118  parts-inventory.png
0b14df75f020f3aca5107a0a13d67158038c74e54ffa104aacd29f83ad05992a  visit-schedule.png
```

The test reads each with the same recognizer, settings and table finder the app uses and checks the grid it finds: the
shape, a few exact cells, and the blank cell kept. If the recognizer or its settings change and a cell comes out
differently, the test says so, which is the point.
