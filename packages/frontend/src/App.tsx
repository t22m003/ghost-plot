import { useEffect, useState, useRef } from 'react'
import { io, Socket } from 'socket.io-client'
import type { Room } from 'shared'
import { CharacterCreation } from './CharacterCreation'
import { DraftPhase } from './DraftPhase'
import { PlotPhase } from './PlotPhase'
import { translations } from './translations'
import type { Language } from './translations'
import './App.css'

function App() {
  const [socket, setSocket] = useState<Socket | null>(null)
  const [isFindingMatch, setIsFindingMatch] = useState(false);
  const [roomIdInput, setRoomIdInput] = useState('');
  const [currentRoom, setCurrentRoom] = useState<Room | null>(null)
  const currentRoomRef = useRef<Room | null>(null)
  const [lang, setLang] = useState<Language>('ja') // Default to Japanese as requested context is about Japanese
  const langRef = useRef<Language>(lang)
  const t = translations[lang]
  const [showRules, setShowRules] = useState(false)

  useEffect(() => {
    langRef.current = lang
  }, [lang])

  useEffect(() => {
    currentRoomRef.current = currentRoom
  }, [currentRoom])

  //   const [battleLogs, setBattleLogs] = useState<string[]>([])

  // Animation state
  const [showdownPaths, setShowdownPaths] = useState<Record<string, { x: number, y: number }[]> | null>(null)
  const [showdownData, setShowdownData] = useState<{ stepLogs: any, deaths: any } | null>(null)
  const [, setIsAnimatingShowdown] = useState(false)
  const [pendingRoomSync, setPendingRoomSync] = useState<Room | null>(null)

  useEffect(() => {
    const newSocket = io('http://localhost:3001')
    setSocket(newSocket)

    const translateError = (msg: string, currentLang: Language) => {
      if (currentLang === 'en') return msg;
      if (msg.includes('Exactly 5 units required')) return 'ちょうど5体のユニットが必要です。';
      if (msg.includes('Each unit must be 3-40 pts')) return '各ユニットは3〜40ポイントである必要があります。各ステータスは1以上にする必要があります。';
      if (msg.includes('Total points must be exactly 100')) return '合計ポイントは正確に100である必要があります。';
      if (msg.includes('Room is full')) return 'ルームが満員です。';
      if (msg.includes('Must assign exactly 3 units')) return 'ちょうど3体のユニットを配置する必要があります。';
      if (msg.includes('Unit not found')) return 'ユニットが見つかりません。';
      if (msg.includes('Not enough usages left')) return 'ユニットの使用回数が不足しています。';
      if (msg.includes('Invalid placement')) return '無効な配置です。';
      return msg;
    };

    newSocket.on('error', (msg: string) => {
      const currentLang = langRef.current;
      const currentT = translations[currentLang];
      alert(`${currentT.error}: ${translateError(msg, currentLang)}`);
    })

    newSocket.on('room_sync', (room: Room) => {
      // If we are currently animating, don't immediately apply the sync because it contains post-battle state.
      // We will apply it once animation finishes.
      setCurrentRoom(prev => {
        // rough heuristic: if we were already in showdown and animating, hold it.
        if (prev?.state === 'showdown' && room.state !== 'showdown') {
          setPendingRoomSync(room);
          return prev;
        }
        return room;
      });
    })

    newSocket.on('showdown_start', ({ paths, stepLogs, deaths }) => {
      setShowdownPaths(paths);
      setShowdownData({ stepLogs, deaths });
      setIsAnimatingShowdown(true);
    })

    newSocket.on('room_sync_after_showdown', (room: Room) => {
      setPendingRoomSync(room);
    })

    newSocket.on('battle_resolved', ({ logs }: { logs: string[] }) => {
      // setBattleLogs(logs) // Disabled popup
      console.log('Battle resolved:', logs);
    })

    newSocket.on('match_found', () => {
      // We are essentially in the room now via room_sync, but we can store it if we wanted to
      setIsFindingMatch(false);
    })

    newSocket.on('connect', () => {
      // Rejoin room if we are already connected but socket re-established
      if (currentRoomRef.current) {
        newSocket.emit('join_room', currentRoomRef.current.id);
      }
    })

    return () => {
      newSocket.close()
    }
  }, []) // dependencies to handle reconnections safely (removed currentRoom to prevent loop)

  const joinSpecificRoom = () => {
    if (socket && roomIdInput) {
      setIsFindingMatch(false);
      socket.emit('join_room', roomIdInput)
    }
  }

  const handleAnimationComplete = () => {
    setIsAnimatingShowdown(false);
    setShowdownPaths(null);
    setShowdownData(null);
    if (pendingRoomSync) {
      setCurrentRoom(pendingRoomSync);
      setPendingRoomSync(null);
    }
  }

  const renderPhaseIndicator = () => {
    if (!currentRoom) return null;

    let phaseName = "";
    let color = "#333";
    switch (currentRoom.state) {
      case 'waiting': phaseName = t.phaseWaiting; color = "#888"; break;
      case 'character_creation': phaseName = t.phaseCharCreation; color = "#4CAF50"; break;
      case 'drafting': phaseName = t.phaseDrafting; color = "#2196F3"; break;
      case 'plotting': phaseName = `${t.phasePlotting} (${t.turn} ${currentRoom.turn})`; color = "#FF9800"; break;
      case 'showdown': phaseName = t.phaseShowdown; color = "#F44336"; break;
      case 'finished': phaseName = t.phaseFinished; color = "#000"; break;
    }

    return (
      <div style={{
        backgroundColor: color, color: 'white', padding: '12px 24px',
        fontSize: '1.5rem', fontWeight: 'bold', borderRadius: '8px',
        marginBottom: '20px', textTransform: 'uppercase', letterSpacing: '2px',
        boxShadow: '0 4px 6px rgba(0,0,0,0.3)'
      }}>
        {phaseName}
      </div>
    );
  }

  const renderGamePhase = () => {
    if (!currentRoom || !socket) return null;

    switch (currentRoom.state) {
      case 'waiting':
        return (
          <div style={{ border: '1px solid #ccc', padding: '1rem', marginTop: '1rem', borderRadius: '8px' }}>
            <h2>{t.waitingOpponent}</h2>
            <h3>{t.room}: {currentRoom.id}</h3>
            <p>{t.players}: {currentRoom.players.length}/2</p>
          </div>
        );
      case 'character_creation':
        return <CharacterCreation socket={socket} roomId={currentRoom.id} lang={lang} />;
      case 'drafting':
        return <DraftPhase socket={socket} room={currentRoom} lang={lang} />;
      case 'plotting':
      case 'showdown':
        return (
          <PlotPhase
            socket={socket}
            room={currentRoom}
            showdownPaths={showdownPaths}
            showdownData={showdownData}
            onAnimationComplete={handleAnimationComplete}
            lang={lang}
          />
        );
      case 'finished':
        return (
          <div style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(0,0,0,0.85)', display: 'flex', flexDirection: 'column',
            alignItems: 'center', justifyContent: 'center', zIndex: 9999, color: 'white'
          }}>
            <h1 style={{
              fontSize: '5rem', color: '#FFD700', textShadow: '0 0 20px #FF8C00',
              margin: '0 0 20px 0', fontFamily: 'monospace'
            }}>{t.gameOver}</h1>
            <p style={{ fontSize: '2rem', marginBottom: '10px' }}>{t.room}: {currentRoom.id}</p>
            <p style={{ fontSize: '1.5rem', color: '#aaa' }}>{t.totalTurns}: {currentRoom.turn}</p>
            <button onClick={() => window.location.reload()} style={{ marginTop: '30px', padding: '15px 30px', fontSize: '1.2rem', cursor: 'pointer' }}>
              {t.playAgain}
            </button>
          </div>
        );
      default:
        return (
          <div style={{ border: '1px solid #ccc', padding: '1rem', marginTop: '1rem', borderRadius: '8px' }}>
            <h2>{t.room}: {currentRoom.id}</h2>
            <p>State: <strong>{currentRoom.state}</strong></p>
            <p>{t.players}: {currentRoom.players.length}/2</p>
            <p>{t.turn}: {currentRoom.turn}</p>
          </div>
        );
    }
  }

  return (
    <div className="card" style={{ padding: '2rem', textAlign: 'center' }}>
      <div style={{ position: 'absolute', top: '10px', right: '10px', display: 'flex', gap: '5px' }}>
        <button onClick={() => setLang('en')} style={{ padding: '5px 10px', backgroundColor: lang === 'en' ? '#646cff' : '#333' }}>EN</button>
        <button onClick={() => setLang('ja')} style={{ padding: '5px 10px', backgroundColor: lang === 'ja' ? '#646cff' : '#333' }}>JA</button>
        <button onClick={() => setShowRules(prev => !prev)} style={{ padding: '5px 10px', backgroundColor: showRules ? '#e0aaff' : '#333', color: showRules ? '#222' : '#fff' }}>
          {showRules ? t.hideRules : t.showRules}
        </button>
      </div>
      <h1 style={{ marginBottom: '1rem' }}>{t.title}</h1>
      {showRules && (
        <div style={{
          backgroundColor: '#333',
          border: '1px solid #555',
          borderRadius: '8px',
          padding: '1.5rem',
          margin: '0 auto 2rem auto',
          maxWidth: '800px',
          textAlign: 'left',
          boxShadow: '0 4px 15px rgba(0,0,0,0.4)',
          color: '#eee'
        }}>
          <h2 style={{ color: '#00D8FF', marginTop: 0, marginBottom: '1rem', borderBottom: '1px solid #00D8FF', paddingBottom: '0.5rem' }}>{t.rulesTitle}</h2>
          <ul style={{ listStyleType: 'none', paddingLeft: 0 }}>
            <li style={{ marginBottom: '0.8rem' }}><strong>{t.rules.overview}</strong></li>
            <li style={{ marginBottom: '0.8rem' }}>{t.rules.charCreation}</li>
            <li style={{ marginBottom: '0.8rem' }}>{t.rules.usage}</li>
            <li style={{ marginBottom: '0.8rem' }}>{t.rules.draft}</li>
            <li style={{ marginBottom: '0.8rem' }}>{t.rules.plotting}</li>
            <li style={{ marginBottom: '0.8rem' }}>{t.rules.combat}</li>
            <li style={{ marginBottom: '0.8rem' }}>{t.rules.winning}</li>
          </ul>
        </div>
      )}
      {renderPhaseIndicator()}
      {!currentRoom ? (
        <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', flexDirection: 'column', alignItems: 'center' }}>
          {isFindingMatch ? (
            <h2>{t.searchingMatch}</h2>
          ) : (
            <>
              <button onClick={() => { setIsFindingMatch(true); socket?.emit('find_match') }} style={{ padding: '12px 24px', fontSize: '1.2rem', marginBottom: '20px' }}>
                {t.autoMatch}
              </button>
              <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                <span>{t.joinSpecific}</span>
                <input
                  value={roomIdInput}
                  onChange={e => setRoomIdInput(e.target.value)}
                  placeholder={t.roomIdPlaceholder}
                  style={{ padding: '8px' }}
                />
                <button onClick={joinSpecificRoom} style={{ padding: '8px 16px' }}>{t.joinRoom}</button>
              </div>
            </>
          )}
        </div>
      ) : (
        renderGamePhase()
      )}

      {/* Battle Log Modal - Removed for integrated PlotPhase animation */}
    </div>
  )
}

export default App
