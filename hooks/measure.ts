// How much room text takes in the terminal: the columns a string is drawn in,
// and the rows it wraps to.

// East Asian wide and fullwidth characters, drawn two columns wide.
const WIDE = new RegExp(
  '[\\u1100-\\u115f\\u2e80-\\u303e\\u3041-\\u33ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\ua000-\\ua4cf' +
    '\\uac00-\\ud7a3\\uf900-\\ufaff\\ufe30-\\ufe4f\\uff00-\\uff60\\uffe0-\\uffe6\\u{20000}-\\u{3fffd}]',
  'u',
)
// Emoji drawn as pictures, also two columns.
const EMOJI = /\p{Emoji_Presentation}/u
// Marks, joiners and variation selectors, which take no column of their own.
const ZERO = new RegExp('[\\p{Mn}\\p{Me}\\u200b-\\u200f\\u2060\\ufe00-\\ufe0f]', 'u')

// The columns `value` is drawn in.
export const columnsOf = (value: string): number => {
  let width = 0
  for (const char of value) width += ZERO.test(char) ? 0 : WIDE.test(char) || EMOJI.test(char) ? 2 : 1

  return width
}

// The rows `value` takes at `columns`, wrapped the way the terminal wraps
// text: at spaces, a word longer than a row cut across rows, and each line
// of its own starting a row.
export const rows = (value: string, columns: number): number => {
  const width = Math.max(1, columns)
  let count = 0
  for (const line of value.split('\n')) {
    count++
    let used = 0
    for (const word of line.split(' ')) {
      let size = columnsOf(word)
      const need = used === 0 ? size : used + 1 + size
      if (need <= width) {
        used = need
        continue
      }
      if (used > 0) count++
      while (size > width) {
        count++
        size -= width
      }
      used = size
    }
  }

  return count
}

// The rows a wrapping flex row of pieces `widths` wide takes at `columns`,
// `gap` columns between pieces: a piece that does not fit starts a new row.
export const wrappedRows = (widths: readonly number[], columns: number, gap: number): number => {
  let count = 1
  let used = 0
  for (const width of widths) {
    const need = used === 0 ? width : used + gap + width
    if (need > columns && used > 0) {
      count++
      used = width
    } else used = need
  }

  return count
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' ? (value as Record<string, unknown>) : {}

// The text a drawing shows, all its pieces joined (a Button by its label).
export const plainText = (node: unknown): string => {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(plainText).join('')
  const element = record(node)
  if (element.children !== undefined) return plainText(element.children)
  const label = record(element.props).label

  return typeof label === 'string' ? label : ''
}

// The rows a drawing takes at `columns`: a column Box its children's rows
// added up, anything else its text wrapped, and none for a drawing with no text.
export const drawnRows = (node: unknown, columns: number): number => {
  if (Array.isArray(node)) return node.reduce((sum: number, one) => sum + drawnRows(one, columns), 0)
  const element = record(node)
  if (element.type === 'Box' && record(element.props).flexDirection === 'column') {
    return drawnRows(element.children ?? [], columns)
  }
  const shown = plainText(node)

  return shown === '' ? 0 : rows(shown, columns)
}
