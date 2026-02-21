export const GRID_SIZE = 10;
export type RoomState = 'waiting' | 'character_creation' | 'drafting' | 'plotting' | 'showdown' | 'finished';

export interface Unit {
    id: string;
    ownerId: string;
    imageUrl: string;
    hp: number;
    maxHp: number;
    atk: number;
    mov: number;
    position?: { x: number, y: number };
    isAlive: boolean;
    usagesLeft: number;
}

export interface Player {
    id: string; // socketId
    ready: boolean;
    units: Unit[];
    draftedUnits: { unitId: string, instanceId: string }[]; // Changed to track instances for duplicate units
    score: number;
}

export interface Room {
    id: string;
    players: Player[];
    state: RoomState;
    turn: number;
    battleCount: number;
    obstacles: { x: number, y: number }[];
}
