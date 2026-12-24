import { describe, expect, it } from 'vitest'
import { csvCell, csvRow } from './csv'

describe('csvCell', () => {
  it('neutralises spreadsheet formulas in text', () => {
    for (const bad of ['=SUM(A1)', '+1+1', '-2+3', '@cmd', '  =HYPERLINK("x")']) {
      expect(csvCell(bad).replace(/^"/, '').startsWith("'")).toBe(true)
    }
  })
  it('keeps real numbers numeric, including negatives', () => {
    expect(csvCell(-250.5)).toBe('-250.5')
    expect(csvCell(0)).toBe('0')
  })
  it('quotes commas, quotes and newlines', () => {
    expect(csvCell('a,b')).toBe('"a,b"')
    expect(csvCell('say "hi"')).toBe('"say ""hi"""')
    expect(csvRow(['x', 1, 'y\nz'])).toBe('x,1,"y\nz"')
  })
})
