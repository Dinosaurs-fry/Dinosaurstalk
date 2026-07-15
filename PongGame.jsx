/**
 * PongGame.jsx
 *
 * React Native 클라이언트 컴포넌트.
 * - 물리 계산은 절대 하지 않는다. 서버가 보내주는 state를 받아 그대로 그리기만 함.
 * - 내가 드래그하는 패들의 x좌표만 서버로 전송함.
 * - role: 'admin' | 'player' — 화면 방향(자기 패들이 항상 아래쪽에 오도록)을 role에 따라 뒤집어 표시.
 *
 * 필요 패키지:
 *   npx expo install @shopify/react-native-skia
 *   npm install socket.io-client
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { View, Text, StyleSheet, PanResponder, Pressable } from 'react-native';
import { Canvas, Circle, Rect, RoundedRect } from '@shopify/react-native-skia';

export default function PongGame({ socket, conversationId, role }) {
  // role이 'player'면 화면 그대로, 'admin'이면 위아래를 뒤집어서
  // "내 패들이 항상 화면 아래쪽에 보이도록" 처리한다.
  const isFlipped = role === 'admin';

  const [gameState, setGameState] = useState(null);
  const fieldLayoutRef = useRef({ width: 1, height: 1 }); // 실제 화면에 그려진 캔버스 크기

  useEffect(() => {
    if (!socket) return;

    const handleState = (state) => {
      if (state.conversationId !== conversationId) return;
      setGameState(state);
    };

    socket.on('pong:state', handleState);
    return () => socket.off('pong:state', handleState);
  }, [socket, conversationId]);

  const startGame = useCallback(() => {
    socket.emit('pong:start');
  }, [socket]);

  // 서버 좌표계 <-> 화면 좌표계 변환 (필드는 서버 기준 400x600 고정, 화면 크기에 맞춰 스케일)
  const toScreenX = (serverX) => {
    const scale = fieldLayoutRef.current.width / 400;
    const x = isFlipped ? 400 - serverX : serverX;
    return x * scale;
  };
  const toScreenY = (serverY) => {
    const scale = fieldLayoutRef.current.height / 600;
    const y = isFlipped ? 600 - serverY : serverY;
    return y * scale;
  };

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderMove: (_evt, gesture) => {
        const scale = fieldLayoutRef.current.width / 400;
        const localX = gesture.moveX; // 캔버스가 화면 전체 폭이라고 가정
        const serverX = isFlipped ? 400 - localX / scale : localX / scale;
        socket.emit('pong:move', Math.max(0, Math.min(400, serverX)));
      },
    })
  ).current;

  if (!gameState) {
    return (
      <View style={styles.centerBox}>
        <Text style={styles.infoText}>게임을 기다리는 중...</Text>
        <Pressable style={styles.startButton} onPress={startGame}>
          <Text style={styles.startButtonText}>퐁게임 시작</Text>
        </Pressable>
      </View>
    );
  }

  const { ball, paddles, score, status, winner } = gameState;
  const myScore = role === 'admin' ? score.admin : score.player;
  const oppScore = role === 'admin' ? score.player : score.admin;

  return (
    <View style={styles.container}>
      <View style={styles.scoreRow}>
        <Text style={styles.scoreText}>상대 {oppScore}</Text>
        <Text style={styles.scoreText}>나 {myScore}</Text>
      </View>

      <View
        style={styles.field}
        onLayout={(e) => {
          fieldLayoutRef.current = {
            width: e.nativeEvent.layout.width,
            height: e.nativeEvent.layout.height,
          };
        }}
        {...panResponder.panHandlers}
      >
        <Canvas style={StyleSheet.absoluteFill}>
          {/* 상대 패들 */}
          <RoundedRect
            x={toScreenX(isFlipped ? paddles.player.x : paddles.admin.x)}
            y={toScreenY(isFlipped ? 588 : 20) - 6}
            width={(fieldLayoutRef.current.width / 400) * 80}
            height={12}
            r={4}
            color="#9CA3AF"
          />
          {/* 공 */}
          <Circle
            cx={toScreenX(ball.x)}
            cy={toScreenY(ball.y)}
            r={8 * (fieldLayoutRef.current.width / 400)}
            color="#111827"
          />
          {/* 내 패들 */}
          <RoundedRect
            x={toScreenX(isFlipped ? paddles.admin.x : paddles.player.x)}
            y={toScreenY(isFlipped ? 20 : 588) - 6}
            width={(fieldLayoutRef.current.width / 400) * 80}
            height={12}
            r={4}
            color="#4F46E5"
          />
        </Canvas>

        {status === 'finished' && (
          <View style={styles.overlay}>
            <Text style={styles.overlayText}>
              {winner === role ? '승리! 🎉' : '패배 😢'}
            </Text>
            <Pressable style={styles.startButton} onPress={startGame}>
              <Text style={styles.startButtonText}>다시하기</Text>
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F9FAFB' },
  centerBox: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
  infoText: { fontSize: 16, color: '#6B7280' },
  scoreRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingVertical: 12,
  },
  scoreText: { fontSize: 20, fontWeight: '700', color: '#111827' },
  field: {
    flex: 1,
    marginHorizontal: 16,
    marginBottom: 16,
    borderRadius: 16,
    backgroundColor: '#FFFFFF',
    borderWidth: 2,
    borderColor: '#E5E7EB',
    overflow: 'hidden',
  },
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(255,255,255,0.9)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
  },
  overlayText: { fontSize: 24, fontWeight: '800', color: '#111827' },
  startButton: {
    backgroundColor: '#4F46E5',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 999,
  },
  startButtonText: { color: '#FFFFFF', fontWeight: '700', fontSize: 16 },
});
