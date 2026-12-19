// Gem Market development cards. Each card: { id, tier, pts, bonus, cost, name }
//   bonus: colour index 0-4 the card discounts permanently
//   cost:  gems needed per colour [0..4]
// Tier 1: 40 cards (cost 3-5, 0-1 pts), tier 2: 30 cards (cost 5-8, 1-3 pts),
// tier 3: 20 cards (cost 7-14, 3-5 pts). Deterministic original deck.
const PATTERNS = {
  1: [
    { c: [3, 0, 0, 0], p: 0, n: 'Pebble Pouch' },
    { c: [1, 1, 1, 0], p: 0, n: 'Market Stall' },
    { c: [2, 2, 0, 0], p: 0, n: 'Polishing Wheel' },
    { c: [1, 1, 1, 1], p: 0, n: 'Trade Cart' },
    { c: [2, 1, 1, 0], p: 0, n: 'Tin Scales' },
    { c: [4, 0, 0, 0], p: 1, n: 'Lucky Find' },
    { c: [3, 1, 1, 0], p: 0, n: 'Prospector Pick' },
    { c: [2, 2, 1, 0], p: 0, n: 'Sorting Tray' },
  ],
  2: [
    { c: [5, 0, 0, 0], p: 2, n: 'River Claim' },
    { c: [3, 2, 0, 0], p: 1, n: 'Cutting Bench' },
    { c: [3, 2, 2, 0], p: 1, n: 'Guild Charter' },
    { c: [4, 2, 1, 0], p: 2, n: 'Caravan Route' },
    { c: [6, 0, 0, 0], p: 3, n: 'Deep Shaft' },
    { c: [5, 3, 0, 0], p: 2, n: 'Harbour Warehouse' },
  ],
  3: [
    { c: [7, 0, 0, 0], p: 4, n: 'Royal Commission' },
    { c: [3, 3, 3, 5], p: 3, n: 'Grand Bazaar' },
    { c: [7, 3, 0, 0], p: 4, n: 'Crown Vault' },
    { c: [10, 0, 0, 0], p: 5, n: 'Dragon Hoard' },
  ],
};
const COLOR_NAMES = ['Ruby', 'Sapphire', 'Emerald', 'Topaz', 'Amethyst'];

export const GEM_CARDS = [];
let id = 0;
for (const tier of [1, 2, 3]) {
  PATTERNS[tier].forEach((pat, pi) => {
    for (let bonus = 0; bonus < 5; bonus++) {
      // cost never uses the card's own colour; spread the pattern over the other four
      const cost = [0, 0, 0, 0, 0];
      const others = [1, 2, 3, 4].map((k) => (bonus + k + pi) % 5).filter((c) => c !== bonus);
      pat.c.forEach((amt, k) => { cost[others[k % others.length]] += amt; });
      GEM_CARDS.push({ id: id++, tier, pts: pat.p, bonus, cost, name: `${COLOR_NAMES[bonus]} ${pat.n}` });
    }
  });
}
