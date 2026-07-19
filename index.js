const dns = require('dns');
dns.setServers(['8.8.8.8', '8.8.4.4']);

const express = require('express');
const http = require('http');
const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');
const { Server } = require('socket.io');
const cors = require('cors');
const multer = require('multer');
const { randomUUID } = require('crypto');
const { attachPongHandlers } = require('./pongGameServer');

const MONGO_URI = 'mongodb+srv://chatapp:chatapp123456@cluster0.qcxqhrd.mongodb.net/?appName=Cluster0';

mongoose
  .connect(MONGO_URI)
  .then(() => console.log('[DB] MongoDB 연결 성공'))
  .catch((err) => console.error('[DB] MongoDB 연결 실패', err));

const userSchema = new mongoose.Schema({
  deviceId: { type: String, unique: true, required: true },
  conversationId: String,
  nickname: { type: String, default: '익명' },
  pushToken: { type: String, default: null },
});

const messageSchema = new mongoose.Schema({
  id: String,
  conversationId: String,
  sender: String,
  type: String,
  text: String,
  imageUrl: String,
  createdAt: Number,
});

const conversationSchema = new mongoose.Schema({
  conversationId: { type: String, unique: true, required: true },
  userId: String,
});

const User = mongoose.model('User', userSchema);
const Message = mongoose.model('Message', messageSchema);
const Conversation = mongoose.model('Conversation', conversationSchema);

const app = express();
app.use(cors());
app.use(express.json());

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

const ADMIN_DEVICE_ID = 'ADMIN';

async function buildConversationSummary(conv) {
  const lastMessage = await Message.findOne({ conversationId: conv.conversationId })
    .sort({ createdAt: -1 })
    .lean();
  const user = await User.findOne({ deviceId: conv.userId }).lean();
  return {
    conversationId: conv.conversationId,
    nickname: user?.nickname || '익명',
    lastMessageText:
      lastMessage?.type === 'image' ? '사진' : lastMessage?.text || '',
    lastMessageAt: lastMessage?.createdAt || 0,
  };
}

async function sendPushNotification(pushToken, title, body) {
  if (!pushToken) return;
  try {
    await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Accept-encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        to: pushToken,
        sound: 'default',
        title,
        body,
      }),
    });
  } catch (err) {
    console.error('푸시 알림 전송 실패', err);
  }
}

io.on('connection', (socket) => {
  let myRole = null;

  socket.on('identify', async ({ deviceId }) => {
    try {
      const isAdmin = deviceId === ADMIN_DEVICE_ID;
      const id = deviceId || randomUUID();

      let user = await User.findOne({ deviceId: id });

      if (!user) {
        const conversationId = isAdmin ? null : randomUUID();
        user = await User.create({
          deviceId: id,
          conversationId,
          nickname: '익명',
          pushToken: null,
        });
        if (!isAdmin) {
          await Conversation.create({ conversationId, userId: id });
        }
      }

      myRole = isAdmin ? 'admin' : 'player';
      const myConversationId = isAdmin ? null : user.conversationId;

      if (!isAdmin) {
        socket.join(`chat_${myConversationId}`);
        attachPongHandlers(io, socket, { conversationId: myConversationId, role: 'player' });
      } else {
        const allConvs = await Conversation.find({}).lean();
        allConvs.forEach((c) => socket.join(`chat_${c.conversationId}`));
      }

      socket.emit('identified', { deviceId: id, conversationId: myConversationId, role: myRole });

      if (!isAdmin) {
        const history = await Message.find({ conversationId: myConversationId })
          .sort({ createdAt: 1 })
          .lean();
        socket.emit('chat:history', { conversationId: myConversationId, messages: history });
      }
    } catch (err) {
      console.error('[identify 에러]', err);
    }
  });

  socket.on('register_push_token', async ({ deviceId, pushToken }) => {
    try {
      await User.updateOne({ deviceId }, { pushToken });
    } catch (err) {
      console.error('[푸시 토큰 등록 에러]', err);
    }
  });

  socket.on('admin:list_conversations', async () => {
    try {
      const allConvs = await Conversation.find({}).lean();
      const list = await Promise.all(allConvs.map(buildConversationSummary));
      list.sort((a, b) => b.lastMessageAt - a.lastMessageAt);
      socket.emit('admin:conversations', list);
    } catch (err) {
      console.error('[대화 목록 조회 에러]', err);
    }
  });

  socket.on('admin:open_conversation', async ({ conversationId }) => {
    try {
      const conv = await Conversation.findOne({ conversationId }).lean();
      if (!conv) return;
      attachPongHandlers(io, socket, { conversationId, role: 'admin' });
      const history = await Message.find({ conversationId }).sort({ createdAt: 1 }).lean();
      socket.emit('chat:history', { conversationId, messages: history });
    } catch (err) {
      console.error('[대화방 열기 에러]', err);
    }
  });

  socket.on('chat:send', async ({ conversationId, text, imageUrl }) => {
    try {
      const conv = await Conversation.findOne({ conversationId }).lean();
      if (!conv) return;

      const message = {
        id: randomUUID(),
        conversationId,
        sender: myRole,
        type: imageUrl ? 'image' : 'text',
        text: text || '',
        imageUrl: imageUrl || null,
        createdAt: Date.now(),
      };
      await Message.create(message);

      io.to(`chat_${conversationId}`).emit('chat:message', { conversationId, message });

      const notifBody = message.type === 'image' ? '사진을 보냈습니다' : message.text;
      if (myRole === 'admin') {
        const targetUser = await User.findOne({ deviceId: conv.userId }).lean();
        sendPushNotification(targetUser?.pushToken, '새 메시지', notifBody);
      } else {
        const adminUser = await User.findOne({ deviceId: ADMIN_DEVICE_ID }).lean();
        if (adminUser?.pushToken) {
          sendPushNotification(adminUser.pushToken, '새 메시지', notifBody);
        }
      }
    } catch (err) {
      console.error('[메시지 전송 에러]', err);
    }
  });

  socket.on('disconnect', () => {});
});

const PORT = 3000;
server.listen(PORT, () => {
  console.log(`서버 실행 중: http://localhost:${PORT}`);
});