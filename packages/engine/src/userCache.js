/**
 * Opt-in Mozc-style decaying user adaptation cache.
 *
 * Precomputes `beta * log1p(decayedCount)` during `observe()` using integer
 * code-point keys for unigrams and bigrams so DP scoring incurs zero
 * string allocations and zero `Math.log1p` calls per transition.
 */

const DEFAULT_MAX_ENTRIES = 512;
const DEFAULT_DECAY = 0.94;
const DEFAULT_BETA_UNI = 0.25;
const DEFAULT_BETA_BG = 1.6;
const DEFAULT_BETA_WORD = 1.6;
const PRUNE_THRESHOLD = 0.05;

function bigramKey(prevCp, curCp) {
  // Pack two Unicode scalar values (<= 0x10FFFF, 21 bits) into a safe JS number (42 bits <= 53)
  return prevCp * 0x200000 + curCp;
}

export class DecayingUserCache {
  constructor(options = {}) {
    this.maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;
    this.decay = options.decay ?? DEFAULT_DECAY;
    this.betaUni = options.betaUni ?? DEFAULT_BETA_UNI;
    this.betaBg = options.betaBg ?? DEFAULT_BETA_BG;
    this.betaWord = options.betaWord ?? DEFAULT_BETA_WORD;

    this.uniCounts = new Map();
    this.bgCounts = new Map();
    this.wordCounts = new Map();
    // Precomputed log1p-scaled bonus tables for O(1) allocation-free scoring
    this.uniBonus = new Map();
    this.bgBonus = new Map();
    this.wordBonus = new Map();
  }

  get isEmpty() {
    return (
      this.uniBonus.size === 0 &&
      this.bgBonus.size === 0 &&
      this.wordBonus.size === 0
    );
  }

  reset() {
    this.uniCounts.clear();
    this.bgCounts.clear();
    this.wordCounts.clear();
    this.uniBonus.clear();
    this.bgBonus.clear();
    this.wordBonus.clear();
  }

  _decayAndRebuild(counts, bonuses, beta) {
    for (const [k, v] of counts.entries()) {
      const nv = v * this.decay;
      if (nv < PRUNE_THRESHOLD) {
        counts.delete(k);
        bonuses.delete(k);
      } else {
        counts.set(k, nv);
      }
    }
    if (counts.size > this.maxEntries) {
      const sorted = Array.from(counts.entries()).sort((a, b) => a[1] - b[1]);
      const drop = counts.size - this.maxEntries;
      for (let i = 0; i < drop; i += 1) {
        counts.delete(sorted[i][0]);
        bonuses.delete(sorted[i][0]);
      }
    }
    bonuses.clear();
    if (beta > 0) {
      for (const [k, v] of counts.entries()) {
        bonuses.set(k, beta * Math.log1p(v));
      }
    }
  }

  observe(text) {
    const str = String(text ?? "");
    if (!str) {
      return;
    }
    const cps = [];
    for (const ch of str) {
      cps.push(ch.codePointAt(0));
    }

    this._decayAndRebuild(this.uniCounts, this.uniBonus, this.betaUni);
    this._decayAndRebuild(this.bgCounts, this.bgBonus, this.betaBg);
    this._decayAndRebuild(this.wordCounts, this.wordBonus, this.betaWord);

    for (let i = 0; i < cps.length; i += 1) {
      const c = cps[i];
      const nu = (this.uniCounts.get(c) ?? 0) + 1.0;
      this.uniCounts.set(c, nu);
      if (this.betaUni > 0) {
        this.uniBonus.set(c, this.betaUni * Math.log1p(nu));
      }
      if (i > 0) {
        const bk = bigramKey(cps[i - 1], c);
        const nb = (this.bgCounts.get(bk) ?? 0) + 1.0;
        this.bgCounts.set(bk, nb);
        if (this.betaBg > 0) {
          this.bgBonus.set(bk, this.betaBg * Math.log1p(nb));
        }
      }
    }

    const chars = Array.from(str);
    for (let i = 0; i < chars.length; i += 1) {
      if (i + 2 <= chars.length) {
        const w2 = chars[i] + chars[i + 1];
        const nw = (this.wordCounts.get(w2) ?? 0) + 1.0;
        this.wordCounts.set(w2, nw);
        if (this.betaWord > 0) {
          this.wordBonus.set(w2, this.betaWord * Math.log1p(nw));
        }
      }
      if (i + 3 <= chars.length) {
        const w3 = chars[i] + chars[i + 1] + chars[i + 2];
        const nw = (this.wordCounts.get(w3) ?? 0) + 1.0;
        this.wordCounts.set(w3, nw);
        if (this.betaWord > 0) {
          this.wordBonus.set(w3, this.betaWord * Math.log1p(nw));
        }
      }
    }
  }

  scoreBonus(prevText, itemText) {
    let bonus = 0;
    let prevCp = 0;
    if (prevText) {
      // Grab final code point of prevText (handles astral CJK Ext-B such as `𠊎`)
      const len = prevText.length;
      const last = prevText.charCodeAt(len - 1);
      prevCp =
        len >= 2 && last >= 0xdc00 && last <= 0xdfff
          ? prevText.codePointAt(len - 2)
          : last;
    }

    let charCount = 0;
    for (let i = 0; i < itemText.length; i += 1) {
      const cp = itemText.codePointAt(i);
      if (cp > 0xffff) {
        i += 1;
      }
      charCount += 1;
      const ub = this.uniBonus.get(cp);
      if (ub !== undefined) {
        bonus += ub;
      }
      if (prevCp !== 0) {
        const bb = this.bgBonus.get(bigramKey(prevCp, cp));
        if (bb !== undefined) {
          bonus += bb;
        }
      }
      prevCp = cp;
    }
    if (charCount >= 2 && this.wordBonus.size > 0) {
      const wb = this.wordBonus.get(itemText);
      if (wb !== undefined) {
        bonus += wb;
      }
    }
    return bonus;
  }

  approxBytes() {
    return (
      (this.uniCounts.size + this.bgCounts.size + this.wordCounts.size) * 24
    );
  }
}
