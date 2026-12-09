// SPDX-FileCopyrightText: 2026 Ayush Kumar (venombolteop)
// SPDX-License-Identifier: MIT

export function commandArgument(text: string): string {
  return text.replace(/^\/[a-z]+(?:@[\w]+)?(?:\s+|$)/i, '').trim();
}
