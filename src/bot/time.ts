/** Bound waiting without reissuing an ambiguous side effect. */
export async function bounded<T>(request: Promise<T>, ms: number, label = 'Operation timed out.'): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([request, new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(label)), ms);
    })]);
  } finally { clearTimeout(timer); }
}
