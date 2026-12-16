import { z } from "zod";

export const id = z.string().trim().min(1).max(96);
export const source = z.string().trim().min(1).max(192);
export const coordinate = z.number().min(-1e7).max(1e7);
export const point = z.tuple([coordinate, coordinate]);
export const segment = z.tuple([point, point]).refine(([p, q]) => distance(p, q) > 0.001, "Zero-length segment");
export const range = z.tuple([coordinate, coordinate]).refine(([a, b]) => b >= a, "Limits must be in ascending order");
export type Point = z.infer<typeof point>;
export type Interval = z.infer<typeof range>;
export const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
export const cross = (a: Point, b: Point) => a[0] * b[1] - a[1] * b[0];
export const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
export const scale = (a: Point, k: number): Point => [a[0] * k, a[1] * k];
export const add = (a: Point, b: Point): Point => [a[0] + b[0], a[1] + b[1]];
export const unique = <T>(items: T[]) => [...new Set(items)];
export const distinct = (items: string[]) => unique(items).length === items.length;
export const rounded = (n: number) => Math.round(n * 1e5) / 1e5;
