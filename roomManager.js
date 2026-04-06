// roomManager.js - manages all active rooms and game state

const {
  createDoubleDeck, shuffle, calcHandPoints,
  validateDeclaration, isEliminated
} = require('./gameLogic');

const rooms = {}; // roomCode -> room object

function generateCode() {
  return Math.random().toString(36).substring(2, 8).toUpperCase();
}

function createRoom(hostId, hostName, variant, maxPlayers) {
  let code;
  do { code = generateCode(); } while (rooms[code]);

  rooms[code] = {
    code,
    host: hostId,
    variant, // 'points' | 'deals' | 'pool101' | 'pool201'
    maxPlayers: maxPlayers || 6,
    totalDeals: variant === 'deals' ? 2 : null,
    currentDeal: 0,
    players: [],
    spectators: [],
    status: 'lobby', // lobby | playing | finished
    game: null,
  };

  addPlayer(code, hostId, hostName);
  return code;
}

function addPlayer(code, socketId, name) {
  const room = rooms[code];
  if (!room) return { error: 'Room not found' };
  if (room.status !== 'lobby') return { error: 'Game already started' };
  if (room.players.length >= room.maxPlayers) return { error: 'Room full' };
  if (room.players.find(p => p.id === socketId)) return { error: 'Already in room' };

  const scores = {};
  if (room.variant === 'pool101' || room.variant === 'pool201') scores.poolTotal = 0;

  room.players.push({ id: socketId, name, ready: false, scores, connected: true });
  return { ok: true };
}

function removePlayer(code, socketId) {
  const room = rooms[code];
  if (!room) return;
  room.players = room.players.filter(p => p.id !== socketId);
  if (room.players.length === 0) { delete rooms[code]; return; }
  if (room.host === socketId && room.players.length > 0) {
    room.host = room.players[0].id;
  }
}

function markDisconnected(socketId) {
  for (const code of Object.keys(rooms)) {
    const room = rooms[code];
    const p = room.players.find(p => p.id === socketId);
    if (p) { p.connected = false; p.socketId = socketId; }
  }
}

function reconnectPlayer(code, oldSocketId, newSocketId, name) {
  const room = rooms[code];
  if (!room) return { error: 'Room not found' };
  const p = room.players.find(p => p.name === name);
  if (!p) return { error: 'Player not found' };
  p.id = newSocketId;
  p.connected = true;
  if (room.host === oldSocketId) room.host = newSocketId;
  return { ok: true, room };
}

function startGame(code) {
  const room = rooms[code];
  if (!room) return { error: 'Room not found' };
  if (room.players.length < 2) return { error: 'Need at least 2 players' };
  room.status = 'playing';
  room.currentDeal = 1;
  initDeal(code);
  return { ok: true };
}

function initDeal(code) {
  const room = rooms[code];
  const players = room.players;
  const deck = shuffle(createDoubleDeck());

  // Deal 13 cards each
  const hands = {};
  players.forEach(p => { hands[p.id] = []; });
  for (let i = 0; i < 13; i++) {
    players.forEach(p => hands[p.id].push(deck.pop()));
  }

  // Wild joker = top card after dealing
  const wildJoker = deck.pop();
  // Open first discard
  const firstDiscard = deck.pop();

  room.game = {
    deck,
    discardPile: [firstDiscard],
    hands,
    wildJoker,
    turnIndex: 0,
    turnOrder: players.map(p => p.id),
    drawnThisTurn: false,
    roundScores: {}, // socketId -> points this round
    status: 'playing', // playing | declared | finished
    declarationResult: null,
    dealNumber: room.currentDeal,
  };
}

function getPublicState(code, forPlayerId) {
  const room = rooms[code];
  if (!room) return null;
  const g = room.game;

  const base = {
    code,
    host: room.host,
    variant: room.variant,
    status: room.status,
    currentDeal: room.currentDeal,
    totalDeals: room.totalDeals,
    players: room.players.map(p => ({
      id: p.id,
      name: p.name,
      connected: p.connected,
      scores: p.scores,
      cardCount: g ? (g.hands[p.id] || []).length : 0,
      isTurn: g ? g.turnOrder[g.turnIndex] === p.id : false,
    })),
  };

  if (g) {
    base.game = {
      wildJoker: g.wildJoker,
      discardPile: g.discardPile,
      deckCount: g.deck.length,
      turnPlayerId: g.turnOrder[g.turnIndex],
      drawnThisTurn: g.drawnThisTurn,
      status: g.status,
      declarationResult: g.declarationResult,
      roundScores: g.roundScores,
      myHand: forPlayerId ? g.hands[forPlayerId] || [] : [],
    };
  }

  return base;
}

// ---- Game Actions ----

function drawFromDeck(code, playerId) {
  const room = rooms[code];
  if (!room || !room.game) return { error: 'No game' };
  const g = room.game;
  if (g.turnOrder[g.turnIndex] !== playerId) return { error: 'Not your turn' };
  if (g.drawnThisTurn) return { error: 'Already drawn' };
  if (g.deck.length === 0) reshuffleDeck(g);
  const card = g.deck.pop();
  g.hands[playerId].push(card);
  g.drawnThisTurn = true;
  return { ok: true, card };
}

function drawFromDiscard(code, playerId) {
  const room = rooms[code];
  if (!room || !room.game) return { error: 'No game' };
  const g = room.game;
  if (g.turnOrder[g.turnIndex] !== playerId) return { error: 'Not your turn' };
  if (g.drawnThisTurn) return { error: 'Already drawn' };
  if (g.discardPile.length === 0) return { error: 'Discard pile empty' };
  const card = g.discardPile.pop();
  g.hands[playerId].push(card);
  g.drawnThisTurn = true;
  return { ok: true, card };
}

function discardCard(code, playerId, cardId) {
  const room = rooms[code];
  if (!room || !room.game) return { error: 'No game' };
  const g = room.game;
  if (g.turnOrder[g.turnIndex] !== playerId) return { error: 'Not your turn' };
  if (!g.drawnThisTurn) return { error: 'Must draw first' };

  const hand = g.hands[playerId];
  const idx = hand.findIndex(c => c.id === cardId);
  if (idx === -1) return { error: 'Card not in hand' };

  const [card] = hand.splice(idx, 1);
  g.discardPile.push(card);
  g.drawnThisTurn = false;

  // Advance turn
  g.turnIndex = (g.turnIndex + 1) % g.turnOrder.length;
  return { ok: true };
}

function declare(code, playerId, melds) {
  const room = rooms[code];
  if (!room || !room.game) return { error: 'No game' };
  const g = room.game;
  if (g.turnOrder[g.turnIndex] !== playerId) return { error: 'Not your turn' };
  if (!g.drawnThisTurn) return { error: 'Must draw first' };

  // Flatten melds to validate all 13 cards accounted for
  const allMeldCards = melds.flat();
  const hand = g.hands[playerId];
  if (allMeldCards.length !== hand.length) return { error: 'Must arrange all cards' };

  const result = validateDeclaration(melds, g.wildJoker);
  g.declarationResult = { playerId, melds, result };

  if (result.valid) {
    // Winner gets 0, others count their points
    const roundScores = {};
    room.players.forEach(p => {
      if (p.id === playerId) {
        roundScores[p.id] = 0;
      } else {
        roundScores[p.id] = calcHandPoints(g.hands[p.id], g.wildJoker);
      }
      // Accumulate
      if (room.variant === 'pool101' || room.variant === 'pool201') {
        p.scores.poolTotal = (p.scores.poolTotal || 0) + roundScores[p.id];
      } else if (room.variant === 'deals') {
        p.scores[`deal${room.currentDeal}`] = roundScores[p.id];
        p.scores.total = Object.keys(p.scores)
          .filter(k => k.startsWith('deal'))
          .reduce((s, k) => s + p.scores[k], 0);
      } else {
        // points: just this round
        p.scores.total = (p.scores.total || 0) + roundScores[p.id];
      }
    });
    g.roundScores = roundScores;
    g.status = 'declared';

    // Check match end
    endRoundChecks(code, room);
  } else {
    // Invalid declaration: 80 penalty
    const penalty = 80;
    const p = room.players.find(pl => pl.id === playerId);
    if (p) {
      if (room.variant === 'pool101' || room.variant === 'pool201') {
        p.scores.poolTotal = (p.scores.poolTotal || 0) + penalty;
      } else {
        p.scores.total = (p.scores.total || 0) + penalty;
      }
    }
    const roundScores = {};
    room.players.forEach(pl => roundScores[pl.id] = pl.id === playerId ? penalty : 0);
    g.roundScores = roundScores;
    g.status = 'declared';
  }

  return { ok: true, result };
}

function dropGame(code, playerId, isFirstDrop) {
  const room = rooms[code];
  if (!room || !room.game) return { error: 'No game' };
  const g = room.game;
  const penalty = isFirstDrop ? 20 : 40;
  const p = room.players.find(pl => pl.id === playerId);
  if (!p) return { error: 'Player not found' };
  if (room.variant === 'pool101' || room.variant === 'pool201') {
    p.scores.poolTotal = (p.scores.poolTotal || 0) + penalty;
  } else {
    p.scores.total = (p.scores.total || 0) + penalty;
  }
  // Remove from turn order
  g.turnOrder = g.turnOrder.filter(id => id !== playerId);
  if (g.turnIndex >= g.turnOrder.length) g.turnIndex = 0;
  g.hands[playerId] = [];

  if (g.turnOrder.length === 1) {
    // Last player wins
    endRoundChecks(code, room);
  }
  return { ok: true, penalty };
}

function endRoundChecks(code, room) {
  const g = room.game;
  if (room.variant === 'deals') {
    if (room.currentDeal >= room.totalDeals) {
      room.status = 'finished';
    } else {
      room.currentDeal++;
      setTimeout(() => initDeal(code), 3000);
    }
  } else if (room.variant === 'pool101' || room.variant === 'pool201') {
    const limit = room.variant === 'pool101' ? 101 : 201;
    const remaining = room.players.filter(p => p.scores.poolTotal < limit);
    if (remaining.length <= 1) {
      room.status = 'finished';
    } else {
      setTimeout(() => initDeal(code), 3000);
    }
  } else {
    // Points: single round done
    room.status = 'finished';
  }
}

function reshuffleDeck(g) {
  const top = g.discardPile.pop();
  g.deck = shuffle(g.discardPile);
  g.discardPile = [top];
}

function nextDeal(code) {
  const room = rooms[code];
  if (!room) return { error: 'Room not found' };
  room.status = 'playing';
  initDeal(code);
  return { ok: true };
}

function resetRoom(code) {
  const room = rooms[code];
  if (!room) return;
  room.status = 'lobby';
  room.game = null;
  room.currentDeal = 0;
  room.players.forEach(p => { p.scores = {}; if (room.variant.startsWith('pool')) p.scores.poolTotal = 0; });
}

function getRoom(code) { return rooms[code]; }
function getAllRooms() { return rooms; }

module.exports = {
  createRoom, addPlayer, removePlayer, markDisconnected,
  reconnectPlayer, startGame, getPublicState,
  drawFromDeck, drawFromDiscard, discardCard,
  declare, dropGame, nextDeal, resetRoom,
  getRoom, getAllRooms,
};
