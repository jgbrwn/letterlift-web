// Types for engine.js (the Worker's TypeScript imports it)
export const DIFFICULTIES: string[];
export const STATUS: string[];
export const DAILY: { length: number; difficulty: number };
export interface State { length: number; start: string; goal: string; par: number; steps: string[]; status: string; hints: number; movesLeft: number | null; route: string[] | null }
export type StepResult = { ok: true; status: string } | { ok: false; error: string };
export class Game {
  step(word: string): StepResult;
  undo(): boolean;
  hint(): string | null;
  reveal(): void;
  state(): State;
  free(): void;
}
export class Engine {
  generate(length: number, difficulty: number, seed: number): Game;
  custom(from: string, to: string): Game;
  isWord(word: string): boolean;
}
export function loadEngine(source: WebAssembly.Module | ArrayBuffer | ArrayBufferView | Response | string | URL): Promise<Engine>;
export function encodeNumber(n: { seed: number; length: number; difficulty: number }): number;
export function decodeNumber(n: number | string): { seed: number; length: number; difficulty: number } | null;
export function freshSeed(): number;
export function localDate(d?: Date): string;
export function dailyNumber(date?: string): number;
export function dailyDate(n: number): string;
export function previousDate(date: string): string;
export function dailySeed(n: number): number;
export function stepErrorText(error: string, word: string, current: string): string;
export function difficultyName(d: number): string;
