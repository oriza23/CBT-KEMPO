/** Jalankan tugas setelah effect selesai agar setState tidak sinkron di dalam effect. */
export function scheduleEffectTask(task: () => void): () => void {
  let cancelled = false;
  const timer = window.setTimeout(() => {
    if (!cancelled) {
      task();
    }
  }, 0);

  return () => {
    cancelled = true;
    window.clearTimeout(timer);
  };
}
