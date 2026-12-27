/** Normalized key for matching names: case-, accent- and whitespace-insensitive. Display keeps the original. */
export function nameKey(s: string): string {
  const key = s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss').replace(/ł/gi, 'l').replace(/ø/gi, 'o').replace(/æ/gi, 'ae').replace(/đ/gi, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  // a name in another script (Greek, Cyrillic, Japanese) keeps its own letters: an empty key would make them all one person
  return key || s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** For a last look when nothing matched: letters that have no accent to drop (YILMAZ in a list, Yılmaz in the squad). */
export function looseKey(s: string): string {
  return nameKey(s.replace(/[ıİ]/g, 'i').replace(/[ðÐ]/g, 'd').replace(/[þÞ]/g, 'th').replace(/[œŒ]/g, 'oe').replace(/[əƏ]/g, 'e'));
}

export function codeKey(s: string): string {
  return nameKey(s).replace(/ /g, '');
}

/** Split "First Middle Last" into first/last name for a newly created profile. */
export function splitName(full: string): { first: string; last: string } {
  const parts = full.trim().split(/\s+/);
  if (parts.length <= 1) return { first: parts[0] ?? '', last: '' };
  return { first: parts.slice(0, -1).join(' '), last: parts[parts.length - 1] };
}
