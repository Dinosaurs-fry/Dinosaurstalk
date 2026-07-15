/**
 * pongGameServer.js
 * 서버 권위(server-authoritative) 방식의 1:1 퐁게임 엔진.
 */

const FIELD_WIDTH = 400;
const FIELD_HEIGHT = 600;
const PADDLE_WIDTH = 80;
const PADDLE_HEIGHT = 12;
const PADDLE_MARGIN = 20;
const BALL_RADIUS = 8;
const BALL_SPEED_INITIAL = 5;
const BALL_SPEED_MAX = 14;
const TICK_RATE_MS = 1000 / 30;
const WIN_SCORE = 5;

const sessions = new Map();

function createInitialState(conversationId) {
  return {
    conversationId,
    status: 'waiting',
    ball: { x: FIELD_WIDTH / 2, y: FIELD_HEIGHT / 2, vx: 0, vy: 0 },
    paddles: {
      player: { x: FIELD_WIDTH / 2 - PADDLE_WIDTH / 2 },
      admin: { x: FIELD_WIDTH / 2 - PADDLE_WIDTH / 2 },
    },
    score: { player: 0, admin: 0 },
    field: { width: FIELD_WIDTH, height: FIELD_HEIGHT },
    winner: null,
    updatedAt: Date.now(),
  };
}

function resetBall(state, servingSide) {
  state.ball.x = FIELD_WIDTH / 2;
  state.ball.y = FIELD_HEIGHT / 2;
  const angle = (Math.random() * 0.6 - 0.3);
  const direction = servingSide === 'admin' ? -1 : 1;
  state.ball.vx = BALL_SPEED_INITIAL * Math.sin(angle);
  state.ball.vy = BALL_SPEED_INITIAL * Math.cos(angle) * direction;
}

function clampPaddleX(x) {
  return Math.max(0, Math.min(FIELD_WIDTH - PADDLE_WIDTH, x));
}

function stepPhysics(state) {
  const { ball, paddles } = state;

  ball.x += ball.vx;
  ball.y += ball.vy;

  if (ball.x - BALL_RADIUS < 0) {
    ball.x = BALL_RADIUS;
    ball.vx *= -1;
  } else if (ball.x + BALL_RADIUS > FIELD_WIDTH) {
    ball.x = FIELD_WIDTH - BALL_RADIUS;
    ball.vx *= -1;
  }

  const adminPaddleY = PADDLE_MARGIN;
  if (
    ball.vy < 0 &&
    ball.y - BALL_RADIUS <= adminPaddleY + PADDLE_HEIGHT &&
    ball.y - BALL_RADIUS >= adminPaddleY &&
    ball.x >= paddles.admin.x &&
    ball.x <= paddles.admin.x + PADDLE_WIDTH
  ) {
    ball.y = adminPaddleY + PADDLE_HEIGHT + BALL_RADIUS;
    reflectOffPaddle(ball, paddles.admin.x, 1);
  }

  const playerPaddleY = FIELD_HEIGHT - PADDLE_MARGIN - PADDLE_HEIGHT;
  if (
    ball.vy > 0 &&
    ball.y + BALL_RADIUS >= playerPaddleY &&
    ball.y + BALL_RADIUS <= playerPaddleY + PADDLE_HEIGHT &&
    ball.x >= paddles.player.x &&
    ball.x <= paddles.player.x + PADDLE_WIDTH
  ) {
    ball.y = playerPaddleY - BALL_RADIUS;
    reflectOffPaddle(ball, paddles.player.x, -1);
  }

  if (ball.y < -BALL_RADIUS * 2) {
    state.score.player += 1;
    return handleScoreOrFinish(state, 'player');
  }
  if (ball.y > FIELD_HEIGHT + BALL_RADIUS * 2) {
    state.score.admin += 1;
    return handleScoreOrFinish(state, 'admin');
  }

  return false;
}

function reflectOffPaddle(ball, paddleX, verticalDirection) {
  const hitPos = (ball.x - paddleX) / PADDLE_WIDTH;
  const angle = (hitPos - 0.5) * (Math.PI / 3);
  const speed = Math.min(BALL_SPEED_MAX, Math.hypot(ball.vx, ball.vy) * 1.05);
  ball.vx = speed * Math.sin(angle);
  ball.vy = speed * Math.cos(angle) * verticalDirection;
}

function handleScoreOrFinish(state, scorer) {
  if (state.score[scorer] >= WIN_SCORE) {
    state.status = 'finished';
    state.winner = scorer;
    state.ball.vx = 0;
    state.ball.vy = 0;
    return true;
  }
  resetBall(state, scorer);
  return true;
}

function getOrCreateSession(conversationId) {
  if (!sessions.has(conversationId)) {
    sessions.set(conversationId, {
      state: createInitialState(conversationId),
      intervalHandle: null,
    });
  }
  return sessions.get(conversationId);
}

function attachPongHandlers(io, socket, ctx) {
  const { conversationId, role } = ctx;
  const roomName = `pong_${conversationId}`;
  socket.join(roomName);

  socket.on('pong:start', () => {
    const session = getOrCreateSession(conversationId);
    if (session.state.status === 'playing') return;

    session.state = createInitialState(conversationId);
    session.state.status = 'playing';
    resetBall(session.state, Math.random() > 0.5 ? 'admin' : 'player');

    if (session.intervalHandle) clearInterval(session.intervalHandle);
    session.intervalHandle = setInterval(() => {
      if (session.state.status !== 'playing') return;
      stepPhysics(session.state);
      session.state.updatedAt = Date.now();
      io.to(roomName).emit('pong:state', session.state);

      if (session.state.status === 'finished') {
        clearInterval(session.intervalHandle);
        session.intervalHandle = null;
      }
    }, TICK_RATE_MS);

    io.to(roomName).emit('pong:state', session.state);
  });

  socket.on('pong:move', (targetX) => {
    const session = sessions.get(conversationId);
    if (!session || session.state.status !== 'playing') return;
    if (role !== 'admin' && role !== 'player') return;

    session.state.paddles[role].x = clampPaddleX(targetX - PADDLE_WIDTH / 2);
  });

  socket.on('pong:pause', () => {
    const session = sessions.get(conversationId);
    if (session && session.state.status === 'playing') {
      session.state.status = 'paused';
      io.to(roomName).emit('pong:state', session.state);
    }
  });

  socket.on('pong:resume', () => {
    const session = sessions.get(conversationId);
    if (session && session.state.status === 'paused') {
      session.state.status = 'playing';
    }
  });

  socket.on('disconnect', () => {});
}

module.exports = {
  attachPongHandlers,
  FIELD_WIDTH,
  FIELD_HEIGHT,
  PADDLE_WIDTH,
  PADDLE_HEIGHT,
  BALL_RADIUS,
};