import { describe, expect, it } from "vitest";
import {
  colIndex,
  colName,
  criterion,
  dateSerial,
  displayValue,
  evaluate,
  FormulaSyntaxError,
  moveReferences,
  numberText,
  parseFormula,
  renameSheetReferences,
  shiftFormula,
  unknownFunctions,
  type EvalContext,
  type Scalar,
} from "../../tools/office/sheet/formula";
import { literalCell } from "../../tools/office/sheet/model";

/** A tiny workbook: formulas evaluated on demand, without caching. */
function book(sheets: Record<string, string[][]>) {
  const ctx = (sheet: string): EvalContext => ({
    sheet,
    now: () => 45000.75,
    extent: (s) => (sheets[s] ? { rows: sheets[s]!.length, cols: Math.max(0, ...sheets[s]!.map((r) => r.length)) } : null),
    cell: (s, r, c): Scalar => {
      const raw = sheets[s]?.[r]?.[c] ?? "";
      return raw.startsWith("=") ? evaluate(parseFormula(raw), ctx(s)) : literalCell(raw);
    },
  });
  return (formula: string, sheet = Object.keys(sheets)[0]!) => displayValue(evaluate(parseFormula(formula), ctx(sheet)));
}

const calc = book({
  Data: [
    ["1", "2", "x"],
    ["3", "", "TRUE"],
    ["=A1+A2", "=SUM(A1:B2)", "hello"],
    ["apple", "10", ""],
    ["banana", "20", ""],
    ["2024-03-01", "12:30:00", ""],
  ],
  "Other sheet": [["5", "=Data!A1*2"]],
});

describe("formula parser and evaluator", () => {
  it.each([
    ["=1+2*3", "7"],
    ["=-2^2", "4"],
    ["=2^3^2", "64"],
    ["=(1+2)*3", "9"],
    ["=10%", "0.1"],
    ["=50%*200", "100"],
    ["=1/0", "#DIV/0!"],
    ['="a"&"b"&1.5', "ab1.5"],
    ["=0.1+0.2", "0.3"],
    ["=1E3+1", "1001"],
    ["=1=1", "TRUE"],
    ['="A"="a"', "TRUE"],
    ['=1<"a"', "TRUE"],
    ['="x"+1', "#VALUE!"],
  ])("%s gives %s", (f, want) => expect(calc(f)).toBe(want));

  it.each([
    ["=A1+A2", "4"],
    ["=$A$1+A$2", "4"],
    ["=A3*B3", "24"],
    ["=SUM(A1:C2)", "6"],
    ["=AVERAGE(A1:B2)", "2"],
    ["=COUNT(A1:C5)", "7"],
    ["=COUNTA(A1:C5)", "12"],
    ["=COUNTBLANK(A1:C5)", "3"],
    ["=MAX(A1:B5)", "20"],
    ["=MIN(B1:B5)", "2"],
    ["=MEDIAN(1,3,2,4)", "2.5"],
    ["=LARGE(B1:B5,2)", "10"],
    ["=SUMPRODUCT(A1:A2,B1:B2)", "2"],
    ["='Other sheet'!A1+1", "6"],
    ["='Other sheet'!B1", "2"],
    ["=Nope!A1", "#REF!"],
    ["=A6+1", "45353"],
    ["=B6*24", "12.5"],
  ])("references: %s gives %s", (f, want) => expect(calc(f)).toBe(want));

  it.each([
    ['=IF(A1>0,"pos","neg")', "pos"],
    ['=IF(C2,"yes")', "yes"],
    ["=IF(FALSE,1)", "FALSE"],
    ['=IFERROR(1/0,"oops")', "oops"],
    ["=AND(TRUE,1)", "TRUE"],
    ["=OR(FALSE,0)", "FALSE"],
    ["=XOR(TRUE,TRUE,TRUE)", "TRUE"],
    ["=NOT(0)", "TRUE"],
    ['=CHOOSE(2,"a","b")', "b"],
    ["=ISBLANK(B2)", "TRUE"],
    ["=ISNUMBER(A1)", "TRUE"],
    ["=ISTEXT(C1)", "TRUE"],
    ["=ISERROR(1/0)", "TRUE"],
  ])("logic: %s gives %s", (f, want) => expect(calc(f)).toBe(want));

  it.each([
    ['=VLOOKUP("banana",A4:B5,2,FALSE)', "20"],
    ['=VLOOKUP("cherry",A4:B5,2,FALSE)', "#N/A"],
    ["=VLOOKUP(2.5,A1:B2,2)", "2"],
    ['=VLOOKUP("apple",A4:B5,3,FALSE)', "#REF!"],
    ["=HLOOKUP(2,A1:C2,2,FALSE)", "0"],
    ['=HLOOKUP("x",A1:C2,2,FALSE)', "TRUE"],
    ["=B2", "0"],
    ['=MATCH("apple",A4:A5,0)', "1"],
    ['=MATCH("b*",A4:A5,0)', "2"],
    ["=INDEX(A1:C5,4,1)", "apple"],
    ["=INDEX(A4:A5,2)", "banana"],
    ['=SUMIF(A4:A5,"b*",B4:B5)', "20"],
    ['=COUNTIF(B1:B5,">5")', "3"],
    ['=COUNTIF(A1:A5,"apple")', "1"],
    ['=AVERAGEIF(B1:B5,"<15")', "6"],
  ])("lookups and conditions: %s gives %s", (f, want) => expect(calc(f)).toBe(want));

  it.each([
    ["=ROUND(2.345,2)", "2.35"],
    ["=ROUND(-2.5,0)", "-3"],
    ["=ROUND(1234,-2)", "1200"],
    ["=ROUNDDOWN(2.99,0)", "2"],
    ["=ROUNDUP(2.01,0)", "3"],
    ["=INT(-1.5)", "-2"],
    ["=MOD(-3,2)", "1"],
    ["=MOD(1,0)", "#DIV/0!"],
    ["=ABS(-4)", "4"],
    ["=SQRT(16)", "4"],
    ["=SQRT(-1)", "#NUM!"],
    ["=POWER(2,10)", "1024"],
    ["=CEILING(2.1,1)", "3"],
    ["=FLOOR(2.9,1)", "2"],
    ["=SIGN(-3)", "-1"],
    ["=PRODUCT(2,3,4)", "24"],
  ])("maths: %s gives %s", (f, want) => expect(calc(f)).toBe(want));

  it.each([
    ['=LEN("hello")', "5"],
    ["=UPPER(C3)", "HELLO"],
    ['=LOWER("ABC")', "abc"],
    ['=PROPER("hello wORLD")', "Hello World"],
    ['=TRIM("  a   b ")', "a b"],
    ['=MID("abcdef",2,3)', "bcd"],
    ['=LEFT("abc")', "a"],
    ['=RIGHT("abc",2)', "bc"],
    ['=SUBSTITUTE("a-b-c","-","+")', "a+b+c"],
    ['=SUBSTITUTE("a-b-c","-","+",2)', "a-b+c"],
    ['=REPLACE("abcdef",2,3,"X")', "aXef"],
    ['=REPT("ab",3)', "ababab"],
    ['=FIND("b","abc")', "2"],
    ['=FIND("B","abc")', "#VALUE!"],
    ['=SEARCH("B","abc")', "2"],
    ['=EXACT("a","A")', "FALSE"],
    ['=TEXTJOIN(", ",TRUE,A4:A5,"")', "apple, banana"],
    ["=CONCAT(A1:B1)", "12"],
    ['=CONCATENATE("a",1,TRUE)', "a1TRUE"],
    ['=VALUE("12.5")', "12.5"],
  ])("text: %s gives %s", (f, want) => expect(calc(f)).toBe(want));

  it.each([
    ["=DATE(2024,3,1)", "45352"],
    ["=YEAR(45352)", "2024"],
    ["=MONTH(45352)", "3"],
    ["=DAY(45352)", "1"],
    ["=DAY(60)", "29"],
    ["=TODAY()", "45000"],
    ["=NOW()", "45000.75"],
  ])("dates: %s gives %s", (f, want) => expect(calc(f)).toBe(want));

  it("uses Excel's 1900 date serials", () => {
    expect(dateSerial(1900, 1, 1)).toBe(1);
    expect(dateSerial(1900, 3, 1)).toBe(61);
    expect(dateSerial(2024, 3, 1)).toBe(45352);
  });

  it("reports unknown functions and syntax mistakes", () => {
    expect(calc("=FOO(1)")).toBe("#NAME?");
    expect(unknownFunctions(parseFormula("=SUM(A1)+XLOOKUP(1,A:A,B:B)".replace("A:A,B:B", "A1:A2,B1:B2")))).toEqual(["XLOOKUP"]);
    expect(unknownFunctions(parseFormula("=_xlfn.CONCAT(A1)"))).toEqual([]);
    for (const bad of ["=SUM(1", "=1+", '="open', "=A1:", "=)"]) expect(() => parseFormula(bad), bad).toThrow(FormulaSyntaxError);
    expect(calc("=SUM(1;2;3)")).toBe("6");
    expect(calc("=IF(1,,2)")).toBe("0");
    expect(calc("=ROUND(2.5,)")).toBe("3");
  });

  it("shows numbers as Excel's General format does", () => {
    expect(numberText(1 / 3)).toBe("0.333333333333333");
    expect(numberText(1e21)).toBe("1E+21");
    expect(numberText(-0.000000000123)).toBe("-1.23E-10");
    expect(numberText(123456789012)).toBe("123456789012");
  });

  it("matches COUNTIF criteria like Excel", () => {
    expect(criterion(">=10")(10)).toBe(true);
    expect(criterion("<>a")("A")).toBe(false);
    expect(criterion("a?c")("abc")).toBe(true);
    expect(criterion("a~*")("a*")).toBe(true);
    expect(criterion("a~*")("ab")).toBe(false);
    expect(criterion(5)("5")).toBe(false);
    expect(criterion("")(null)).toBe(true);
  });

  it("converts column letters", () => {
    expect([colIndex("A"), colIndex("z"), colIndex("AA"), colIndex("XFD")]).toEqual([0, 25, 26, 16383]);
    expect([colName(0), colName(25), colName(26), colName(16383)]).toEqual(["A", "Z", "AA", "XFD"]);
  });
});

describe("references when cells move", () => {
  it("shifts relative references when copying", () => {
    expect(shiftFormula("=A1+$B$2+C$3+'My sheet'!D4+SUM(A1:B2)+\"A1\"+LOG10(A1)", 1, 1)).toBe("=B2+$B$2+D$3+'My sheet'!E5+SUM(B2:C3)+\"A1\"+LOG10(B2)");
    expect(shiftFormula("=A1", -1, 0)).toBe("=#REF!");
    expect(shiftFormula('="say ""A1"""&A1', 1, 0)).toBe('="say ""A1"""&A2');
  });
  it("follows inserted and deleted rows and columns", () => {
    expect(moveReferences("=SUM(A1:A10)+A5+A20+B2", "S", "S", "row", 4, 2)).toBe("=SUM(A1:A12)+A7+A22+B2");
    expect(moveReferences("=SUM(A1:A10)+A5+A20+B2", "S", "S", "row", 4, -2)).toBe("=SUM(A1:A8)+#REF!+A18+B2");
    expect(moveReferences("=SUM(A5:A6)", "S", "S", "row", 4, -2)).toBe("=SUM(#REF!)");
    expect(moveReferences("=SUM(A3:A8)", "S", "S", "row", 1, -4)).toBe("=SUM(A2:A4)");
    expect(moveReferences("=S!A5+T!A5+A5", "T", "S", "row", 0, 1)).toBe("=S!A6+T!A5+A5");
    expect(moveReferences("=$C$1+D1", "S", "S", "col", 2, 1)).toBe("=$D$1+E1");
  });
  it("follows renamed and deleted sheets", () => {
    expect(renameSheetReferences("=Sheet1!A1+'Sheet1'!B2+A1", "sheet1", "My data")).toBe("='My data'!A1+'My data'!B2+A1");
    expect(renameSheetReferences("=Old!A1:B2", "Old", null)).toBe("=#REF!");
  });
});
