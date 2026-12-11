

export function keepRecent<K, V>(map: Map<K, V>, key: K, value: V, limit = 128) {
  map.delete(key);
  map.set(key, value);
  if (map.size > limit) map.delete(map.keys().next().value!);
}
