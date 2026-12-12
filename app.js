/**
 * Map Studio — Main Interactive Controller
 * Connects architectural style controls, search (Photon + Nominatim),
 * crop frame preview, zoom-responsive stroke indicators, and tiled-grid exporter.
 */

(function () {
  'use strict';

  const STORAGE_KEY = 'map_studio_arch_config_v1';
  const StyleEngine = window.MapStudioStyle;
  const Exporter = window.MapStudioExporter;
  const GepSync = window.MapStudioGepSync;
  const GepAligner = window.MapStudioGepAligner;

  // Initial view: Ha Long (Ho Co Tien / Hong Hai — matching user's reference site!)
  const INITIAL_VIEW = {
    center: [107.089, 20.9517],
    zoom: 14.6,
    bearing: 0
  };

  let config = loadSavedConfig();
  let activePresetId = 'arch_mono';
  let map = null;
  let lastSatelliteSource = config.satelliteSource;
  let lastSatelliteMaxZoom = config.satelliteMaxZoom;
  let lastHillshadeSmoothness = config.hillshadeSmoothness;
  let lastHillshadeMethod = config.hillshadeMethod;
  let exportAbortController = null;
  let searchDebounceTimer = null;
  let lastExportedVectorInfo = null; // { previewImg, plan } for Multiply alignment preview in GEP Aligner

  const exportSettings = {
    showCropFrame: false,
    cropAspect: 'a_land',
    cropScale: 84,
    gridCols: 3,
    gridRows: 3,
    tileSize: 1536,
    hideLabels: true,
    includeDecorations: false,
    strokeMode: 'match-preview',
    format: 'png'
  };

  // Reverse Workflow: Google Earth Pro -> Map Studio Locked Frame State
  const gepSync = {
    active: false,
    imgUrl: null,
    imgW: 0,
    imgH: 0,
    imgAspect: 0,
    imgName: '',
    kmlData: null,
    anchor: null, // { lng, lat, baseGroundW, baseBearing }
    fineZoom: 0,
    shiftXFrac: 0,
    shiftYFrac: 0,
    fineBearing: 0,
    ghostVisible: true,
    ghostOpacity: 68,
    ghostBlend: 'multiply',
    lockMap: true
  };

  // ==================== PERSISTENCE ====================
  function loadSavedConfig() {
    const defaults = StyleEngine.getDefaultConfig();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...defaults, _v: 2 };
      const parsed = JSON.parse(raw);
      const merged = { ...defaults, ...parsed };
      // One-time upgrade migration from v1: apply smooth Igor hillshade & cleaner road defaults
      if ((parsed._v || 1) < 2) {
        merged.hillshadeSmoothness = 3;
        merged.hillshadeMethod = 'igor';
        merged.roadsCenterlineVisible = false;
        merged._v = 2;
      }
      return merged;
    } catch (_) {
      return { ...defaults, _v: 2 };
    }
  }

  function saveConfig() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch (_) {}
  }

  // ==================== TOAST ====================
  let toastTimer = null;
  function showToast(msg, durationMs) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), durationMs || 2800);
  }

  // ==================== MAP INITIALIZATION ====================
  function initMap() {
    StyleEngine.initContourSupport(window.maplibregl);

    map = new window.maplibregl.Map({
      container: 'map',
      style: StyleEngine.buildStyle(config, { exportOnlyActiveSources: false }),
      center: INITIAL_VIEW.center,
      zoom: INITIAL_VIEW.zoom,
      bearing: INITIAL_VIEW.bearing,
      pitch: 0,
      maxPitch: 0, // Keep orthogonal top-down architectural projection
      maxZoom: 21,
      attributionControl: false,
      canvasContextAttributes: {
        preserveDrawingBuffer: true,
        antialias: true
      }
    });

    map.on('load', () => {
      updateMapReadouts();
      updateCropOverlay();
    });

    map.on('move', () => {
      updateMapReadouts();
    });

    map.on('zoom', () => {
      updateMapReadouts();
    });

    map.on('rotate', () => {
      const b = Math.round(map.getBearing());
      document.getElementById('bearingSlider').value = String(b);
      document.getElementById('bearingVal').textContent = `${b}°`;
      document.getElementById('compassArrow').style.transform = `rotate(${-b}deg)`;
      updateMapReadouts();
    });

    window.addEventListener('resize', () => {
      if (map) map.resize();
      updateCropOverlay();
    });
  }

  function applyStyleUpdate(forceFullRebuild) {
    saveConfig();
    syncQuickToggles();
    updateExportModeLabel();

    if (!map) return;

    const needsRebuild =
      config.satelliteSource !== lastSatelliteSource ||
      config.satelliteMaxZoom !== lastSatelliteMaxZoom ||
      config.hillshadeSmoothness !== lastHillshadeSmoothness ||
      config.hillshadeMethod !== lastHillshadeMethod;
    if (forceFullRebuild || needsRebuild || !map.isStyleLoaded()) {
      lastSatelliteSource = config.satelliteSource;
      lastSatelliteMaxZoom = config.satelliteMaxZoom;
      lastHillshadeSmoothness = config.hillshadeSmoothness;
      lastHillshadeMethod = config.hillshadeMethod;
      map.setStyle(StyleEngine.buildStyle(config, { exportOnlyActiveSources: false }));
    } else {
      StyleEngine.applyConfigInPlace(map, config);
    }
    updateLiveStrokeMetrics();
  }

  // ==================== LIVE METRICS & SCALE BAR ====================
  function updateMapReadouts() {
    if (!map) return;
    const z = map.getZoom();
    const c = map.getCenter();

    document.getElementById('hudZoomVal').textContent = `Z ${z.toFixed(1)}`;
    document.getElementById('coordsReadout').textContent = `${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}`;

    // Architectural metric scale bar
    const mpp = Exporter.metersPerPixel(c.lat, z);
    const targetPx = 115;
    const rawM = targetPx * mpp;
    const steps = [
      5, 10, 20, 25, 30, 50, 100, 150, 200, 250, 300, 500, 1000, 2000, 5000, 10000, 20000, 50000,
      100000
    ];
    let niceM = steps[steps.length - 1];
    for (const s of steps) {
      if (s >= rawM * 0.65) {
        niceM = s;
        break;
      }
    }
    const barPx = Math.max(40, Math.min(200, Math.round(niceM / mpp)));
    document.getElementById('scaleBarLine').style.width = `${barPx}px`;
    document.getElementById('scaleBarLabel').textContent =
      niceM >= 1000 ? `${niceM / 1000} km` : `${niceM} m`;

    updateLiveStrokeMetrics();
    updateExportSpecBox();
  }

  function updateLiveStrokeMetrics() {
    if (!map) return;
    const z = map.getZoom();
    const m = StyleEngine.getLiveStrokeMetrics(config, z);
    document.getElementById('metricZoom').textContent = z.toFixed(1);
    document.getElementById('metricMain').textContent = `${m.mainRoad.toFixed(1)}px`;
    document.getElementById('metricSec').textContent = `${m.secondaryRoad.toFixed(1)}px`;
    document.getElementById('metricBldg').textContent = `${m.buildingOutline.toFixed(2)}px`;
  }

  // ==================== CROP FRAME & GRID OVERLAY ====================
  function getCropRect() {
    const mapEl = document.getElementById('map');
    const vw = mapEl.clientWidth || 1000;
    const vh = mapEl.clientHeight || 700;
    const frac = (exportSettings.cropScale || 84) / 100;

    let targetRatio;
    switch (exportSettings.cropAspect) {
      case 'gep_image':
        targetRatio = gepSync.imgAspect > 0 ? gepSync.imgAspect : Math.SQRT2;
        break;
      case 'a_land':
        targetRatio = Math.SQRT2;
        break;
      case 'a_port':
        targetRatio = 1 / Math.SQRT2;
        break;
      case '16_9':
        targetRatio = 16 / 9;
        break;
      case '4_3':
        targetRatio = 4 / 3;
        break;
      case '1_1':
        targetRatio = 1;
        break;
      case 'screen':
      default:
        targetRatio = vw / Math.max(1, vh);
        break;
    }

    const maxW = vw * frac;
    const maxH = vh * frac;
    let w, h;
    if (maxW / maxH > targetRatio) {
      h = maxH;
      w = h * targetRatio;
    } else {
      w = maxW;
      h = w / targetRatio;
    }

    w = Math.max(120, Math.round(w));
    h = Math.max(120, Math.round(h));
    const left = Math.round((vw - w) / 2);
    const top = Math.round((vh - h) / 2);

    return { left, top, width: w, height: h, vw, vh };
  }

  function updateCropOverlay() {
    const overlay = document.getElementById('cropOverlay');
    const hudCropBtn = document.getElementById('hudCropBtn');
    const showCheckbox = document.getElementById('showCropFrame');

    showCheckbox.checked = exportSettings.showCropFrame;
    hudCropBtn.classList.toggle('active', exportSettings.showCropFrame);

    if (!exportSettings.showCropFrame) {
      overlay.classList.add('hidden');
      updateExportSpecBox();
      return;
    }

    overlay.classList.remove('hidden');
    const r = getCropRect();

    // Update 4 surrounding dark masks
    const topM = document.getElementById('cropMaskTop');
    const botM = document.getElementById('cropMaskBottom');
    const leftM = document.getElementById('cropMaskLeft');
    const rightM = document.getElementById('cropMaskRight');

    topM.style.cssText = `left:0; top:0; width:100%; height:${r.top}px;`;
    botM.style.cssText = `left:0; top:${r.top + r.height}px; width:100%; height:${Math.max(0, r.vh - r.top - r.height)}px;`;
    leftM.style.cssText = `left:0; top:${r.top}px; width:${r.left}px; height:${r.height}px;`;
    rightM.style.cssText = `left:${r.left + r.width}px; top:${r.top}px; width:${Math.max(0, r.vw - r.left - r.width)}px; height:${r.height}px;`;

    const frame = document.getElementById('cropFrame');
    frame.style.left = `${r.left}px`;
    frame.style.top = `${r.top}px`;
    frame.style.width = `${r.width}px`;
    frame.style.height = `${r.height}px`;
    frame.classList.toggle('gep-locked', Boolean(gepSync.active));

    // Align direct-sibling GEP ghost image identically with cropFrame so mix-blend-mode: multiply blends onto #map!
    const ghost = document.getElementById('cropGepGhost');
    if (ghost) {
      ghost.style.left = `${r.left}px`;
      ghost.style.top = `${r.top}px`;
      ghost.style.width = `${r.width}px`;
      ghost.style.height = `${r.height}px`;
    }

    // Keep locked GEP frame geographically invariant whenever cropFrame size changes (window resize / sidebar toggle / cropScale)
    if (gepSync.active && gepSync.anchor) {
      applyGepSyncCamera();
    }

    // Render live grid cells
    const gridEl = document.getElementById('cropGridLines');
    const cols = exportSettings.gridCols;
    const rows = exportSettings.gridRows;
    gridEl.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    gridEl.style.gridTemplateRows = `repeat(${rows}, 1fr)`;
    const needed = cols * rows;
    if (gridEl.children.length !== needed) {
      gridEl.innerHTML = '';
      for (let i = 0; i < needed; i++) {
        const cell = document.createElement('div');
        cell.className = 'crop-cell';
        gridEl.appendChild(cell);
      }
    }

    updateExportSpecBox();
  }

  function formatMeters(m) {
    if (m >= 1000) return `${(m / 1000).toFixed(2)} km`;
    return `${Math.round(m)} m`;
  }

  function updateExportSpecBox() {
    if (!map) return;
    const r = getCropRect();
    const plan = Exporter.computeExportPlan(map, r, exportSettings);

    document.getElementById('specResolution').textContent = `${plan.outW} × ${plan.outH} px (${plan.megapixels} MP)`;
    document.getElementById('specTilesZoom').textContent = `${plan.totalTiles} mảnh • Z ${plan.exportZoom.toFixed(1)}`;
    document.getElementById('specPhysical').textContent = `${formatMeters(plan.physicalWidthM)} × ${formatMeters(plan.physicalHeightM)}`;

    const safetyEl = document.getElementById('specSafety');
    safetyEl.classList.remove('badge-ok', 'badge-warn', 'badge-danger');
    if (plan.outW > 14000 || plan.outH > 14000) {
      safetyEl.textContent = 'Quá giới hạn trình duyệt (>14K)';
      safetyEl.classList.add('badge-danger');
    } else if (plan.megapixels > 55) {
      safetyEl.textContent = 'Rất nặng (Khuyên dùng PC / JPG)';
      safetyEl.classList.add('badge-warn');
    } else if (plan.megapixels > 28) {
      safetyEl.textContent = 'Ảnh siêu lớn (Chờ ~15–30s)';
      safetyEl.classList.add('badge-warn');
    } else {
      safetyEl.textContent = 'Mượt trên Laptop & PC';
      safetyEl.classList.add('badge-ok');
    }

    const badge = document.getElementById('cropBadge');
    if (badge) {
      badge.textContent = `${plan.outW} × ${plan.outH} px • ${plan.cols}×${plan.rows} ô • ${formatMeters(plan.physicalWidthM)} × ${formatMeters(plan.physicalHeightM)}`;
    }
  }

  function updateExportModeLabel() {
    const lbl = document.getElementById('exportCurrentModeLabel');
    if (!lbl) return;
    lbl.textContent =
      config.mode === 'satellite'
        ? 'Ảnh Vệ tinh'
        : config.mode === 'hybrid'
          ? 'Chồng lớp'
          : 'Bản đồ Nét';
  }

  // ==================== PRESETS UI ====================
  function renderPresetCards() {
    const container = document.getElementById('presetList');
    container.innerHTML = '';

    for (const preset of Object.values(StyleEngine.PRESETS)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `preset-card${preset.id === activePresetId ? ' active' : ''}`;
      btn.dataset.preset = preset.id;

      const swatchesHtml = preset.swatches
        .map((c) => `<span class="swatch-dot" style="background:${c}"></span>`)
        .join('');

      btn.innerHTML = `
        <div class="preset-info">
          <strong>${preset.name}</strong>
          <span>${preset.desc}</span>
        </div>
        <div class="preset-swatches">${swatchesHtml}</div>
      `;

      btn.addEventListener('click', () => {
        activePresetId = preset.id;
        // Preserve current mode & satellite settings when switching vector presets
        const keepMode = config.mode;
        const keepSatSource = config.satelliteSource;
        const keepSatMaxZ = config.satelliteMaxZoom;
        const keepSatGray = config.satelliteGrayscale;
        const keepSatContrast = config.satelliteContrast;
        const keepSatBright = config.satelliteBrightness;
        const keepSatOp = config.satelliteOpacity;
        const keepHybOp = config.hybridOverlayOpacity;

        config = {
          ...StyleEngine.getDefaultConfig(),
          ...JSON.parse(JSON.stringify(preset.config)),
          mode: keepMode === 'satellite' ? 'map' : keepMode,
          satelliteSource: keepSatSource,
          satelliteMaxZoom: keepSatMaxZ,
          satelliteGrayscale: keepSatGray,
          satelliteContrast: keepSatContrast,
          satelliteBrightness: keepSatBright,
          satelliteOpacity: keepSatOp,
          hybridOverlayOpacity: keepHybOp
        };

        syncAllControlsFromConfig();
        applyStyleUpdate(false);
        renderPresetCards();
        showToast(`Đã áp dụng bộ màu "${preset.name}"`);
      });

      container.appendChild(btn);
    }
  }

  // ==================== SYNC CONTROLS <-> CONFIG ====================
  function syncQuickToggles() {
    document.getElementById('quickLabels').checked = Boolean(config.labelsVisible);
    document.getElementById('quickBuildings').checked = Boolean(config.buildingsVisible);
    document.getElementById('quickWater').checked = Boolean(config.waterVisible);
    document.getElementById('quickGreenery').checked = Boolean(config.greeneryVisible);
    document.getElementById('quickHillshade').checked = Boolean(config.hillshadeVisible);
    document.getElementById('quickContours').checked = Boolean(config.contoursVisible);

    const hudLbl = document.getElementById('hudLabelsBtn');
    hudLbl.classList.toggle('active', Boolean(config.labelsVisible));
    hudLbl.textContent = config.labelsVisible ? 'Aa Chữ: Bật' : 'Aa Chữ: Ẩn';

    document.querySelectorAll('.mode-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === config.mode);
    });
  }

  function syncAllControlsFromConfig() {
    syncQuickToggles();

    // Checkboxes
    const boolIds = [
      'roadsMainVisible',
      'roadsCenterlineVisible',
      'roadsSecondaryVisible',
      'roadsMinorVisible',
      'pathsRailVisible',
      'buildingsVisible',
      'buildingsOutlineVisible',
      'waterVisible',
      'waterOutlineVisible',
      'greeneryVisible',
      'hillshadeVisible',
      'contoursVisible',
      'boundariesVisible'
    ];
    for (const id of boolIds) {
      const el = document.getElementById(id);
      if (el) el.checked = Boolean(config[id]);
    }

    // Color inputs
    const colorIds = [
      'landColor',
      'roadsMainColor',
      'roadsCenterlineColor',
      'roadsSecondaryColor',
      'roadsMinorColor',
      'pathsRailColor',
      'buildingsFillColor',
      'buildingsOutlineColor',
      'waterColor',
      'waterOutlineColor',
      'woodColor',
      'parkColor',
      'hillshadeShadowColor',
      'contoursColor',
      'boundariesColor'
    ];
    for (const id of colorIds) {
      const el = document.getElementById(id);
      if (el && config[id]) el.value = config[id];
    }

    // Selects
    document.getElementById('satelliteSource').value = config.satelliteSource || 'esri_standard';
    document.getElementById('satelliteMaxZoom').value = String(config.satelliteMaxZoom || 17);
    const hsSmoothEl = document.getElementById('hillshadeSmoothness');
    if (hsSmoothEl) {
      hsSmoothEl.value = String(
        typeof config.hillshadeSmoothness === 'number' ? config.hillshadeSmoothness : 3
      );
    }
    const hsMethodEl = document.getElementById('hillshadeMethod');
    if (hsMethodEl) {
      hsMethodEl.value = config.hillshadeMethod === 'standard' ? 'standard' : 'igor';
    }

    // Sliders + labels
    const sliderBindings = [
      ['globalStrokeScale', (v) => `${v.toFixed(2)}×`],
      ['zoomSensitivity', (v) => `${Math.round(v * 100)}%`],
      ['roadsMainWidth', (v) => `${v.toFixed(2)}×`],
      ['roadsSecondaryWidth', (v) => `${v.toFixed(2)}×`],
      ['roadsMinorWidth', (v) => `${v.toFixed(2)}×`],
      ['pathsRailWidth', (v) => `${v.toFixed(2)}×`],
      ['buildingsFillOpacity', (v) => `${Math.round(v * 100)}%`],
      ['buildingsOutlineWidth', (v) => `${v.toFixed(2)}×`],
      ['waterOutlineWidth', (v) => `${v.toFixed(2)}×`],
      ['greeneryOpacity', (v) => `${Math.round(v * 100)}%`],
      ['hillshadeExaggeration', (v) => `${Math.round(v * 100)}%`],
      ['contoursWidth', (v) => `${v.toFixed(2)}×`],
      ['boundariesWidth', (v) => `${v.toFixed(2)}×`],
      ['satelliteGrayscale', (v) => `${Math.round(v)}%`],
      ['satelliteContrast', (v) => `${Math.round(v)}%`],
      ['satelliteBrightness', (v) => `${Math.round(v)}%`],
      ['satelliteOpacity', (v) => `${Math.round(v * 100)}%`],
      ['hybridOverlayOpacity', (v) => `${Math.round(v * 100)}%`]
    ];

    for (const [id, fmt] of sliderBindings) {
      const input = document.getElementById(id);
      const pill = document.getElementById(`${id}Val`);
      if (input && typeof config[id] !== 'undefined') {
        const num = Number(config[id]);
        input.value = String(id === 'satelliteOpacity' || id === 'hybridOverlayOpacity' ? Math.round(num * 100) : num);
        if (pill) {
          pill.textContent = fmt(
            id === 'satelliteOpacity' || id === 'hybridOverlayOpacity' ? num : num
          );
        }
      }
    }

    // Building outline solid/dashed buttons
    document.querySelectorAll('[data-bldg-style]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.bldgStyle === config.buildingsOutlineStyle);
    });

    updateExportModeLabel();
  }

  function bindAllControls() {
    // Sidebar collapse / expand
    const sidebar = document.getElementById('sidebar');
    const expandBtn = document.getElementById('expandSidebarBtn');
    document.getElementById('collapseSidebarBtn').addEventListener('click', () => {
      sidebar.classList.add('collapsed');
      expandBtn.classList.remove('hidden');
      setTimeout(() => {
        if (map) map.resize();
        updateCropOverlay();
      }, 240);
    });
    expandBtn.addEventListener('click', () => {
      sidebar.classList.remove('collapsed');
      expandBtn.classList.add('hidden');
      setTimeout(() => {
        if (map) map.resize();
        updateCropOverlay();
      }, 240);
    });

    // Reset all defaults
    document.getElementById('resetAllBtn').addEventListener('click', () => {
      activePresetId = 'arch_mono';
      config = StyleEngine.getDefaultConfig();
      syncAllControlsFromConfig();
      applyStyleUpdate(false);
      renderPresetCards();
      showToast('Đã khôi phục toàn bộ cài đặt mặc định');
    });

    // Mode switcher (Map / Satellite / Hybrid)
    document.querySelectorAll('.mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        config.mode = btn.dataset.mode;
        syncQuickToggles();
        applyStyleUpdate(false);
      });
    });

    // Panel tabs
    document.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.tab;
        document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
        document.querySelectorAll('.tab-pane').forEach((p) => {
          p.classList.toggle('active', p.id === `tab-${target}`);
        });
        // Automatically show crop frame when opening Export tab
        if (target === 'export' && !exportSettings.showCropFrame) {
          exportSettings.showCropFrame = true;
          updateCropOverlay();
        }
      });
    });

    // Quick toggles
    const quickMap = {
      quickLabels: 'labelsVisible',
      quickBuildings: 'buildingsVisible',
      quickWater: 'waterVisible',
      quickGreenery: 'greeneryVisible',
      quickHillshade: 'hillshadeVisible',
      quickContours: 'contoursVisible'
    };
    for (const [elId, cfgKey] of Object.entries(quickMap)) {
      document.getElementById(elId).addEventListener('change', (e) => {
        if (cfgKey === 'contoursVisible' && e.target.checked && !StyleEngine.isContourReady()) {
          e.target.checked = false;
          showToast('Nguồn đường đồng mức chưa sẵn sàng trên trình duyệt này.', 3200);
          return;
        }
        config[cfgKey] = e.target.checked;
        const mirror = document.getElementById(cfgKey);
        if (mirror) mirror.checked = e.target.checked;
        applyStyleUpdate(false);
      });
    }

    // Layer checkboxes
    const layerCheckIds = [
      'roadsMainVisible',
      'roadsCenterlineVisible',
      'roadsSecondaryVisible',
      'roadsMinorVisible',
      'pathsRailVisible',
      'buildingsVisible',
      'buildingsOutlineVisible',
      'waterVisible',
      'waterOutlineVisible',
      'greeneryVisible',
      'hillshadeVisible',
      'contoursVisible',
      'boundariesVisible'
    ];
    for (const id of layerCheckIds) {
      document.getElementById(id).addEventListener('change', (e) => {
        if (id === 'contoursVisible' && e.target.checked && !StyleEngine.isContourReady()) {
          e.target.checked = false;
          showToast('Nguồn đường đồng mức chưa sẵn sàng.', 3000);
          return;
        }
        config[id] = e.target.checked;
        applyStyleUpdate(false);
      });
    }

    // Color pickers (real-time input)
    const colorIds = [
      'landColor',
      'roadsMainColor',
      'roadsCenterlineColor',
      'roadsSecondaryColor',
      'roadsMinorColor',
      'pathsRailColor',
      'buildingsFillColor',
      'buildingsOutlineColor',
      'waterColor',
      'waterOutlineColor',
      'woodColor',
      'parkColor',
      'hillshadeShadowColor',
      'contoursColor',
      'boundariesColor'
    ];
    for (const id of colorIds) {
      document.getElementById(id).addEventListener('input', (e) => {
        config[id] = e.target.value;
        applyStyleUpdate(false);
      });
    }

    // Building outline style buttons (solid / dashed)
    document.querySelectorAll('[data-bldg-style]').forEach((btn) => {
      btn.addEventListener('click', () => {
        config.buildingsOutlineStyle = btn.dataset.bldgStyle;
        document.querySelectorAll('[data-bldg-style]').forEach((b) => {
          b.classList.toggle('active', b === btn);
        });
        applyStyleUpdate(false);
      });
    });

    // Sliders
    const bindSlider = (id, cfgKey, parser, formatter) => {
      const input = document.getElementById(id);
      const pill = document.getElementById(`${id}Val`);
      input.addEventListener('input', (e) => {
        const val = parser(Number(e.target.value));
        config[cfgKey] = val;
        if (pill) pill.textContent = formatter(val);
        applyStyleUpdate(false);
      });
    };

    bindSlider('globalStrokeScale', 'globalStrokeScale', (n) => n, (v) => `${v.toFixed(2)}×`);
    bindSlider('zoomSensitivity', 'zoomSensitivity', (n) => n, (v) => `${Math.round(v * 100)}%`);
    bindSlider('roadsMainWidth', 'roadsMainWidth', (n) => n, (v) => `${v.toFixed(2)}×`);
    bindSlider('roadsSecondaryWidth', 'roadsSecondaryWidth', (n) => n, (v) => `${v.toFixed(2)}×`);
    bindSlider('roadsMinorWidth', 'roadsMinorWidth', (n) => n, (v) => `${v.toFixed(2)}×`);
    bindSlider('pathsRailWidth', 'pathsRailWidth', (n) => n, (v) => `${v.toFixed(2)}×`);
    bindSlider('buildingsFillOpacity', 'buildingsFillOpacity', (n) => n, (v) => `${Math.round(v * 100)}%`);
    bindSlider('buildingsOutlineWidth', 'buildingsOutlineWidth', (n) => n, (v) => `${v.toFixed(2)}×`);
    bindSlider('waterOutlineWidth', 'waterOutlineWidth', (n) => n, (v) => `${v.toFixed(2)}×`);
    bindSlider('greeneryOpacity', 'greeneryOpacity', (n) => n, (v) => `${Math.round(v * 100)}%`);
    bindSlider('hillshadeExaggeration', 'hillshadeExaggeration', (n) => n, (v) => `${Math.round(v * 100)}%`);
    bindSlider('contoursWidth', 'contoursWidth', (n) => n, (v) => `${v.toFixed(2)}×`);
    bindSlider('boundariesWidth', 'boundariesWidth', (n) => n, (v) => `${v.toFixed(2)}×`);
    bindSlider('satelliteGrayscale', 'satelliteGrayscale', (n) => n, (v) => `${Math.round(v)}%`);
    bindSlider('satelliteContrast', 'satelliteContrast', (n) => n, (v) => `${Math.round(v)}%`);
    bindSlider('satelliteBrightness', 'satelliteBrightness', (n) => n, (v) => `${Math.round(v)}%`);
    bindSlider('satelliteOpacity', 'satelliteOpacity', (n) => n / 100, (v) => `${Math.round(v * 100)}%`);
    bindSlider('hybridOverlayOpacity', 'hybridOverlayOpacity', (n) => n / 100, (v) => `${Math.round(v * 100)}%`);

    document.getElementById('satelliteSource').addEventListener('change', (e) => {
      config.satelliteSource = e.target.value;
      applyStyleUpdate(true);
    });

    document.getElementById('satelliteMaxZoom').addEventListener('change', (e) => {
      config.satelliteMaxZoom = Number(e.target.value) || 17;
      applyStyleUpdate(true);
    });

    document.getElementById('hillshadeSmoothness').addEventListener('change', (e) => {
      config.hillshadeSmoothness = Number(e.target.value);
      applyStyleUpdate(true);
    });

    document.getElementById('hillshadeMethod').addEventListener('change', (e) => {
      config.hillshadeMethod = e.target.value;
      applyStyleUpdate(true);
    });

    // Rotation control
    document.getElementById('bearingSlider').addEventListener('input', (e) => {
      const deg = Number(e.target.value);
      document.getElementById('bearingVal').textContent = `${deg}°`;
      if (map) map.setBearing(deg);
    });
    document.getElementById('resetBearingBtn').addEventListener('click', () => {
      if (map) map.easeTo({ bearing: 0, duration: 300 });
    });

    // Top-right HUD Controls
    document.getElementById('hudLabelsBtn').addEventListener('click', () => {
      config.labelsVisible = !config.labelsVisible;
      applyStyleUpdate(false);
    });

    document.getElementById('hudCropBtn').addEventListener('click', () => {
      exportSettings.showCropFrame = !exportSettings.showCropFrame;
      updateCropOverlay();
    });

    document.getElementById('zoomInBtn').addEventListener('click', () => {
      if (gepSync.active && gepSync.lockMap) {
        const el = document.getElementById('syncFineZoom');
        const next = Math.min(0.6, gepSync.fineZoom + 0.05);
        gepSync.fineZoom = next;
        el.value = String(next);
        document.getElementById('syncFineZoomVal').textContent = `${next >= 0 ? '+' : ''}${next.toFixed(3)}`;
        if (!gepSync.anchor) captureCurrentViewAsSyncAnchor();
        applyGepSyncCamera();
      } else if (map) {
        map.zoomIn({ duration: 220 });
      }
    });
    document.getElementById('zoomOutBtn').addEventListener('click', () => {
      if (gepSync.active && gepSync.lockMap) {
        const el = document.getElementById('syncFineZoom');
        const next = Math.max(-0.6, gepSync.fineZoom - 0.05);
        gepSync.fineZoom = next;
        el.value = String(next);
        document.getElementById('syncFineZoomVal').textContent = `${next >= 0 ? '+' : ''}${next.toFixed(3)}`;
        if (!gepSync.anchor) captureCurrentViewAsSyncAnchor();
        applyGepSyncCamera();
      } else if (map) {
        map.zoomOut({ duration: 220 });
      }
    });
    document.getElementById('compassBtn').addEventListener('click', () => {
      if (map) map.easeTo({ bearing: 0, duration: 280 });
    });

    // Export settings controls
    document.getElementById('showCropFrame').addEventListener('change', (e) => {
      exportSettings.showCropFrame = e.target.checked;
      updateCropOverlay();
    });

    document.getElementById('cropAspect').addEventListener('change', (e) => {
      exportSettings.cropAspect = e.target.value;
      exportSettings.showCropFrame = true;
      updateCropOverlay();
    });

    document.getElementById('cropScale').addEventListener('input', (e) => {
      exportSettings.cropScale = Number(e.target.value);
      document.getElementById('cropScaleVal').textContent = `${exportSettings.cropScale}%`;
      exportSettings.showCropFrame = true;
      updateCropOverlay();
    });

    document.querySelectorAll('.grid-opt').forEach((btn) => {
      btn.addEventListener('click', () => {
        const n = Number(btn.dataset.grid);
        exportSettings.gridCols = n;
        exportSettings.gridRows = n;
        document.querySelectorAll('.grid-opt').forEach((b) => b.classList.toggle('active', b === btn));
        exportSettings.showCropFrame = true;
        updateCropOverlay();
      });
    });

    document.getElementById('tileSize').addEventListener('change', (e) => {
      exportSettings.tileSize = Number(e.target.value);
      updateCropOverlay();
    });

    document.getElementById('exportHideLabels').addEventListener('change', (e) => {
      exportSettings.hideLabels = e.target.checked;
    });

    document.getElementById('exportDecorations').addEventListener('change', (e) => {
      exportSettings.includeDecorations = e.target.checked;
    });

    document.getElementById('exportStrokeMode').addEventListener('change', (e) => {
      exportSettings.strokeMode = e.target.value;
    });

    document.getElementById('exportFormat').addEventListener('change', (e) => {
      exportSettings.format = e.target.value;
    });

    // Export Action Buttons
    document.getElementById('exportCurrentBtn').addEventListener('click', () => {
      runExportFlow([config.mode]);
    });

    document.getElementById('exportKmlBtn').addEventListener('click', () => {
      if (!map) return;
      const cropRect = getCropRect();
      const res = Exporter.downloadGoogleEarthKml(map, cropRect, exportSettings);
      showToast(`Đã tải ${res.filename} — nháy đúp để mở trong Google Earth Pro!`, 3800);
    });

    document.getElementById('openGepAlignerBtn').addEventListener('click', () => {
      openGepAlignerModal();
    });

    document.getElementById('exportPairBtn').addEventListener('click', () => {
      runExportFlow(['map', 'satellite']);
    });

    // Keyboard shortcuts (when not typing in search)
    window.addEventListener('keydown', (e) => {
      if (document.activeElement && ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) {
        return;
      }
      if (e.key === 'l' || e.key === 'L') {
        config.labelsVisible = !config.labelsVisible;
        applyStyleUpdate(false);
      } else if (e.key === 'f' || e.key === 'F') {
        exportSettings.showCropFrame = !exportSettings.showCropFrame;
        updateCropOverlay();
      } else if (e.key === 'r' || e.key === 'R') {
        if (map) map.easeTo({ bearing: 0, duration: 250 });
      }
    });
  }

  // ==================== PLACE SEARCH (PHOTON + NOMINATIM + COORDS) ====================
  function initSearch() {
    const input = document.getElementById('searchInput');
    const clearBtn = document.getElementById('clearSearchBtn');
    const resultsBox = document.getElementById('searchResults');

    const hideResults = () => resultsBox.classList.add('hidden');

    input.addEventListener('input', () => {
      const q = input.value.trim();
      clearBtn.classList.toggle('hidden', !q);
      clearTimeout(searchDebounceTimer);
      if (q.length < 2) {
        hideResults();
        return;
      }
      searchDebounceTimer = setTimeout(() => performSearch(q), 340);
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const q = input.value.trim();
        if (q) performSearch(q, true);
      } else if (e.key === 'Escape') {
        hideResults();
      }
    });

    clearBtn.addEventListener('click', () => {
      input.value = '';
      clearBtn.classList.add('hidden');
      hideResults();
      input.focus();
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.search-dock')) hideResults();
    });

    // Quick Vietnamese city/site chips
    document.querySelectorAll('.place-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const lat = Number(chip.dataset.lat);
        const lng = Number(chip.dataset.lng);
        const zoom = Number(chip.dataset.zoom) || 15;
        input.value = '';
        clearBtn.classList.add('hidden');
        hideResults();
        if (map) {
          map.flyTo({ center: [lng, lat], zoom, duration: 900 });
        }
      });
    });
  }

  async function performSearch(query, jumpFirst) {
    const resultsBox = document.getElementById('searchResults');

    // Direct lat, lng coordinate parsing (e.g. "20.9517, 107.0890")
    const coordMatch = query.match(/^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/);
    if (coordMatch) {
      const lat = Number(coordMatch[1]);
      const lng = Number(coordMatch[2]);
      if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
        if (map) map.flyTo({ center: [lng, lat], zoom: 16, duration: 800 });
        resultsBox.classList.add('hidden');
        showToast(`Đã di chuyển đến tọa độ ${lat.toFixed(5)}, ${lng.toFixed(5)}`);
        return;
      }
    }

    let items = [];
    try {
      // Primary: Photon (Komoot) — fast & CORS-friendly
      const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=6`;
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        items = (data.features || []).map((f) => {
          const p = f.properties || {};
          const title = p.name || p.street || p.city || query;
          const subtitle = [p.street, p.district, p.city, p.county, p.state, p.country]
            .filter(Boolean)
            .filter((v, i, arr) => arr.indexOf(v) === i && v !== title)
            .join(', ');
          return {
            title,
            subtitle,
            lng: f.geometry.coordinates[0],
            lat: f.geometry.coordinates[1]
          };
        });
      }
    } catch (_) {}

    // Fallback: Nominatim OpenStreetMap
    if (!items.length) {
      try {
        const url = `https://nominatim.openstreetmap.org/search?format=json&limit=6&q=${encodeURIComponent(query)}`;
        const res = await fetch(url);
        if (res.ok) {
          const data = await res.json();
          items = (data || []).map((d) => ({
            title: (d.display_name || '').split(',')[0] || query,
            subtitle: d.display_name || '',
            lng: Number(d.lon),
            lat: Number(d.lat)
          }));
        }
      } catch (_) {}
    }

    if (!items.length) {
      resultsBox.innerHTML = `<div class="search-item"><span>Không tìm thấy địa điểm "${escapeHtml(query)}"</span></div>`;
      resultsBox.classList.remove('hidden');
      return;
    }

    if (jumpFirst) {
      flyToSearchItem(items[0]);
      resultsBox.classList.add('hidden');
      return;
    }

    resultsBox.innerHTML = '';
    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'search-item';
      btn.innerHTML = `<strong>${escapeHtml(item.title)}</strong><span>${escapeHtml(item.subtitle)}</span>`;
      btn.addEventListener('click', () => {
        flyToSearchItem(item);
        resultsBox.classList.add('hidden');
      });
      resultsBox.appendChild(btn);
    }
    resultsBox.classList.remove('hidden');
  }

  function flyToSearchItem(item) {
    if (!map) return;
    // Automatically turn on labels briefly while locating if they were off? Keep user choice, just fly smoothly
    map.flyTo({
      center: [item.lng, item.lat],
      zoom: Math.max(map.getZoom(), 15.2),
      duration: 900
    });
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ==================== EXPORT FLOW & MODAL ====================
  function initExportModal() {
    const closeAll = () => {
      document.getElementById('exportModal').classList.add('hidden');
    };
    document.getElementById('closeModalBtn').addEventListener('click', closeAll);
    document.getElementById('doneModalBtn').addEventListener('click', closeAll);
    document.getElementById('closeErrorBtn').addEventListener('click', closeAll);
    document.getElementById('cancelExportBtn').addEventListener('click', () => {
      if (exportAbortController) exportAbortController.abort();
    });
  }

  function renderProgressGrid(cols, rows) {
    const grid = document.getElementById('tileProgressGrid');
    grid.style.gridTemplateColumns = `repeat(${cols}, 1fr)`;
    grid.innerHTML = '';
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const cell = document.createElement('div');
        cell.className = 'tile-cell-status';
        cell.id = `prog-cell-${r}-${c}`;
        cell.textContent = `${r + 1},${c + 1}`;
        grid.appendChild(cell);
      }
    }
  }

  async function runExportFlow(modesList) {
    if (!map) return;

    const modal = document.getElementById('exportModal');
    const progView = document.getElementById('modalProgressView');
    const resView = document.getElementById('modalResultView');
    const errView = document.getElementById('modalErrorView');
    const closeBtn = document.getElementById('closeModalBtn');
    const titleEl = document.getElementById('modalTitle');
    const fillEl = document.getElementById('progressBarFill');
    const textEl = document.getElementById('progressText');

    modal.classList.remove('hidden');
    progView.classList.remove('hidden');
    resView.classList.add('hidden');
    errView.classList.add('hidden');
    closeBtn.classList.add('hidden');

    const cropRect = getCropRect();
    exportAbortController = new AbortController();
    const results = [];

    try {
      for (let mIdx = 0; mIdx < modesList.length; mIdx++) {
        const mode = modesList[mIdx];
        const modeLabel =
          mode === 'satellite' ? 'Vệ tinh' : mode === 'hybrid' ? 'Chồng lớp' : 'Bản đồ Nét';
        const stepPrefix =
          modesList.length > 1 ? `[${mIdx + 1}/${modesList.length} • ${modeLabel}] ` : '';

        titleEl.textContent = `Đang chụp & ghép lưới: ${modeLabel}`;
        renderProgressGrid(exportSettings.gridCols, exportSettings.gridRows);
        fillEl.style.width = '2%';

        const runConfig = { ...config, mode };

        const result = await Exporter.exportStitchedImage({
          liveMap: map,
          cropRect,
          styleConfig: runConfig,
          exportSettings,
          signal: exportAbortController.signal,
          onProgress: (info) => {
            textEl.textContent = stepPrefix + info.message;
            const pct = Math.max(
              3,
              Math.round(((info.tileIndex - (info.phase === 'capturing' ? 0.5 : 0)) / info.totalTiles) * 100)
            );
            fillEl.style.width = `${Math.min(100, pct)}%`;

            if (typeof info.row === 'number' && typeof info.col === 'number') {
              const cell = document.getElementById(`prog-cell-${info.row}-${info.col}`);
              if (cell) {
                if (info.phase === 'capturing') cell.classList.add('active');
                if (info.phase === 'tile-done') {
                  cell.classList.remove('active');
                  cell.classList.add('done');
                }
              }
            }
          }
        });

        results.push({ ...result, modeLabel });
        if (mode === 'map') {
          const pImg = new Image();
          pImg.src = result.dataUrlPreview;
          lastExportedVectorInfo = { previewImg: pImg, plan: result.plan };
        }
        Exporter.triggerDownload(result.blob, result.filename);
      }

      // Show Result Gallery
      titleEl.textContent =
        results.length > 1
          ? 'Hoàn tất xuất Cặp ảnh đồng bộ 100%!'
          : 'Hoàn tất ghép ảnh siêu nét!';
      progView.classList.add('hidden');
      resView.classList.remove('hidden');
      closeBtn.classList.remove('hidden');

      const gallery = document.getElementById('resultGallery');
      gallery.innerHTML = '';
      for (const r of results) {
        const sizeMb = (r.blob.size / (1024 * 1024)).toFixed(2);
        const card = document.createElement('div');
        card.className = 'result-card';
        card.innerHTML = `
          <img src="${r.dataUrlPreview}" alt="${escapeHtml(r.filename)}" />
          <div class="result-card-foot">
            <div>
              <strong>${escapeHtml(r.modeLabel)} (${r.width}×${r.height})</strong>
              <span>${sizeMb} MB • ${r.plan.cols}×${r.plan.rows} mảnh ghép</span>
            </div>
            <button type="button" class="mini-btn redownload-btn">⬇ Tải lại</button>
          </div>
        `;
        card.querySelector('.redownload-btn').addEventListener('click', () => {
          Exporter.triggerDownload(r.blob, r.filename);
        });
        gallery.appendChild(card);
      }

      document.getElementById('resultStats').textContent =
        results.length > 1
          ? 'File Bản đồ Nét và Vệ tinh đã tự động tải về — hai ảnh khớp đúng từng pixel khi chồng lên nhau trong Photoshop / AutoCAD.'
          : 'Ảnh đã tự động tải về thư mục Downloads. Bấm nút bên dưới nếu muốn tải thêm khung .KML khớp 100% để mở trong Google Earth Pro.';

      // Attach matching KML & GEP Auto-Align buttons using exact frozen export plan
      const modalFooter = resView.querySelector('.modal-footer');
      modalFooter.querySelectorAll('.modal-kml-btn, .modal-align-btn').forEach((n) => n.remove());
      if (results.length > 0 && results[0].plan) {
        const frozenPlan = results[0].plan;
        const alignBtn = document.createElement('button');
        alignBtn.type = 'button';
        alignBtn.className = 'btn-align modal-align-btn';
        alignBtn.style.width = 'auto';
        alignBtn.innerHTML = '<span>🧩</span> Cắt khớp ảnh GEP';
        alignBtn.addEventListener('click', () => {
          document.getElementById('exportModal').classList.add('hidden');
          openGepAlignerModal(frozenPlan);
        });
        modalFooter.insertBefore(alignBtn, modalFooter.firstChild);

        const kmlBtn = document.createElement('button');
        kmlBtn.type = 'button';
        kmlBtn.className = 'btn-kml modal-kml-btn';
        kmlBtn.style.width = 'auto';
        kmlBtn.innerHTML = '<span>📍</span> Tải khung .KML khớp ảnh này';
        kmlBtn.addEventListener('click', () => {
          const res = Exporter.downloadGoogleEarthKml(map, cropRect, exportSettings, frozenPlan);
          showToast(`Đã tải ${res.filename} — nháy đúp mở bằng Google Earth Pro!`, 3800);
        });
        modalFooter.insertBefore(kmlBtn, modalFooter.firstChild);
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        modal.classList.add('hidden');
        showToast('Đã hủy quá trình chụp ghép lưới.');
        return;
      }
      console.error('[MapStudio] Export error:', err);
      titleEl.textContent = 'Không thể xuất ảnh';
      progView.classList.add('hidden');
      errView.classList.remove('hidden');
      closeBtn.classList.remove('hidden');
      document.getElementById('exportErrorMsg').textContent =
        err && err.message ? err.message : String(err);
    } finally {
      exportAbortController = null;
    }
  }

  // ==================== GOOGLE EARTH PRO AUTO-CROP & ALIGN STUDIO ====================
  const gepState = {
    sourceImg: null,
    corners: null,
    targetPlan: null,
    vectorOverlayImg: null,
    draggingKey: null,
    srcScale: 1
  };

  function captureLiveCropSnapshot() {
    if (!map) return null;
    try {
      const r = getCropRect();
      const mapCanvas = map.getCanvas();
      const dpr = mapCanvas.width / Math.max(1, map.getContainer().clientWidth);
      const sx = Math.round(r.left * dpr);
      const sy = Math.round(r.top * dpr);
      const sw = Math.round(r.width * dpr);
      const sh = Math.round(r.height * dpr);
      const snap = document.createElement('canvas');
      snap.width = Math.max(1, sw);
      snap.height = Math.max(1, sh);
      snap.getContext('2d').drawImage(mapCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
      return snap;
    } catch (_) {
      return null;
    }
  }

  function openGepAlignerModal(explicitPlan) {
    const cropRect = getCropRect();
    if (explicitPlan) {
      gepState.targetPlan = explicitPlan;
    } else if (lastExportedVectorInfo && lastExportedVectorInfo.plan) {
      gepState.targetPlan = lastExportedVectorInfo.plan;
    } else if (map) {
      gepState.targetPlan = Exporter.computeExportPlan(map, cropRect, exportSettings);
    }

    if (
      lastExportedVectorInfo &&
      lastExportedVectorInfo.previewImg &&
      lastExportedVectorInfo.previewImg.complete
    ) {
      gepState.vectorOverlayImg = lastExportedVectorInfo.previewImg;
    } else if (config.mode === 'map') {
      gepState.vectorOverlayImg = captureLiveCropSnapshot();
    } else {
      gepState.vectorOverlayImg = null;
    }

    document.getElementById('gepAlignModal').classList.remove('hidden');
    if (gepState.sourceImg && gepState.corners) {
      renderGepSourceCanvas();
      renderGepPreviewCanvas();
    }
  }

  function loadGepImageFile(file) {
    if (!file || !file.type.startsWith('image/')) {
      showToast('Hãy chọn file ảnh (JPG / PNG) xuất từ Google Earth Pro.');
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      gepState.sourceImg = img;
      runAutoDetectCorners();
      document.getElementById('gepDropZone').classList.add('hidden');
      document.getElementById('gepWorkspace').classList.remove('hidden');
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      showToast('Không thể đọc file ảnh này.');
    };
    img.src = url;
  }

  function runAutoDetectCorners() {
    if (!gepState.sourceImg || !GepAligner) return;
    const { aspect } = getGepTargetAspectAndMapSize();
    const res = GepAligner.detectMagentaCorners(gepState.sourceImg, aspect);
    gepState.corners = res.corners;

    const pill = document.getElementById('gepDetectStatus');
    if (res.detectedCount === 4) {
      pill.textContent = `✓ Tự động bắt trúng 4/4 góc chữ L hồng (${res.width}×${res.height} px gốc)`;
      pill.classList.remove('warn');
    } else {
      pill.textContent = `⚠ Nhận diện được ${res.detectedCount}/4 góc hồng — hãy kéo chốt tròn còn thiếu vào đúng góc L`;
      pill.classList.add('warn');
    }

    renderGepSourceCanvas();
    renderGepPreviewCanvas();
  }

  function renderGepSourceCanvas() {
    const img = gepState.sourceImg;
    const corners = gepState.corners;
    if (!img || !corners) return;

    const canvas = document.getElementById('gepSourceCanvas');
    const maxW = 720;
    const maxH = 460;
    const scale = Math.min(1, maxW / img.naturalWidth, maxH / img.naturalHeight);
    gepState.srcScale = scale;

    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const pts = [corners.tl, corners.tr, corners.br, corners.bl].map((p) => ({
      x: p.x * scale,
      y: p.y * scale
    }));

    // Subtle darkened outside mask
    ctx.save();
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.rect(0, 0, canvas.width, canvas.height);
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[3].x, pts[3].y);
    ctx.lineTo(pts[2].x, pts[2].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.closePath();
    ctx.fill('evenodd');
    ctx.restore();

    // Quad outline
    ctx.save();
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    ctx.lineTo(pts[1].x, pts[1].y);
    ctx.lineTo(pts[2].x, pts[2].y);
    ctx.lineTo(pts[3].x, pts[3].y);
    ctx.closePath();
    ctx.stroke();

    // Corner handles
    const labels = ['TL', 'TR', 'BR', 'BL'];
    const keys = ['tl', 'tr', 'br', 'bl'];
    for (let i = 0; i < 4; i++) {
      const p = pts[i];
      const active = gepState.draggingKey === keys[i];
      ctx.beginPath();
      ctx.arc(p.x, p.y, active ? 9 : 7, 0, Math.PI * 2);
      ctx.fillStyle = active ? '#f472b6' : '#10b981';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();

      ctx.font = '700 10px "Segoe UI", sans-serif';
      ctx.fillStyle = '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(labels[i], p.x, p.y - 10);
    }
    ctx.restore();
  }

  function renderGepLoupe(natX, natY) {
    const loupe = document.getElementById('gepLoupeCanvas');
    const img = gepState.sourceImg;
    if (!img || gepState.draggingKey == null) {
      loupe.classList.add('hidden');
      return;
    }
    loupe.classList.remove('hidden');
    const ctx = loupe.getContext('2d');
    const size = loupe.width;
    const zoom = 4;
    const srcSpan = size / zoom;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, size, size);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      img,
      natX - srcSpan / 2,
      natY - srcSpan / 2,
      srcSpan,
      srcSpan,
      0,
      0,
      size,
      size
    );
    // Crosshair
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(size / 2, 0);
    ctx.lineTo(size / 2, size);
    ctx.moveTo(0, size / 2);
    ctx.lineTo(size, size / 2);
    ctx.stroke();
  }

  function getGepTargetAspectAndMapSize() {
    const plan = gepState.targetPlan;
    if (plan && plan.outW && plan.outH) {
      return { aspect: plan.outW / plan.outH, mapW: plan.outW, mapH: plan.outH };
    }
    const r = getCropRect();
    return { aspect: r.width / Math.max(1, r.height), mapW: 0, mapH: 0 };
  }

  function renderGepPreviewCanvas() {
    const img = gepState.sourceImg;
    const corners = gepState.corners;
    if (!img || !corners || !GepAligner) return;

    const { aspect, mapW, mapH } = getGepTargetAspectAndMapSize();
    const sizeMode = document.getElementById('gepSizeMode').value;
    const trimPx = Number(document.getElementById('gepTrimPx').value) || 0;
    const dims = GepAligner.computeOutputDimensions(corners, aspect, sizeMode, mapW, mapH);

    // Update spec text
    const ratioStr = aspect.toFixed(3);
    const mapNote =
      mapW > 0
        ? sizeMode === 'native'
          ? ` • Bản đồ Nét ${mapW}×${mapH} (cùng tỷ lệ ${ratioStr}:1, thả vào PTS khớp 100%)`
          : ` • Khớp đúng số px Bản đồ Nét`
        : ` • Tỷ lệ ${ratioStr}:1`;
    document.getElementById('gepOutputSpec').textContent =
      `Xuất vệ tinh: ${dims.width} × ${dims.height} px${mapNote}`;

    // Render fast preview (max 760px wide)
    const prevScale = Math.min(1, 760 / Math.max(dims.width, dims.height));
    const pw = Math.max(1, Math.round(dims.width * prevScale));
    const ph = Math.max(1, Math.round(dims.height * prevScale));
    const scaledTrim = trimPx * prevScale;

    let warped;
    try {
      warped = GepAligner.warpImageToCanvas(img, corners, pw, ph, scaledTrim);
    } catch (err) {
      console.warn('[GEP Aligner] Warp preview error:', err);
      return;
    }

    const prevCanvas = document.getElementById('gepPreviewCanvas');
    prevCanvas.width = pw;
    prevCanvas.height = ph;
    const ctx = prevCanvas.getContext('2d');
    ctx.drawImage(warped, 0, 0);

    // Optional Multiply overlay of Vector Map for instant visual alignment verification
    const showOverlay = document.getElementById('gepShowOverlay').checked;
    const overlayOpacity = (Number(document.getElementById('gepOverlayOpacity').value) || 0) / 100;
    if (showOverlay && overlayOpacity > 0 && gepState.vectorOverlayImg) {
      ctx.save();
      ctx.globalAlpha = overlayOpacity;
      ctx.globalCompositeOperation = 'multiply';
      ctx.drawImage(gepState.vectorOverlayImg, 0, 0, pw, ph);
      ctx.restore();
    }
  }

  function initGepAlignerModal() {
    const modal = document.getElementById('gepAlignModal');
    const dropZone = document.getElementById('gepDropZone');
    const fileInput = document.getElementById('gepFileInput');
    const srcCanvas = document.getElementById('gepSourceCanvas');

    document.getElementById('closeGepModalBtn').addEventListener('click', () => {
      modal.classList.add('hidden');
    });

    dropZone.addEventListener('click', () => fileInput.click());
    document.getElementById('gepChangeFileBtn').addEventListener('click', () => fileInput.click());

    fileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        loadGepImageFile(e.target.files[0]);
        fileInput.value = '';
      }
    });

    // Drag & drop support on dropzone AND entire modal when open
    ['dragenter', 'dragover'].forEach((ev) => {
      dropZone.addEventListener(ev, (e) => {
        e.preventDefault();
        dropZone.classList.add('dragover');
      });
    });
    ['dragleave', 'drop'].forEach((ev) => {
      dropZone.addEventListener(ev, (e) => {
        e.preventDefault();
        dropZone.classList.remove('dragover');
      });
    });
    dropZone.addEventListener('drop', (e) => {
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) loadGepImageFile(f);
    });

    document.getElementById('gepRedetectBtn').addEventListener('click', () => {
      runAutoDetectCorners();
      showToast('Đã dò lại 4 góc chữ L hồng.');
    });

    // Interactive corner pin dragging on source canvas
    const getCanvasEventPos = (e) => {
      const rect = srcCanvas.getBoundingClientRect();
      const cx = (e.clientX - rect.left) * (srcCanvas.width / Math.max(1, rect.width));
      const cy = (e.clientY - rect.top) * (srcCanvas.height / Math.max(1, rect.height));
      return { cx, cy };
    };

    srcCanvas.addEventListener('pointerdown', (e) => {
      if (!gepState.corners) return;
      const { cx, cy } = getCanvasEventPos(e);
      const keys = ['tl', 'tr', 'br', 'bl'];
      let bestKey = null;
      let bestDist = 26;
      for (const k of keys) {
        const px = gepState.corners[k].x * gepState.srcScale;
        const py = gepState.corners[k].y * gepState.srcScale;
        const d = Math.hypot(cx - px, cy - py);
        if (d < bestDist) {
          bestDist = d;
          bestKey = k;
        }
      }
      if (bestKey) {
        gepState.draggingKey = bestKey;
        srcCanvas.setPointerCapture(e.pointerId);
        renderGepSourceCanvas();
        renderGepLoupe(gepState.corners[bestKey].x, gepState.corners[bestKey].y);
      }
    });

    srcCanvas.addEventListener('pointermove', (e) => {
      if (!gepState.draggingKey || !gepState.sourceImg) return;
      const { cx, cy } = getCanvasEventPos(e);
      const natX = Math.max(0, Math.min(gepState.sourceImg.naturalWidth, cx / gepState.srcScale));
      const natY = Math.max(0, Math.min(gepState.sourceImg.naturalHeight, cy / gepState.srcScale));
      gepState.corners[gepState.draggingKey].x = natX;
      gepState.corners[gepState.draggingKey].y = natY;
      renderGepSourceCanvas();
      renderGepLoupe(natX, natY);
      renderGepPreviewCanvas();
    });

    const endDrag = () => {
      if (!gepState.draggingKey) return;
      gepState.draggingKey = null;
      document.getElementById('gepLoupeCanvas').classList.add('hidden');
      renderGepSourceCanvas();
    };
    srcCanvas.addEventListener('pointerup', endDrag);
    srcCanvas.addEventListener('pointercancel', endDrag);

    // Controls inside aligner
    document.getElementById('gepShowOverlay').addEventListener('change', renderGepPreviewCanvas);
    document.getElementById('gepOverlayOpacity').addEventListener('input', (e) => {
      document.getElementById('gepOverlayOpacityVal').textContent = `${e.target.value}%`;
      renderGepPreviewCanvas();
    });
    document.getElementById('gepSizeMode').addEventListener('change', renderGepPreviewCanvas);
    document.getElementById('gepTrimPx').addEventListener('input', (e) => {
      document.getElementById('gepTrimPxVal').textContent = `${e.target.value} px`;
      renderGepPreviewCanvas();
    });

    // Full-resolution GPU warp & download
    document.getElementById('gepDownloadBtn').addEventListener('click', async () => {
      if (!gepState.sourceImg || !gepState.corners) return;
      const btn = document.getElementById('gepDownloadBtn');
      const oldHtml = btn.innerHTML;
      btn.disabled = true;
      btn.innerHTML = '<span>⏳</span> Đang cắt &amp; nắn ảnh độ phân giải gốc...';

      try {
        const { aspect, mapW, mapH } = getGepTargetAspectAndMapSize();
        const sizeMode = document.getElementById('gepSizeMode').value;
        const trimPx = Number(document.getElementById('gepTrimPx').value) || 0;
        const formatSel = document.getElementById('gepFormat').value;
        const dims = GepAligner.computeOutputDimensions(
          gepState.corners,
          aspect,
          sizeMode,
          mapW,
          mapH
        );

        const fullCanvas = GepAligner.warpImageToCanvas(
          gepState.sourceImg,
          gepState.corners,
          dims.width,
          dims.height,
          trimPx
        );

        const mime = formatSel === 'png' ? 'image/png' : 'image/jpeg';
        const quality = formatSel === 'png' ? undefined : 0.95;
        const ext = formatSel === 'png' ? 'png' : 'jpg';

        const blob = await new Promise((resolve, reject) => {
          fullCanvas.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('Không thể xuất file ảnh vệ tinh.'))),
            mime,
            quality
          );
        });

        const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
        const filename = `mapstudio-vetinh-GEP-${dims.width}x${dims.height}-${stamp}.${ext}`;
        Exporter.triggerDownload(blob, filename);
        const mb = (blob.size / (1024 * 1024)).toFixed(2);
        showToast(`Đã tải ${filename} (${mb} MB) — thả vào Photoshop nhấn Enter là khớp 100%!`, 4200);
      } catch (err) {
        console.error('[GEP Aligner] Export error:', err);
        showToast(`Lỗi cắt ảnh: ${err.message || err}`, 4000);
      } finally {
        btn.disabled = false;
        btn.innerHTML = oldHtml;
      }
    });
  }

  // ==================== REVERSE WORKFLOW: GOOGLE EARTH PRO -> MAP STUDIO SYNC ====================
  function setMapInteractionLock(locked) {
    if (!map) return;
    const handlers = [
      map.dragPan,
      map.scrollZoom,
      map.boxZoom,
      map.dragRotate,
      map.doubleClickZoom,
      map.touchZoomRotate,
      map.keyboard
    ];
    for (const h of handlers) {
      if (!h) continue;
      if (locked) h.disable();
      else h.enable();
    }
  }

  function updateGepGhostOverlay() {
    const ghost = document.getElementById('cropGepGhost');
    const hudBtn = document.getElementById('hudGepGhostBtn');
    const hasImg = Boolean(gepSync.active && gepSync.imgUrl);

    if (!hasImg) {
      ghost.classList.add('hidden');
      hudBtn.classList.add('hidden');
      return;
    }

    hudBtn.classList.remove('hidden');
    hudBtn.classList.toggle('active', gepSync.ghostVisible);
    hudBtn.textContent = gepSync.ghostVisible ? '🛰 Ảnh GEP: Hiện' : '🛰 Ảnh GEP: Ẩn';

    if (!gepSync.ghostVisible || gepSync.ghostOpacity <= 0) {
      ghost.classList.add('hidden');
      return;
    }

    if (ghost.src !== gepSync.imgUrl) ghost.src = gepSync.imgUrl;
    ghost.style.opacity = String(gepSync.ghostOpacity / 100);
    ghost.classList.toggle('blend-normal', gepSync.ghostBlend === 'normal');
    ghost.classList.remove('hidden');
  }

  function captureCurrentViewAsSyncAnchor() {
    if (!map || !GepSync) return;
    const c = map.getCenter();
    const r = getCropRect();
    const groundW = GepSync.groundWidthForZoom(c.lat, map.getZoom(), r.width);
    gepSync.anchor = {
      lng: c.lng,
      lat: c.lat,
      baseGroundW: groundW,
      baseBearing: map.getBearing()
    };
    resetGepFineSlidersOnly();
  }

  function resetGepFineSlidersOnly() {
    gepSync.fineZoom = 0;
    gepSync.shiftXFrac = 0;
    gepSync.shiftYFrac = 0;
    gepSync.fineBearing = 0;

    document.getElementById('syncFineZoom').value = '0';
    document.getElementById('syncFineZoomVal').textContent = '0.000';
    document.getElementById('syncShiftX').value = '0';
    document.getElementById('syncShiftXVal').textContent = '0.0%';
    document.getElementById('syncShiftY').value = '0';
    document.getElementById('syncShiftYVal').textContent = '0.0%';
    document.getElementById('syncFineBearing').value = '0';
    document.getElementById('syncFineBearingVal').textContent = '0.0°';
  }

  function applyGepSyncCamera() {
    if (!map || !GepSync || !gepSync.active || !gepSync.anchor) return;
    const r = getCropRect();
    const a = gepSync.anchor;
    const effGroundW = a.baseGroundW / Math.pow(2, gepSync.fineZoom);
    const targetZoom = Math.max(
      2,
      Math.min(20.9, GepSync.zoomForGroundWidth(a.lat, effGroundW, r.width))
    );
    const targetBearing = a.baseBearing + gepSync.fineBearing;
    const shiftXpx = gepSync.shiftXFrac * r.width;
    const shiftYpx = gepSync.shiftYFrac * r.height;
    const shifted = GepSync.applyScreenShift(
      a.lng,
      a.lat,
      targetZoom,
      targetBearing,
      shiftXpx,
      shiftYpx
    );

    map.jumpTo({
      center: [shifted.lng, shifted.lat],
      zoom: targetZoom,
      bearing: targetBearing,
      pitch: 0
    });
    updateMapReadouts();
  }

  function activateGepSyncMode() {
    gepSync.active = true;
    document.getElementById('gepSyncClearBtn').classList.remove('hidden');
    document.getElementById('syncControlsPanel').classList.remove('hidden');

    if (gepSync.imgAspect > 0) {
      const opt = document.getElementById('cropAspectGepOpt');
      opt.hidden = false;
      opt.textContent = `🛰 Theo viền ảnh GEP (${gepSync.imgW}×${gepSync.imgH})`;
      exportSettings.cropAspect = 'gep_image';
      document.getElementById('cropAspect').value = 'gep_image';
    }

    exportSettings.showCropFrame = true;
    setMapInteractionLock(gepSync.lockMap);
    updateCropOverlay();
    updateGepGhostOverlay();
  }

  function clearGepSyncMode() {
    gepSync.active = false;
    if (gepSync.imgUrl) {
      URL.revokeObjectURL(gepSync.imgUrl);
      gepSync.imgUrl = null;
    }
    gepSync.imgW = 0;
    gepSync.imgH = 0;
    gepSync.imgAspect = 0;
    gepSync.kmlData = null;
    gepSync.anchor = null;
    resetGepFineSlidersOnly();

    document.getElementById('gepSyncClearBtn').classList.add('hidden');
    document.getElementById('syncControlsPanel').classList.add('hidden');
    document.getElementById('syncImgEmpty').classList.remove('hidden');
    document.getElementById('syncImgLoaded').classList.add('hidden');
    document.getElementById('syncKmlInput').value = '';
    const statusEl = document.getElementById('syncKmlStatus');
    statusEl.className = 'sync-kml-status';
    statusEl.innerHTML =
      'Mẹo GEP: Lưu ảnh xong <em>đừng di chuột</em> → bấm <code>Ctrl+Shift+P</code> → <code>Enter</code> → <code>Ctrl+C</code> rồi dán vào ô trên!';

    const opt = document.getElementById('cropAspectGepOpt');
    opt.hidden = true;
    if (exportSettings.cropAspect === 'gep_image') {
      exportSettings.cropAspect = 'a_land';
      document.getElementById('cropAspect').value = 'a_land';
    }

    setMapInteractionLock(false);
    updateGepGhostOverlay();
    updateCropOverlay();
    showToast('Đã tắt chế độ khóa khung ảnh Google Earth Pro.');
  }

  function loadSyncGepImage(file) {
    if (!file || !file.type.startsWith('image/')) {
      showToast('Hãy chọn file ảnh vệ tinh (JPG / PNG) xuất từ Google Earth Pro.');
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      if (gepSync.imgUrl) URL.revokeObjectURL(gepSync.imgUrl);
      gepSync.imgUrl = url;
      gepSync.imgW = img.naturalWidth;
      gepSync.imgH = img.naturalHeight;
      gepSync.imgAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
      gepSync.imgName = file.name || 'gep-satellite.jpg';
      gepSync.ghostVisible = true;

      document.getElementById('syncImgThumb').src = url;
      document.getElementById('syncImgName').textContent = gepSync.imgName;
      document.getElementById('syncImgDims').textContent =
        `${gepSync.imgW} × ${gepSync.imgH} px • tỷ lệ ${gepSync.imgAspect.toFixed(3)}:1`;
      document.getElementById('syncImgEmpty').classList.add('hidden');
      document.getElementById('syncImgLoaded').classList.remove('hidden');

      // If no KML yet, capture current map as initial anchor & let user paste KML or unlock to pan
      if (!gepSync.anchor) {
        gepSync.lockMap = Boolean(gepSync.kmlData);
        document.getElementById('syncLockMap').checked = gepSync.lockMap;
      }

      activateGepSyncMode();
      if (!gepSync.anchor) {
        captureCurrentViewAsSyncAnchor();
      } else {
        applyGepSyncCamera();
      }
      showToast(
        gepSync.kmlData
          ? `Đã khóa khung theo viền ảnh GEP (${gepSync.imgW}×${gepSync.imgH}) và đồng bộ vị trí!`
          : `Đã khóa tỷ lệ khung theo ảnh GEP (${gepSync.imgW}×${gepSync.imgH}) — dán KML để bay tới đúng vị trí!`,
        3600
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      showToast('Không thể đọc file ảnh này.');
    };
    img.src = url;
  }

  function applySyncKmlText(rawText) {
    if (!GepSync) return;
    const statusEl = document.getElementById('syncKmlStatus');
    const parsed = GepSync.parseGepKml(rawText);
    if (!parsed) {
      if (rawText.trim().length > 0) {
        statusEl.className = 'sync-kml-status warn';
        statusEl.textContent =
          '⚠ Chưa nhận ra KML hoặc tọa độ "lat, lng, range". Hãy click đúng vào mục "Untitled Placemark" trong cột Places của GEP → chuột phải chọn Snapshot View → Copy.';
      }
      return;
    }

    if (parsed.emptyKmlWrapper) {
      statusEl.className = 'sync-kml-status warn';
      statusEl.textContent =
        '⚠ Đoạn KML vừa dán bị trống tọa độ (có thể bạn vừa Copy nhầm vùng bản đồ hoặc thư mục trống). Trong cột Places bên trái GEP, hãy chuột phải đúng vào "Untitled Placemark" → chọn "Snapshot View" → rồi chọn "Copy" và dán lại!';
      return;
    }

    gepSync.kmlData = parsed;
    if (parsed.missingRange) {
      // Point-only KML: fly to exact center and keep current ground width so user can dial Zoom or Snapshot View
      const r = getCropRect();
      const curGroundW = map ? GepSync.groundWidthForZoom(parsed.lat, map.getZoom(), r.width) : 2000;
      gepSync.anchor = {
        lng: parsed.lng,
        lat: parsed.lat,
        baseGroundW: curGroundW,
        baseBearing: 0
      };
      resetGepFineSlidersOnly();
      gepSync.lockMap = false;
      document.getElementById('syncLockMap').checked = false;
      statusEl.className = 'sync-kml-status warn';
      statusEl.textContent =
        `✓ Đã bay tới tâm ${parsed.lat.toFixed(5)}, ${parsed.lng.toFixed(5)} (chưa có <LookAt>/range). Chuột phải ghim trong GEP chọn "Snapshot View" rồi Copy lại để tự khớp luôn độ Zoom!`;
      activateGepSyncMode();
      applyGepSyncCamera();
      return;
    }

    const groundW = GepSync.computeGroundWidthMeters(parsed);
    gepSync.anchor = {
      lng: parsed.lng,
      lat: parsed.lat,
      baseGroundW: groundW,
      baseBearing: parsed.heading || 0
    };
    resetGepFineSlidersOnly();

    // Auto-lock mouse once exact KML coordinates are loaded so user refines cleanly via sliders
    gepSync.lockMap = true;
    document.getElementById('syncLockMap').checked = true;

    const wStr = groundW >= 1000 ? `${(groundW / 1000).toFixed(2)} km` : `${Math.round(groundW)} m`;
    if (Math.abs(parsed.tilt || 0) > 2.5) {
      statusEl.className = 'sync-kml-status warn';
      statusEl.textContent =
        `⚠ Đã bay tới ${parsed.lat.toFixed(5)}, ${parsed.lng.toFixed(5)} (rộng ~${wStr}), nhưng KML đang bị nghiêng ${parsed.tilt.toFixed(1)}° — nên bấm R/U trong GEP rồi lưu lại để khớp phẳng 100%!`;
    } else {
      statusEl.className = 'sync-kml-status ok';
      statusEl.textContent =
        `✓ Khớp ${parsed.sourceType}: Tâm ${parsed.lat.toFixed(5)}, ${parsed.lng.toFixed(5)} • Rộng ~${wStr} • Góc ${(parsed.heading || 0).toFixed(1)}°`;
    }

    activateGepSyncMode();
    applyGepSyncCamera();
    showToast(`Đã phóng tới đúng vị trí & tỉ lệ Google Earth Pro (rộng ~${wStr})!`, 3200);
  }

  function initGepReverseSync() {
    const imgDrop = document.getElementById('syncImgDrop');
    const imgInput = document.getElementById('syncImgInput');
    const kmlInput = document.getElementById('syncKmlInput');
    const kmlFileBtn = document.getElementById('syncKmlFileBtn');
    const kmlFileInput = document.getElementById('syncKmlFileInput');

    imgDrop.addEventListener('click', (e) => {
      if (e.target.id === 'syncImgChangeBtn') {
        imgInput.click();
        return;
      }
      imgInput.click();
    });

    imgInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files[0]) {
        loadSyncGepImage(e.target.files[0]);
        imgInput.value = '';
      }
    });

    ['dragenter', 'dragover'].forEach((ev) => {
      imgDrop.addEventListener(ev, (e) => {
        e.preventDefault();
        imgDrop.classList.add('dragover');
      });
    });
    ['dragleave', 'drop'].forEach((ev) => {
      imgDrop.addEventListener(ev, (e) => {
        e.preventDefault();
        imgDrop.classList.remove('dragover');
      });
    });
    imgDrop.addEventListener('drop', (e) => {
      const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
      for (const f of files) {
        if (f.type.startsWith('image/')) {
          loadSyncGepImage(f);
        } else if (/\.(kml|xml|txt)$/i.test(f.name)) {
          f.text().then((txt) => {
            kmlInput.value = txt;
            applySyncKmlText(txt);
          });
        }
      }
    });

    // KML Paste / Input / File Drop
    let kmlDebounce = null;
    kmlInput.addEventListener('input', () => {
      clearTimeout(kmlDebounce);
      kmlDebounce = setTimeout(() => applySyncKmlText(kmlInput.value), 180);
    });
    kmlInput.addEventListener('paste', () => {
      setTimeout(() => applySyncKmlText(kmlInput.value), 30);
    });

    kmlFileBtn.addEventListener('click', () => kmlFileInput.click());
    kmlFileInput.addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      f.text().then((txt) => {
        kmlInput.value = txt;
        applySyncKmlText(txt);
      });
      kmlFileInput.value = '';
    });

    // Clear GEP Sync Mode
    document.getElementById('gepSyncClearBtn').addEventListener('click', clearGepSyncMode);

    // Map interaction lock checkbox
    document.getElementById('syncLockMap').addEventListener('change', (e) => {
      gepSync.lockMap = e.target.checked;
      if (gepSync.lockMap && gepSync.active) {
        // Re-capture anchor if user just panned freely before re-locking
        captureCurrentViewAsSyncAnchor();
      }
      setMapInteractionLock(gepSync.active && gepSync.lockMap);
      showToast(
        gepSync.lockMap
          ? 'Đã khóa chuột bản đồ — tinh chỉnh mượt bằng thanh kéo.'
          : 'Đã mở khóa chuột — bạn có thể kéo/zoom trực tiếp trên bản đồ.'
      );
    });

    // Fine Zoom slider + micro step buttons
    const syncZoomSlider = document.getElementById('syncFineZoom');
    const syncZoomVal = document.getElementById('syncFineZoomVal');
    const setFineZoom = (val) => {
      const clamped = Math.max(-0.6, Math.min(0.6, Number(val) || 0));
      gepSync.fineZoom = clamped;
      syncZoomSlider.value = String(clamped);
      syncZoomVal.textContent = `${clamped >= 0 ? '+' : ''}${clamped.toFixed(3)}`;
      if (!gepSync.anchor) captureCurrentViewAsSyncAnchor();
      applyGepSyncCamera();
    };
    syncZoomSlider.addEventListener('input', (e) => setFineZoom(e.target.value));
    document.getElementById('syncZoomDecBtn').addEventListener('click', () => setFineZoom(gepSync.fineZoom - 0.005));
    document.getElementById('syncZoomIncBtn').addEventListener('click', () => setFineZoom(gepSync.fineZoom + 0.005));
    document.getElementById('syncZoomResetBtn').addEventListener('click', () => setFineZoom(0));

    // Fine X / Y screen shifts
    document.getElementById('syncShiftX').addEventListener('input', (e) => {
      const pct = Number(e.target.value) || 0;
      gepSync.shiftXFrac = pct / 100;
      document.getElementById('syncShiftXVal').textContent = `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
      if (!gepSync.anchor) captureCurrentViewAsSyncAnchor();
      applyGepSyncCamera();
    });
    document.getElementById('syncShiftY').addEventListener('input', (e) => {
      const pct = Number(e.target.value) || 0;
      gepSync.shiftYFrac = pct / 100;
      document.getElementById('syncShiftYVal').textContent = `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`;
      if (!gepSync.anchor) captureCurrentViewAsSyncAnchor();
      applyGepSyncCamera();
    });

    // Fine rotation
    document.getElementById('syncFineBearing').addEventListener('input', (e) => {
      const deg = Number(e.target.value) || 0;
      gepSync.fineBearing = deg;
      document.getElementById('syncFineBearingVal').textContent = `${deg >= 0 ? '+' : ''}${deg.toFixed(1)}°`;
      if (!gepSync.anchor) captureCurrentViewAsSyncAnchor();
      applyGepSyncCamera();
    });

    document.getElementById('syncResetAllOffsetsBtn').addEventListener('click', () => {
      resetGepFineSlidersOnly();
      applyGepSyncCamera();
    });

    // Ghost overlay opacity & blend mode
    document.getElementById('syncGhostOpacity').addEventListener('input', (e) => {
      gepSync.ghostOpacity = Number(e.target.value) || 0;
      gepSync.ghostVisible = gepSync.ghostOpacity > 0;
      document.getElementById('syncGhostOpacityVal').textContent = `${gepSync.ghostOpacity}%`;
      updateGepGhostOverlay();
    });
    document.getElementById('syncGhostBlend').addEventListener('change', (e) => {
      gepSync.ghostBlend = e.target.value;
      updateGepGhostOverlay();
    });

    // Quick HUD toggle for GEP ghost overlay (accessible even while editing road styles in Tab 2!)
    document.getElementById('hudGepGhostBtn').addEventListener('click', () => {
      gepSync.ghostVisible = !gepSync.ghostVisible;
      updateGepGhostOverlay();
    });

    // Re-anchor current map center/zoom as zero reference
    document.getElementById('syncReanchorBtn').addEventListener('click', () => {
      captureCurrentViewAsSyncAnchor();
      showToast('Đã ghi nhớ vị trí & zoom hiện tại làm mốc 0.');
    });
  }

  // ==================== BOOTSTRAP ====================
  document.addEventListener('DOMContentLoaded', () => {
    renderPresetCards();
    syncAllControlsFromConfig();
    bindAllControls();
    initSearch();
    initExportModal();
    initGepReverseSync();
    initGepAlignerModal();
    initMap();
  });
})();
