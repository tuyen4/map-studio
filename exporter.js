/**
 * Map Studio — Precision Web Mercator Tiled-Grid Stitching Engine
 * Renders an offscreen MapLibre GL canvas tile-by-tile with overscan bleed margin
 * to eliminate edge clipping and seam artifacts, supporting arbitrary rotation (bearing),
 * Vector Map, Satellite, Hybrid, and Synchronized Dual-Layer Pair Export.
 */

window.MapStudioExporter = (function () {
  'use strict';

  const EARTH_CIRCUMFERENCE_M = 40075016.68557849;
  const WORLD_SIZE_Z0 = 512; // MapLibre GL JS world size at zoom 0
  const TILE_BLEED_PX = 64; // Overscan margin on each side to prevent stroke edge-clipping

  function lngLatToWorldPx(lng, lat, zoom) {
    const worldSize = WORLD_SIZE_Z0 * Math.pow(2, zoom);
    const mx = (lng + 180) / 360;
    const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
    const sinLat = Math.sin((clampedLat * Math.PI) / 180);
    const my = 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI);
    return { x: mx * worldSize, y: my * worldSize };
  }

  function worldPxToLngLat(wx, wy, zoom) {
    const worldSize = WORLD_SIZE_Z0 * Math.pow(2, zoom);
    const lng = (wx / worldSize) * 360 - 180;
    const n = Math.PI - (2 * Math.PI * wy) / worldSize;
    const lat = (180 / Math.PI) * Math.atan(Math.sinh(n));
    return [lng, lat];
  }

  function metersPerPixel(lat, zoom) {
    const worldSize = WORLD_SIZE_Z0 * Math.pow(2, zoom);
    return (EARTH_CIRCUMFERENCE_M * Math.cos((lat * Math.PI) / 180)) / worldSize;
  }

  /**
   * Computes exact output dimensions and tile grid metrics for a given crop box & grid settings.
   */
  function computeExportPlan(liveMap, cropRect, exportSettings) {
    const cols = Math.max(1, Math.min(6, Number(exportSettings.gridCols) || 3));
    const rows = Math.max(1, Math.min(6, Number(exportSettings.gridRows) || cols));
    const tileLongEdge = Math.max(512, Math.min(2048, Number(exportSettings.tileSize) || 1536));

    const aspect = cropRect.width / Math.max(1, cropRect.height);
    let tileW, tileH;
    if (aspect >= 1) {
      tileW = Math.round(tileLongEdge);
      tileH = Math.max(256, Math.round(tileLongEdge / aspect));
    } else {
      tileH = Math.round(tileLongEdge);
      tileW = Math.max(256, Math.round(tileLongEdge * aspect));
    }

    const outW = cols * tileW;
    const outH = rows * tileH;
    const scaleFactor = outW / Math.max(1, cropRect.width);
    const previewZoom = liveMap.getZoom();
    const exportZoom = previewZoom + Math.log2(scaleFactor);

    const cropCenterScreen = [
      cropRect.left + cropRect.width / 2,
      cropRect.top + cropRect.height / 2
    ];
    const centerLngLat = liveMap.unproject(cropCenterScreen);
    const bearing = liveMap.getBearing();

    const mpp = metersPerPixel(centerLngLat.lat, exportZoom);
    const physicalWidthM = outW * mpp;
    const physicalHeightM = outH * mpp;

    return {
      cols,
      rows,
      totalTiles: cols * rows,
      tileW,
      tileH,
      outW,
      outH,
      megapixels: Number(((outW * outH) / 1e6).toFixed(1)),
      scaleFactor,
      previewZoom,
      exportZoom,
      centerLngLat,
      bearing,
      metersPerPx: mpp,
      physicalWidthM,
      physicalHeightM
    };
  }

  /**
   * Draws a clean architectural scale bar & north arrow onto the exported canvas (optional).
   */
  function drawArchitecturalDecorations(ctx, plan, cfg, format) {
    const { outW, outH, metersPerPx, bearing } = plan;
    const isDark = cfg.mode === 'satellite' || (cfg.mode === 'map' && isDarkHex(cfg.landColor));
    const fg = isDark ? '#f8fafc' : '#111827';
    const bgPill = isDark ? 'rgba(15, 23, 42, 0.72)' : 'rgba(255, 255, 255, 0.86)';
    const borderPill = isDark ? 'rgba(248, 250, 252, 0.25)' : 'rgba(17, 24, 39, 0.18)';

    const unitScale = Math.max(1, outW / 1800);
    const pad = Math.round(28 * unitScale);

    // 1. Graphic Scale Bar (bottom-left)
    const targetBarPx = outW * 0.14;
    const rawMeters = targetBarPx * metersPerPx;
    const niceSteps = [
      5, 10, 20, 25, 30, 50, 100, 150, 200, 250, 300, 500, 1000, 2000, 2500, 5000, 10000, 20000,
      50000
    ];
    let niceM = niceSteps[niceSteps.length - 1];
    for (const s of niceSteps) {
      if (s >= rawMeters * 0.7) {
        niceM = s;
        break;
      }
    }
    const barPx = niceM / metersPerPx;
    const labelText = niceM >= 1000 ? `${niceM / 1000} km` : `${niceM} m`;

    const fontSize = Math.round(14 * unitScale);
    const barTickH = Math.round(8 * unitScale);
    const lineW = Math.max(1.5, 2 * unitScale);
    const pillPadX = Math.round(14 * unitScale);
    const pillPadY = Math.round(10 * unitScale);
    const boxW = barPx + pillPadX * 2;
    const boxH = fontSize + barTickH + pillPadY * 2 + Math.round(6 * unitScale);

    const bx = pad;
    const by = outH - pad - boxH;

    ctx.save();
    ctx.fillStyle = bgPill;
    ctx.strokeStyle = borderPill;
    ctx.lineWidth = Math.max(1, unitScale);
    roundRect(ctx, bx, by, boxW, boxH, Math.round(6 * unitScale));
    ctx.fill();
    ctx.stroke();

    // Scale bracket
    const lineY = by + boxH - pillPadY;
    const xStart = bx + pillPadX;
    const xEnd = xStart + barPx;

    ctx.strokeStyle = fg;
    ctx.lineWidth = lineW;
    ctx.beginPath();
    ctx.moveTo(xStart, lineY - barTickH);
    ctx.lineTo(xStart, lineY);
    ctx.lineTo(xEnd, lineY);
    ctx.lineTo(xEnd, lineY - barTickH);
    // Midpoint tick
    const xMid = (xStart + xEnd) / 2;
    ctx.moveTo(xMid, lineY);
    ctx.lineTo(xMid, lineY - barTickH * 0.65);
    ctx.stroke();

    ctx.fillStyle = fg;
    ctx.font = `600 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText('0', xStart, by + pillPadY * 0.85);
    ctx.textAlign = 'right';
    ctx.fillText(labelText, xEnd, by + pillPadY * 0.85);
    ctx.restore();

    // 2. Minimalist North Arrow (top-right)
    const compassR = Math.round(24 * unitScale);
    const cx = outW - pad - compassR;
    const cy = pad + compassR;

    ctx.save();
    ctx.fillStyle = bgPill;
    ctx.strokeStyle = borderPill;
    ctx.lineWidth = Math.max(1, unitScale);
    ctx.beginPath();
    ctx.arc(cx, cy, compassR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.translate(cx, cy);
    ctx.rotate((-bearing * Math.PI) / 180);

    const arrowLen = compassR * 0.66;
    const arrowHalfW = compassR * 0.24;

    // North half (filled)
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.moveTo(0, -arrowLen);
    ctx.lineTo(arrowHalfW, arrowLen * 0.45);
    ctx.lineTo(0, arrowLen * 0.15);
    ctx.closePath();
    ctx.fill();

    // South/left half (stroked)
    ctx.strokeStyle = fg;
    ctx.lineWidth = Math.max(1, 1.3 * unitScale);
    ctx.beginPath();
    ctx.moveTo(0, -arrowLen);
    ctx.lineTo(-arrowHalfW, arrowLen * 0.45);
    ctx.lineTo(0, arrowLen * 0.15);
    ctx.closePath();
    ctx.stroke();

    ctx.fillStyle = fg;
    ctx.font = `700 ${Math.round(10 * unitScale)}px "Segoe UI", system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', 0, arrowLen * 0.72);
    ctx.restore();

    // 3. Subtle Attribution (bottom-right)
    const attrText =
      cfg.mode === 'satellite'
        ? '© Esri, Maxar, Earthstar Geographics'
        : cfg.mode === 'hybrid'
          ? '© OpenStreetMap • © Esri'
          : '© OpenStreetMap contributors';
    const attrFont = Math.round(11 * unitScale);
    ctx.save();
    ctx.font = `500 ${attrFont}px "Segoe UI", system-ui, sans-serif`;
    const tw = ctx.measureText(attrText).width;
    const ax = outW - pad - tw - pillPadX * 1.4;
    const ay = outH - pad - attrFont - pillPadY;
    ctx.fillStyle = bgPill;
    roundRect(ctx, ax, ay, tw + pillPadX * 1.4, attrFont + pillPadY, Math.round(4 * unitScale));
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.globalAlpha = 0.78;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(attrText, ax + pillPadX * 0.7, ay + (attrFont + pillPadY) / 2);
    ctx.restore();
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function isDarkHex(hex) {
    if (!hex || typeof hex !== 'string') return false;
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return false;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return 0.299 * r + 0.587 * g + 0.114 * b < 110;
  }

  function waitNextFrame() {
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }

  /**
   * Waits for an offscreen MapLibre map to finish loading tiles and render cleanly.
   */
  function waitForMapTileIdle(map, timeoutMs, signal) {
    return new Promise((resolve, reject) => {
      if (signal && signal.aborted) {
        reject(new DOMException('Export cancelled', 'AbortError'));
        return;
      }

      let settled = false;
      const done = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        map.off('idle', onIdle);
        if (signal) signal.removeEventListener('abort', onAbort);
        if (err) reject(err);
        else resolve();
      };

      const onAbort = () => done(new DOMException('Export cancelled', 'AbortError'));
      const onIdle = async () => {
        try {
          map.triggerRepaint();
          await waitNextFrame();
          done();
        } catch (e) {
          done(e);
        }
      };

      const timer = setTimeout(() => {
        console.warn('[MapStudioExporter] Tile idle timeout — proceeding with loaded frame.');
        onIdle();
      }, timeoutMs || 18000);

      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      map.once('idle', onIdle);
      map.triggerRepaint();

      // Guard against the case where tiles were already cached and idle won't re-fire
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (!settled && map.loaded() && map.areTilesLoaded()) {
            onIdle();
          }
        });
      });
    });
  }

  /**
   * Main Tiled Grid Stitching runner.
   *
   * @param {object} params
   * @param {maplibregl.Map} params.liveMap
   * @param {object} params.cropRect - { left, top, width, height }
   * @param {object} params.styleConfig - Current MapStudioStyle config
   * @param {object} params.exportSettings - { gridCols, gridRows, tileSize, hideLabels, strokeMode, includeDecorations, format, jpgQuality }
   * @param {AbortSignal} [params.signal]
   * @param {function} [params.onProgress] - ({ phase, tileIndex, totalTiles, col, row, cols, rows, message })
   * @returns {Promise<{ blob, dataUrlPreview, width, height, filename, plan }>}
   */
  async function exportStitchedImage(params) {
    const { liveMap, cropRect, styleConfig, exportSettings, signal, onProgress } = params;
    const plan = computeExportPlan(liveMap, cropRect, exportSettings);

    if (plan.outW > 14000 || plan.outH > 14000) {
      throw new Error(
        `Kích thước xuất (${plan.outW}×${plan.outH}px) vượt giới hạn an toàn 14000px của trình duyệt. Hãy giảm số ô lưới hoặc cỡ mỗi ô.`
      );
    }

    const report = (info) => {
      if (typeof onProgress === 'function') onProgress(info);
    };

    report({
      phase: 'init',
      tileIndex: 0,
      totalTiles: plan.totalTiles,
      cols: plan.cols,
      rows: plan.rows,
      message: `Khởi tạo khung xuất ${plan.outW} × ${plan.outH} px (${plan.cols}×${plan.rows} mảnh)...`
    });

    // Build dedicated export style
    const exportStyle = window.MapStudioStyle.buildStyle(styleConfig, {
      hideLabels: exportSettings.hideLabels !== false,
      exportOnlyActiveSources: true,
      exportOpts: {
        strokeMode: exportSettings.strokeMode || 'match-preview',
        previewZoom: plan.previewZoom,
        scaleFactor: plan.scaleFactor
      }
    });

    // Create master 2D canvas
    const masterCanvas = document.createElement('canvas');
    masterCanvas.width = plan.outW;
    masterCanvas.height = plan.outH;
    const ctx = masterCanvas.getContext('2d', { alpha: false });
    ctx.fillStyle = styleConfig.mode === 'satellite' ? '#111418' : styleConfig.landColor || '#ffffff';
    ctx.fillRect(0, 0, plan.outW, plan.outH);

    // Create single hidden offscreen WebGL container with bleed margin
    const containerW = plan.tileW + TILE_BLEED_PX * 2;
    const containerH = plan.tileH + TILE_BLEED_PX * 2;
    const hiddenHost = document.createElement('div');
    hiddenHost.style.cssText = `
      position: fixed;
      left: -20000px;
      top: 0;
      width: ${containerW}px;
      height: ${containerH}px;
      opacity: 0;
      pointer-events: none;
      overflow: hidden;
      z-index: -1;
    `;
    document.body.appendChild(hiddenHost);

    let offscreenMap = null;

    try {
      const centerWorld = lngLatToWorldPx(
        plan.centerLngLat.lng,
        plan.centerLngLat.lat,
        plan.exportZoom
      );
      const bearingRad = (plan.bearing * Math.PI) / 180;
      const cosB = Math.cos(bearingRad);
      const sinB = Math.sin(bearingRad);

      // Helper to compute exact lngLat for tile (col, row)
      const getTileCenter = (col, row) => {
        const destX = col * plan.tileW;
        const destY = row * plan.tileH;
        const dx = destX + plan.tileW / 2 - plan.outW / 2;
        const dy = destY + plan.tileH / 2 - plan.outH / 2;
        const worldDx = dx * cosB - dy * sinB;
        const worldDy = dx * sinB + dy * cosB;
        return worldPxToLngLat(centerWorld.x + worldDx, centerWorld.y + worldDy, plan.exportZoom);
      };

      const firstCenter = getTileCenter(0, 0);

      offscreenMap = new window.maplibregl.Map({
        container: hiddenHost,
        style: exportStyle,
        center: firstCenter,
        zoom: plan.exportZoom,
        bearing: plan.bearing,
        pitch: 0,
        maxZoom: 24,
        pixelRatio: 1, // Force exact 1:1 pixel ratio regardless of Windows DPI scaling
        interactive: false,
        attributionControl: false,
        fadeDuration: 0, // Zero fade animation so tiles appear immediately at full crisp opacity
        canvasContextAttributes: {
          preserveDrawingBuffer: true,
          antialias: true
        }
      });

      // Wait for initial style load
      await new Promise((resolve, reject) => {
        const onAbort = () => reject(new DOMException('Export cancelled', 'AbortError'));
        if (signal) {
          if (signal.aborted) return onAbort();
          signal.addEventListener('abort', onAbort, { once: true });
        }
        const timer = setTimeout(() => resolve(), 15000);
        offscreenMap.once('load', () => {
          clearTimeout(timer);
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve();
        });
        offscreenMap.once('error', (ev) => {
          // Non-fatal single tile 404 shouldn't abort whole export; log only
          console.warn('[MapStudioExporter] Map warning:', ev && ev.error);
        });
      });

      let tileIdx = 0;
      for (let row = 0; row < plan.rows; row++) {
        for (let col = 0; col < plan.cols; col++) {
          if (signal && signal.aborted) {
            throw new DOMException('Export cancelled', 'AbortError');
          }

          tileIdx++;
          report({
            phase: 'capturing',
            tileIndex: tileIdx,
            totalTiles: plan.totalTiles,
            col,
            row,
            cols: plan.cols,
            rows: plan.rows,
            message: `Đang chụp & ghép mảnh ${tileIdx}/${plan.totalTiles} (hàng ${row + 1}, cột ${col + 1})...`
          });

          const tileCenter = getTileCenter(col, row);
          if (tileIdx > 1) {
            offscreenMap.jumpTo({
              center: tileCenter,
              zoom: plan.exportZoom,
              bearing: plan.bearing,
              pitch: 0
            });
          }

          await waitForMapTileIdle(offscreenMap, 18000, signal);

          const srcCanvas = offscreenMap.getCanvas();
          const destX = col * plan.tileW;
          const destY = row * plan.tileH;

          // Copy exact inner region (excluding TILE_BLEED_PX overscan border)
          ctx.drawImage(
            srcCanvas,
            TILE_BLEED_PX,
            TILE_BLEED_PX,
            plan.tileW,
            plan.tileH,
            destX,
            destY,
            plan.tileW,
            plan.tileH
          );

          report({
            phase: 'tile-done',
            tileIndex: tileIdx,
            totalTiles: plan.totalTiles,
            col,
            row,
            cols: plan.cols,
            rows: plan.rows,
            message: `Đã ghép khít mảnh ${tileIdx}/${plan.totalTiles}`
          });
        }
      }

      // Optional architectural scale bar & north arrow
      if (exportSettings.includeDecorations) {
        drawArchitecturalDecorations(ctx, plan, styleConfig, exportSettings.format);
      }

      report({
        phase: 'encoding',
        tileIndex: plan.totalTiles,
        totalTiles: plan.totalTiles,
        cols: plan.cols,
        rows: plan.rows,
        message: 'Đang nén file ảnh chất lượng cao...'
      });

      const format = exportSettings.format === 'jpeg' ? 'image/jpeg' : 'image/png';
      const quality = format === 'image/jpeg' ? (exportSettings.jpgQuality || 0.94) : undefined;
      const ext = format === 'image/jpeg' ? 'jpg' : 'png';

      let blob;
      try {
        blob = await new Promise((resolve, reject) => {
          masterCanvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Không thể mã hóa ảnh (canvas.toBlob trả về null).'))),
            format,
            quality
          );
        });
      } catch (secErr) {
        if (secErr && secErr.name === 'SecurityError') {
          throw new Error(
            'Lỗi bảo mật CORS khi xuất ảnh vệ tinh. Hãy thử đổi nguồn vệ tinh hoặc mở ứng dụng qua máy chủ cục bộ.'
          );
        }
        throw secErr;
      }

      // Generate small preview thumbnail (max 900px) so UI displays instant preview without heavy memory
      const prevMax = 900;
      const prevScale = Math.min(1, prevMax / Math.max(plan.outW, plan.outH));
      const prevCanvas = document.createElement('canvas');
      prevCanvas.width = Math.max(1, Math.round(plan.outW * prevScale));
      prevCanvas.height = Math.max(1, Math.round(plan.outH * prevScale));
      const pctx = prevCanvas.getContext('2d');
      pctx.drawImage(masterCanvas, 0, 0, prevCanvas.width, prevCanvas.height);
      const dataUrlPreview = prevCanvas.toDataURL('image/jpeg', 0.88);

      const modeTag =
        styleConfig.mode === 'satellite'
          ? 'vetinh'
          : styleConfig.mode === 'hybrid'
            ? 'chonglop'
            : 'map';
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const filename = `mapstudio-${modeTag}-${plan.outW}x${plan.outH}-${stamp}.${ext}`;

      return {
        blob,
        dataUrlPreview,
        width: plan.outW,
        height: plan.outH,
        filename,
        plan
      };
    } finally {
      if (offscreenMap) {
        try {
          offscreenMap.remove();
        } catch (_) {}
      }
      if (hiddenHost && hiddenHost.parentNode) {
        hiddenHost.parentNode.removeChild(hiddenHost);
      }
    }
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  /**
   * Computes exact geographic coordinates [lng, lat] for any normalized offset (nx, ny)
   * relative to the exported crop center (where nx, ny in [-0.5, +0.5] are the 4 corners).
   */
  function planOffsetToLngLat(plan, nx, ny) {
    const centerWorld = lngLatToWorldPx(
      plan.centerLngLat.lng,
      plan.centerLngLat.lat,
      plan.exportZoom
    );
    const dx = nx * plan.outW;
    const dy = ny * plan.outH;
    const bearingRad = (plan.bearing * Math.PI) / 180;
    const cosB = Math.cos(bearingRad);
    const sinB = Math.sin(bearingRad);
    const worldDx = dx * cosB - dy * sinB;
    const worldDy = dx * sinB + dy * cosB;
    return worldPxToLngLat(centerWorld.x + worldDx, centerWorld.y + worldDy, plan.exportZoom);
  }

  /**
   * Returns the 4 exact geographic corners (TL, TR, BR, BL) and sampled perimeter points
   * matching the stitched Web Mercator export frame.
   */
  function computeCropGeometry(plan) {
    const tl = planOffsetToLngLat(plan, -0.5, -0.5);
    const tr = planOffsetToLngLat(plan, 0.5, -0.5);
    const br = planOffsetToLngLat(plan, 0.5, 0.5);
    const bl = planOffsetToLngLat(plan, -0.5, 0.5);

    const sampleEdge = (nx0, ny0, nx1, ny1, steps) => {
      const pts = [];
      for (let i = 0; i < steps; i++) {
        const t = i / steps;
        pts.push(planOffsetToLngLat(plan, nx0 + (nx1 - nx0) * t, ny0 + (ny1 - ny0) * t));
      }
      return pts;
    };

    const ring = [
      ...sampleEdge(-0.5, -0.5, 0.5, -0.5, 16),
      ...sampleEdge(0.5, -0.5, 0.5, 0.5, 16),
      ...sampleEdge(0.5, 0.5, -0.5, 0.5, 16),
      ...sampleEdge(-0.5, 0.5, -0.5, -0.5, 16),
      tl
    ];

    // Exterior corner L-brackets extending 5.5% strictly OUTSIDE the frame so interior stays 100% clean
    const tick = 0.055;
    const cornerTicks = [
      {
        name: 'Góc Trên-Trái (TL)',
        pts: [
          planOffsetToLngLat(plan, -0.5 - tick, -0.5),
          tl,
          planOffsetToLngLat(plan, -0.5, -0.5 - tick)
        ]
      },
      {
        name: 'Góc Trên-Phải (TR)',
        pts: [
          planOffsetToLngLat(plan, 0.5 + tick, -0.5),
          tr,
          planOffsetToLngLat(plan, 0.5, -0.5 - tick)
        ]
      },
      {
        name: 'Góc Dưới-Phải (BR)',
        pts: [
          planOffsetToLngLat(plan, 0.5 + tick, 0.5),
          br,
          planOffsetToLngLat(plan, 0.5, 0.5 + tick)
        ]
      },
      {
        name: 'Góc Dưới-Trái (BL)',
        pts: [
          planOffsetToLngLat(plan, -0.5 - tick, 0.5),
          bl,
          planOffsetToLngLat(plan, -0.5, 0.5 + tick)
        ]
      }
    ];

    return { tl, tr, br, bl, ring, cornerTicks };
  }

  function formatKmlCoords(points) {
    return points.map(([lng, lat]) => `${lng.toFixed(7)},${lat.toFixed(7)},0`).join(' ');
  }

  /**
   * Generates a Google Earth Pro .KML file with exact LookAt camera framing,
   * outer crop frame border, and 4 corner alignment brackets for Photoshop / AutoCAD.
   */
  function buildGoogleEarthKml(plan) {
    const geom = computeCropGeometry(plan);

    // Camera altitude calibrated to Google Earth Pro's actual vertical FOV (~14 deg half-angle on 16:9 screens)
    // so ALL 4 exterior corner L-brackets sit comfortably inside the viewport with generous top/bottom margin.
    const rangeV = (plan.physicalHeightM * 1.32) / (2 * Math.tan((14 * Math.PI) / 180));
    const rangeH = (plan.physicalWidthM * 1.32) / (2 * Math.tan((22 * Math.PI) / 180));
    const cameraRange = Math.max(100, Math.round(Math.max(rangeV, rangeH)));

    const heading = ((plan.bearing % 360) + 360) % 360;
    const wMeters =
      plan.physicalWidthM >= 1000
        ? `${(plan.physicalWidthM / 1000).toFixed(2)} km`
        : `${Math.round(plan.physicalWidthM)} m`;
    const hMeters =
      plan.physicalHeightM >= 1000
        ? `${(plan.physicalHeightM / 1000).toFixed(2)} km`
        : `${Math.round(plan.physicalHeightM)} m`;

    const tickPlacemarks = geom.cornerTicks
      .map(
        (t) => `      <Placemark>
        <name>${t.name}</name>
        <styleUrl>#cornerTickStyle</styleUrl>
        <LineString>
          <tessellate>1</tessellate>
          <altitudeMode>clampToGround</altitudeMode>
          <coordinates>${formatKmlCoords(t.pts)}</coordinates>
        </LineString>
      </Placemark>`
      )
      .join('\n');

    return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>Map Studio Khung Chup (${plan.outW}x${plan.outH})</name>
    <open>1</open>
    <description><![CDATA[
      <b>Khung chụp đồng bộ từ Map Studio</b><br/>
      • Kích thước ảnh Map Studio: <b>${plan.outW} × ${plan.outH} px</b><br/>
      • Phạm vi thực tế: <b>${wMeters} × ${hMeters}</b><br/>
      • Góc xoay (Heading): <b>${heading.toFixed(1)}°</b><br/><br/>
      <b>Checklist chụp SẠCH &amp; PHẲNG trong Google Earth Pro:</b><br/>
      1. Bảng <b>Layers</b> (góc dưới trái): <b>BỎ TÍCH hết</b> — đặc biệt bỏ tích <b>Terrain (Địa hình 3D)</b> để khung không bị cong méo qua đồi núi, và bỏ <i>Roads, Places, Borders and Labels</i>.<br/>
      2. Nhấn <b>U</b> (nếu có xoay góc) hoặc <b>R</b> (nếu góc xoay = 0°). Chọn ảnh mới nhất ở nút <b>Đồng hồ (Historical Imagery)</b>.<br/>
      3. Bảng <b>Places</b>: <b>bỏ tích mục 1 (Khung viền)</b> để ảnh bên trong sạch trơn, chỉ giữ <b>mục 2 (4 Dấu góc L ngoài khung)</b>.<br/>
      4. Nhấn <b>Ctrl + Alt + S</b> → bấm <b>Map Options</b> bỏ tích tất cả (Title, Legend, Scale, Compass) → <b>Resolution: Maximum</b> → <b>Save Image</b>!
    ]]></description>

    <LookAt>
      <longitude>${plan.centerLngLat.lng.toFixed(7)}</longitude>
      <latitude>${plan.centerLngLat.lat.toFixed(7)}</latitude>
      <altitude>0</altitude>
      <heading>${heading.toFixed(2)}</heading>
      <tilt>0</tilt>
      <range>${cameraRange}</range>
      <altitudeMode>relativeToGround</altitudeMode>
    </LookAt>

    <!-- KML color format is aabbggrr: bright magenta (#ff14e5 => ffe514ff), cyan (#00e5ff => ccffe500) -->
    <Style id="frameBorderStyle">
      <LineStyle>
        <color>ccffe500</color>
        <width>2</width>
      </LineStyle>
      <PolyStyle>
        <fill>0</fill>
      </PolyStyle>
    </Style>

    <Style id="cornerTickStyle">
      <LineStyle>
        <color>ffe514ff</color>
        <width>6</width>
      </LineStyle>
    </Style>

    <Folder>
      <name>1. Khung viền tham chiếu (BỎ TÍCH trước khi Save Image)</name>
      <visibility>1</visibility>
      <Placemark>
        <name>Khung chụp ${plan.outW}x${plan.outH} (${wMeters} x ${hMeters})</name>
        <styleUrl>#frameBorderStyle</styleUrl>
        <LineString>
          <tessellate>1</tessellate>
          <altitudeMode>clampToGround</altitudeMode>
          <coordinates>${formatKmlCoords(geom.ring)}</coordinates>
        </LineString>
      </Placemark>
    </Folder>

    <Folder>
      <name>2. 4 Dấu góc L ngoài khung (GIỮ LẠI để căn CAD / Photoshop)</name>
      <visibility>1</visibility>
${tickPlacemarks}
    </Folder>
  </Document>
</kml>
`;
  }

  function downloadGoogleEarthKml(liveMap, cropRect, exportSettings, existingPlan) {
    const plan = existingPlan || computeExportPlan(liveMap, cropRect, exportSettings);
    const kmlText = buildGoogleEarthKml(plan);
    const blob = new Blob([kmlText], {
      type: 'application/vnd.google-earth.kml+xml;charset=utf-8'
    });
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const filename = `mapstudio-khung-GEP-${plan.outW}x${plan.outH}-${stamp}.kml`;
    triggerDownload(blob, filename);
    return { filename, plan };
  }

  return {
    lngLatToWorldPx,
    worldPxToLngLat,
    metersPerPixel,
    computeExportPlan,
    computeCropGeometry,
    buildGoogleEarthKml,
    downloadGoogleEarthKml,
    exportStitchedImage,
    triggerDownload
  };
})();
