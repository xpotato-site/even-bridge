// Each consumer receives its own app's bridge and supplies final display data.
export function showSky(bridge, { label, azimuthDeg, altitudeDeg, expiresAt }) {
  if (typeof label !== "string" || !label.trim() ||
      !Number.isFinite(azimuthDeg) || azimuthDeg < 0 || azimuthDeg >= 360 ||
      !Number.isFinite(altitudeDeg) || Math.abs(altitudeDeg) > 90) return false;
  const text = `${label.trim()}  方位 ${Math.round(azimuthDeg) % 360}°  高度 ${Math.round(altitudeDeg)}°`;
  return bridge.publish({ text, expiresAt });
}

export function showRun(bridge, { distanceKm, paceSecondsPerKm, expiresAt }) {
  if (!Number.isFinite(distanceKm) || distanceKm < 0 ||
      !Number.isFinite(paceSecondsPerKm) || paceSecondsPerKm <= 0) return false;
  const seconds = Math.round(paceSecondsPerKm);
  const pace = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  return bridge.publish({ text: `${distanceKm.toFixed(2)} km  ${pace} /km`, expiresAt });
}
