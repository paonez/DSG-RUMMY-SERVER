// gameLogic.js - Core Rummy game engine

const SUITS = ['S', 'H', 'D', 'C']; // Spades, Hearts, Diamonds, Clubs
const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const JOKER_RANK = 'JK';

function createDeck(includeJokers = true) {
  const deck = [];
  for (const suit of SUITS) {
    for (const rank of RANKS) {
      deck.push({ suit, rank, id: `${rank}${suit}` });
    }
  }
  if (includeJokers) {
    deck.push({ suit: 'JK', rank: JOKER_RANK, id: 'JK1' });
    deck.push({ suit: 'JK', rank: JOKER_RANK, id: 'JK2' });
  }
  return deck;
}

function createDoubleDeck() {
  const d1 = createDeck(true).map(c => ({ ...c, id: c.id + '_1' }));
  const d2 = createDeck(true).map(c => ({ ...c, id: c.id + '_2' }));
  return [...d1, ...d2];
}

function shuffle(deck) {
  const d = [...deck];
  for (let i = d.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

function getCardPoints(card, wildJoker) {
  if (card.rank === JOKER_RANK) return 0;
  if (wildJoker && card.rank === wildJoker.rank && card.suit !== 'JK') return 0;
  if (['J', 'Q', 'K', 'A'].includes(card.rank)) return 10;
  return parseInt(card.rank);
}

function isJoker(card, wildJoker) {
  if (card.rank === JOKER_RANK) return true;
  if (wildJoker && card.rank === wildJoker.rank) return true;
  return false;
}

function getRankIndex(rank) {
  return RANKS.indexOf(rank);
}

// Validate a single meld (set or sequence)
function validateMeld(cards, wildJoker) {
  if (!cards || cards.length < 3) return { valid: false, type: null };

  const nonJokers = cards.filter(c => !isJoker(c, wildJoker));
  const jokerCount = cards.length - nonJokers.length;

  // Try SET: same rank, different suits
  if (nonJokers.length > 0) {
    const rank = nonJokers[0].rank;
    const suits = new Set(nonJokers.map(c => c.suit));
    if (
      nonJokers.every(c => c.rank === rank) &&
      suits.size === nonJokers.length &&
      cards.length <= 4
    ) {
      return { valid: true, type: 'set' };
    }
  }

  // Try SEQUENCE: same suit, consecutive ranks
  if (nonJokers.length > 0) {
    const suits = new Set(nonJokers.map(c => c.suit));
    if (suits.size === 1) {
      const suit = nonJokers[0].suit;
      const indices = nonJokers.map(c => getRankIndex(c.rank)).sort((a, b) => a - b);
      let gaps = 0;
      for (let i = 1; i < indices.length; i++) {
        gaps += indices[i] - indices[i - 1] - 1;
      }
      if (gaps <= jokerCount) {
        const isPure = jokerCount === 0;
        return { valid: true, type: isPure ? 'pure_sequence' : 'impure_sequence' };
      }
    }
  }

  // All jokers
  if (nonJokers.length === 0) {
    return { valid: true, type: 'impure_sequence' };
  }

  return { valid: false, type: null };
}

// Validate full declaration
function validateDeclaration(melds, wildJoker) {
  if (!melds || melds.length === 0) return { valid: false, reason: 'No melds' };

  const results = melds.map(m => validateMeld(m, wildJoker));
  if (results.some(r => !r.valid)) return { valid: false, reason: 'Invalid meld' };

  const hasPureSeq = results.some(r => r.type === 'pure_sequence');
  if (!hasPureSeq) return { valid: false, reason: 'Need at least one pure sequence' };

  const nonPure = results.filter(r => r.type !== 'pure_sequence');
  const hasSecondSeq = nonPure.some(r => r.type === 'pure_sequence' || r.type === 'impure_sequence');

  // Must have 2+ sequences total (at least one pure)
  const seqCount = results.filter(r => r.type === 'pure_sequence' || r.type === 'impure_sequence').length;
  if (seqCount < 2) return { valid: false, reason: 'Need at least 2 sequences' };

  return { valid: true, reason: 'Valid declaration' };
}

function calcHandPoints(hand, wildJoker, melds = null) {
  // If player declared validly -> 0 points
  if (melds) {
    const result = validateDeclaration(melds, wildJoker);
    if (result.valid) return 0;
  }
  // Sum unmelded card points, max 80
  const total = hand.reduce((s, c) => s + getCardPoints(c, wildJoker), 0);
  return Math.min(total, 80);
}

// ---- Pool Rummy scoring ----
function isEliminated(score, variant) {
  if (variant === 'pool101') return score >= 101;
  if (variant === 'pool201') return score >= 201;
  return false;
}

module.exports = {
  createDeck,
  createDoubleDeck,
  shuffle,
  getCardPoints,
  isJoker,
  validateMeld,
  validateDeclaration,
  calcHandPoints,
  isEliminated,
  RANKS,
  SUITS,
};
