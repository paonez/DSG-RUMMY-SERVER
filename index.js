// index.js - DSG Rummy Server

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const rm = require('./roomManager');

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST'] }
});

const PORT = process.env.PORT || 4000;

// Health check
app.get('/', (req, res) => res.json({ status: 'DSG Rummy Server running' }));

function emit(code, event, data) {
  const room = rm.getRoom(code);
  if (!room) return;
  room.players.forEach(p => {
    if (p.connected) {
      io.to(p.id).emit(event, rm.getPublicState(code, p.id));
    }
  });
}

function emitError(socket, msg) {
  socket.emit('error', { message: msg });
}

io.on('connection', (socket) => {
  console.log('Connected:', socket.id);

  // CREATE ROOM
  socket.on('createRoom', ({ name, variant, maxPlayers }) => {
    if (!name || !variant) return emitError(socket, 'Name and variant required');
    const code = rm.createRoom(socket.id, name, variant, maxPlayers || 6);
    socket.join(code);
    socket.emit('roomCreated', { code });
    emit(code, 'stateUpdate');
  });

  // JOIN ROOM
  socket.on('joinRoom', ({ code, name }) => {
    if (!code || !name) return emitError(socket, 'Code and name required');
    const result = rm.addPlayer(code, socket.id, name);
    if (result.error) return emitError(socket, result.error);
    socket.join(code);
    socket.emit('roomJoined', { code });
    emit(code, 'stateUpdate');
  });

  // RECONNECT
  socket.on('reconnectRoom', ({ code, name }) => {
    const result = rm.reconnectPlayer(code, null, socket.id, name);
    if (result.error) return emitError(socket, result.error);
    socket.join(code);
    socket.emit('roomJoined', { code });
    emit(code, 'stateUpdate');
  });

  // START GAME
  socket.on('startGame', ({ code }) => {
    const room = rm.getRoom(code);
    if (!room) return emitError(socket, 'Room not found');
    if (room.host !== socket.id) return emitError(socket, 'Only host can start');
    const result = rm.startGame(code);
    if (result.error) return emitError(socket, result.error);
    emit(code, 'stateUpdate');
  });

  // DRAW FROM DECK
  socket.on('drawDeck', ({ code }) => {
    const result = rm.drawFromDeck(code, socket.id);
    if (result.error) return emitError(socket, result.error);
    emit(code, 'stateUpdate');
  });

  // DRAW FROM DISCARD
  socket.on('drawDiscard', ({ code }) => {
    const result = rm.drawFromDiscard(code, socket.id);
    if (result.error) return emitError(socket, result.error);
    emit(code, 'stateUpdate');
  });

  // DISCARD CARD
  socket.on('discardCard', ({ code, cardId }) => {
    const result = rm.discardCard(code, socket.id, cardId);
    if (result.error) return emitError(socket, result.error);
    emit(code, 'stateUpdate');
  });

  // DECLARE
  socket.on('declare', ({ code, melds }) => {
    if (!melds || !Array.isArray(melds)) return emitError(socket, 'Invalid melds');
    const result = rm.declare(code, socket.id, melds);
    if (result.error) return emitError(socket, result.error);
    emit(code, 'stateUpdate');
    io.to(code).emit('declarationMade', {
      playerId: socket.id,
      result: result.result,
    });
  });

  // DROP
  socket.on('drop', ({ code }) => {
    const room = rm.getRoom(code);
    if (!room || !room.game) return emitError(socket, 'No game');
    const isFirst = !room.game.drawnThisTurn &&
      room.game.turnOrder[room.game.turnIndex] === socket.id;
    const result = rm.dropGame(code, socket.id, isFirst);
    if (result.error) return emitError(socket, result.error);
    emit(code, 'stateUpdate');
    io.to(code).emit('playerDropped', {
      playerId: socket.id,
      penalty: result.penalty,
    });
  });

  // NEXT DEAL (host)
  socket.on('nextDeal', ({ code }) => {
    const room = rm.getRoom(code);
    if (!room) return emitError(socket, 'Room not found');
    if (room.host !== socket.id) return emitError(socket, 'Only host can continue');
    rm.nextDeal(code);
    emit(code, 'stateUpdate');
  });

  // RESET / PLAY AGAIN
  socket.on('resetRoom', ({ code }) => {
    const room = rm.getRoom(code);
    if (!room) return emitError(socket, 'Room not found');
    if (room.host !== socket.id) return emitError(socket, 'Only host can reset');
    rm.resetRoom(code);
    emit(code, 'stateUpdate');
  });

  // CHAT
  socket.on('chat', ({ code, message, name }) => {
    io.to(code).emit('chatMessage', { name, message, ts: Date.now() });
  });

  // DISCONNECT
  socket.on('disconnect', () => {
    console.log('Disconnected:', socket.id);
    rm.markDisconnected(socket.id);
    const allRooms = rm.getAllRooms();
    for (const code of Object.keys(allRooms)) {
      const room = allRooms[code];
      if (room.players.find(p => p.id === socket.id)) {
        emit(code, 'stateUpdate');
        break;
      }
    }
  });
});

server.listen(PORT, () => console.log(`DSG Rummy server running on port ${PORT}`));
