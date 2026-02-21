import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import type { Socket } from 'socket.io-client';
import type { Room, Unit } from 'shared';
import { GRID_SIZE } from 'shared';
import { translations } from './translations';
import type { Language } from './translations';

type Point = { x: number, y: number };

interface PlotPhaseProps {
    socket: Socket;
    room: Room;
    showdownPaths?: Record<string, Point[]> | null;
    showdownData?: { stepLogs: Record<number, string[]>, deaths: Record<string, number> } | null;
    onAnimationComplete?: () => void;
    lang: Language;
}

export function PlotPhase({ socket, room, showdownPaths, showdownData, onAnimationComplete, lang }: PlotPhaseProps) {
    const t = translations[lang];
    const meIndex = room.players.findIndex(p => p.id === socket.id);
    const me = room.players[meIndex];
    const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
    const [paths, setPaths] = useState<Record<string, Point[]>>({});
    const [isSubmitting, setIsSubmitting] = useState(false);
    console.log('DEBUG: PlotPhase GRID_SIZE =', GRID_SIZE);

    // Animation state
    const [animStep, setAnimStep] = useState(0);
    const [isAnimating, setIsAnimating] = useState(false);
    const [accumulatedLogs, setAccumulatedLogs] = useState<string[]>([]);

    // Simple log translator for backend strings
    const translateLog = (log: string) => {
        if (lang === 'en') return log;

        let translated = log;
        // Move
        translated = translated.replace(/Player (\d+)'s unit moved to \((\d+), (\d+)\)/, "プレイヤー $1 のユニットが ($2, $3) に移動しました");
        // Destroyed
        translated = translated.replace(/Unit at (\d+,\d+) was destroyed!/, "$1 のユニットが破壊されました！");
        // Won but damage
        translated = translated.replace(/Unit at (\d+,\d+) won but took damage\./, "$1 のユニットが勝利しましたが、ダメージを受けました。");
        translated = translated.replace(/Unit at (\d+,\d+) won but died from damage\./, "$1 のユニットが勝利しましたが、相打ちとなりました。");
        // Battle End
        translated = translated.replace(/\* BATTLE END! Player (\d+) wins this battle! \*/, "* バトル終了！ プレイヤー $1 の勝利！ *");
        translated = translated.replace(/\* BATTLE END! It's a draw! \*/, "* バトル終了！ 引き分け！ *");
        // Match Over
        translated = translated.replace(/\*\*\* MATCH OVER: Player (\d+) wins the match with (\d+) to (\d+)! \*\*\*/, "*** 試合終了： プレイヤー $1 が $2 対 $3 で勝利しました！ ***");
        translated = translated.replace(/\*\*\* MATCH OVER: It's an overall tie! \*\*\*/, "*** 試合終了： 引き分けです！ ***");
        // Prep
        translated = translated.replace(/--- Preparing for Battle (\d+) of 5 ---/, "--- 第 $1 バトルの準備中 (全5回) ---");

        return translated;
    };

    // reset selection and paths on turn change, or when entering plot phase naturally
    useEffect(() => {
        if (room.state === 'plotting') {
            setPaths({});
            setSelectedUnitId(null);
            setAnimStep(0);
            setIsAnimating(false);
            setAccumulatedLogs([]);
        }
    }, [room.turn, room.state]);

    // Handle showdown animation sequencing
    useEffect(() => {
        if (room.state === 'showdown' && showdownPaths && !isAnimating) {
            setIsAnimating(true);
            setAnimStep(0);
            setAccumulatedLogs([]);
        }
    }, [room.state, showdownPaths]);

    useEffect(() => {
        if (!isAnimating || !showdownPaths) return;

        // Find the maximum path length among all units
        let maxLen = 0;
        Object.values(showdownPaths).forEach(p => {
            if (p.length > maxLen) maxLen = p.length;
        });

        if (animStep > maxLen) {
            // Animation finished
            setIsAnimating(false);
            if (onAnimationComplete) onAnimationComplete();
            return;
        }

        // Add logs for this step
        if (showdownData?.stepLogs?.[animStep - 1]) {
            setAccumulatedLogs(prev => [...prev, ...showdownData.stepLogs[animStep - 1].map(translateLog)]);
        }

        // Proceed to next step after a delay
        const timer = setTimeout(() => {
            setAnimStep(prev => prev + 1);
        }, 800); // Slightly slower for readability

        return () => clearTimeout(timer);
    }, [animStep, isAnimating, showdownPaths, showdownData, onAnimationComplete, lang]);

    if (!me) return <div>Observer</div>;

    const getMyLivingUnits = () => {
        return ((me as any).boardInstances || []).filter((inst: any) => inst.isAlive);
    };

    const myUnits = getMyLivingUnits();

    const submitPlot = () => {
        setIsSubmitting(true);
        socket.emit('submit_plot', room.id, paths);
    };

    const isMyTurnComplete = me.ready;

    // Helper logic to find reachable cells using BFS
    const calculateReachableCells = (unit: Unit) => {
        if (!unit.position) return [];
        const maxMov = unit.mov;

        // Find if this unit already has a path
        const currentPath = paths[(unit as any).instanceId] || [];
        // The search starts from the END of the path (or the unit's position if no path)
        const startPos = currentPath.length > 0 ? currentPath[currentPath.length - 1] : unit.position;
        // Remaining mov is maxMov minus the cost of the path already plotted (1 cost per step)
        const movLeft = Math.max(0, maxMov - currentPath.length);

        if (movLeft <= 0) return [];

        const visited = new Set<string>();
        const queue: { x: number, y: number, dist: number, path: Point[] }[] = [];
        const result: { x: number, y: number, path: Point[] }[] = [];

        queue.push({ x: startPos.x, y: startPos.y, dist: 0, path: currentPath });
        visited.add(`${startPos.x},${startPos.y}`);

        const dirs = [
            { dx: 0, dy: -1 },
            { dx: -1, dy: 0 }, { dx: 1, dy: 0 },
            { dx: 0, dy: 1 }
        ];

        while (queue.length > 0) {
            const { x, y, dist, path } = queue.shift()!;

            // Only add to result if it's not the exact starting spot we are searching from
            if (dist > 0) {
                result.push({ x, y, path });
            }

            if (dist < movLeft) {
                for (const d of dirs) {
                    const nx = x + d.dx;
                    const ny = y + d.dy;
                    if (nx >= 0 && nx < GRID_SIZE && ny >= 0 && ny < GRID_SIZE) {
                        const key = `${nx},${ny}`;
                        if (!visited.has(key)) {
                            visited.add(key);
                            queue.push({ x: nx, y: ny, dist: dist + 1, path: [...path, { x: nx, y: ny }] });
                        }
                    }
                }
            }
        }
        return result;
    };

    const getSelectedUnitState = () => {
        if (!selectedUnitId) return null;
        const unit = myUnits.find((u: any) => u.instanceId === selectedUnitId); // unitId -> instanceId
        if (!unit || !unit.position) return null;

        const reachableInfo = calculateReachableCells(unit);

        return {
            unit,
            reachableInfo
        };
    };

    const targetUnitState = getSelectedUnitState();

    // Drag and Drop handlers for plotting
    const handleDragStart = (e: React.DragEvent, unitId: string) => {
        setSelectedUnitId(unitId);
        e.dataTransfer.setData('plotUnitId', unitId);
    };

    const handleDragOver = (e: React.DragEvent, _x: number, _y: number) => {
        e.preventDefault(); // allow drop
    };

    const handleDrop = (e: React.DragEvent, x: number, y: number) => {
        e.preventDefault();
        const unitId = e.dataTransfer.getData('plotUnitId');
        if (!unitId || !targetUnitState) return;

        // Find if dropped cell is reachable
        const targetCellInfo = targetUnitState.reachableInfo.find(c => c.x === x && c.y === y);
        if (targetCellInfo) {
            setPaths({ ...paths, [unitId]: targetCellInfo.path });
        }
    };

    // Render grid
    const cells = Array.from({ length: GRID_SIZE }).map((_, y) =>
        Array.from({ length: GRID_SIZE }).map((_, x) => {
            // Check if it's part of a path
            let isPath = false;
            let isCurrentSelectedPath = false;
            for (const [uid, path] of Object.entries(paths)) {
                if (path.some(p => p.x === x && p.y === y)) {
                    isPath = true;
                    if (uid === selectedUnitId) isCurrentSelectedPath = true;
                }
            }

            // Check if it's a candidate cell for the selected unit
            let isCandidate = false;
            let isSelectedUnitCurrentPos = false;

            if (targetUnitState) {
                // highlight unit itself
                const currentPos = targetUnitState.unit.position;
                if (currentPos && currentPos.x === x && currentPos.y === y) {
                    isSelectedUnitCurrentPos = true;
                }

                if (targetUnitState.reachableInfo.some(c => c.x === x && c.y === y)) {
                    isCandidate = true;
                }
            }

            let bgColor = '#eee';
            if (isCurrentSelectedPath) bgColor = '#aaffaa';
            else if (isPath) bgColor = '#ffffcc';
            else if (isCandidate) bgColor = '#cceeff'; // light blue for candidates

            return (
                <div
                    key={`${x}-${y}`}
                    onDragOver={(e) => handleDragOver(e, x, y)}
                    onDrop={(e) => handleDrop(e, x, y)}
                    style={{
                        backgroundColor: bgColor,
                        border: isSelectedUnitCurrentPos ? '3px solid red' : '1px solid #ccc',
                        boxSizing: 'border-box',
                        display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative',
                        boxShadow: isSelectedUnitCurrentPos ? '0 0 10px red' : 'none',
                        cursor: isCandidate ? 'crosshair' : 'default'
                    }}>
                </div>
            )
        })
    );

    // Calculate absolute positions for units
    const getUnitStyle = (unit: any, isEnemy: boolean) => {
        let pos = unit.position;
        let opacity = 1;

        // If we are animating, override the position and visibility
        if (isAnimating && showdownPaths && showdownPaths[unit.instanceId]) {
            const path = showdownPaths[unit.instanceId];
            if (path.length > 0) {
                const targetIdx = Math.min(animStep, path.length) - 1;
                if (targetIdx >= 0) {
                    pos = path[targetIdx];
                }
            }

            // Check if dead
            const diedAt = showdownData?.deaths[unit.instanceId];
            if (diedAt !== undefined && animStep > diedAt) {
                opacity = 0;
            }
        }

        if (!pos) return { display: 'none' };
        return {
            left: pos.x * 42 + 2,
            top: pos.y * 42 + 2,
            width: 40,
            height: 40,
            opacity,
            zIndex: isEnemy ? 10 : 20
        };
    };

    const opponent = room.players.find(p => p.id !== socket.id);
    const enemyUnits = opponent ? ((opponent as any).boardInstances || []).filter((inst: any) => inst.isAlive) : [];

    // Max steps for UI
    let maxSteps = 0;
    if (showdownPaths) {
        Object.values(showdownPaths).forEach(p => { if (p.length > maxSteps) maxSteps = p.length; });
    }

    return (
        <div style={{ padding: '1rem' }}>
            <h2>{t.plotTitle} - {t.turn} {room.turn}</h2>
            {isAnimating && (
                <div style={{ marginBottom: '10px', fontSize: '1.2rem', fontWeight: 'bold', color: '#f44336' }}>
                    {t.simulating.replace('{current}', Math.min(animStep, maxSteps).toString()).replace('{total}', maxSteps.toString())}
                </div>
            )}
            {!isAnimating && <p>{t.plotInstruction}</p>}

            {isMyTurnComplete && room.state === 'plotting' ? (
                <h3>{t.waitingOpponent}</h3>
            ) : (
                <div style={{ display: 'flex', gap: '2rem', justifyContent: 'center', alignItems: 'flex-start' }}>
                    {/* Left: Unit selection / Battle Log */}
                    <div style={{ width: '250px' }}>
                        {isAnimating ? (
                            <div style={{
                                backgroundColor: '#222',
                                color: '#0f0',
                                padding: '10px',
                                height: '300px',
                                overflowY: 'auto',
                                fontFamily: 'monospace',
                                fontSize: '0.9rem',
                                textAlign: 'left',
                                borderRadius: '4px',
                                border: '2px solid #555'
                            }}>
                                <div style={{ borderBottom: '1px solid #555', marginBottom: '5px', paddingBottom: '5px' }}>{`>>> ${t.battleLog}`}</div>
                                {accumulatedLogs.map((log, i) => <div key={i}>{log}</div>)}
                                <div ref={(el) => el?.scrollIntoView({ behavior: 'smooth' })} />
                            </div>
                        ) : (
                            <>
                                <h3>{t.yourRoster}</h3>
                                {myUnits.map((u: any) => {
                                    const currentPathCost = (paths[u.instanceId] || []).length;
                                    return (
                                        <div
                                            key={u.instanceId}
                                            onClick={() => setSelectedUnitId(u.instanceId)}
                                            style={{
                                                border: selectedUnitId === u.instanceId ? '2px solid blue' : '1px solid #ccc',
                                                padding: '8px', marginBottom: '8px', cursor: 'pointer',
                                                backgroundColor: 'white',
                                                color: '#333'
                                            }}>
                                            <img src={u.imageUrl} alt="unit" style={{ width: '100%', height: '60px', objectFit: 'cover' }} />
                                            <div style={{ fontSize: '0.8rem' }}>{t.hp}: {u.hp ?? '?'}/{u.maxHp ?? '?'} | {t.mov}: {(u.mov !== undefined) ? u.mov - currentPathCost : '?'}</div>
                                            <div style={{ fontSize: '0.8rem' }}>{t.atk}: {u.atk ?? '?'}</div>
                                            <button onClick={(e) => { e.stopPropagation(); setPaths({ ...paths, [u.instanceId]: [] }); }} disabled={!paths[u.instanceId]?.length} style={{ fontSize: '0.7rem' }}>{t.clearPath}</button>
                                        </div>
                                    );
                                })}
                                {enemyUnits.length > 0 && (
                                    <>
                                        <h3>{lang === 'ja' ? '相手のユニット' : "Opponent's Units"}</h3>
                                        {enemyUnits.map((u: any) => (
                                            <div
                                                key={u.instanceId}
                                                style={{
                                                    border: '1px solid #f44336',
                                                    padding: '8px', marginBottom: '8px',
                                                    backgroundColor: '#fff5f5',
                                                    color: '#333'
                                                }}>
                                                <img src={u.imageUrl} alt="unit" style={{ width: '100%', height: '60px', objectFit: 'cover', filter: 'grayscale(30%)' }} />
                                                <div style={{ fontSize: '0.8rem', color: '#d32f2f' }}>{lang === 'ja' ? 'ステータス: 非公開' : 'Stats: HIDDEN'}</div>
                                                <div style={{ fontSize: '0.7rem', color: '#666' }}>{t.hp}: ?? / {t.atk}: ?? / {t.mov}: ??</div>
                                            </div>
                                        ))}
                                    </>
                                )}

                                {/* Graveyard section for opponent units */}
                                {(() => {
                                    const deadEnemies = opponent ? ((opponent as any).boardInstances || []).filter((inst: any) => !inst.isAlive) : [];
                                    if (deadEnemies.length === 0) return null;
                                    return (
                                        <>
                                            <h3 style={{ color: '#666', marginTop: '1.5rem', borderTop: '1px solid #ccc', paddingTop: '10px' }}>
                                                {t.defeatedUnits} ({deadEnemies.length})
                                            </h3>
                                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '4px' }}>
                                                {deadEnemies.map((u: any) => (
                                                    <div
                                                        key={u.instanceId}
                                                        title={`${t.hp}: ${u.hp}/${u.maxHp}\n${t.atk}: ${u.atk}\n${t.mov}: ${u.mov}`}
                                                        style={{
                                                            position: 'relative',
                                                            cursor: 'help',
                                                            border: '1px solid #333',
                                                            backgroundColor: '#eee'
                                                        }}
                                                    >
                                                        <img src={u.imageUrl} alt="dead" style={{ width: '100%', height: '40px', objectFit: 'cover', filter: 'grayscale(100%) brightness(0.7)' }} />
                                                        <div style={{
                                                            position: 'absolute', bottom: 0, left: 0, right: 0,
                                                            background: 'rgba(0,0,0,0.6)', color: 'white',
                                                            fontSize: '0.6rem', textAlign: 'center'
                                                        }}>
                                                            {t.atk}:{u.atk ?? '?'}
                                                        </div>
                                                    </div>
                                                ))}
                                            </div>
                                        </>
                                    );
                                })()}
                            </>
                        )}
                    </div>

                    {/* Middle: Grid */}
                    <div>
                        <div style={{
                            position: 'relative',
                            width: (GRID_SIZE * 42) + 2,
                            height: (GRID_SIZE * 42) + 2,
                            backgroundColor: '#333',
                            padding: '2px',
                            boxSizing: 'border-box',
                            border: '2px solid #555'
                        }}>
                            <div style={{
                                display: 'grid',
                                gridTemplateColumns: `repeat(${GRID_SIZE}, 40px)`,
                                gridTemplateRows: `repeat(${GRID_SIZE}, 40px)`,
                                gap: '2px',
                                position: 'absolute',
                                top: 2,
                                left: 2
                            }}>
                                {cells}
                            </div>

                            {myUnits.map((u: any) => (
                                <motion.div
                                    key={u.instanceId}
                                    initial={false}
                                    animate={getUnitStyle(u, false)}
                                    // Vibration effect on collision/clash could be added here to 'animate'
                                    transition={{ type: 'spring', stiffness: 200, damping: 20, duration: 0.6 }}
                                    style={{ position: 'absolute', cursor: 'grab' }}
                                    draggable={room.state === 'plotting' && !isAnimating}
                                    onDragStart={(e: any) => handleDragStart(e as React.DragEvent, u.instanceId)}
                                    onClick={() => room.state === 'plotting' && !isAnimating && setSelectedUnitId(u.instanceId)}
                                >
                                    <img src={u.imageUrl} style={{ width: '100%', height: '100%', objectFit: 'cover', pointerEvents: 'none', border: '1px solid blue' }} />
                                </motion.div>
                            ))}
                            {enemyUnits.map((u: any) => (
                                <motion.div
                                    key={u.instanceId}
                                    initial={false}
                                    animate={getUnitStyle(u, true)}
                                    transition={{ type: 'spring', stiffness: 200, damping: 20, duration: 0.6 }}
                                    style={{ position: 'absolute', pointerEvents: 'none' }}
                                >
                                    <img src={u.imageUrl} style={{ width: '100%', height: '100%', objectFit: 'cover', border: '1px solid red', filter: 'grayscale(30%)' }} />
                                </motion.div>
                            ))}
                        </div>
                        {room.state === 'plotting' && (
                            <button
                                onClick={submitPlot}
                                disabled={isSubmitting}
                                style={{
                                    marginTop: '1rem',
                                    width: '100%',
                                    padding: '12px',
                                    fontSize: '1.2rem',
                                    backgroundColor: isSubmitting ? '#888' : '#4CAF50',
                                    color: '#fff',
                                    cursor: isSubmitting ? 'not-allowed' : 'pointer',
                                    border: 'none',
                                    borderRadius: '4px',
                                    opacity: isSubmitting ? 0.7 : 1,
                                    transition: 'all 0.2s'
                                }}>
                                {isSubmitting ? (lang === 'ja' ? '提出中...' : 'Submitting...') : t.submitPlot}
                            </button>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}

