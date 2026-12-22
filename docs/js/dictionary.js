// The word list is kept as the raw bytes of a sorted text file and searched in
// place. Nothing is parsed, so loading it never freezes the page.
export class Dictionary {
  constructor(bytes) { this.bytes = bytes; }

  has(word) {
    const b = this.bytes, w = word.toLowerCase();
    let lo = 0, hi = b.length; // always the start of a line, and the end of one
    while (lo < hi) {
      let start = (lo + hi) >> 1;
      while (start > lo && b[start - 1] !== 10) start--;
      let end = start, order = 0; // order < 0: this line sorts before the word
      for (let k = 0; ; k++, end++) {
        const line = end < b.length && b[end] !== 10 ? b[end] : 0;
        const want = k < w.length ? w.charCodeAt(k) : 0;
        if (line !== want) { order = line - want; break; }
        if (!line) return w.length > 0;
      }
      if (order > 0) hi = start;
      else {
        while (end < b.length && b[end] !== 10) end++;
        lo = end + 1;
      }
    }
    return false;
  }
}

// Keeps trying until it has the whole list. A login page or a cut-off download
// fails the check at the end.
export async function loadDictionary(url) {
  for (let wait = 1000; ; wait = Math.min(wait * 2, 15000)) {
    try {
      const r = await fetch(url);
      if (r.ok) {
        const d = new Dictionary(new Uint8Array(await r.arrayBuffer()));
        if (d.has('aa') && d.has('moon') && d.has('zzz')) return d;
      }
    } catch { /* offline: try again */ }
    await new Promise((done) => setTimeout(done, wait));
  }
}
