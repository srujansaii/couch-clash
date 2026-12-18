export const SUITS = ['♠', '♥', '♦', '♣'];
export const RANK_NAMES = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };

export function rankName(rank) {
  return RANK_NAMES[rank] || String(rank);
}
export function cardLabel(card) {
  return rankName(card.rank) + card.suit;
}
export function isRed(card) {
  return card.suit === '♥' || card.suit === '♦';
}
export function makeDeck({ jokers = 0, decks = 1 } = {}) {
  const deck = [];
  for (let d = 0; d < decks; d++) {
    for (const suit of SUITS) {
      for (let rank = 2; rank <= 14; rank++) {
        deck.push({ id: `${rankName(rank)}${suit}${d ? d : ''}`, rank, suit });
      }
    }
    for (let j = 0; j < jokers; j++) deck.push({ id: `JK${j}${d ? d : ''}`, rank: 0, suit: '★', joker: true });
  }
  return deck;
}
export function sortHand(hand) {
  return hand.slice().sort((a, b) => (SUITS.indexOf(a.suit) - SUITS.indexOf(b.suit)) || (a.rank - b.rank));
}
export function sortByRank(hand) {
  return hand.slice().sort((a, b) => (a.rank - b.rank) || (SUITS.indexOf(a.suit) - SUITS.indexOf(b.suit)));
}
