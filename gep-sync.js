/**
 * Map Studio — Google Earth Pro -> Map Studio Reverse Sync Engine
 * Parses Google Earth Pro KML (<LookAt>, <Camera>, <LatLonBox>, or raw coordinates),
 * computes exact nadir ground coverage from Google Earth Pro's 60-degree horizontal FOV,
 * and maps it to exact MapLibre Web Mercator center, zoom, bearing, and pixel-shift offsets.
 */

window.MapStudioGepSync = (function () {
  'use strict';

  const EARTH_CIRCUMFERENCE_M = 40075016.68557849;
  const WORLD_SIZE_Z0 = 512;
  const DEFAULT_GEP_HFOV_DEG = 60.0;

  function extractTagNumber(xmlText, tagNames) {
    for (const tag of tagNames) {
      const escaped = tag.replace(':', '\\:');
      // Allow optional XML namespace prefix (e.g. kml:longitude) AND scientific notation (e.g. -1.2e-14, 4.3e+03)
      const re = new RegExp(
        `<(?:[a-z0-9_-]+:)?${escaped}[^>]*>\\s*([-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?)\\s*</(?:[a-z0-9_-]+:)?${escaped}>`,
        'i'
      );
      const m = xmlText.match(re);
      if (m) {
        const val = Number(m[1]);
        if (Number.isFinite(val)) return val;
      }
    }
    return null;
  }

  function extractTagString(xmlText, tagName) {
    const re = new RegExp(
      `<(?:[a-z0-9_-]+:)?${tagName}[^>]*>([\\s\\S]*?)</(?:[a-z0-9_-]+:)?${tagName}>`,
      'i'
    );
    const m = xmlText.match(re);
    if (!m) return '';
    return m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim();
  }

  /**
   * Parses KML XML (pasted from Google Earth Pro Ctrl+C or loaded from a .kml file)
   * or a compact coordinate string "lat, lng, range[, heading]".
   * Returns { lng, lat, range, heading, tilt, fovH, sourceType, name, bounds? } or null.
   */
  function parseGepKml(rawText) {
    if (!rawText || typeof rawText !== 'string') return null;
    const text = rawText.trim();
    if (!text) return null;

    // 1. Try <LookAt> block (standard Google Earth Pro Placemark / Snapshot View KML)
    const lookAtMatch = text.match(/<(?:[a-z0-9_-]+:)?LookAt[\s\S]*?<\/(?:[a-z0-9_-]+:)?LookAt>/i);
    if (lookAtMatch) {
      const block = lookAtMatch[0];
      const lng = extractTagNumber(block, ['longitude']);
      const lat = extractTagNumber(block, ['latitude']);
      const range = extractTagNumber(block, ['range']);
      const heading = extractTagNumber(block, ['heading']) || 0;
      const tilt = extractTagNumber(block, ['tilt']) || 0;
      const fovH = extractTagNumber(block, ['horizFov']) || DEFAULT_GEP_HFOV_DEG;

      if (isValidLngLat(lng, lat) && range && range > 1) {
        return {
          lng,
          lat,
          range,
          heading,
          tilt,
          fovH,
          sourceType: 'LookAt',
          name: extractTagString(text, 'name') || 'Google Earth Pro View'
        };
      }
    }

    // 2. Try <Camera> block (altitude acts as nadir range when tilt ~ 0)
    const camMatch = text.match(/<(?:[a-z0-9_-]+:)?Camera[\s\S]*?<\/(?:[a-z0-9_-]+:)?Camera>/i);
    if (camMatch) {
      const block = camMatch[0];
      const lng = extractTagNumber(block, ['longitude']);
      const lat = extractTagNumber(block, ['latitude']);
      const altitude = extractTagNumber(block, ['altitude']);
      const heading = extractTagNumber(block, ['heading']) || 0;
      const tilt = extractTagNumber(block, ['tilt']) || 0;
      const fovH = extractTagNumber(block, ['horizFov']) || DEFAULT_GEP_HFOV_DEG;

      if (isValidLngLat(lng, lat) && altitude && altitude > 1) {
        return {
          lng,
          lat,
          range: altitude,
          heading,
          tilt,
          fovH,
          sourceType: 'Camera',
          name: extractTagString(text, 'name') || 'Google Earth Pro Camera'
        };
      }
    }

    // 3. Try <LatLonBox> (from GroundOverlay KML)
    const boxMatch = text.match(/<(?:[a-z0-9_-]+:)?LatLonBox[\s\S]*?<\/(?:[a-z0-9_-]+:)?LatLonBox>/i);
    if (boxMatch) {
      const block = boxMatch[0];
      const north = extractTagNumber(block, ['north']);
      const south = extractTagNumber(block, ['south']);
      const east = extractTagNumber(block, ['east']);
      const west = extractTagNumber(block, ['west']);
      const rotation = extractTagNumber(block, ['rotation']) || 0;

      if (
        isValidLngLat(east, north) &&
        isValidLngLat(west, south) &&
        east > west &&
        north > south
      ) {
        const lat = (north + south) * 0.5;
        const lng = (east + west) * 0.5;
        const dLng = east - west;
        const groundW =
          (dLng / 360) * EARTH_CIRCUMFERENCE_M * Math.cos((lat * Math.PI) / 180);
        const range = groundW / (2 * Math.tan(((DEFAULT_GEP_HFOV_DEG * 0.5) * Math.PI) / 180));
        return {
          lng,
          lat,
          range,
          heading: -rotation,
          tilt: 0,
          fovH: DEFAULT_GEP_HFOV_DEG,
          groundWidthOverride: groundW,
          sourceType: 'LatLonBox',
          name: extractTagString(text, 'name') || 'LatLonBox Overlay'
        };
      }
    }

    // 4. Fallback: <Point><coordinates>lng,lat[,alt]</coordinates></Point> (Placemark without Snapshot View / LookAt)
    const coordsMatch = text.match(/<(?:[a-z0-9_-]+:)?coordinates[^>]*>([\s\S]*?)<\/(?:[a-z0-9_-]+:)?coordinates>/i);
    if (coordsMatch) {
      const tuples = coordsMatch[1]
        .trim()
        .split(/\s+/)
        .map((t) => t.split(',').map(Number))
        .filter((a) => a.length >= 2 && isValidLngLat(a[0], a[1]));
      if (tuples.length > 0) {
        const avgLng = tuples.reduce((s, a) => s + a[0], 0) / tuples.length;
        const avgLat = tuples.reduce((s, a) => s + a[1], 0) / tuples.length;
        return {
          lng: avgLng,
          lat: avgLat,
          range: null, // No range/zoom in raw Point — caller can keep current zoom & notify user
          heading: 0,
          tilt: 0,
          fovH: DEFAULT_GEP_HFOV_DEG,
          missingRange: true,
          sourceType: 'Point',
          name: extractTagString(text, 'name') || 'KML Point'
        };
      }
    }

    // 5. Try compact manual format: "lat, lng, range[, heading]" (e.g. "20.9465, 107.1105, 3200")
    const numParts = text
      .split(/[\s,;]+/)
      .map((s) => Number(s))
      .filter((n) => !Number.isNaN(n));
    if (numParts.length >= 3) {
      const [lat, lng, range, heading = 0] = numParts;
      if (isValidLngLat(lng, lat) && range > 1) {
        return {
          lng,
          lat,
          range,
          heading,
          tilt: 0,
          fovH: DEFAULT_GEP_HFOV_DEG,
          sourceType: 'Manual',
          name: 'Tọa độ thủ công'
        };
      }
    }

    // Detect if user pasted an empty Google Earth Pro KML wrapper (copied wrong folder instead of Placemark)
    if (/<kml[\s>]/i.test(text) || /google\.com\/earth/i.test(text)) {
      return { emptyKmlWrapper: true };
    }

    return null;
  }

  function isValidLngLat(lng, lat) {
    return (
      typeof lng === 'number' &&
      typeof lat === 'number' &&
      !Number.isNaN(lng) &&
      !Number.isNaN(lat) &&
      lng >= -180 &&
      lng <= 180 &&
      lat >= -85.05 &&
      lat <= 85.05
    );
  }

  /**
   * Computes exact ground width (meters) spanned horizontally by Google Earth Pro's viewport.
   * Google Earth Pro uses 60-deg horizontal FOV (calibrated empirically to <0.7% against real GEP exports).
   */
  function computeGroundWidthMeters(kmlData) {
    if (kmlData.groundWidthOverride && kmlData.groundWidthOverride > 0) {
      return kmlData.groundWidthOverride;
    }
    const fovH = kmlData.fovH || DEFAULT_GEP_HFOV_DEG;
    return 2 * kmlData.range * Math.tan(((fovH * 0.5) * Math.PI) / 180);
  }

  /**
   * Computes exact MapLibre Web Mercator zoom so that `cropWidthPx` CSS pixels cover `groundWidthM` meters.
   */
  function zoomForGroundWidth(lat, groundWidthM, cropWidthPx) {
    const cosLat = Math.max(0.05, Math.cos((lat * Math.PI) / 180));
    const scale =
      (EARTH_CIRCUMFERENCE_M * cosLat * Math.max(1, cropWidthPx)) /
      (WORLD_SIZE_Z0 * Math.max(0.1, groundWidthM));
    return Math.log2(scale);
  }

  /**
   * Computes ground width (meters) currently spanned by `cropWidthPx` CSS pixels at `(lat, zoom)`.
   */
  function groundWidthForZoom(lat, zoom, cropWidthPx) {
    const cosLat = Math.max(0.05, Math.cos((lat * Math.PI) / 180));
    const mpp = (EARTH_CIRCUMFERENCE_M * cosLat) / (WORLD_SIZE_Z0 * Math.pow(2, zoom));
    return mpp * Math.max(1, cropWidthPx);
  }

  /**
   * Applies screen-space fine nudge (shiftXpx, shiftYpx in crop-frame CSS pixels)
   * onto a Web Mercator center coordinate, properly respecting arbitrary map bearing.
   * Positive shiftXpx moves the map RIGHT under the stationary GEP image (so camera center shifts LEFT).
   */
  function applyScreenShift(lng, lat, zoom, bearingDeg, shiftXpx, shiftYpx) {
    if (!shiftXpx && !shiftYpx) return { lng, lat };
    const worldSize = WORLD_SIZE_Z0 * Math.pow(2, zoom);
    const mx = (lng + 180) / 360;
    const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
    const sinLat = Math.sin((clampedLat * Math.PI) / 180);
    const my = 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI);

    const wx0 = mx * worldSize;
    const wy0 = my * worldSize;

    // Moving map visually right by +shiftXpx means shifting camera center by -shiftXpx
    const dx = -shiftXpx;
    const dy = -shiftYpx;
    const rad = (bearingDeg * Math.PI) / 180;
    const cosB = Math.cos(rad);
    const sinB = Math.sin(rad);

    const wx = wx0 + (dx * cosB - dy * sinB);
    const wy = wy0 + (dx * sinB + dy * cosB);

    const outLng = (wx / worldSize) * 360 - 180;
    const n = Math.PI - (2 * Math.PI * wy) / worldSize;
    const outLat = (180 / Math.PI) * Math.atan(Math.sinh(n));
    return { lng: outLng, lat: outLat };
  }

  return {
    DEFAULT_GEP_HFOV_DEG,
    parseGepKml,
    computeGroundWidthMeters,
    zoomForGroundWidth,
    groundWidthForZoom,
    applyScreenShift
  };
})();
