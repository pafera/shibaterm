// `@tauri-apps/api/dpi`: the front end imports `PhysicalPosition` as a
// type only (`lib/terminalDrop.ts` reads `.x`/`.y` off the `position` in
// drag-drop payloads). Runtime classes are provided to match the real
// package's shape, with the scale-factor conversions.

type DpiPoint = { x: number; y: number };
type DpiSize = { width: number; height: number };

function pointOf(value: DpiPoint | number, y?: number): DpiPoint {
  return typeof value === 'number' ? { x: value, y: y ?? 0 } : value;
}

function sizeOf(value: DpiSize | number, height?: number): DpiSize {
  return typeof value === 'number' ? { width: value, height: height ?? 0 } : value;
}

export class PhysicalPosition implements DpiPoint {
  x: number;
  y: number;
  constructor(position: DpiPoint | number, y?: number) {
    const p = pointOf(position, y);
    this.x = p.x;
    this.y = p.y;
  }
  toLogical(scaleFactor: number): LogicalPosition {
    return new LogicalPosition(this.x / scaleFactor, this.y / scaleFactor);
  }
  toPhysical(scaleFactor: number): PhysicalPosition {
    return new PhysicalPosition(this.x * scaleFactor, this.y * scaleFactor);
  }
}

export class LogicalPosition implements DpiPoint {
  x: number;
  y: number;
  constructor(position: DpiPoint | number, y?: number) {
    const p = pointOf(position, y);
    this.x = p.x;
    this.y = p.y;
  }
  toPhysical(scaleFactor: number): PhysicalPosition {
    return new PhysicalPosition(this.x * scaleFactor, this.y * scaleFactor);
  }
  toLogical(scaleFactor: number): LogicalPosition {
    return new LogicalPosition(this.x / scaleFactor, this.y / scaleFactor);
  }
}

export class PhysicalSize implements DpiSize {
  width: number;
  height: number;
  constructor(size: DpiSize | number, height?: number) {
    const s = sizeOf(size, height);
    this.width = s.width;
    this.height = s.height;
  }
  toLogical(scaleFactor: number): LogicalSize {
    return new LogicalSize(this.width / scaleFactor, this.height / scaleFactor);
  }
  toPhysical(scaleFactor: number): PhysicalSize {
    return new PhysicalSize(this.width * scaleFactor, this.height * scaleFactor);
  }
}

export class LogicalSize implements DpiSize {
  width: number;
  height: number;
  constructor(size: DpiSize | number, height?: number) {
    const s = sizeOf(size, height);
    this.width = s.width;
    this.height = s.height;
  }
  toPhysical(scaleFactor: number): PhysicalSize {
    return new PhysicalSize(this.width * scaleFactor, this.height * scaleFactor);
  }
  toLogical(scaleFactor: number): LogicalSize {
    return new LogicalSize(this.width / scaleFactor, this.height / scaleFactor);
  }
}

export type Position = PhysicalPosition | LogicalPosition;
export type Size = PhysicalSize | LogicalSize;
