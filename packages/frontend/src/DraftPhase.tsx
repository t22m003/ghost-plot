import { useState } from 'react';
import type { Socket } from 'socket.io-client';
import type { Room } from 'shared';
import { GRID_SIZE } from 'shared';
import { translations } from './translations';
import type { Language } from './translations';

export function DraftPhase({ socket, room, lang }: { socket: Socket, room: Room, lang: Language }) {
    const t = translations[lang];
    const meIndex = room.players.findIndex(p => p.id === socket.id);
    const me = room.players[meIndex];
    const isPlayer1 = meIndex === 0;

    // Player 1 deploys at bottom (y=8,9), Player 2 at top (y=0,1)
    const validYRanges = isPlayer1 ? [GRID_SIZE - 2, GRID_SIZE - 1] : [0, 1];

    // Record mapping an instance-id to placement data
    const [placements, setPlacements] = useState<Record<string, { unitId: string, x: number, y: number }>>({});
    const [selectedUnitId, setSelectedUnitId] = useState<string | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    console.log('DEBUG: DraftPhase GRID_SIZE =', GRID_SIZE);

    // Returns how many times a given unitId has been placed in the current draft
    const getPlacedCount = (unitId: string) => {
        return Object.values(placements).filter(p => p.unitId === unitId).length;
    };

    if (!me) return <div>Observer</div>;

    const handleCellClick = (x: number, y: number) => {
        if (!validYRanges.includes(y)) return;
        if (!selectedUnitId) return;

        const newPlacements = { ...placements };

        // Find if any instance is already at this (x,y) and remove it
        for (const [iid, pos] of Object.entries(newPlacements)) {
            if (pos.x === x && pos.y === y) {
                delete newPlacements[iid];
            }
        }

        // Check usages constraint before placing
        const currentCount = getPlacedCount(selectedUnitId);
        const unit = me.units.find(u => u.id === selectedUnitId);
        if (unit && unit.usagesLeft > currentCount) {
            const newInstanceId = `${selectedUnitId}_${Date.now()}_${Math.random()}`;
            newPlacements[newInstanceId] = { unitId: selectedUnitId, x, y };

            if (Object.keys(newPlacements).length > 3) {
                alert(t.only3Units);
                return;
            }
            setPlacements(newPlacements);
        } else {
            alert(t.limitReached);
        }

        // Keep selection active to allow quick multi-clicks if usages allow, but here we reset for safety 
        setSelectedUnitId(null);
    };

    const handleDragStart = (e: React.DragEvent, unitId: string) => {
        e.dataTransfer.setData('unitId', unitId);
    };

    const handleDragOver = (e: React.DragEvent, y: number) => {
        if (validYRanges.includes(y)) {
            e.preventDefault(); // allow drop
        }
    };

    const handleDrop = (e: React.DragEvent, x: number, y: number) => {
        e.preventDefault();
        if (!validYRanges.includes(y)) return;
        const unitId = e.dataTransfer.getData('unitId');
        if (!unitId) return;

        const newPlacements = { ...placements };
        // Remove from existing pos if any
        for (const [iid, pos] of Object.entries(newPlacements)) {
            if (pos.x === x && pos.y === y) {
                delete newPlacements[iid];
            }
        }

        const currentCount = getPlacedCount(unitId);
        const unit = me.units.find(u => u.id === unitId);
        if (unit && unit.usagesLeft > currentCount) {
            const newInstanceId = `${unitId}_${Date.now()}_${Math.random()}`;
            newPlacements[newInstanceId] = { unitId, x, y };

            if (Object.keys(newPlacements).length > 3) {
                alert(t.only3Units);
                return;
            }
            setPlacements(newPlacements);
        } else {
            alert(t.limitReached);
        }

        setSelectedUnitId(null);
    };

    const submitDraft = () => {
        if (Object.keys(placements).length !== 3) {
            alert(t.placeExactly3);
            return;
        }
        setIsSubmitting(true);
        socket.emit('submit_draft', room.id, placements);
    };

    const isMyTurnComplete = me.ready;

    return (
        <div style={{ padding: '1rem' }}>
            <h2>{t.draftTitle}</h2>
            <h3 style={{ color: '#ff9800' }}>{t.battleOf.replace('{current}', (room.battleCount || 1).toString())}</h3>
            <p><strong>Drag and Drop</strong> {t.draftInstruction}</p>

            {isMyTurnComplete ? (
                <h3>{t.waitingOpponent}</h3>
            ) : (
                <div style={{ display: 'flex', gap: '2rem', justifyContent: 'center' }}>
                    {/* Unit selection pool */}
                    <div style={{ width: '200px' }}>
                        <h3>{t.yourRoster}</h3>
                        {me.units.map(u => {
                            const placedCount = getPlacedCount(u.id);
                            const outOfUses = (u.usagesLeft || 0) <= placedCount;
                            const isDisabled = outOfUses;
                            return (
                                <div
                                    key={u.id}
                                    draggable={!isDisabled}
                                    onDragStart={(e) => handleDragStart(e, u.id)}
                                    onClick={() => !isDisabled && setSelectedUnitId(u.id)}
                                    style={{
                                        border: selectedUnitId === u.id ? '2px solid blue' : '1px solid #ccc',
                                        padding: '8px', marginBottom: '8px',
                                        cursor: isDisabled ? 'not-allowed' : (selectedUnitId === u.id ? 'default' : 'pointer'),
                                        opacity: isDisabled ? 0.5 : 1
                                    }}>
                                    <img src={u.imageUrl} alt="unit" style={{ width: '100%', height: '80px', objectFit: 'cover', pointerEvents: 'none' }} />
                                    <div>{t.hp}: {u.maxHp} | {t.atk}: {u.atk} | {t.mov}: {u.mov}</div>
                                    <div style={{ color: outOfUses ? 'red' : 'green', fontWeight: 'bold' }}>
                                        {t.usesLeft}: {Math.max(0, (u.usagesLeft || 0) - placedCount)}
                                    </div>
                                    {placedCount > 0 && <span style={{ color: 'blue', fontWeight: 'bold' }}>{t.placed}: {placedCount}</span>}
                                </div>
                            );
                        })}
                    </div>

                    {/* Expanded Board */}
                    <div>
                        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${GRID_SIZE}, 40px)`, gridTemplateRows: `repeat(${GRID_SIZE}, 40px)`, gap: '2px', backgroundColor: '#333', padding: '2px' }}>
                            {Array.from({ length: GRID_SIZE }).map((_, y) =>
                                Array.from({ length: GRID_SIZE }).map((_, x) => {
                                    const isValidZone = validYRanges.includes(y);
                                    const isObstacle = room.obstacles?.some(o => o.x === x && o.y === y);
                                    // Find if any instance is placed here
                                    const instanceKey = Object.keys(placements).find(id => placements[id].x === x && placements[id].y === y);
                                    const placementData = instanceKey ? placements[instanceKey] : null;
                                    const unitHere = placementData ? me.units.find(u => u.id === placementData.unitId) : null;

                                    const checkerboardColor = (x + y) % 2 === 0 ? '#eee' : '#ddd';
                                    const zoneColor = (x + y) % 2 === 0 ? '#e0fee0' : '#d0fdd0';

                                    return (
                                        <div
                                            key={`${x}-${y}`}
                                            onClick={() => !isObstacle && handleCellClick(x, y)}
                                            onDragOver={(e) => !isObstacle && handleDragOver(e, y)}
                                            onDrop={(e) => !isObstacle && handleDrop(e, x, y)}
                                            style={{
                                                backgroundColor: isObstacle ? '#333' : (isValidZone ? zoneColor : checkerboardColor),
                                                cursor: (isValidZone && !isObstacle) ? 'pointer' : 'not-allowed',
                                                display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative'
                                            }}>
                                            {isObstacle && <span style={{ color: '#555', fontSize: '20px' }}>×</span>}
                                            {unitHere && (
                                                <img src={unitHere.imageUrl} alt="deploy" style={{ width: '100%', height: '100%', objectFit: 'cover', position: 'absolute', pointerEvents: 'none' }} />
                                            )}
                                        </div>
                                    )
                                })
                            )}
                        </div>
                        <button
                            onClick={submitDraft}
                            disabled={Object.keys(placements).length !== 3 || isSubmitting}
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
                            {isSubmitting ? (lang === 'ja' ? '確定中...' : 'Confirming...') : t.confirmDraft}
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
