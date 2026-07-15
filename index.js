const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const { Server } = require('socket.io');
const cors = require('cors');
const multer = require('multer');
const { randomUUID } = require('crypto');
const { attachPongHandlers } = require('./pongGameServer');

const app = express();
app.use(cors());

const UPLOAD_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR);
}
app.use('/uploads', express.static(UPLOAD_DIR));

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname) || '.jpg';
    cb(null, `${randomUUID()}${ext}`);
  },
});
const upload = multer({ storage, limits: { fileSize: 10 * 1024 * 1024 } });

app.post('/upload', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'no file' });
  const fileUrl = `/uploads/${req.file.filename}`;
  res.json({ url: fileUrl });
});

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

const users = new Map();
const conversations = new Map();

const ADMIN_DEVICE_ID = 'ADMIN';

function buildConversationSummary(conversationId, conv) {
  const lastMessage = conv.messages[conv.messages.length - 1] || null;
  const user = users.get(conv.userId);
  return {
    conversationId,
    nickname: user?.nickname || '익명',
    lastMessageText:
      lastMessage?.type === 'image' ? '사진' : lastMessage?.text || '',
    lastMessageAt: lastMessage?.createdAt || 0,
  };
}

io.on('connection', (socket) => {
  let myRole = null;

  socket.on('identify', ({ deviceId }) => {
    const isAdmin = deviceId === ADMIN_DEVICE_ID;
    const id = deviceId || randomUUID();

    if (!users.has(id)) {
      const conversationId = isAdmin ? null : randomUUID();
      users.set(id, { conversationId, nickname: '익명' });
      if (!isAdmin) {
        conversations.set(conversationId, { userId: id, messages: [] });
      }
    }

    myRole = isAdmin ? 'admin' : 'player';
    const myConversationId = isAdmin ? null : users.get(id).conversationId;

    if (!isAdmin) {
      socket.join(`chat_${myConversationId}`);
      attachPongHandlers(io, socket, { conversationId: myConversationId, role: 'player' });
    } else {
      conversations.forEach((_conv, convId) => socket.join(`chat_${convId}`));
    }

    socket.emit('identified', { deviceId: id, conversationId: myConversationId, role: myRole });

    if (!isAdmin) {
      const conv = conversations.get(myConversationId);
      socket.emit('chat:history', { conversationId: myConversationId, messages: conv.messages });
    }
  });

  socket.on('admin:list_conversations', () => {
    const list = [];
    conversations.forEach((conv, convId) => {
      list.push(buildConversationSummary(convId, conv));
    });
    list.sort((a, b) => b.lastMessageAt - a.lastMessageAt);
    socket.emit('admin:conversations', list);
  });

  socket.on('admin:open_conversation', ({ conversationId }) => {
    const conv = conversations.get(conversationId);
    if (!conv) return;
    attachPongHandlers(io, socket, { conversationId, role: 'admin' });
    socket.emit('chat:history', { conversationId, messages: conv.messages });
  });

  socket.on('chat:send', ({ conversationId, text, imageUrl }) => {
    const conv = conversations.get(conversationId);
    if (!conv) return;
    const message = {
      id: randomUUID(),
      sender: myRole,
      type: imageUrl ? 'image' : 'text',
      text: text || '',
      imageUrl: imageUrl || null,
      createdAt: Date.now(),
    };
    conv.messages.push(message);
    io.to(`chat_${conversationId}`).emit('chat:message', { conversationId, message });
  });

  socket.on('disconnect', () => {});
});

const PORT = 3000;
server.listen(PORT, () => {
  console.log(`서버 실행 중: http://localhost:${PORT}`);
});