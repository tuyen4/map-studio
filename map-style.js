/**
 * Map Studio — Architectural Style & Real-Time Layer Engine
 * - OpenFreeMap (OpenMapTiles vector schema)
 * - Esri World Imagery (Standard & Clarity)
 * - AWS Terrarium DEM (Hillshade + optional client-side Contours)
 * - Instant 60fps in-place paint/layout updates without WebGL flicker
 */

window.MapStudioStyle = (function () {
  'use strict';

  const TILE_SOURCES = {
    openfreemapUrl: 'https://tiles.openfreemap.org/planet',
    openfreemapGlyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
    esriStandard:
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    esriClarity:
      'https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    terrariumDem:
      'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
  };

  const PRESETS = {
    arch_mono: {
      id: 'arch_mono',
      name: 'Kiến trúc Mặc định',
      desc: 'Đường đen • Nước xám • Nhà 2D viền mảnh • Cây & đồi pastel',
      swatches: ['#ffffff', '#000000', '#d7dce2', '#eceef1', '#e4eae6'],
      config: {
        mode: 'map', // 'map' | 'satellite' | 'hybrid'
        satelliteSource: 'esri_standard',
        satelliteMaxZoom: 17,
        satelliteOpacity: 0.9,
        satelliteGrayscale: 0,
        satelliteContrast: 100,
        satelliteBrightness: 100,
        hybridOverlayOpacity: 0.92,

        // Global stroke scaling
        globalStrokeScale: 1.0,
        zoomSensitivity: 1.0, // 0 = fixed px, 1 = standard architectural zoom curve, 1.5 = strong zoom scaling

        // Background / Land
        landColor: '#ffffff',

        // Roads
        roadsMainVisible: true,
        roadsMainColor: '#000000',
        roadsMainWidth: 1.0,
        roadsCenterlineVisible: false,
        roadsCenterlineColor: '#ffffff',

        roadsSecondaryVisible: true,
        roadsSecondaryColor: '#0a0a0a',
        roadsSecondaryWidth: 1.0,

        roadsMinorVisible: true,
        roadsMinorColor: '#1a1a1a',
        roadsMinorWidth: 1.0,

        pathsRailVisible: true,
        pathsRailColor: '#555b62',
        pathsRailWidth: 1.0,

        // 2D Buildings
        buildingsVisible: true,
        buildingsFillColor: '#eceef1',
        buildingsFillOpacity: 1.0,
        buildingsOutlineVisible: true,
        buildingsOutlineColor: '#6b7280',
        buildingsOutlineWidth: 1.0,
        buildingsOutlineStyle: 'dashed', // 'solid' | 'dashed'

        // Water
        waterVisible: true,
        waterColor: '#d7dce2',
        waterOutlineVisible: true,
        waterOutlineColor: '#9aa3ad',
        waterOutlineWidth: 1.0,

        // Greenery (Parks, Woods, Grass) — subtle monochrome-pastel tone
        greeneryVisible: true,
        woodColor: '#e4eae6',
        parkColor: '#eef2ef',
        greeneryOpacity: 0.85,

        // Terrain / Hills (AWS Terrarium DEM — Gaussian smoothed float32)
        hillshadeVisible: true,
        hillshadeMethod: 'igor', // 'igor' | 'standard'
        hillshadeSmoothness: 3, // 0 = raw, 2 = medium, 3 = smooth architectural, 5 = ultra soft
        hillshadeShadowColor: '#8d96a0',
        hillshadeHighlightColor: '#ffffff',
        hillshadeExaggeration: 0.36,

        // Contour lines (vector lines generated from DEM)
        contoursVisible: false,
        contoursColor: '#9ca3af',
        contoursWidth: 1.0,
        contoursOpacity: 0.65,

        // Administrative boundaries
        boundariesVisible: false,
        boundariesColor: '#94a3b8',
        boundariesWidth: 1.0,

        // Labels (ON while searching/framing, auto-hidden on export by default)
        labelsVisible: true,
        labelsColor: '#1e293b',
        labelsHaloColor: '#ffffff'
      }
    },

    figure_ground: {
      id: 'figure_ground',
      name: 'Hình - Nền (Figure-Ground)',
      desc: 'Khối nhà 2D đen tuyền trên nền trắng chuẩn phân tích đô thị',
      swatches: ['#ffffff', '#111111', '#d8dde3', '#c8ced6', '#f2f4f6'],
      config: {
        mode: 'map',
        globalStrokeScale: 0.85,
        zoomSensitivity: 1.0,
        landColor: '#ffffff',

        roadsMainVisible: true,
        roadsMainColor: '#c2c8d0',
        roadsMainWidth: 0.9,
        roadsCenterlineVisible: false,
        roadsCenterlineColor: '#ffffff',

        roadsSecondaryVisible: true,
        roadsSecondaryColor: '#d0d5dc',
        roadsSecondaryWidth: 0.85,

        roadsMinorVisible: true,
        roadsMinorColor: '#dce0e6',
        roadsMinorWidth: 0.75,

        pathsRailVisible: false,
        pathsRailColor: '#cbd5e1',
        pathsRailWidth: 0.7,

        buildingsVisible: true,
        buildingsFillColor: '#111111',
        buildingsFillOpacity: 1.0,
        buildingsOutlineVisible: false,
        buildingsOutlineColor: '#000000',
        buildingsOutlineWidth: 0.5,
        buildingsOutlineStyle: 'solid',

        waterVisible: true,
        waterColor: '#d8dde3',
        waterOutlineVisible: true,
        waterOutlineColor: '#adb5bf',
        waterOutlineWidth: 0.9,

        greeneryVisible: true,
        woodColor: '#eff1f3',
        parkColor: '#f4f5f7',
        greeneryOpacity: 0.9,

        hillshadeVisible: false,
        hillshadeShadowColor: '#9ca3af',
        hillshadeHighlightColor: '#ffffff',
        hillshadeExaggeration: 0.2,

        contoursVisible: false,
        contoursColor: '#b0b7bf',
        contoursWidth: 0.8,
        contoursOpacity: 0.5,

        boundariesVisible: false,
        boundariesColor: '#94a3b8',
        boundariesWidth: 0.8,

        labelsVisible: true,
        labelsColor: '#334155',
        labelsHaloColor: '#ffffff'
      }
    },

    cad_wireframe: {
      id: 'cad_wireframe',
      name: 'Nét kỹ thuật CAD',
      desc: 'Khối nhà rỗng viền đen liền nét • Đồng mức mảnh • Nền trắng tinh',
      swatches: ['#ffffff', '#000000', '#e6e9ed', '#ffffff', '#1f2937'],
      config: {
        mode: 'map',
        globalStrokeScale: 0.8,
        zoomSensitivity: 1.0,
        landColor: '#ffffff',

        roadsMainVisible: true,
        roadsMainColor: '#000000',
        roadsMainWidth: 0.95,
        roadsCenterlineVisible: true,
        roadsCenterlineColor: '#ffffff',

        roadsSecondaryVisible: true,
        roadsSecondaryColor: '#111111',
        roadsSecondaryWidth: 0.85,

        roadsMinorVisible: true,
        roadsMinorColor: '#2c2c2c',
        roadsMinorWidth: 0.8,

        pathsRailVisible: true,
        pathsRailColor: '#64748b',
        pathsRailWidth: 0.8,

        buildingsVisible: true,
        buildingsFillColor: '#ffffff',
        buildingsFillOpacity: 0.95,
        buildingsOutlineVisible: true,
        buildingsOutlineColor: '#1f2937',
        buildingsOutlineWidth: 1.15,
        buildingsOutlineStyle: 'solid',

        waterVisible: true,
        waterColor: '#e6e9ed',
        waterOutlineVisible: true,
        waterOutlineColor: '#64748b',
        waterOutlineWidth: 1.1,

        greeneryVisible: false,
        woodColor: '#f1f3f5',
        parkColor: '#f6f7f8',
        greeneryOpacity: 0.5,

        hillshadeVisible: false,
        hillshadeShadowColor: '#9ca3af',
        hillshadeHighlightColor: '#ffffff',
        hillshadeExaggeration: 0.25,

        contoursVisible: true,
        contoursColor: '#9ca3af',
        contoursWidth: 0.85,
        contoursOpacity: 0.65,

        boundariesVisible: true,
        boundariesColor: '#94a3b8',
        boundariesWidth: 0.9,

        labelsVisible: true,
        labelsColor: '#0f172a',
        labelsHaloColor: '#ffffff'
      }
    },

    landscape_pastel: {
      id: 'landscape_pastel',
      name: 'Cảnh quan Xám Pastel',
      desc: 'Nền giấy ấm • Địa hình đồi núi & cây xanh pastel dịu mắt',
      swatches: ['#f7f6f2', '#262b30', '#ced6dc', '#e6e4de', '#d7e1d9'],
      config: {
        mode: 'map',
        globalStrokeScale: 0.95,
        zoomSensitivity: 1.0,
        landColor: '#f7f6f2',

        roadsMainVisible: true,
        roadsMainColor: '#22262a',
        roadsMainWidth: 1.0,
        roadsCenterlineVisible: true,
        roadsCenterlineColor: '#f7f6f2',

        roadsSecondaryVisible: true,
        roadsSecondaryColor: '#353a40',
        roadsSecondaryWidth: 0.95,

        roadsMinorVisible: true,
        roadsMinorColor: '#525860',
        roadsMinorWidth: 0.9,

        pathsRailVisible: true,
        pathsRailColor: '#7b828a',
        pathsRailWidth: 0.9,

        buildingsVisible: true,
        buildingsFillColor: '#e6e4de',
        buildingsFillOpacity: 1.0,
        buildingsOutlineVisible: true,
        buildingsOutlineColor: '#8d9299',
        buildingsOutlineWidth: 0.9,
        buildingsOutlineStyle: 'solid',

        waterVisible: true,
        waterColor: '#ced6dc',
        waterOutlineVisible: true,
        waterOutlineColor: '#94a1ab',
        waterOutlineWidth: 1.0,

        greeneryVisible: true,
        woodColor: '#d7e1d9',
        parkColor: '#e5ece6',
        greeneryOpacity: 0.92,

        hillshadeVisible: true,
        hillshadeMethod: 'igor',
        hillshadeSmoothness: 3,
        hillshadeShadowColor: '#7c858c',
        hillshadeHighlightColor: '#fcfbf7',
        hillshadeExaggeration: 0.52,

        contoursVisible: true,
        contoursColor: '#a3a8ad',
        contoursWidth: 0.85,
        contoursOpacity: 0.55,

        boundariesVisible: false,
        boundariesColor: '#9aa0a6',
        boundariesWidth: 0.8,

        labelsVisible: true,
        labelsColor: '#262b30',
        labelsHaloColor: '#f7f6f2'
      }
    },

    dark_blueprint: {
      id: 'dark_blueprint',
      name: 'Nền Tối (Dark Mono)',
      desc: 'Đường trắng sắc nét trên nền đen than cho slide đồ án',
      swatches: ['#14171c', '#f8fafc', '#0b0e13', '#222833', '#1a2320'],
      config: {
        mode: 'map',
        globalStrokeScale: 1.0,
        zoomSensitivity: 1.0,
        landColor: '#14171c',

        roadsMainVisible: true,
        roadsMainColor: '#f8fafc',
        roadsMainWidth: 1.0,
        roadsCenterlineVisible: true,
        roadsCenterlineColor: '#14171c',

        roadsSecondaryVisible: true,
        roadsSecondaryColor: '#e2e8f0',
        roadsSecondaryWidth: 0.95,

        roadsMinorVisible: true,
        roadsMinorColor: '#94a3b8',
        roadsMinorWidth: 0.9,

        pathsRailVisible: true,
        pathsRailColor: '#64748b',
        pathsRailWidth: 0.85,

        buildingsVisible: true,
        buildingsFillColor: '#222833',
        buildingsFillOpacity: 1.0,
        buildingsOutlineVisible: true,
        buildingsOutlineColor: '#4b5563',
        buildingsOutlineWidth: 1.0,
        buildingsOutlineStyle: 'solid',

        waterVisible: true,
        waterColor: '#0b0e13',
        waterOutlineVisible: true,
        waterOutlineColor: '#334155',
        waterOutlineWidth: 1.0,

        greeneryVisible: true,
        woodColor: '#1a2320',
        parkColor: '#18201e',
        greeneryOpacity: 0.9,

        hillshadeVisible: true,
        hillshadeMethod: 'igor',
        hillshadeSmoothness: 3,
        hillshadeShadowColor: '#000000',
        hillshadeHighlightColor: '#334155',
        hillshadeExaggeration: 0.38,

        contoursVisible: false,
        contoursColor: '#475569',
        contoursWidth: 0.85,
        contoursOpacity: 0.5,

        boundariesVisible: false,
        boundariesColor: '#475569',
        boundariesWidth: 0.9,

        labelsVisible: true,
        labelsColor: '#e2e8f0',
        labelsHaloColor: '#0f172a'
      }
    }
  };

  function getDefaultConfig() {
    return JSON.parse(JSON.stringify(PRESETS.arch_mono.config));
  }

  // Reference architectural line-width curves [z10, z13, z15, z17, z19]
  const WIDTH_CURVES = {
    motorway: [
      [10, 1.4],
      [13, 3.2],
      [15, 6.2],
      [17, 11.5],
      [19, 19.0]
    ],
    primary: [
      [10, 1.0],
      [13, 2.5],
      [15, 4.8],
      [17, 9.2],
      [19, 15.5]
    ],
    centerline: [
      [10, 0.3],
      [13, 0.5],
      [15, 0.9],
      [17, 1.6],
      [19, 2.5]
    ],
    secondary: [
      [10, 0.7],
      [13, 1.8],
      [15, 3.4],
      [17, 6.8],
      [19, 12.0]
    ],
    tertiary: [
      [10, 0.5],
      [13, 1.3],
      [15, 2.5],
      [17, 5.0],
      [19, 9.0]
    ],
    minor: [
      [10, 0.25],
      [13, 0.75],
      [15, 1.6],
      [17, 3.4],
      [19, 6.4]
    ],
    service: [
      [10, 0.2],
      [13, 0.45],
      [15, 1.0],
      [17, 2.2],
      [19, 4.2]
    ],
    path: [
      [10, 0.2],
      [13, 0.45],
      [15, 0.85],
      [17, 1.6],
      [19, 2.8]
    ],
    railway: [
      [10, 0.4],
      [13, 0.9],
      [15, 1.4],
      [17, 2.2],
      [19, 3.4]
    ],
    buildingOutline: [
      [10, 0.2],
      [13, 0.45],
      [15, 0.85],
      [17, 1.35],
      [19, 2.0]
    ],
    waterOutline: [
      [10, 0.35],
      [13, 0.65],
      [15, 1.0],
      [17, 1.5],
      [19, 2.2]
    ],
    waterway: [
      [10, 0.5],
      [13, 1.2],
      [15, 2.2],
      [17, 4.0],
      [19, 6.5]
    ],
    contourMinor: [
      [10, 0.25],
      [13, 0.45],
      [15, 0.65],
      [17, 0.95],
      [19, 1.3]
    ],
    contourMajor: [
      [10, 0.5],
      [13, 0.85],
      [15, 1.25],
      [17, 1.75],
      [19, 2.4]
    ],
    boundary: [
      [10, 0.6],
      [13, 0.9],
      [15, 1.2],
      [17, 1.6],
      [19, 2.0]
    ]
  };

  function evalPiecewiseExp(stops, z, base) {
    if (z <= stops[0][0]) return stops[0][1];
    const last = stops[stops.length - 1];
    if (z >= last[0]) {
      const prev = stops[stops.length - 2];
      const dz = last[0] - prev[0];
      const ratio = last[1] / Math.max(0.01, prev[1]);
      return last[1] * Math.pow(ratio, (z - last[0]) / dz);
    }
    for (let i = 0; i < stops.length - 1; i++) {
      const [z0, v0] = stops[i];
      const [z1, v1] = stops[i + 1];
      if (z >= z0 && z <= z1) {
        const diff = z1 - z0;
        const progress = z - z0;
        const t =
          base === 1
            ? progress / diff
            : (Math.pow(base, progress) - 1) / (Math.pow(base, diff) - 1);
        return v0 + (v1 - v0) * t;
      }
    }
    return stops[0][1];
  }

  function computeStopWidth(stops, zoomSensitivity, multiplier, zoom) {
    const refW = stops[2][1]; // z=15 reference width
    const curveW = evalPiecewiseExp(stops, zoom, 1.55);
    const blended = refW + zoomSensitivity * (curveW - refW);
    return Math.max(0.18, Number((blended * multiplier).toFixed(3)));
  }

  function buildWidthExpression(stops, cfg, layerMultiplier, exportOpts) {
    const totalMult = Math.max(0.05, (cfg.globalStrokeScale || 1) * (layerMultiplier || 1));
    const sens = typeof cfg.zoomSensitivity === 'number' ? cfg.zoomSensitivity : 1.0;

    if (exportOpts && exportOpts.strokeMode === 'match-preview') {
      const previewW = computeStopWidth(stops, sens, totalMult, exportOpts.previewZoom);
      return Math.max(0.25, Number((previewW * exportOpts.scaleFactor).toFixed(3)));
    }
    if (exportOpts && exportOpts.strokeMode === 'fine-print') {
      const previewW = computeStopWidth(stops, sens, totalMult, exportOpts.previewZoom);
      return Math.max(0.25, Number((previewW * exportOpts.scaleFactor * 0.65).toFixed(3)));
    }

    const expr = ['interpolate', ['exponential', 1.55], ['zoom']];
    const zooms = [10, 13, 15, 17, 19, 21];
    for (const z of zooms) {
      expr.push(z, computeStopWidth(stops, sens, totalMult, z));
    }
    return expr;
  }

  // ==================== SMOOTH FLOAT32 DEM PROTOCOL ====================
  // Eliminates blocky SRTM staircase/lego artifacts from AWS Terrarium tiles by:
  // 1. Capping fetch zoom at z=12 (native ~30m SRTM before upsampled z13-z15 plateaus)
  // 2. Decoding exact float32 elevation, applying multi-pass separable Gaussian blur,
  //    tapering near outer 2px tile edge for zero tile seams, and re-encoding Terrarium PNG.
  let smoothDemReady = false;
  const smoothDemCache = new Map();
  const MAX_DEM_CACHE = 180;

  function blurFloat32Separable(src, w, h, radius) {
    if (radius <= 0) return src;
    const tmp = new Float32Array(w * h);
    const dst = new Float32Array(w * h);

    // Horizontal pass (sliding window)
    for (let y = 0; y < h; y++) {
      const rowOff = y * w;
      for (let x = 0; x < w; x++) {
        let sum = 0;
        let count = 0;
        const x0 = Math.max(0, x - radius);
        const x1 = Math.min(w - 1, x + radius);
        for (let ix = x0; ix <= x1; ix++) {
          sum += src[rowOff + ix];
          count++;
        }
        tmp[rowOff + x] = sum / count;
      }
    }

    // Vertical pass
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) {
        let sum = 0;
        let count = 0;
        const y0 = Math.max(0, y - radius);
        const y1 = Math.min(h - 1, y + radius);
        for (let iy = y0; iy <= y1; iy++) {
          sum += tmp[iy * w + x];
          count++;
        }
        dst[y * w + x] = sum / count;
      }
    }
    return dst;
  }

  async function processTerrariumTile(rawBlob, smoothLevel) {
    const bitmap = await createImageBitmap(rawBlob);
    const w = bitmap.width;
    const h = bitmap.height;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    if (typeof bitmap.close === 'function') bitmap.close();

    const imgData = ctx.getImageData(0, 0, w, h);
    const px = imgData.data;
    const n = w * h;
    const origEle = new Float32Array(n);

    // Decode exact Terrarium float32 elevation: (R * 256 + G + B / 256) - 32768
    for (let i = 0; i < n; i++) {
      const p = i * 4;
      origEle[i] = px[p] * 256 + px[p + 1] + px[p + 2] / 256 - 32768;
    }

    // Multi-pass box blur approximates a smooth Gaussian kernel without ringing
    let smoothed = origEle;
    const r = Math.max(0, Math.min(6, Math.round(smoothLevel)));
    if (r > 0) {
      const passR = Math.max(1, Math.min(3, r));
      const passes = r >= 4 ? 3 : 2;
      for (let p = 0; p < passes; p++) {
        smoothed = blurFloat32Separable(smoothed, w, h, passR);
      }
    }

    // Taper smoothly to original elevation on outer 2px border so neighboring DEM tiles stitch seamlessly
    const edgeBand = 2;
    for (let y = 0; y < h; y++) {
      const dy = Math.min(y, h - 1 - y);
      for (let x = 0; x < w; x++) {
        const dx = Math.min(x, w - 1 - x);
        const d = Math.min(dx, dy);
        const idx = y * w + x;
        let ele = smoothed[idx];
        if (d < edgeBand) {
          const blend = d / edgeBand;
          ele = origEle[idx] * (1 - blend) + ele * blend;
        }
        // Re-encode to Terrarium RGB safely (carry rounding overflow cleanly)
        const val = Math.max(0, Math.min(65535.992, ele + 32768));
        let rByte = Math.floor(val / 256);
        let rem = val - rByte * 256;
        let gByte = Math.floor(rem);
        let bByte = Math.round((rem - gByte) * 256);
        if (bByte >= 256) {
          bByte = 0;
          gByte += 1;
          if (gByte >= 256) {
            gByte = 0;
            rByte = Math.min(255, rByte + 1);
          }
        }
        const p = idx * 4;
        px[p] = rByte;
        px[p + 1] = gByte;
        px[p + 2] = bByte;
        px[p + 3] = 255;
      }
    }

    ctx.putImageData(imgData, 0, 0);
    const outBlob = await new Promise((resolve, reject) => {
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('DEM encode failed'))), 'image/png');
    });
    return outBlob.arrayBuffer();
  }

  function initSmoothDemProtocol(maplibregl) {
    if (smoothDemReady) return true;
    try {
      if (maplibregl && typeof maplibregl.addProtocol === 'function') {
        maplibregl.addProtocol('smooth-dem', async (params, abortController) => {
          // URL format: smooth-dem://{smoothLevel}/{z}/{x}/{y}
          const path = params.url.replace(/^smooth-dem:\/\//, '');
          const parts = path.split('/');
          const smoothLevel = Number(parts[0]) || 0;
          const z = parts[1];
          const x = parts[2];
          const y = parts[3];
          const cacheKey = `${smoothLevel}/${z}/${x}/${y}`;

          if (smoothDemCache.has(cacheKey)) {
            // Return a fresh slice so Web Worker transfer never detaches our cached buffer
            return { data: smoothDemCache.get(cacheKey).slice(0) };
          }

          const remoteUrl = TILE_SOURCES.terrariumDem
            .replace('{z}', z)
            .replace('{x}', x)
            .replace('{y}', y);

          const res = await fetch(remoteUrl, {
            signal: abortController ? abortController.signal : undefined
          });
          if (!res.ok) {
            throw new Error(`DEM HTTP ${res.status}`);
          }

          let outBuf;
          if (smoothLevel <= 0) {
            outBuf = await res.arrayBuffer();
          } else {
            const rawBlob = await res.blob();
            outBuf = await processTerrariumTile(rawBlob, smoothLevel);
          }

          if (smoothDemCache.size >= MAX_DEM_CACHE) {
            const oldestKey = smoothDemCache.keys().next().value;
            smoothDemCache.delete(oldestKey);
          }
          smoothDemCache.set(cacheKey, outBuf);
          return { data: outBuf.slice(0) };
        });
        smoothDemReady = true;
        return true;
      }
    } catch (err) {
      console.warn('[MapStudio] Smooth DEM protocol fallback to raw Terrarium:', err);
    }
    return false;
  }

  // Optional contour protocol setup (maplibre-contour)
  let contourDemSource = null;
  let contourReady = false;

  function initContourSupport(maplibregl) {
    initSmoothDemProtocol(maplibregl);
    if (contourReady) return true;
    try {
      if (window.mlcontour && typeof window.mlcontour.DemSource === 'function') {
        const useWorker = location.protocol === 'http:' || location.protocol === 'https:';
        contourDemSource = new window.mlcontour.DemSource({
          url: TILE_SOURCES.terrariumDem,
          encoding: 'terrarium',
          maxzoom: 12,
          worker: useWorker,
          cacheSize: 120,
          timeoutMs: 12000
        });
        contourDemSource.setupMaplibre(maplibregl);
        contourReady = true;
        return true;
      }
    } catch (err) {
      console.warn('[MapStudio] Contour plugin unavailable, hillshade still works:', err);
    }
    return false;
  }

  function vis(flag) {
    return flag ? 'visible' : 'none';
  }

  /**
   * Builds a complete MapLibre GL style JSON.
   * All sources remain declared so switching modes/layers happens in-place with zero flicker
   * (MapLibre only fetches tiles for layers with visibility === 'visible').
   * For exports, pass opts.exportOnlyActiveSources = true so unused sources aren't initialized.
   */
  function buildStyle(cfg, opts) {
    const options = opts || {};
    const exportOpts = options.exportOpts || null;
    const exportLean = Boolean(options.exportOnlyActiveSources);

    const mode = cfg.mode || 'map';
    const isMap = mode === 'map';
    const isSat = mode === 'satellite';
    const isHybrid = mode === 'hybrid';
    const showVector = isMap || isHybrid;
    const showSatellite = isSat || isHybrid;
    const showLabels = Boolean(cfg.labelsVisible && !options.hideLabels);
    const vectorOpacity = isHybrid ? (cfg.hybridOverlayOpacity ?? 0.92) : 1.0;

    const satUrl =
      cfg.satelliteSource === 'esri_clarity'
        ? TILE_SOURCES.esriClarity
        : TILE_SOURCES.esriStandard;

    const sources = {};

    if (!exportLean || showVector || showLabels) {
      sources.openmaptiles = {
        type: 'vector',
        url: TILE_SOURCES.openfreemapUrl
      };
    }

    if (!exportLean || showSatellite) {
      sources.satellite = {
        type: 'raster',
        tiles: [satUrl],
        tileSize: 256,
        maxzoom: Math.max(15, Math.min(19, Number(cfg.satelliteMaxZoom) || 17)),
        attribution: 'Imagery © Esri, Maxar, Earthstar Geographics'
      };
    }

    const includeTerrarium = !exportLean || (isMap && cfg.hillshadeVisible);
    if (includeTerrarium) {
      const smoothLvl = typeof cfg.hillshadeSmoothness === 'number' ? cfg.hillshadeSmoothness : 3;
      const demTileUrl = smoothDemReady
        ? `smooth-dem://${smoothLvl}/{z}/{x}/{y}`
        : TILE_SOURCES.terrariumDem;
      sources.terrarium = {
        type: 'raster-dem',
        tiles: [demTileUrl],
        encoding: 'terrarium',
        tileSize: 256,
        maxzoom: 12 // Cap at z12 (native ~30m SRTM) so MapLibre smoothly overzooms without blocky z15 plateaus
      };
    }

    const includeContours =
      contourReady && contourDemSource && (!exportLean || (showVector && cfg.contoursVisible));
    if (includeContours) {
      sources.contours = {
        type: 'vector',
        tiles: [
          contourDemSource.contourProtocolUrl({
            thresholds: {
              11: [50, 200],
              12: [20, 100],
              13: [10, 50],
              14: [5, 25],
              15: [5, 20]
            },
            elevationKey: 'ele',
            levelKey: 'level',
            contourLayer: 'contours',
            buffer: 1,
            overzoom: 2
          })
        ],
        maxzoom: 15
      };
    }

    const satOpacity = isHybrid ? (cfg.satelliteOpacity ?? 0.9) : 1.0;
    const satSat = cfg.satelliteGrayscale ? -1 * (cfg.satelliteGrayscale / 100) : 0;
    const contrastNorm = ((cfg.satelliteContrast ?? 100) - 100) / 100;
    const brightVal = (cfg.satelliteBrightness ?? 100) / 100;

    const layers = [];

    // 1. Background
    layers.push({
      id: 'background',
      type: 'background',
      paint: {
        'background-color': isSat ? '#111418' : cfg.landColor
      }
    });

    // 2. Satellite Imagery
    if (sources.satellite) {
      layers.push({
        id: 'satellite-imagery',
        type: 'raster',
        source: 'satellite',
        layout: { visibility: vis(showSatellite) },
        paint: {
          'raster-opacity': satOpacity,
          'raster-saturation': Math.max(-1, Math.min(1, satSat)),
          'raster-contrast': Math.max(-0.8, Math.min(0.8, contrastNorm)),
          'raster-brightness-min': brightVal > 1 ? Math.min(0.4, (brightVal - 1) * 0.4) : 0,
          'raster-brightness-max': brightVal < 1 ? Math.max(0.3, brightVal) : 1,
          'raster-resampling': 'linear'
        }
      });
    }

    // 3. Greenery (Landcover + Parks) — Map mode
    if (sources.openmaptiles) {
      const showGreen = isMap && cfg.greeneryVisible;
      layers.push({
        id: 'landcover-wood',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        filter: ['match', ['get', 'class'], ['wood', 'wetland'], true, false],
        layout: { visibility: vis(showGreen) },
        paint: {
          'fill-color': cfg.woodColor,
          'fill-opacity': cfg.greeneryOpacity
        }
      });

      layers.push({
        id: 'landcover-grass',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landcover',
        filter: ['match', ['get', 'class'], ['grass', 'farmland'], true, false],
        layout: { visibility: vis(showGreen) },
        paint: {
          'fill-color': cfg.parkColor,
          'fill-opacity': cfg.greeneryOpacity
        }
      });

      layers.push({
        id: 'park-fill',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'park',
        layout: { visibility: vis(showGreen) },
        paint: {
          'fill-color': cfg.parkColor,
          'fill-opacity': cfg.greeneryOpacity
        }
      });

      layers.push({
        id: 'landuse-green',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'landuse',
        filter: ['match', ['get', 'class'], ['cemetery', 'stadium', 'pitch', 'playground'], true, false],
        layout: { visibility: vis(showGreen) },
        paint: {
          'fill-color': cfg.parkColor,
          'fill-opacity': cfg.greeneryOpacity * 0.85
        }
      });
    }

    // 4. Terrain Hillshade (Đồi núi — smooth Igor / Standard relief)
    if (sources.terrarium) {
      const hsMethod = cfg.hillshadeMethod === 'standard' ? 'standard' : 'igor';
      const hsPaint = {
        'hillshade-method': hsMethod,
        'hillshade-shadow-color': cfg.hillshadeShadowColor,
        'hillshade-highlight-color': cfg.hillshadeHighlightColor,
        'hillshade-exaggeration': cfg.hillshadeExaggeration,
        'hillshade-illumination-direction': 315
      };
      if (hsMethod === 'standard') {
        hsPaint['hillshade-accent-color'] = cfg.hillshadeShadowColor;
      }
      layers.push({
        id: 'terrain-hillshade',
        type: 'hillshade',
        source: 'terrarium',
        layout: { visibility: vis(isMap && cfg.hillshadeVisible) },
        paint: hsPaint
      });
    }

    // 5. Contour Lines
    if (sources.contours) {
      const showContours = showVector && cfg.contoursVisible;
      layers.push({
        id: 'contours-minor',
        type: 'line',
        source: 'contours',
        'source-layer': 'contours',
        filter: ['!=', ['get', 'level'], 1],
        layout: { visibility: vis(showContours) },
        paint: {
          'line-color': cfg.contoursColor,
          'line-opacity': cfg.contoursOpacity * 0.7 * vectorOpacity,
          'line-width': buildWidthExpression(
            WIDTH_CURVES.contourMinor,
            cfg,
            cfg.contoursWidth,
            exportOpts
          )
        }
      });

      layers.push({
        id: 'contours-major',
        type: 'line',
        source: 'contours',
        'source-layer': 'contours',
        filter: ['==', ['get', 'level'], 1],
        layout: { visibility: vis(showContours) },
        paint: {
          'line-color': cfg.contoursColor,
          'line-opacity': cfg.contoursOpacity * vectorOpacity,
          'line-width': buildWidthExpression(
            WIDTH_CURVES.contourMajor,
            cfg,
            cfg.contoursWidth,
            exportOpts
          )
        }
      });
    }

    // 6. Water & Waterways
    if (sources.openmaptiles) {
      layers.push({
        id: 'water-fill',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'water',
        layout: { visibility: vis(isMap && cfg.waterVisible) },
        paint: {
          'fill-color': cfg.waterColor
        }
      });

      layers.push({
        id: 'waterway-line',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'waterway',
        layout: {
          visibility: vis(isMap && cfg.waterVisible),
          'line-cap': 'round',
          'line-join': 'round'
        },
        paint: {
          'line-color': cfg.waterColor,
          'line-width': buildWidthExpression(
            WIDTH_CURVES.waterway,
            cfg,
            cfg.waterOutlineWidth,
            exportOpts
          )
        }
      });

      layers.push({
        id: 'water-outline',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'water',
        layout: { visibility: vis(showVector && cfg.waterVisible && cfg.waterOutlineVisible) },
        paint: {
          'line-color': cfg.waterOutlineColor,
          'line-opacity': vectorOpacity,
          'line-width': buildWidthExpression(
            WIDTH_CURVES.waterOutline,
            cfg,
            cfg.waterOutlineWidth,
            exportOpts
          )
        }
      });

      // 7. Aeroway
      layers.push({
        id: 'aeroway-fill',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'aeroway',
        filter: ['match', ['get', 'class'], ['apron', 'runway', 'taxiway'], true, false],
        layout: { visibility: vis(isMap) },
        paint: {
          'fill-color': cfg.buildingsFillColor,
          'fill-opacity': 0.7
        }
      });

      // 8. 2D Buildings (Fill + Solid/Dashed Outline)
      layers.push({
        id: 'building-2d-fill',
        type: 'fill',
        source: 'openmaptiles',
        'source-layer': 'building',
        minzoom: 12,
        layout: { visibility: vis(showVector && cfg.buildingsVisible) },
        paint: {
          'fill-color': cfg.buildingsFillColor,
          'fill-opacity': isHybrid
            ? cfg.buildingsFillOpacity * 0.35 * vectorOpacity
            : cfg.buildingsFillOpacity
        }
      });

      layers.push({
        id: 'building-2d-outline-solid',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'building',
        minzoom: 12,
        layout: {
          visibility: vis(
            showVector &&
              cfg.buildingsVisible &&
              cfg.buildingsOutlineVisible &&
              cfg.buildingsOutlineStyle !== 'dashed'
          ),
          'line-join': 'miter'
        },
        paint: {
          'line-color': cfg.buildingsOutlineColor,
          'line-opacity': vectorOpacity,
          'line-width': buildWidthExpression(
            WIDTH_CURVES.buildingOutline,
            cfg,
            cfg.buildingsOutlineWidth,
            exportOpts
          )
        }
      });

      layers.push({
        id: 'building-2d-outline-dashed',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'building',
        minzoom: 12,
        layout: {
          visibility: vis(
            showVector &&
              cfg.buildingsVisible &&
              cfg.buildingsOutlineVisible &&
              cfg.buildingsOutlineStyle === 'dashed'
          ),
          'line-join': 'miter'
        },
        paint: {
          'line-color': cfg.buildingsOutlineColor,
          'line-opacity': vectorOpacity,
          'line-dasharray': [3, 2],
          'line-width': buildWidthExpression(
            WIDTH_CURVES.buildingOutline,
            cfg,
            cfg.buildingsOutlineWidth,
            exportOpts
          )
        }
      });

      // 9. Paths & Railways
      layers.push({
        id: 'road-path',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['==', ['get', 'class'], 'path'],
        layout: {
          visibility: vis(showVector && cfg.pathsRailVisible),
          'line-cap': 'round',
          'line-join': 'round'
        },
        paint: {
          'line-color': cfg.pathsRailColor,
          'line-opacity': 0.85 * vectorOpacity,
          'line-dasharray': [2.5, 2],
          'line-width': buildWidthExpression(
            WIDTH_CURVES.path,
            cfg,
            cfg.pathsRailWidth,
            exportOpts
          )
        }
      });

      layers.push({
        id: 'road-railway',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['match', ['get', 'class'], ['rail', 'transit'], true, false],
        layout: {
          visibility: vis(showVector && cfg.pathsRailVisible),
          'line-cap': 'butt',
          'line-join': 'round'
        },
        paint: {
          'line-color': cfg.pathsRailColor,
          'line-opacity': vectorOpacity,
          'line-dasharray': [4, 3],
          'line-width': buildWidthExpression(
            WIDTH_CURVES.railway,
            cfg,
            cfg.pathsRailWidth,
            exportOpts
          )
        }
      });

      // 10. Minor & Service Roads
      layers.push({
        id: 'road-service',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['match', ['get', 'class'], ['service', 'track'], true, false],
        layout: {
          visibility: vis(showVector && cfg.roadsMinorVisible),
          'line-cap': 'round',
          'line-join': 'round'
        },
        paint: {
          'line-color': cfg.roadsMinorColor,
          'line-opacity': 0.9 * vectorOpacity,
          'line-width': buildWidthExpression(
            WIDTH_CURVES.service,
            cfg,
            cfg.roadsMinorWidth,
            exportOpts
          )
        }
      });

      layers.push({
        id: 'road-minor',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: [
          'match',
          ['get', 'class'],
          ['minor', 'minor_construction', 'raceway', 'busway', 'bus_guideway'],
          true,
          false
        ],
        layout: {
          visibility: vis(showVector && cfg.roadsMinorVisible),
          'line-cap': 'round',
          'line-join': 'round'
        },
        paint: {
          'line-color': cfg.roadsMinorColor,
          'line-opacity': vectorOpacity,
          'line-width': buildWidthExpression(
            WIDTH_CURVES.minor,
            cfg,
            cfg.roadsMinorWidth,
            exportOpts
          )
        }
      });

      // 11. Secondary & Tertiary Roads
      layers.push({
        id: 'road-tertiary',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['==', ['get', 'class'], 'tertiary'],
        layout: {
          visibility: vis(showVector && cfg.roadsSecondaryVisible),
          'line-cap': 'round',
          'line-join': 'round'
        },
        paint: {
          'line-color': cfg.roadsSecondaryColor,
          'line-opacity': vectorOpacity,
          'line-width': buildWidthExpression(
            WIDTH_CURVES.tertiary,
            cfg,
            cfg.roadsSecondaryWidth,
            exportOpts
          )
        }
      });

      layers.push({
        id: 'road-secondary',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['==', ['get', 'class'], 'secondary'],
        layout: {
          visibility: vis(showVector && cfg.roadsSecondaryVisible),
          'line-cap': 'round',
          'line-join': 'round'
        },
        paint: {
          'line-color': cfg.roadsSecondaryColor,
          'line-opacity': vectorOpacity,
          'line-width': buildWidthExpression(
            WIDTH_CURVES.secondary,
            cfg,
            cfg.roadsSecondaryWidth,
            exportOpts
          )
        }
      });

      // 12. Primary, Trunk & Motorway Roads
      layers.push({
        id: 'road-primary',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['==', ['get', 'class'], 'primary'],
        layout: {
          visibility: vis(showVector && cfg.roadsMainVisible),
          'line-cap': 'round',
          'line-join': 'round'
        },
        paint: {
          'line-color': cfg.roadsMainColor,
          'line-opacity': vectorOpacity,
          'line-width': buildWidthExpression(
            WIDTH_CURVES.primary,
            cfg,
            cfg.roadsMainWidth,
            exportOpts
          )
        }
      });

      layers.push({
        id: 'road-motorway-trunk',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        filter: ['match', ['get', 'class'], ['motorway', 'trunk'], true, false],
        layout: {
          visibility: vis(showVector && cfg.roadsMainVisible),
          'line-cap': 'round',
          'line-join': 'round'
        },
        paint: {
          'line-color': cfg.roadsMainColor,
          'line-opacity': vectorOpacity,
          'line-width': buildWidthExpression(
            WIDTH_CURVES.motorway,
            cfg,
            cfg.roadsMainWidth,
            exportOpts
          )
        }
      });

      // WYSIWYG centerline gating: only show on high street-level zoom (>= 16.5),
      // and during preview-matched export, respect previewZoom so centerlines never pop in unexpectedly.
      const centerlineExportAllowed =
        !exportOpts ||
        exportOpts.strokeMode === 'native-zoom' ||
        exportOpts.previewZoom >= 16.5;

      layers.push({
        id: 'road-major-centerline',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'transportation',
        minzoom: 16.5,
        filter: ['match', ['get', 'class'], ['motorway', 'trunk', 'primary'], true, false],
        layout: {
          visibility: vis(
            showVector &&
              cfg.roadsMainVisible &&
              cfg.roadsCenterlineVisible &&
              centerlineExportAllowed
          ),
          'line-cap': 'butt',
          'line-join': 'round'
        },
        paint: {
          'line-color': cfg.roadsCenterlineColor,
          'line-opacity': 0.85 * vectorOpacity,
          'line-dasharray': [4, 4],
          'line-width': buildWidthExpression(
            WIDTH_CURVES.centerline,
            cfg,
            cfg.roadsMainWidth,
            exportOpts
          )
        }
      });

      // 13. Administrative Boundaries
      layers.push({
        id: 'admin-boundaries',
        type: 'line',
        source: 'openmaptiles',
        'source-layer': 'boundary',
        layout: { visibility: vis(showVector && cfg.boundariesVisible) },
        paint: {
          'line-color': cfg.boundariesColor,
          'line-dasharray': [5, 3, 1.5, 3],
          'line-opacity': 0.85 * vectorOpacity,
          'line-width': buildWidthExpression(
            WIDTH_CURVES.boundary,
            cfg,
            cfg.boundariesWidth,
            exportOpts
          )
        }
      });

      // 14. Search & Navigation Labels (ON while searching, auto-hidden when exporting)
      const labelColor = isSat || isHybrid ? '#f8fafc' : cfg.labelsColor;
      const haloColor = isSat || isHybrid ? 'rgba(10,14,20,0.85)' : cfg.labelsHaloColor;

      layers.push({
        id: 'label-water',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'water_name',
        layout: {
          visibility: vis(showLabels),
          'text-field': ['coalesce', ['get', 'name:vi'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 10, 10, 16, 13],
          'text-max-width': 8
        },
        paint: {
          'text-color': isSat || isHybrid ? '#e2e8f0' : '#475569',
          'text-halo-color': haloColor,
          'text-halo-width': 1.6
        }
      });

      layers.push({
        id: 'label-roads',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'transportation_name',
        minzoom: 13,
        layout: {
          visibility: vis(showLabels),
          'symbol-placement': 'line',
          'text-field': ['coalesce', ['get', 'name:vi'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 13, 10, 17, 12.5],
          'text-max-angle': 30
        },
        paint: {
          'text-color': labelColor,
          'text-halo-color': haloColor,
          'text-halo-width': 2
        }
      });

      layers.push({
        id: 'label-places-minor',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        filter: [
          'match',
          ['get', 'class'],
          ['suburb', 'quarter', 'neighbourhood', 'village', 'town'],
          true,
          false
        ],
        minzoom: 11,
        layout: {
          visibility: vis(showLabels),
          'text-field': ['coalesce', ['get', 'name:vi'], ['get', 'name']],
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10.5, 15, 13],
          'text-transform': 'uppercase',
          'text-letter-spacing': 0.08
        },
        paint: {
          'text-color': labelColor,
          'text-halo-color': haloColor,
          'text-halo-width': 2
        }
      });

      layers.push({
        id: 'label-places-major',
        type: 'symbol',
        source: 'openmaptiles',
        'source-layer': 'place',
        filter: ['match', ['get', 'class'], ['city', 'state', 'country'], true, false],
        layout: {
          visibility: vis(showLabels),
          'text-field': ['coalesce', ['get', 'name:vi'], ['get', 'name']],
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 5, 11, 12, 16]
        },
        paint: {
          'text-color': labelColor,
          'text-halo-color': haloColor,
          'text-halo-width': 2.2
        }
      });
    }

    return {
      version: 8,
      name: 'Map Studio Architectural',
      glyphs: TILE_SOURCES.openfreemapGlyphs,
      sources,
      layers
    };
  }

  /**
   * Updates all paint & layout properties of a live MapLibre instance in-place (60fps, zero flicker).
   */
  function applyConfigInPlace(map, cfg) {
    if (!map || !map.isStyleLoaded()) return false;

    const target = buildStyle(cfg, { exportOnlyActiveSources: false });
    const existingIds = new Set((map.getStyle().layers || []).map((l) => l.id));

    for (const layer of target.layers) {
      if (!existingIds.has(layer.id)) continue;

      if (layer.layout && typeof layer.layout.visibility !== 'undefined') {
        map.setLayoutProperty(layer.id, 'visibility', layer.layout.visibility);
      }
      if (layer.paint) {
        for (const [prop, val] of Object.entries(layer.paint)) {
          // Skip line-dasharray since we split solid/dashed into separate layers for smooth toggling
          if (prop === 'line-dasharray') continue;
          map.setPaintProperty(layer.id, prop, val);
        }
      }
    }
    return true;
  }

  function getLiveStrokeMetrics(cfg, zoom) {
    const sens = typeof cfg.zoomSensitivity === 'number' ? cfg.zoomSensitivity : 1.0;
    const g = cfg.globalStrokeScale || 1.0;
    return {
      mainRoad: computeStopWidth(WIDTH_CURVES.primary, sens, g * (cfg.roadsMainWidth || 1), zoom),
      secondaryRoad: computeStopWidth(
        WIDTH_CURVES.secondary,
        sens,
        g * (cfg.roadsSecondaryWidth || 1),
        zoom
      ),
      minorRoad: computeStopWidth(WIDTH_CURVES.minor, sens, g * (cfg.roadsMinorWidth || 1), zoom),
      buildingOutline: computeStopWidth(
        WIDTH_CURVES.buildingOutline,
        sens,
        g * (cfg.buildingsOutlineWidth || 1),
        zoom
      ),
      waterOutline: computeStopWidth(
        WIDTH_CURVES.waterOutline,
        sens,
        g * (cfg.waterOutlineWidth || 1),
        zoom
      )
    };
  }

  return {
    TILE_SOURCES,
    PRESETS,
    WIDTH_CURVES,
    getDefaultConfig,
    initContourSupport,
    isContourReady: () => contourReady,
    buildStyle,
    applyConfigInPlace,
    getLiveStrokeMetrics
  };
})();
