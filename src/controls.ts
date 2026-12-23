// Input: WASD (+ arrows) and mouse-look / pointer lock on desktop;
// bottom-right joystick + drag-to-look on touch. Nothing else — no jump,
// no crouch, no interact, no menu keys.
export class Controls {
  yaw = 0;
  pitch = 0;
  joyX = 0; // -1..1, +x = strafe right
  joyY = 0; // -1..1, +y = forward
  onLockChange: ((locked: boolean) => void) | null = null;

  private keys = new Set<string>();
  private joyId: number | null = null;
  private joyCX = 0;
  private joyCY = 0;
  private joyR = 44;
  private lookId: number | null = null;
  private lastX = 0;
  private lastY = 0;
  private locked = false;

  readonly joyEl: HTMLDivElement;
  private knobEl: HTMLDivElement;

  constructor(private canvas: HTMLCanvasElement, host: HTMLElement) {
    // Joystick DOM.
    const joy = document.createElement('div');
    joy.id = 'joy';
    const knob = document.createElement('div');
    knob.id = 'joy-knob';
    joy.appendChild(knob);
    host.appendChild(joy);
    this.joyEl = joy;
    this.knobEl = knob;
    this.setJoyVisible(false);

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    document.addEventListener('pointerlockchange', this.onLockChanged);

    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerUp);

    joy.addEventListener('pointerdown', this.onJoyDown);
    joy.addEventListener('pointermove', this.onJoyMove);
    joy.addEventListener('pointerup', this.onJoyUp);
    joy.addEventListener('pointercancel', this.onJoyUp);
  }

  private setJoyVisible(v: boolean): void {
    this.joyEl.style.display = v ? 'block' : 'none';
  }

  private onKeyDown = (e: KeyboardEvent): void => {
    const c = e.code;
    if (c === 'ArrowUp' || c === 'ArrowDown' || c === 'ArrowLeft' || c === 'ArrowRight' || c === 'Space') {
      e.preventDefault();
    }
    this.keys.add(c);
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    this.keys.delete(e.code);
  };

  private onBlur = (): void => {
    this.keys.clear();
  };

  private onLockChanged = (): void => {
    this.locked = document.pointerLockElement === this.canvas;
    this.onLockChange?.(this.locked);
  };

  requestLock(): void {
    try {
      void this.canvas.requestPointerLock();
    } catch {
      // Inactive pointer or unsupported: drag-look still works.
    }
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === 'mouse' && this.locked) return; // handled by movementX
    if (this.lookId !== null) return;
    this.lookId = e.pointerId;
    this.lastX = e.clientX;
    this.lastY = e.clientY;
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Inactive pointer: capture is optional.
    }
    if (e.pointerType !== 'mouse') this.setJoyVisible(true); // hybrid devices reveal the stick
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.locked) {
      this.yaw -= e.movementX * 0.0022;
      this.pitch -= e.movementY * 0.0022;
    } else if (e.pointerId === this.lookId) {
      this.yaw -= (e.clientX - this.lastX) * 0.0045;
      this.pitch -= (e.clientY - this.lastY) * 0.0045;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    } else {
      return;
    }
    this.pitch = Math.max(-1.35, Math.min(1.35, this.pitch));
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (e.pointerId === this.lookId) this.lookId = null;
  };

  private onJoyDown = (e: PointerEvent): void => {
    if (this.joyId !== null) return;
    this.joyId = e.pointerId;
    const r = this.joyEl.getBoundingClientRect();
    this.joyCX = r.left + r.width / 2;
    this.joyCY = r.top + r.height / 2;
    this.joyR = r.width * 0.36;
    try {
      this.joyEl.setPointerCapture(e.pointerId);
    } catch {
      // optional
    }
    e.preventDefault();
    this.onJoyMove(e);
  };

  private onJoyMove = (e: PointerEvent): void => {
    if (e.pointerId !== this.joyId) return;
    let dx = e.clientX - this.joyCX;
    let dy = e.clientY - this.joyCY;
    const len = Math.hypot(dx, dy);
    if (len > this.joyR) {
      dx = (dx / len) * this.joyR;
      dy = (dy / len) * this.joyR;
    }
    this.joyX = dx / this.joyR;
    this.joyY = -dy / this.joyR;
    this.knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
    e.preventDefault();
  };

  private onJoyUp = (e: PointerEvent): void => {
    if (e.pointerId !== this.joyId) return;
    this.joyId = null;
    this.joyX = 0;
    this.joyY = 0;
    this.knobEl.style.transform = 'translate(0px, 0px)';
  };

  /** Combined movement axis, clamped to unit length. x = strafe, y = forward. */
  moveAxis(): { x: number; y: number } {
    let x = this.joyX;
    let y = this.joyY;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) y += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) y -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) x += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) x -= 1;
    const len = Math.hypot(x, y);
    if (len > 1) {
      x /= len;
      y /= len;
    }
    return { x, y };
  }

  /** Hold Shift to sprint (desktop only; the joystick has no sprint). */
  get sprint(): boolean {
    return this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
  }

  /** Show the joystick on coarse pointers at boot. */
  initTouch(): void {
    if (window.matchMedia('(pointer: coarse)').matches) this.setJoyVisible(true);
  }
}