import { useState } from 'react';
import type { Socket } from 'socket.io-client';
import type { Unit } from 'shared';
import { translations } from './translations';
import type { Language } from './translations';

export function CharacterCreation({ socket, roomId, lang }: { socket: Socket, roomId: string, lang: Language }) {
    const t = translations[lang];
    const [units, setUnits] = useState<Partial<Unit>[]>(Array(5).fill({ maxHp: 10, atk: 5, mov: 5 }));
    const [prompts, setPrompts] = useState<string[]>(Array(5).fill(''));
    const [loading, setLoading] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [errorMsg, setErrorMsg] = useState('');

    const generateImages = async () => {
        setLoading(true);
        try {
            const newUnits = await Promise.all(
                prompts.map(async (prompt, i) => {
                    const res = await fetch('http://localhost:3001/api/generate', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ prompt: prompt || `Random Unit ${i}` })
                    });
                    const data = await res.json();
                    return { ...units[i], id: data.id, imageUrl: data.imageUrl, hp: units[i].maxHp } as Partial<Unit>;
                })
            );
            setUnits(newUnits);
        } catch (e) {
            console.error(e);
            setErrorMsg('Failed to generate images.');
        } finally {
            setLoading(false);
        }
    };

    const updateUnit = (index: number, field: keyof Unit, value: number) => {
        const updated = [...units];
        updated[index] = { ...updated[index], [field]: value };
        setUnits(updated);
    };

    const submit = () => {
        // Basic frontend validation
        let total = 0;
        for (const u of units) {
            if (!u.imageUrl) {
                setErrorMsg(t.errorNoImages);
                return;
            }
            const pts = (u.maxHp || 0) + (u.atk || 0) + (u.mov || 0);
            if (pts < 3 || pts > 40) {
                setErrorMsg(t.errorUnitPoints);
                return;
            }
            total += pts;
        }
        if (total !== 100) {
            setErrorMsg(`${t.errorTotalPoints}${total}`);
            return;
        }
        setErrorMsg('');
        setIsSubmitting(true);
        socket.emit('submit_characters', roomId, units);
    };

    const grandTotal = units.reduce((sum, u) => sum + (u.maxHp || 0) + (u.atk || 0) + (u.mov || 0), 0);

    return (
        <div style={{ color: '#fff' }}>
            <h2 style={{ textAlign: 'center', color: '#fff', textShadow: '0 2px 4px rgba(0,0,0,0.5)' }}>{t.createSquad}</h2>

            <div style={{
                background: 'linear-gradient(135deg, #1e1e1e 0%, #2d2d2d 100%)',
                padding: '1.2rem',
                borderRadius: '12px',
                marginBottom: '1.5rem',
                textAlign: 'center',
                border: '1px solid #444',
                boxShadow: '0 4px 15px rgba(0,0,0,0.3)',
                position: 'relative',
                overflow: 'hidden'
            }}>
                <div style={{ position: 'relative', zIndex: 1 }}>
                    <h3 style={{ margin: 0, fontSize: '1.4rem', color: '#eee' }}>
                        {t.squadPoints}: <span style={{
                            color: grandTotal === 100 ? '#4ee44e' : '#ff4d4d',
                            fontWeight: 'bold',
                            textShadow: `0 0 10px ${grandTotal === 100 ? 'rgba(78,228,78,0.4)' : 'rgba(255,77,77,0.4)'}`
                        }}>{grandTotal}</span> / 100
                    </h3>
                    <p style={{ margin: '8px 0 0', fontSize: '0.95rem', color: grandTotal === 100 ? '#4ee44e' : '#bbb', fontWeight: '500' }}>
                        {grandTotal === 100 ? t.pointsBalanced : t.pointsRequirement}
                    </p>
                </div>
            </div>

            {errorMsg && (
                <div style={{
                    backgroundColor: 'rgba(255, 77, 77, 0.1)',
                    color: '#ff4d4d',
                    padding: '10px',
                    borderRadius: '8px',
                    marginBottom: '1rem',
                    textAlign: 'center',
                    border: '1px solid #ff4d4d',
                    fontWeight: 'bold'
                }}>
                    {errorMsg}
                </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '1rem', marginBottom: '2rem' }}>
                {units.map((unit, i) => {
                    const unitTotal = (unit.maxHp || 0) + (unit.atk || 0) + (unit.mov || 0);
                    const isUnitValid = unitTotal >= 3 && unitTotal <= 40;

                    return (
                        <div key={i} style={{
                            background: '#2a2a2a',
                            border: `2px solid ${isUnitValid ? '#444' : '#ff4d4d'}`,
                            padding: '1rem',
                            borderRadius: '12px',
                            boxShadow: '0 4px 10px rgba(0,0,0,0.2)',
                            transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                            transform: isUnitValid ? 'none' : 'scale(1.02)'
                        }}>
                            <h4 style={{ marginTop: 0, marginBottom: '12px', color: '#ddd', fontSize: '1.1rem' }}>{t.unit} {i + 1}</h4>
                            <input
                                placeholder={t.coreDesignPlaceholder}
                                title={t.appearancePrompt}
                                value={prompts[i]}
                                onChange={e => { const p = [...prompts]; p[i] = e.target.value; setPrompts(p); }}
                                style={{
                                    width: '100%',
                                    marginBottom: '10px',
                                    boxSizing: 'border-box',
                                    backgroundColor: '#1a1a1a',
                                    color: '#fff',
                                    border: '1px solid #555',
                                    borderRadius: '6px',
                                    padding: '6px 10px'
                                }}
                            />
                            {unit.imageUrl ? (
                                <img src={unit.imageUrl} alt="Unit" style={{ width: '100%', height: 'auto', marginBottom: '12px', borderRadius: '8px', boxShadow: '0 2px 6px rgba(0,0,0,0.4)' }} />
                            ) : (
                                <div style={{
                                    width: '100%',
                                    height: '100px',
                                    backgroundColor: '#1a1a1a',
                                    marginBottom: '12px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: '#666',
                                    borderRadius: '8px',
                                    border: '1px dashed #444',
                                    fontSize: '0.9rem'
                                }}>{t.noImage}</div>
                            )}

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                {[
                                    { label: t.hp, field: 'maxHp' as keyof Unit },
                                    { label: t.atk, field: 'atk' as keyof Unit },
                                    { label: t.mov, field: 'mov' as keyof Unit }
                                ].map((stat) => (
                                    <div key={stat.label} style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.85rem' }}>
                                            <span style={{ color: '#aaa', fontWeight: 'bold' }}>{stat.label}</span>
                                            <span style={{ color: '#fff', backgroundColor: '#444', padding: '1px 6px', borderRadius: '4px', minWidth: '20px', textAlign: 'center' }}>
                                                {(unit[stat.field] as number) || 1}
                                            </span>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <button
                                                onClick={() => updateUnit(i, stat.field, Math.max(1, (unit[stat.field] as number || 1) - 1))}
                                                style={{ padding: '2px 8px', minWidth: '28px', backgroundColor: '#333', border: '1px solid #555', color: '#fff', borderRadius: '4px' }}
                                            >-</button>
                                            <input
                                                type="range"
                                                min="1"
                                                max="40"
                                                value={(unit[stat.field] as number) || 1}
                                                onChange={e => updateUnit(i, stat.field, +e.target.value)}
                                                style={{ flex: 1, accentColor: '#4CAF50', cursor: 'pointer', height: '4px' }}
                                            />
                                            <button
                                                onClick={() => updateUnit(i, stat.field, Math.min(40, (unit[stat.field] as number || 1) + 1))}
                                                style={{ padding: '2px 8px', minWidth: '28px', backgroundColor: '#333', border: '1px solid #555', color: '#fff', borderRadius: '4px' }}
                                            >+</button>
                                        </div>
                                    </div>
                                ))}
                            </div>

                            <div style={{
                                textAlign: 'center',
                                marginTop: '15px',
                                padding: '8px',
                                background: isUnitValid ? 'rgba(255,255,255,0.05)' : 'rgba(255,77,77,0.1)',
                                borderRadius: '8px',
                                fontWeight: 'bold',
                                color: isUnitValid ? '#fff' : '#ff4d4d',
                                border: `1px solid ${isUnitValid ? 'transparent' : 'rgba(255,77,77,0.3)'}`
                            }}>
                                {unitTotal} {t.points}
                            </div>
                            {!isUnitValid && (
                                <div style={{ fontSize: '0.75rem', color: '#ff4d4d', marginTop: '6px', textAlign: 'center', fontWeight: '500' }}>
                                    {t.mustBePoints}
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>

            <div style={{ display: 'flex', gap: '1.2rem', justifyContent: 'center' }}>
                <button
                    onClick={generateImages}
                    disabled={loading}
                    style={{
                        padding: '0.8rem 1.5rem',
                        cursor: loading ? 'not-allowed' : 'pointer',
                        background: '#333',
                        color: '#eee',
                        border: '1px solid #555',
                        borderRadius: '8px',
                        fontSize: '1rem',
                        fontWeight: '600',
                        transition: 'all 0.2s'
                    }}
                >
                    {loading ? t.generating : t.generateImages}
                </button>
                <button
                    onClick={submit}
                    style={{
                        background: (grandTotal === 100) ? 'linear-gradient(to bottom, #4CAF50, #388E3C)' : '#444',
                        color: (grandTotal === 100) ? 'white' : '#888',
                        padding: '0.8rem 2rem',
                        border: 'none',
                        borderRadius: '8px',
                        cursor: (grandTotal === 100 && !isSubmitting) ? 'pointer' : 'not-allowed',
                        fontWeight: 'bold',
                        fontSize: '1.1rem',
                        boxShadow: (grandTotal === 100 && !isSubmitting) ? '0 4px 12px rgba(76,175,80,0.3)' : 'none',
                        transition: 'all 0.2s',
                        opacity: isSubmitting ? 0.7 : 1
                    }}
                    disabled={grandTotal !== 100 || loading || isSubmitting}
                >
                    {isSubmitting ? (lang === 'ja' ? '展開中...' : 'Deploying...') : t.deploySquad}
                </button>
            </div>
        </div>
    );
}
