import express from 'express';
import http from 'http';
import { Server, Socket } from 'socket.io';
import cors from 'cors';
import type { Room, Player, Unit } from 'shared';
import { GRID_SIZE } from 'shared';

const app = express();
app.use(cors());
app.use(express.json());

// キャラ生成モックAPI
app.post('/api/generate', (req, res) => {
    const { prompt } = req.body;
    const randomId = Math.random().toString(36).substring(7);
    res.json({
        id: randomId,
        imageUrl: `https://picsum.photos/seed/${randomId}/200`,
        prompt
    });
});

const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: '*',
        methods: ['GET', 'POST']
    }
});

const PORT = process.env.PORT || 3001;

// インメモリ状態管理
const rooms: Record<string, Room> = {};

// 状態のサニタイズ（通信相手に応じて情報を隠す）
function sanitizeRoomForPlayer(room: Room, socketId: string): Room {
    const sanitized = JSON.parse(JSON.stringify(room));
    sanitized.players.forEach((p: any) => {
        if (p.id !== socketId) {
            // 相手プレイヤーのユニットの詳細ステータスを隠す。ただし、死亡済みなら公開する。
            p.units.forEach((u: any) => {
                if (u.isAlive !== false) {
                    u.hp = undefined;
                    u.maxHp = undefined;
                    u.atk = undefined;
                    u.mov = undefined;
                }
            });
            if (p.boardInstances) {
                p.boardInstances.forEach((inst: any) => {
                    // inst.isAlive is explicitly checked here
                    if (inst.isAlive !== false) {
                        inst.hp = undefined;
                        inst.maxHp = undefined;
                        inst.atk = undefined;
                        inst.mov = undefined;
                    }
                });
            }
        }
    });
    return sanitized;
}

function generateObstacles(): { x: number, y: number }[] {
    const obstacles: { x: number, y: number }[] = [];
    const count = 5 + Math.floor(Math.random() * 6); // 5 to 10 obstacles
    for (let i = 0; i < count; i++) {
        let x: number, y: number;
        do {
            x = Math.floor(Math.random() * GRID_SIZE);
            y = Math.floor(Math.random() * (GRID_SIZE - 4)) + 2; // Keep spawn zones (y=0,1 and y=8,9) clear
        } while (obstacles.some((o: { x: number, y: number }) => o.x === x && o.y === y));
        obstacles.push({ x, y });
    }
    return obstacles;
}

function broadcastSync(roomId: string, room: Room) {
    room.players.forEach(p => {
        io.to(p.id).emit('room_sync', sanitizeRoomForPlayer(room, p.id));
    });
}

io.on('connection', (socket: Socket) => {
    console.log('User connected:', socket.id);

    // Auto-Matching Logic
    socket.on('find_match', () => {
        // Find an open room
        let targetRoomId = null;
        for (const [id, room] of Object.entries(rooms)) {
            if (room.state === 'waiting' && room.players.length === 1 && room.players[0].id !== socket.id) {
                targetRoomId = id;
                break;
            }
        }

        // If no room found, create a new one
        if (!targetRoomId) {
            targetRoomId = Math.random().toString(36).substring(7);
            rooms[targetRoomId] = { id: targetRoomId, players: [], state: 'waiting', turn: 1, battleCount: 1, obstacles: generateObstacles() };
            console.log(`Created new room ${targetRoomId} for ${socket.id}`);
        } else {
            console.log(`Found match! User ${socket.id} joining room ${targetRoomId}`);
        }

        const room = rooms[targetRoomId];

        if (!room.players.find(p => p.id === socket.id)) {
            room.players.push({ id: socket.id, ready: false, units: [], draftedUnits: [], score: 0 });
            socket.join(targetRoomId);
        }

        if (room.players.length === 2 && room.state === 'waiting') {
            room.state = 'character_creation';
        }

        socket.emit('match_found', targetRoomId);
        broadcastSync(targetRoomId, room);
    });

    // Join Specific Room Logic
    socket.on('join_room', (roomId: string) => {
        if (!roomId) return;
        if (!rooms[roomId]) {
            rooms[roomId] = { id: roomId, players: [], state: 'waiting', turn: 1, battleCount: 1, obstacles: generateObstacles() };
            console.log(`Created new room ${roomId} for ${socket.id}`);
        } else {
            console.log(`Found room! User ${socket.id} joining room ${roomId}`);
        }

        const room = rooms[roomId];

        if (room.players.length >= 2 && !room.players.find(p => p.id === socket.id)) {
            socket.emit('error', 'Room is full');
            return;
        }

        if (!room.players.find(p => p.id === socket.id)) {
            room.players.push({ id: socket.id, ready: false, units: [], draftedUnits: [], score: 0 });
            socket.join(roomId);
        }

        if (room.players.length === 2 && room.state === 'waiting') {
            room.state = 'character_creation';
        }

        socket.emit('match_found', roomId);
        broadcastSync(roomId, room);
    });

    socket.on('submit_characters', (roomId: string, units: Unit[]) => {
        const room = rooms[roomId];
        if (!room) return;

        const player = room.players.find(p => p.id === socket.id);
        if (!player) return;

        // バリデーション
        if (units.length !== 5) {
            socket.emit('error', 'Exactly 5 units required');
            return;
        }

        let totalPts = 0;
        for (const u of units) {
            const pts = u.maxHp + u.atk + u.mov;
            if (pts < 3 || pts > 40 || u.maxHp < 1 || u.atk < 1 || u.mov < 1) {
                socket.emit('error', 'Each unit must be 3-40 pts. Stats must be >= 1.');
                return;
            }
            totalPts += pts;
        }

        if (totalPts !== 100) {
            socket.emit('error', 'Total points must be exactly 100');
            return;
        }

        // 更新と待機. ここでusagesLeft=3を初期化
        player.units = units.map(u => ({ ...u, ownerId: player.id, isAlive: true, hp: u.maxHp, usagesLeft: 3 }));
        player.ready = true;

        // 全員完了したら次のドラフトフェーズへ
        if (room.players.length === 2 && room.players.every(p => p.ready)) {
            room.state = 'drafting';
            room.players.forEach(p => p.ready = false);
            io.to(roomId).emit('draft_start');
        }

        broadcastSync(roomId, room);
    });

    socket.on('submit_draft', (roomId: string, placements: Record<string, { unitId: string, x: number, y: number }>) => {
        console.log(`[submit_draft] received from ${socket.id} for room ${roomId}`);
        const room = rooms[roomId];
        if (!room) {
            console.log(`[submit_draft] room not found`);
            return;
        }
        const playerIndex = room.players.findIndex(p => p.id === socket.id);
        const player = room.players[playerIndex];
        if (!player) {
            console.log(`[submit_draft] player not found`);
            return;
        }

        // validation
        const validYRanges = playerIndex === 0 ? [GRID_SIZE - 2, GRID_SIZE - 1] : [0, 1];
        const instanceIds = Object.keys(placements);

        console.log(`[submit_draft] instanceIds:`, instanceIds);

        if (instanceIds.length !== 3) {
            console.log(`[submit_draft] error: wrong number of units`);
            socket.emit('error', 'Must assign exactly 3 units');
            return;
        }

        // Check for obstacles and bounds
        for (const iid of instanceIds) {
            const pos = placements[iid];
            if (pos.x < 0 || pos.x >= GRID_SIZE || pos.y < 0 || pos.y >= GRID_SIZE) {
                socket.emit('error', 'Out of bounds');
                return;
            }
            if (room.obstacles.some((o: { x: number, y: number }) => o.x === pos.x && o.y === pos.y)) {
                socket.emit('error', 'Cannot place on obstacle');
                return;
            }
        }

        // Check if we have enough usages for the requested units
        const usageCountReq: Record<string, number> = {};
        for (const iid of instanceIds) {
            const uid = placements[iid].unitId;
            usageCountReq[uid] = (usageCountReq[uid] || 0) + 1;
        }

        console.log(`[submit_draft] usageCountReq:`, usageCountReq);

        for (const [uid, count] of Object.entries(usageCountReq)) {
            const u = player.units.find(u => u.id === uid);
            if (!u) {
                console.log(`[submit_draft] error: unit ${uid} not found`);
                socket.emit('error', 'Unit not found: ' + uid);
                return;
            }
            if (u.usagesLeft < count) {
                console.log(`[submit_draft] error: not enough usages left for unit ${uid}. Need ${count}, have ${u.usagesLeft}`);
                socket.emit('error', 'Not enough usages left for unit: ' + uid);
                return;
            }
        }

        const newDraftedUnits: { unitId: string, instanceId: string }[] = [];

        // Decrement usages and prepare final board positions
        for (const iid of instanceIds) {
            const posData = placements[iid];
            if (!validYRanges.includes(posData.y) || posData.x < 0 || posData.x >= GRID_SIZE) {
                console.log(`[submit_draft] error: invalid placement at ${posData.x}, ${posData.y}. validYRanges: ${validYRanges}`);
                socket.emit('error', 'Invalid placement');
                return;
            }

            const u = player.units.find(u => u.id === posData.unitId);
            if (u) {
                u.usagesLeft--;
            }
            newDraftedUnits.push({ unitId: posData.unitId, instanceId: iid });
        }

        (player.draftedUnits as any) = newDraftedUnits;
        // In the new model, we will send these positions with the room sync directly
        // Instead of keeping position on the base `u` object, we keep the starting positions in the player state,
        // or we clone the units for the board.
        // For backwards compatibility with the simpler model, let's keep track of instances on the player
        (player as any).boardInstances = instanceIds.map(iid => {
            const baseUnit = player.units.find(u => u.id === placements[iid].unitId);
            // Create a deep clone for the board
            return { ...baseUnit, instanceId: iid, position: { x: placements[iid].x, y: placements[iid].y }, isAlive: true, hp: baseUnit?.maxHp };
        });

        player.ready = true;

        if (room.players.length === 2 && room.players.every(p => p.ready)) {
            room.state = 'plotting';
            room.turn = 1; // reset turn here just in case
            room.players.forEach(p => p.ready = false);
            io.to(roomId).emit('plot_start');
        }
        broadcastSync(roomId, room);
    });

    socket.on('submit_plot', (roomId: string, paths: Record<string, { x: number, y: number }[]>) => {
        const room = rooms[roomId];
        if (!room) return;
        const player = room.players.find(p => p.id === socket.id);
        if (!player) return;

        // Attach submitted paths temporarily
        (player as any).submittedPaths = paths;
        player.ready = true;

        if (room.players.length === 2 && room.players.every(p => p.ready)) {
            room.state = 'showdown';
            room.players.forEach(p => p.ready = false);

            // Snapshot the state of the room before combat alters hp and positions
            // This ensures the frontend correctly enters 'showdown' state and triggers UI animations
            // Sanitization is applied here too
            room.players.forEach(p => {
                io.to(p.id).emit('room_sync', sanitizeRoomForPlayer(room, p.id));
            });

            const allPaths: Record<string, { x: number, y: number }[]> = {};
            const logs: string[] = []; // Full logs for the modal if still used, but we'll focus on step-by-step
            const stepLogs: Record<number, string[]> = {};
            const deaths: Record<string, number> = {}; // unitInstanceId -> step died

            // 1. Gather all living instances and their paths
            const instances: { inst: any, playerIndex: number, path: { x: number, y: number }[] }[] = [];
            let maxSteps = 0;

            room.players.forEach((p, pIndex) => {
                const pPaths = (p as any).submittedPaths || {};
                const boardInsts = (p as any).boardInstances || [];
                boardInsts.forEach((inst: any) => {
                    if (inst.isAlive) {
                        const path = pPaths[inst.instanceId] || [];
                        instances.push({ inst, playerIndex: pIndex, path });
                        if (path.length > maxSteps) maxSteps = path.length;

                        // Initialize allPaths with empty array for frontend
                        allPaths[inst.instanceId] = [];
                    }
                });
            });

            maxSteps = Math.max(1, maxSteps);

            // 2. Step-by-step resolution
            for (let step = 0; step < maxSteps; step++) {
                const boardState: Record<string, any[]> = {};
                stepLogs[step] = [];

                // Move units
                instances.forEach(item => {
                    if (!item.inst.isAlive) return; // skip dead units

                    const p = item.path;
                    let pos = item.inst.position;
                    // If moving this step
                    if (step < p.length) {
                        pos = p[step];
                        item.inst.position = pos;
                        const moveMsg = `Player ${item.playerIndex + 1}'s unit moved to (${pos.x}, ${pos.y})`;
                        logs.push(moveMsg);
                        stepLogs[step].push(moveMsg);
                    }

                    // Add to allPaths so frontend animates it up to this point
                    if (step < p.length) {
                        allPaths[item.inst.instanceId].push(pos);
                    }

                    if (item.inst.position) {
                        const posKey = `${item.inst.position.x},${item.inst.position.y}`;
                        if (!boardState[posKey]) boardState[posKey] = [];
                        boardState[posKey].push(item);
                    }
                });

                // Resolve collisions at this step
                for (const posKey in boardState) {
                    const unitsHere = boardState[posKey];
                    if (unitsHere.length > 1) {
                        // Calculate damage for EACH unit based on OPPONENTS in the same cell
                        const damageToTally: { item: any, damage: number }[] = [];

                        unitsHere.forEach(targetItem => {
                            let totalDamage = 0;
                            unitsHere.forEach(attackerItem => {
                                if (attackerItem.playerIndex !== targetItem.playerIndex) {
                                    totalDamage += attackerItem.inst.atk;
                                }
                            });
                            if (totalDamage > 0) {
                                damageToTally.push({ item: targetItem, damage: totalDamage });
                            }
                        });

                        // Apply damage
                        damageToTally.forEach(({ item, damage }) => {
                            if (!item.inst.isAlive) return;

                            item.inst.hp -= damage;
                            const dmgMsg = `Player ${item.playerIndex + 1}'s unit at ${posKey} took ${damage} damage! (Current HP: ${Math.max(0, item.inst.hp)})`;
                            logs.push(dmgMsg);
                            stepLogs[step].push(dmgMsg);

                            if (item.inst.hp <= 0) {
                                item.inst.isAlive = false;
                                deaths[item.inst.instanceId] = step;
                                const destroyMsg = `Player ${item.playerIndex + 1}'s unit at ${posKey} was destroyed!`;
                                logs.push(destroyMsg);
                                stepLogs[step].push(destroyMsg);
                            }
                        });
                    }
                }
            }

            // Send to frontend to start animation FIRST
            io.to(roomId).emit('showdown_start', { paths: allPaths, stepLogs, deaths });

            const p1Alive = (room.players[0].draftedUnits as any[]).some((du: any) => {
                const insts = (room.players[0] as any).boardInstances || [];
                return insts.some((inst: any) => inst.instanceId === du.instanceId && inst.isAlive);
            });
            const p2Alive = (room.players[1].draftedUnits as any[]).some((du: any) => {
                const insts = (room.players[1] as any).boardInstances || [];
                return insts.some((inst: any) => inst.instanceId === du.instanceId && inst.isAlive);
            });

            io.to(roomId).emit('battle_resolved', { logs });

            if (!p1Alive || !p2Alive || room.turn >= GRID_SIZE) {
                let winnerIndex = -1;
                if (p1Alive && !p2Alive) winnerIndex = 0;
                else if (!p1Alive && p2Alive) winnerIndex = 1;
                else {
                    const p1Living = ((room.players[0] as any).boardInstances || []).filter((inst: any) => inst.isAlive);
                    const p2Living = ((room.players[1] as any).boardInstances || []).filter((inst: any) => inst.isAlive);
                    if (p1Living.length > p2Living.length) winnerIndex = 0;
                    else if (p2Living.length > p1Living.length) winnerIndex = 1;
                    else {
                        const p1Hp = p1Living.reduce((sum: number, u: any) => sum + u.hp, 0);
                        const p2Hp = p2Living.reduce((sum: number, u: any) => sum + u.hp, 0);
                        if (p1Hp > p2Hp) winnerIndex = 0;
                        else if (p2Hp > p1Hp) winnerIndex = 1;
                    }
                }

                if (winnerIndex !== -1) {
                    room.players[winnerIndex].score++;
                    logs.push(`* BATTLE END! Player ${winnerIndex + 1} wins this battle! *`);
                } else {
                    logs.push(`* BATTLE END! It's a draw! *`);
                }

                if (room.battleCount < 5) {
                    room.battleCount++;
                    room.state = 'drafting';
                    room.turn = 1;
                    room.obstacles = generateObstacles(); // Regenerate obstacles for each battle
                    room.players.forEach(p => {
                        p.draftedUnits = [];
                        (p as any).boardInstances = [];
                        (p as any).submittedPaths = {};
                    });
                    logs.push(`--- Preparing for Battle ${room.battleCount} of 5 ---`);
                } else {
                    room.state = 'finished';
                    const p1Score = room.players[0].score;
                    const p2Score = room.players[1].score;
                    if (p1Score > p2Score) logs.push(`*** MATCH OVER: Player 1 wins the match with ${p1Score} to ${p2Score}! ***`);
                    else if (p2Score > p1Score) logs.push(`*** MATCH OVER: Player 2 wins the match with ${p2Score} to ${p1Score}! ***`);
                    else logs.push(`*** MATCH OVER: It's an overall tie! ***`);
                }
            } else {
                room.turn++;
                room.state = 'plotting';
            }
            // Emit sync with updated state, sanitizing for each player
            room.players.forEach(p => {
                io.to(p.id).emit('room_sync_after_showdown', sanitizeRoomForPlayer(room, p.id));
                io.to(p.id).emit('room_sync', sanitizeRoomForPlayer(room, p.id));
            });
        } else {
            broadcastSync(roomId, room);
        }
    });

    socket.on('disconnect', () => {
        console.log('User disconnected:', socket.id);
        for (const roomId in rooms) {
            const room = rooms[roomId];
            room.players = room.players.filter(p => p.id !== socket.id);
            if (room.players.length === 0) {
                delete rooms[roomId];
            } else {
                broadcastSync(roomId, room);
            }
        }
    });
});


server.listen(PORT, () => {
    console.log(`Server is running on port ${PORT}`);
});
