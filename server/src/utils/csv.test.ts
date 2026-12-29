import { describe, expect, it } from "vitest";
import { toCsv } from "./csv";

describe("toCsv", () => {
  it("quotes commas, quotes and line breaks", () => {
    expect(toCsv([["Lee, Sam", 'the "fast" one', "a\nb"]])).toBe('"Lee, Sam","the ""fast"" one","a\nb"');
  });

  it("stops a name from running as a formula, and leaves numbers alone", () => {
    expect(toCsv([["=1+1", -5, 1200]])).toBe("'=1+1,-5,1200");
  });
});
