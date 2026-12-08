// META PIXEL ID: clean what was pasted, then check it. Identical copy in server/src/utils/pixelId.js.
// Meta IDs are numbers only (usually 15 or 16 digits); we accept 8 to 20 digits. Only digits are ever stored, so
// nothing can be injected into the page through this field.

// invisible / direction characters that Meta's right-to-left (Arabic) interface or copy-paste can add:
// LRM, RLM, LRE..RLO, LRI..PDI, zero-width space / joiner / non-joiner, word joiner, BOM, no-break space
const INVISIBLE = /[\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF\u00A0\u00AD]/g
// Arabic-Indic and Eastern Arabic-Indic digits -> 0-9
const toAscii = (s) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06F0))

export function cleanPixelId(raw) {
  let s = toAscii(String(raw ?? '').replace(INVISIBLE, ' ')).trim()
  // a pasted base code: fbq('init', '1234567890123456')
  const init = s.match(/fbq\s*\(\s*['"]init['"]\s*,\s*['"]?\s*(\d[\d\s]*)/i)
  // a pasted label: "Pixel ID: 1234..." / "ID 1234..." / "Dataset ID: 1234..."
  const label = s.match(/^(?:(?:meta\s+)?(?:pixel|dataset)\s*id|id)\s*[:#=]?\s*(\d[\d\s]*)$/i)
  if (init) s = init[1]
  else if (label) s = label[1]
  return s.replace(/\s+/g, '')
}

// '' (empty = pixel off) or a valid ID -> null; otherwise { code, en, ar }
export function pixelIdProblem(id) {
  if (id === '') return null
  if (/[^0-9]/.test(id)) {
    return { code: 'letters', en: 'The Pixel ID can only contain digits: it contains letters or other characters.', ar: 'معرّف البكسل يجب أن يحتوي على أرقام فقط: يوجد فيه حروف أو رموز أخرى.' }
  }
  if (id.length < 8) return { code: 'short', en: `The Pixel ID is too short (${id.length} digits, at least 8).`, ar: `معرّف البكسل قصير جداً (${id.length} أرقام، 8 على الأقل).` }
  if (id.length > 20) return { code: 'long', en: `The Pixel ID is too long (${id.length} digits, at most 20).`, ar: `معرّف البكسل طويل جداً (${id.length} رقماً، 20 على الأكثر).` }
  return null
}
