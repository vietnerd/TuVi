/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { create } from 'zustand';
import { v4 as uuidv4 } from 'uuid';

export type Vector3 = { x: number; y: number; z: number };

export interface ForceField {
  id: string;
  position: Vector3;
  type: 'attractor' | 'repulsor';
  createdAt: number;
  color: string;
}

export interface BurstEvent {
  id: string;
  position: Vector3;
  color: string;
  count: number;
}

export type PaletteId = 'tuvi' | 'gold' | 'fire' | 'jade' | 'violet' | 'cosmos';

export interface Palette {
  id: PaletteId;
  name: string;
  primary: string;
  colors: string[];
}

export const PALETTES: Record<PaletteId, Palette> = {
  tuvi: {
    id: 'tuvi',
    name: 'Tử Vi',
    primary: '#d4af37',
    colors: ['#d4af37', '#e0c87a', '#f6e6c3', '#8b2020'],
  },
  gold: {
    id: 'gold',
    name: 'Hoàng Kim',
    primary: '#FBBF24',
    colors: ['#FBBF24', '#F59E0B', '#FDE047', '#FFFFFF'],
  },
  fire: {
    id: 'fire',
    name: 'Hỏa Tinh',
    primary: '#EF4444',
    colors: ['#EF4444', '#F97316', '#F59E0B', '#EC4899'],
  },
  jade: {
    id: 'jade',
    name: 'Ngọc Bích',
    primary: '#10B981',
    colors: ['#10B981', '#059669', '#34D399', '#FBBF24'],
  },
  violet: {
    id: 'violet',
    name: 'Tử Khí',
    primary: '#8B5CF6',
    colors: ['#8B5CF6', '#6366F1', '#a855f7', '#d4af37'],
  },
  cosmos: {
    id: 'cosmos',
    name: 'Vũ Trụ',
    primary: '#7C3AED',
    colors: ['#7C3AED', '#6D28D9', '#d4af37', '#9CA3AF'],
  },
};

export type ActiveTool = 'attractor' | 'repulsor' | 'burst';

interface GameState {
  myColor: string;
  activePalette: PaletteId;
  activeTool: ActiveTool;
  forceFields: Record<string, ForceField>;
  bursts: BurstEvent[];
  addForce: (position: Vector3, type: 'attractor' | 'repulsor', customColor?: string) => void;
  removeForce: (id: string) => void;
  clearForceFields: () => void;
  addBurst: (position: Vector3, color?: string, count?: number) => void;
  clearBursts: () => void;
  setPalette: (id: PaletteId) => void;
  setActiveTool: (tool: ActiveTool) => void;
  tickForceFields: () => void;
}

export const useGameStore = create<GameState>((set, get) => ({
  myColor: PALETTES.tuvi.primary,
  activePalette: 'tuvi',
  activeTool: 'attractor',
  forceFields: {},
  bursts: [],

  addForce: (position, type, customColor) => {
    const id = uuidv4();
    const { activePalette } = get();
    const colors = PALETTES[activePalette].colors;
    const resolvedColor = customColor || colors[Math.floor(Math.random() * colors.length)];
    set((state) => ({
      forceFields: { ...state.forceFields, [id]: { id, position, type, createdAt: Date.now(), color: resolvedColor } }
    }));
  },

  removeForce: (id) => {
    set((state) => {
      const remaining = { ...state.forceFields };
      delete remaining[id];
      return { forceFields: remaining };
    });
  },

  clearForceFields: () => set({ forceFields: {} }),

  addBurst: (position, color, count = 250) => {
    const { activePalette } = get();
    const colors = PALETTES[activePalette].colors;
    const resolvedColor = color || colors[Math.floor(Math.random() * colors.length)];
    set((state) => ({
      bursts: [...state.bursts, { id: uuidv4(), position, color: resolvedColor, count }]
    }));
  },

  clearBursts: () => set({ bursts: [] }),

  setPalette: (id) => {
    const palette = PALETTES[id];
    if (palette) set({ activePalette: id, myColor: palette.primary });
  },

  setActiveTool: (tool) => set({ activeTool: tool }),

  tickForceFields: () => {
    const now = Date.now();
    const { forceFields } = get();
    let changed = false;
    const next = { ...forceFields };
    for (const [id, f] of Object.entries(forceFields)) {
      if (now - f.createdAt > 10000) { delete next[id]; changed = true; }
    }
    if (changed) set({ forceFields: next });
  },
}));
