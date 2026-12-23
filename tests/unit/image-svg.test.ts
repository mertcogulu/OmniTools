import { describe, expect, it } from "vitest";
import { detectFileKind, isSvgStart } from "@/lib/validation/signatures";
import { fitsOutput, intrinsicSize, outputSize, parseLength, parseViewBox, renderAttrs } from "@/tools/image/svg";

const a = (width: string | null, height: string | null, viewBox: string | null = null) => ({ width, height, viewBox });

describe("SVG detection", () => {
  it("finds <svg> after a BOM, declaration, comments and a DOCTYPE", () => {
    expect(isSvgStart('<svg xmlns="http://www.w3.org/2000/svg"/>')).toBe(true);
    expect(isSvgStart('﻿<?xml version="1.0"?>\n<!-- Generator: x -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd">\n<svg>')).toBe(true);
    expect(detectFileKind(new TextEncoder().encode("  <svg width='1'></svg>"))).toBe("svg");
  });

  it("rejects HTML, other XML, entity tricks and unclosed prologues", () => {
    expect(isSvgStart("<html><svg></svg></html>")).toBe(false);
    expect(isSvgStart("<svgfoo/>")).toBe(false);
    expect(isSvgStart('<!DOCTYPE svg [<!ENTITY a "aaaa">]><svg/>')).toBe(false);
    expect(isSvgStart("<!-- never closed <svg/>")).toBe(false);
    expect(detectFileKind(new TextEncoder().encode("hello"))).toBeNull();
  });
});

describe("SVG size", () => {
  it("converts absolute units to CSS pixels and refuses relative ones", () => {
    expect(parseLength("100")).toBe(100);
    expect(parseLength("72pt")).toBeCloseTo(96);
    expect(parseLength("1in")).toBe(96);
    expect(parseLength("25.4mm")).toBeCloseTo(96);
    expect(parseLength("2.54cm")).toBeCloseTo(96);
    expect(parseLength("1e2px")).toBe(100);
    for (const bad of ["100%", "2em", "auto", "", "-5", "0", null]) expect(parseLength(bad)).toBeNull();
    expect(parseViewBox("0,0 24 24")).toEqual({ x: 0, y: 0, width: 24, height: 24 });
    expect(parseViewBox("0 0 0 10")).toBeNull();
  });

  it("works out the size like a browser does", () => {
    expect(intrinsicSize(a("200", "100"))).toEqual({ width: 200, height: 100, guessed: false });
    expect(intrinsicSize(a("200", null, "0 0 40 10"))).toEqual({ width: 200, height: 50, guessed: false });
    expect(intrinsicSize(a(null, "30", "0 0 40 10"))).toEqual({ width: 120, height: 30, guessed: false });
    expect(intrinsicSize(a("100%", "100%", "0 0 24 24"))).toEqual({ width: 24, height: 24, guessed: false });
    expect(intrinsicSize(a(null, null))).toEqual({ width: 300, height: 150, guessed: true });
  });

  it("scales to a factor or a width and checks limits", () => {
    expect(outputSize({ width: 24, height: 18 }, { scale: 4 })).toEqual({ width: 96, height: 72 });
    expect(outputSize({ width: 24, height: 18 }, { width: 1000 })).toEqual({ width: 1000, height: 750 });
    expect(fitsOutput({ width: 4096, height: 4096 })).toBe(true);
    expect(fitsOutput({ width: 20000, height: 10 })).toBe(false);
    expect(fitsOutput({ width: 5000, height: 5000 })).toBe(false);
  });

  it("adds a viewBox when there is none, so the drawing is scaled rather than cropped", () => {
    expect(renderAttrs(a("24", "18"), { width: 96, height: 72 })).toEqual({ width: "96", height: "72", viewBox: "0 0 24 18", preserveAspectRatio: "none" });
    expect(renderAttrs(a("1in", "1in", " 0 0 10 10 "), { width: 192, height: 192 })).toEqual({ width: "192", height: "192", viewBox: "0 0 10 10" });
  });
});
