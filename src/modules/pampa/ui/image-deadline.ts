// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

export const IMAGE_WAIT_MS = 15_000;

export class ImageTimeout extends Error {
  constructor() { super('PAMPA_BANNER_UNAVAILABLE'); }
}

/** One deadline for media preparation. Never wrap a message send/edit or admin action. */
export class ImageDeadline {
  private readonly expires: number;

  constructor(timeoutMs = IMAGE_WAIT_MS, private readonly now = () => performance.now()) {
    this.expires = this.now() + timeoutMs;
  }

  get remainingMs(): number {
    return Math.max(0, this.expires - this.now());
  }

  async run<T>(prepare: () => Promise<T>): Promise<T> {
    const remaining = this.remainingMs;
    if (remaining <= 0) throw new ImageTimeout();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        Promise.resolve().then(prepare),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new ImageTimeout()), Math.ceil(remaining));
        }),
      ]);
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
}
