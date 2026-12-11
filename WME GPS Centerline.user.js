// ==UserScript==
// @name         WME GPS Centerline
// @namespace    https://github.com/Autotourist/
// @version      2026.12.11.1
// @license      GPL-3.0-or-later
// @description  Draws smooth striped centerlines along the densest GPS point streams for selected or visible WME segments
// @author       Autotourist
// @match        https://*.waze.com/*/editor*
// @match        https://*.waze.com/editor*
// @grant        GM_xmlhttpRequest
// @connect      waze.com
// @icon         data:image/svg+xml;charset=utf-8,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' rx='14' fill='%231e88e5'/><text x='32' y='34' dominant-baseline='central' text-anchor='middle' fill='white' font-family='sans-serif' font-size='34' font-weight='bold'>Ат</text></svg>
// ==/UserScript==

(function () {
    'use strict';

    const LAYER_NAME = 'WME_GPS_Centerline_Layer';
    const ORIGIN_SHIFT = 20037508.342789244;
    const STORAGE_BASE_URL_KEY = 'wme_gps_cl_base_url';
    const STORAGE_SETTINGS_KEY = 'wme_gps_cl_settings';

    // Щадящие ограничения для защиты от бана / 429
    const MAX_TILES_PER_RUN = 36;
    const MAX_CONCURRENT_REQUESTS = 2;
    const REQUEST_DELAY_MIN_MS = 120;
    const REQUEST_DELAY_MAX_MS = 180;
    const MAX_CACHE_TILES = 200;
    const MIN_AUTOSCAN_ZOOM = 18;
    const MIN_TILE_FALLBACK_ZOOM = 17;
    const MIN_TURNING_RADIUS_M = 4.5;

    // Пороги точности (ниже них линия считается сомнительной)
    const CONFIDENT_MIN_COVERAGE = 0.25;    // мин. 25% длины сегмента с реальными точками GPS
    const CONFIDENT_MIN_SLICES = 2;         // мин. 2 валидных среза
    const CONFIDENT_MIN_AVG_DENSITY = 2.8;  // мин. средняя плотность пикселей в пике

    // Параметры умной стыковки перекрёстков, колец и склейки авто-скана
    const MAX_SNAP_DIST_M = 6.5;
    const MAX_RB_SNAP_DIST_M = 20.0;
    const SNAP_BLEND_LEN_M = 18.0;
    const MAX_CHAIN_TURN_ANGLE_DEG = 40;

    // Типы дорог для авто-скана:
    // Основные: 1=Street, 2=Primary, 3=Freeway, 4=Ramp, 6=Major Hwy, 7=Minor Hwy
    // Дополнительные: 8=Off-road/Dirt, 17=Private, 20=Parking Lot, 22=Narrow Street
    const AUTOSCAN_MAIN_ROAD_TYPES = new Set([1, 2, 3, 4, 6, 7]);
    const AUTOSCAN_EXTRA_ROAD_TYPES = new Set([8, 17, 20, 22]);

    let vectorLayer = null;
    let isRunning = false;
    let lastRenderedData = null; // { two: [...], avg: [...] } для мгновенного переключения режима
    let detectedBaseUrl = localStorage.getItem(STORAGE_BASE_URL_KEY) || null;
    let toastTimer = null;
    const tileCache = new Map(); // url -> { width, height, data }

    // --- Локализация (RU / EN) ---
    const isRu = (navigator.language || navigator.userLanguage || 'en').toLowerCase().startsWith('ru');
    const L = isRu ? {
        ready: 'Готов к работе',
        secDisplay: 'Отображение (сразу)',
        secAnalysis: 'Параметры анализа',
        corridor: 'Коридор поиска:',
        smoothing: 'Сглаживание:',
        lineWidth: 'Толщина линий:',
        twoWayMode: 'Двусторонние дороги:',
        modeTwo: 'Две линии',
        modeAvg: 'Усреднённая',
        meters: 'м',
        px: 'px',
        btnRun: 'Построить',
        btnAutoScan: 'Авто-скан экрана',
        includeExtraRoads: 'Вкл. грунтовки, частные и парковки',
        showDoubtful: 'Показывать сомнительные линии',
        btnClear: 'Очистить',
        resetTitle: 'Сбросить настройки по умолчанию',
        resetDone: 'Настройки сброшены',
        dirLine: 'Направленные (→)',
        avg: 'Усреднённая (↔)',
        calibration: 'Калибровка цвета GPS',
        hueOffset: 'Сдвиг Hue:',
        hueTol: 'Допуск Hue (±):',
        hueInvert: 'Инвертировать круг цветов',
        cleared: 'Линии очищены',
        errSelect: 'Выберите один или несколько последовательных сегментов!',
        errGps: 'Включите слой GPS в WME и слегка сдвиньте карту',
        errZoom: `Приблизьте карту для авто-скана (нужен зум ≥ ${MIN_AUTOSCAN_ZOOM})`,
        errNoVisibleSegs: 'На экране нет подходящих дорог для сканирования',
        errRateLimit: 'Лимит запросов Waze (429). Подождите минуту',
        warnDisconnected: (skipped) => `Выбраны несвязанные сегменты (пропущено: ${skipped}). Построена только первая непрерывная цепочка.`,
        loadingTiles: (done, total) => `Загрузка тайлов: ${done} из ${total}...`,
        errTiles: 'Не удалось загрузить тайлы GPS',
        analyzing: 'Анализ потоков GPS...',
        done: (n, hidden) => hidden > 0 ? `Построено: ${n} (сомнительных скрыто: ${hidden})` : `Готово! Построено линий: ${n}`,
        notFound: 'Потоки GPS не найдены в выбранном коридоре'
    } : {
        ready: 'Ready',
        secDisplay: 'Display (real-time)',
        secAnalysis: 'Analysis parameters',
        corridor: 'Search corridor:',
        smoothing: 'Smoothing:',
        lineWidth: 'Line width:',
        twoWayMode: 'Two-way roads:',
        modeTwo: 'Two lines',
        modeAvg: 'Averaged',
        meters: 'm',
        px: 'px',
        btnRun: 'Build',
        btnAutoScan: 'Auto-scan screen',
        includeExtraRoads: 'Include dirt, private & parking',
        showDoubtful: 'Show doubtful lines',
        btnClear: 'Clear',
        resetTitle: 'Reset settings to defaults',
        resetDone: 'Settings reset to defaults',
        dirLine: 'Directional (→)',
        avg: 'Averaged (↔)',
        calibration: 'GPS Color Calibration',
        hueOffset: 'Hue offset:',
        hueTol: 'Hue tolerance (±):',
        hueInvert: 'Invert color wheel',
        cleared: 'Lines cleared',
        errSelect: 'Select one or more connected segments!',
        errGps: 'Enable the GPS layer in WME and pan the map slightly',
        errZoom: `Zoom in for Auto-scan (zoom ≥ ${MIN_AUTOSCAN_ZOOM} required)`,
        errNoVisibleSegs: 'No drivable roads found on screen',
        errRateLimit: 'Waze rate limit (429). Please wait a moment',
        warnDisconnected: (skipped) => `Disconnected segments selected (skipped: ${skipped}). Only the first continuous chain was built.`,
        loadingTiles: (done, total) => `Loading tiles: ${done} / ${total}...`,
        errTiles: 'Failed to load GPS tiles',
        analyzing: 'Analyzing GPS streams...',
        done: (n, hidden) => hidden > 0 ? `Built: ${n} (doubtful hidden: ${hidden})` : `Done! Lines built: ${n}`,
        notFound: 'No GPS streams found in the search corridor'
    };

    const DEFAULT_SETTINGS = {
        corridorMeters: 7,
        smoothMeters: 50,
        lineWidth: 9,
        twoWayMode: 'two',
        includeExtraRoads: false,
        showDoubtful: false,
        stepMeters: 2.5,
        hueTolerance: 35,
        hueOffset: 0,
        hueInvert: false,
        minDensity: 2
    };

    const settings = { ...DEFAULT_SETTINGS };

    // --- Загрузка и сохранение настроек в localStorage ---
    function loadSettings() {
        try {
            const raw = localStorage.getItem(STORAGE_SETTINGS_KEY);
            if (!raw) return;
            const saved = JSON.parse(raw);
            if (typeof saved.corridorMeters === 'number') settings.corridorMeters = Math.max(3, Math.min(40, saved.corridorMeters));
            if (typeof saved.smoothMeters === 'number') settings.smoothMeters = Math.max(5, Math.min(50, saved.smoothMeters));
            if (typeof saved.lineWidth === 'number') settings.lineWidth = Math.max(2, Math.min(12, saved.lineWidth));
            if (saved.twoWayMode === 'two' || saved.twoWayMode === 'avg') settings.twoWayMode = saved.twoWayMode;
            if (typeof saved.includeExtraRoads === 'boolean') settings.includeExtraRoads = saved.includeExtraRoads;
            if (typeof saved.showDoubtful === 'boolean') settings.showDoubtful = saved.showDoubtful;
            if (typeof saved.hueOffset === 'number') settings.hueOffset = Math.max(0, Math.min(355, saved.hueOffset));
            if (typeof saved.hueTolerance === 'number') settings.hueTolerance = Math.max(15, Math.min(60, saved.hueTolerance));
            if (typeof saved.hueInvert === 'boolean') settings.hueInvert = saved.hueInvert;
        } catch (e) {}
    }

    function saveSettings() {
        try {
            localStorage.setItem(STORAGE_SETTINGS_KEY, JSON.stringify({
                corridorMeters: settings.corridorMeters,
                smoothMeters: settings.smoothMeters,
                lineWidth: settings.lineWidth,
                twoWayMode: settings.twoWayMode,
                includeExtraRoads: settings.includeExtraRoads,
                showDoubtful: settings.showDoubtful,
                hueOffset: settings.hueOffset,
                hueTolerance: settings.hueTolerance,
                hueInvert: settings.hueInvert
            }));
        } catch (e) {}
    }

    // --- Всплывающие уведомления поверх карты (Toast) ---
    function showToast(message, type = 'info', durationMs = 4500) {
        let container = document.getElementById('gps-cl-toast-container');
        if (!container) {
            container = document.createElement('div');
            container.id = 'gps-cl-toast-container';
            Object.assign(container.style, {
                position: 'fixed',
                top: '62px',
                left: '50%',
                transform: 'translateX(-50%)',
                zIndex: '100000',
                pointerEvents: 'none',
                maxWidth: '460px',
                width: 'calc(100% - 40px)',
                display: 'flex',
                justifyContent: 'center'
            });
            document.body.appendChild(container);
        }

        const themes = {
            error:   { bg: '#d93025', icon: '⛔' },
            warning: { bg: '#e37400', icon: '⚠️' },
            success: { bg: '#188038', icon: '✅' },
            info:    { bg: '#1a73e8', icon: 'ℹ️' }
        };
        const t = themes[type] || themes.info;

        container.innerHTML = '';
        const toast = document.createElement('div');
        Object.assign(toast.style, {
            background: t.bg,
            color: '#ffffff',
            padding: '10px 16px',
            borderRadius: '8px',
            boxShadow: '0 4px 16px rgba(0, 0, 0, 0.35)',
            fontSize: '13px',
            fontWeight: '600',
            lineHeight: '1.35',
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            pointerEvents: 'auto',
            cursor: 'pointer',
            opacity: '0',
            transform: 'translateY(-8px)',
            transition: 'opacity 0.2s ease, transform 0.2s ease'
        });
        toast.innerHTML = `<span style="font-size:15px; flex-shrink:0;">${t.icon}</span><span>${message}</span>`;

        const dismiss = () => {
            toast.style.opacity = '0';
            toast.style.transform = 'translateY(-8px)';
            setTimeout(() => { if (toast.parentNode) toast.remove(); }, 220);
        };
        toast.addEventListener('click', dismiss);

        container.appendChild(toast);
        requestAnimationFrame(() => {
            toast.style.opacity = '1';
            toast.style.transform = 'translateY(0)';
        });

        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(dismiss, durationMs);
    }

    // --- Заметный статус-баннер с прогресс-баром в панели ---
    function setStatus(text, type = 'neutral', progress = null) {
        const banner = document.getElementById('gps-cl-status-banner');
        const textEl = document.getElementById('gps-cl-status-text');
        const iconEl = document.getElementById('gps-cl-status-icon');
        const barEl = document.getElementById('gps-cl-progress-bar');
        if (!banner || !textEl || !iconEl || !barEl) return;

        const styles = {
            neutral: { bg: '#f4f5f7', border: '#c1c7d0', color: '#42526e', icon: '•' },
            info:    { bg: '#e8f0fe', border: '#1a73e8', color: '#174ea6', icon: '⏳' },
            success: { bg: '#e6f4ea', border: '#188038', color: '#137333', icon: '✅' },
            warning: { bg: '#fef7e0', border: '#e37400', color: '#b06000', icon: '⚠️' },
            error:   { bg: '#fce8e6', border: '#d93025', color: '#c5221f', icon: '⛔' }
        };
        const s = styles[type] || styles.neutral;

        banner.style.background = s.bg;
        banner.style.borderLeftColor = s.border;
        textEl.style.color = s.color;
        iconEl.textContent = s.icon;
        textEl.textContent = text;

        if (typeof progress === 'number' && progress >= 0 && progress <= 1) {
            barEl.style.display = 'block';
            barEl.style.width = `${Math.round(progress * 100)}%`;
            barEl.style.background = s.border;
        } else {
            barEl.style.display = 'none';
            barEl.style.width = '0%';
        }
    }

    // --- Перехват URL тайлов GPS в реальном времени ---
    function startTileObserver() {
        const extractBase = (url) => {
            const match = url && url.match(/^(https:\/\/[^/]+\/[^/]+\/editor\/gps)\/\d+\/\d+\/\d+\/tile\.png/i);
            if (match && match[1] !== detectedBaseUrl) {
                detectedBaseUrl = match[1];
                try { localStorage.setItem(STORAGE_BASE_URL_KEY, detectedBaseUrl); } catch (e) {}
            }
        };

        try {
            performance.getEntriesByType('resource').forEach(r => extractBase(r.name));
        } catch (e) {}

        if (typeof PerformanceObserver !== 'undefined') {
            try {
                const observer = new PerformanceObserver((list) => {
                    list.getEntries().forEach(r => extractBase(r.name));
                });
                observer.observe({ entryTypes: ['resource'] });
            } catch (e) {}
        }
    }

    // --- Инициализация ---
    function bootstrap() {
        loadSettings();
        startTileObserver();
        if (
            typeof W === 'undefined' ||
            !W.map ||
            !W.model ||
            !W.selectionManager ||
            !W.userscripts ||
            typeof OpenLayers === 'undefined'
        ) {
            setTimeout(bootstrap, 500);
            return;
        }
        initLayer();
        initSidebarTab();
    }

    function initLayer() {
        vectorLayer = new OpenLayers.Layer.Vector(LAYER_NAME, {
            displayInLayerSwitcher: false,
            uniqueName: '__wme_gps_centerline'
        });
        W.map.addLayer(vectorLayer);
        vectorLayer.setZIndex(9999);
        if (vectorLayer.div) {
            vectorLayer.div.style.pointerEvents = 'none';
        }
    }

    function updateTwoWayToggleUI() {
        const btnTwo = document.getElementById('gps-cl-mode-two');
        const btnAvg = document.getElementById('gps-cl-mode-avg');
        if (!btnTwo || !btnAvg) return;

        const isTwo = settings.twoWayMode === 'two';

        btnTwo.style.background = isTwo ? '#0055ff' : '#f2f2f2';
        btnTwo.style.color = isTwo ? '#ffffff' : '#555555';
        btnTwo.style.fontWeight = isTwo ? '600' : '400';

        btnAvg.style.background = !isTwo ? '#ff3b00' : '#f2f2f2';
        btnAvg.style.color = !isTwo ? '#ffffff' : '#555555';
        btnAvg.style.fontWeight = !isTwo ? '600' : '400';
    }

    function applySettingsToUI() {
        const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val; };
        const setChk = (id, val) => { const el = document.getElementById(id); if (el) el.checked = val; };
        const setTxt = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };

        setVal('gps-cl-corridor', settings.corridorMeters);
        setTxt('gps-cl-corridor-val', `${settings.corridorMeters} ${L.meters}`);
        setVal('gps-cl-smooth', settings.smoothMeters);
        setTxt('gps-cl-smooth-val', `${settings.smoothMeters} ${L.meters}`);
        setVal('gps-cl-width', settings.lineWidth);
        setTxt('gps-cl-width-val', `${settings.lineWidth} ${L.px}`);
        setChk('gps-cl-extra-roads', settings.includeExtraRoads);
        setChk('gps-cl-show-doubtful', settings.showDoubtful);
        setVal('gps-cl-offset', settings.hueOffset);
        setTxt('gps-cl-offset-val', `${settings.hueOffset}°`);
        setVal('gps-cl-tol', settings.hueTolerance);
        setTxt('gps-cl-tol-val', `${settings.hueTolerance}°`);
        setChk('gps-cl-invert', settings.hueInvert);
        updateTwoWayToggleUI();
    }

    // --- Интерфейс во вкладке скриптов WME ---
    async function initSidebarTab() {
        const { tabLabel, tabPane } = W.userscripts.registerSidebarTab('wme-gps-centerline');
        tabLabel.innerText = 'GPS Centerline';
        tabLabel.title = 'WME GPS Centerline';

        tabPane.innerHTML = `
            <div style="padding: 8px 4px; font-size: 12px; color: #3d3d3d;">
                <!-- Шапка -->
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:10px; padding-bottom:6px; border-bottom:1px solid #e0e0e0;">
                    <span style="font-weight:700; font-size:13px;">GPS Centerline</span>
                    <button id="gps-cl-reset" type="button" title="${L.resetTitle}" style="background:none; border:1px solid #d0d0d0; border-radius:4px; padding:2px 6px; font-size:11px; color:#555; cursor:pointer;">↺</button>
                </div>

                <!-- Блок 1: Основные действия -->
                <div style="margin-bottom:8px;">
                    <div style="display:flex; gap:6px; margin-bottom:6px;">
                        <button id="gps-cl-run" style="flex:1; padding:8px; background:#0099ff; color:#fff; border:none; border-radius:5px; cursor:pointer; font-weight:600; font-size:12px; transition:opacity 0.15s, background 0.15s;">${L.btnRun}</button>
                        <button id="gps-cl-clear" style="padding:8px 12px; background:#e8e8e8; color:#333; border:1px solid #ccc; border-radius:5px; cursor:pointer; font-weight:500; font-size:12px;">${L.btnClear}</button>
                    </div>
                    <button id="gps-cl-autoscan" style="width:100%; padding:8px; background:#1e8e3e; color:#fff; border:none; border-radius:5px; cursor:pointer; font-weight:600; font-size:12px; transition:opacity 0.15s, background 0.15s;">${L.btnAutoScan}</button>
                    <label style="display:flex; align-items:center; gap:6px; margin-top:6px; font-size:11px; color:#555; cursor:pointer; user-select:none;">
                        <input id="gps-cl-extra-roads" type="checkbox" ${settings.includeExtraRoads ? 'checked' : ''} style="margin:0; cursor:pointer;">
                        <span>${L.includeExtraRoads}</span>
                    </label>
                </div>

                <!-- Статус-баннер + прогресс -->
                <div id="gps-cl-status-banner" style="position:relative; overflow:hidden; margin-bottom:12px; padding:7px 9px; border-radius:5px; border-left:4px solid #c1c7d0; background:#f4f5f7; display:flex; align-items:flex-start; gap:6px; font-size:11.5px; line-height:1.35;">
                    <span id="gps-cl-status-icon" style="flex-shrink:0;">•</span>
                    <span id="gps-cl-status-text" style="color:#42526e; font-weight:500; word-break:break-word;">${L.ready}</span>
                    <div id="gps-cl-progress-bar" style="display:none; position:absolute; left:0; bottom:0; height:3px; width:0%; background:#1a73e8; transition:width 0.15s;"></div>
                </div>

                <!-- Блок 2: Отображение в реальном времени -->
                <div style="background:#f8f9fa; border:1px solid #e4e6e8; border-radius:6px; padding:8px; margin-bottom:10px;">
                    <div style="font-size:10.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.4px; color:#777; margin-bottom:8px;">${L.secDisplay}</div>

                    <div style="margin-bottom:8px;">
                        <label style="display:block; margin-bottom:4px; font-weight:500;">${L.twoWayMode}</label>
                        <div style="display:flex; border:1px solid #ccc; border-radius:4px; overflow:hidden; background:#f2f2f2;">
                            <button type="button" id="gps-cl-mode-two" style="flex:1; padding:6px 4px; border:none; border-right:1px solid #ccc; font-size:11px; cursor:pointer; transition:background 0.15s, color 0.15s;">${L.modeTwo}</button>
                            <button type="button" id="gps-cl-mode-avg" style="flex:1; padding:6px 4px; border:none; font-size:11px; cursor:pointer; transition:background 0.15s, color 0.15s;">${L.modeAvg}</button>
                        </div>
                    </div>

                    <div style="margin-bottom:8px;">
                        <label style="display:flex; justify-content:space-between; margin-bottom:3px; font-weight:500;">
                            <span>${L.lineWidth}</span>
                            <b id="gps-cl-width-val">${settings.lineWidth} ${L.px}</b>
                        </label>
                        <input id="gps-cl-width" type="range" min="2" max="12" step="1" value="${settings.lineWidth}" style="width:100%; cursor:pointer;">
                    </div>

                    <label style="display:flex; align-items:center; gap:6px; margin-bottom:8px; font-size:11px; color:#444; cursor:pointer; user-select:none;">
                        <input id="gps-cl-show-doubtful" type="checkbox" ${settings.showDoubtful ? 'checked' : ''} style="margin:0; cursor:pointer;">
                        <span>${L.showDoubtful}</span>
                    </label>

                    <div style="font-size:11px; color:#555; display:flex; flex-wrap:wrap; gap:10px; padding-top:6px; border-top:1px solid #e4e6e8;">
                        <span><span style="color:#0055ff; font-size:13px;">■</span> ${L.dirLine}</span>
                        <span><span style="color:#ff3b00; font-size:13px;">■</span> ${L.avg}</span>
                    </div>
                </div>

                <!-- Блок 3: Параметры анализа -->
                <div style="background:#f8f9fa; border:1px solid #e4e6e8; border-radius:6px; padding:8px; margin-bottom:10px;">
                    <div style="font-size:10.5px; font-weight:700; text-transform:uppercase; letter-spacing:0.4px; color:#777; margin-bottom:8px;">${L.secAnalysis}</div>

                    <div style="margin-bottom:8px;">
                        <label style="display:flex; justify-content:space-between; margin-bottom:3px; font-weight:500;">
                            <span>${L.corridor}</span>
                            <b id="gps-cl-corridor-val">${settings.corridorMeters} ${L.meters}</b>
                        </label>
                        <input id="gps-cl-corridor" type="range" min="3" max="40" step="1" value="${settings.corridorMeters}" style="width:100%; cursor:pointer;">
                    </div>

                    <div>
                        <label style="display:flex; justify-content:space-between; margin-bottom:3px; font-weight:500;">
                            <span>${L.smoothing}</span>
                            <b id="gps-cl-smooth-val">${settings.smoothMeters} ${L.meters}</b>
                        </label>
                        <input id="gps-cl-smooth" type="range" min="5" max="50" step="5" value="${settings.smoothMeters}" style="width:100%; cursor:pointer;">
                    </div>
                </div>

                <!-- Блок 4: Калибровка -->
                <details style="font-size:11px; color:#555; border-top:1px solid #e0e0e0; padding-top:8px;">
                    <summary style="cursor:pointer; outline:none; font-weight:600;">${L.calibration}</summary>
                    <div style="margin-top:8px;">
                        <label style="display:flex; justify-content:space-between;">
                            <span>${L.hueOffset}</span>
                            <span id="gps-cl-offset-val">${settings.hueOffset}°</span>
                        </label>
                        <input id="gps-cl-offset" type="range" min="0" max="355" step="5" value="${settings.hueOffset}" style="width:100%;">

                        <label style="display:flex; justify-content:space-between; margin-top:6px;">
                            <span>${L.hueTol}</span>
                            <span id="gps-cl-tol-val">${settings.hueTolerance}°</span>
                        </label>
                        <input id="gps-cl-tol" type="range" min="15" max="60" step="5" value="${settings.hueTolerance}" style="width:100%;">

                        <label style="display:flex; align-items:center; gap:6px; margin-top:8px; cursor:pointer;">
                            <input id="gps-cl-invert" type="checkbox" ${settings.hueInvert ? 'checked' : ''}>
                            <span>${L.hueInvert}</span>
                        </label>
                    </div>
                </details>
            </div>
        `;

        if (typeof W.userscripts.waitForElementConnected === 'function') {
            await W.userscripts.waitForElementConnected(tabPane);
        }

        updateTwoWayToggleUI();

        const setTwoWayMode = (mode) => {
            if (settings.twoWayMode === mode) return;
            settings.twoWayMode = mode;
            updateTwoWayToggleUI();
            saveSettings();
            if (!isRunning && lastRenderedData) {
                renderCurrentMode();
            }
        };

        tabPane.querySelector('#gps-cl-mode-two').addEventListener('click', () => setTwoWayMode('two'));
        tabPane.querySelector('#gps-cl-mode-avg').addEventListener('click', () => setTwoWayMode('avg'));

        tabPane.querySelector('#gps-cl-reset').addEventListener('click', () => {
            Object.assign(settings, DEFAULT_SETTINGS);
            saveSettings();
            applySettingsToUI();
            updateLayerThickness();
            if (!isRunning && lastRenderedData) renderCurrentMode();
            setStatus(L.resetDone, 'info');
            showToast(L.resetDone, 'info', 2500);
        });

        tabPane.querySelector('#gps-cl-corridor').addEventListener('input', (e) => {
            settings.corridorMeters = parseInt(e.target.value, 10);
            tabPane.querySelector('#gps-cl-corridor-val').textContent = `${settings.corridorMeters} ${L.meters}`;
            saveSettings();
        });
        tabPane.querySelector('#gps-cl-smooth').addEventListener('input', (e) => {
            settings.smoothMeters = parseInt(e.target.value, 10);
            tabPane.querySelector('#gps-cl-smooth-val').textContent = `${settings.smoothMeters} ${L.meters}`;
            saveSettings();
        });
        tabPane.querySelector('#gps-cl-width').addEventListener('input', (e) => {
            settings.lineWidth = parseInt(e.target.value, 10);
            tabPane.querySelector('#gps-cl-width-val').textContent = `${settings.lineWidth} ${L.px}`;
            saveSettings();
            updateLayerThickness();
        });
        tabPane.querySelector('#gps-cl-extra-roads').addEventListener('change', (e) => {
            settings.includeExtraRoads = e.target.checked;
            saveSettings();
        });
        tabPane.querySelector('#gps-cl-show-doubtful').addEventListener('change', (e) => {
            settings.showDoubtful = e.target.checked;
            saveSettings();
            if (!isRunning && lastRenderedData) {
                renderCurrentMode();
            }
        });
        tabPane.querySelector('#gps-cl-offset').addEventListener('input', (e) => {
            settings.hueOffset = parseInt(e.target.value, 10);
            tabPane.querySelector('#gps-cl-offset-val').textContent = `${settings.hueOffset}°`;
            saveSettings();
        });
        tabPane.querySelector('#gps-cl-tol').addEventListener('input', (e) => {
            settings.hueTolerance = parseInt(e.target.value, 10);
            tabPane.querySelector('#gps-cl-tol-val').textContent = `${settings.hueTolerance}°`;
            saveSettings();
        });
        tabPane.querySelector('#gps-cl-invert').addEventListener('change', (e) => {
            settings.hueInvert = e.target.checked;
            saveSettings();
        });

        tabPane.querySelector('#gps-cl-run').addEventListener('click', runAnalysis);
        tabPane.querySelector('#gps-cl-autoscan').addEventListener('click', runAutoScan);
        tabPane.querySelector('#gps-cl-clear').addEventListener('click', () => {
            lastRenderedData = null;
            clearVectorLayer();
            setStatus(L.cleared, 'neutral');
        });
    }

    function syncSettingsFromUI() {
        const corridorEl = document.getElementById('gps-cl-corridor');
        const smoothEl = document.getElementById('gps-cl-smooth');
        const widthEl = document.getElementById('gps-cl-width');
        const extraRoadsEl = document.getElementById('gps-cl-extra-roads');
        const showDoubtfulEl = document.getElementById('gps-cl-show-doubtful');
        const offsetEl = document.getElementById('gps-cl-offset');
        const tolEl = document.getElementById('gps-cl-tol');
        const invertEl = document.getElementById('gps-cl-invert');

        if (corridorEl) settings.corridorMeters = parseInt(corridorEl.value, 10);
        if (smoothEl) settings.smoothMeters = parseInt(smoothEl.value, 10);
        if (widthEl) settings.lineWidth = parseInt(widthEl.value, 10);
        if (extraRoadsEl) settings.includeExtraRoads = extraRoadsEl.checked;
        if (showDoubtfulEl) settings.showDoubtful = showDoubtfulEl.checked;
        if (offsetEl) settings.hueOffset = parseInt(offsetEl.value, 10);
        if (tolEl) settings.hueTolerance = parseInt(tolEl.value, 10);
        if (invertEl) settings.hueInvert = invertEl.checked;
        saveSettings();
    }

    function setActionButtonsDisabled(disabled) {
        const configs = [
            { id: 'gps-cl-run', activeBg: '#0099ff' },
            { id: 'gps-cl-autoscan', activeBg: '#1e8e3e' }
        ];
        for (const cfg of configs) {
            const btn = document.getElementById(cfg.id);
            if (!btn) continue;
            btn.disabled = disabled;
            btn.style.background = disabled ? '#9aa0a6' : cfg.activeBg;
            btn.style.opacity = disabled ? '0.55' : '1';
            btn.style.cursor = disabled ? 'not-allowed' : 'pointer';
            btn.style.pointerEvents = disabled ? 'none' : 'auto';
        }
    }

    function getArrowRadius(lineWidth) {
        return Math.max(7, Math.round(lineWidth * 1.45));
    }

    function updateLayerThickness() {
        if (!vectorLayer || !vectorLayer.features || vectorLayer.features.length === 0) return;
        const w = settings.lineWidth;
        const arrowR = getArrowRadius(w);

        for (const f of vectorLayer.features) {
            if (!f.style || !f.attributes) continue;
            if (f.attributes.role === 'border') {
                f.style.strokeWidth = w + 2;
            } else if (f.attributes.role === 'base' || f.attributes.role === 'dash') {
                f.style.strokeWidth = w;
            } else if (f.attributes.role === 'arrow') {
                f.style.pointRadius = arrowR;
            }
        }
        vectorLayer.redraw();
    }

    function clearVectorLayer() {
        if (!vectorLayer) return;
        if (typeof vectorLayer.destroyFeatures === 'function') {
            vectorLayer.destroyFeatures();
        } else {
            vectorLayer.removeAllFeatures();
        }
        vectorLayer.redraw();
    }

    function renderCurrentMode(warningMsg = null) {
        clearVectorLayer();
        if (!lastRenderedData) return;

        const allLines = settings.twoWayMode === 'avg' ? lastRenderedData.avg : lastRenderedData.two;
        let drawn = 0;
        let hidden = 0;

        for (const line of allLines) {
            if (line.isDoubtful && !settings.showDoubtful) {
                hidden++;
                continue;
            }
            drawLine(line.points, line.color1, line.color2, line.withArrows, line.isDoubtful);
            drawn++;
        }

        vectorLayer.setZIndex(9999);
        vectorLayer.redraw();

        if (drawn === 0 && hidden === 0) {
            setStatus(L.notFound, 'warning');
            showToast(L.notFound, 'warning');
        } else if (warningMsg) {
            setStatus(warningMsg, 'warning');
            showToast(warningMsg, 'warning', 5500);
        } else {
            setStatus(L.done(drawn, hidden), 'success');
        }
    }

    function lonLatTo3857(lon, lat) {
        const x = (lon * ORIGIN_SHIFT) / 180;
        let y = Math.log(Math.tan(((90 + lat) * Math.PI) / 360)) / (Math.PI / 180);
        y = (y * ORIGIN_SHIFT) / 180;
        return { x, y };
    }

    function getMapExtent3857() {
        let ext = null;
        if (W.map && W.map.olMap && typeof W.map.olMap.getExtent === 'function') {
            ext = W.map.olMap.getExtent();
        } else if (W.map && typeof W.map.getExtent === 'function') {
            ext = W.map.getExtent();
        }
        if (!ext) return null;

        let left, bottom, right, top;
        if (Array.isArray(ext) && ext.length >= 4) {
            [left, bottom, right, top] = ext;
        } else if (typeof ext.left === 'number') {
            ({ left, bottom, right, top } = ext);
        } else {
            return null;
        }

        if (Math.abs(left) <= 180 && Math.abs(right) <= 180 && Math.abs(top) <= 90 && Math.abs(bottom) <= 90) {
            const bl = lonLatTo3857(left, bottom);
            const tr = lonLatTo3857(right, top);
            return { left: bl.x, bottom: bl.y, right: tr.x, top: tr.y };
        }
        return { left, bottom, right, top };
    }

    function detectGpsTileConfig() {
        let baseUrl = detectedBaseUrl;

        if (!baseUrl) {
            const entries = performance.getEntriesByType('resource');
            for (let i = entries.length - 1; i >= 0; i--) {
                const match = entries[i].name.match(/^(https:\/\/[^/]+\/[^/]+\/editor\/gps)\/\d+\/\d+\/\d+\/tile\.png/i);
                if (match) {
                    baseUrl = match[1];
                    detectedBaseUrl = baseUrl;
                    try { localStorage.setItem(STORAGE_BASE_URL_KEY, baseUrl); } catch (e) {}
                    break;
                }
            }
        }

        if (!baseUrl) {
            const region = (W.app && typeof W.app.getAppRegionCode === 'function')
                ? W.app.getAppRegionCode()
                : 'row';
            const prefix = region === 'il' ? 'il-tiles' : (region === 'usa' ? 'tiles' : 'row-tiles');
            baseUrl = `https://www.waze.com/${prefix}/editor/gps`;
        }

        let zoom = 18;
        if (W.map && typeof W.map.getResolution === 'function') {
            const res = W.map.getResolution();
            if (res > 0) {
                const calcZoom = Math.round(Math.log2((2 * ORIGIN_SHIFT) / (256 * res)));
                zoom = Math.max(16, Math.min(20, calcZoom));
            }
        }

        return { baseUrl, zoom };
    }

    function getTilesForBounds(minX, minY, maxX, maxY, zoom, baseUrl) {
        const n = Math.pow(2, zoom);
        const tileSize = (2 * ORIGIN_SHIFT) / n;

        const minTx = Math.floor((minX + ORIGIN_SHIFT) / tileSize);
        const maxTx = Math.floor((maxX + ORIGIN_SHIFT) / tileSize);
        const minTy = Math.floor((ORIGIN_SHIFT - maxY) / tileSize);
        const maxTy = Math.floor((ORIGIN_SHIFT - minY) / tileSize);

        const tiles = [];
        for (let tx = minTx; tx <= maxTx; tx++) {
            for (let ty = minTy; ty <= maxTy; ty++) {
                const left = -ORIGIN_SHIFT + tx * tileSize;
                const right = left + tileSize;
                const top = ORIGIN_SHIFT - ty * tileSize;
                const bottom = top - tileSize;
                tiles.push({
                    url: `${baseUrl}/${zoom}/${tx}/${ty}/tile.png`,
                    bounds: { left, right, top, bottom }
                });
            }
        }
        return tiles;
    }

    function getNormalizedTilesForBounds(minX, minY, maxX, maxY, startZoom, baseUrl) {
        let z = startZoom;
        let tiles = getTilesForBounds(minX, minY, maxX, maxY, z, baseUrl);

        while (tiles.length > MAX_TILES_PER_RUN && z > MIN_TILE_FALLBACK_ZOOM) {
            z--;
            tiles = getTilesForBounds(minX, minY, maxX, maxY, z, baseUrl);
        }

        if (tiles.length > MAX_TILES_PER_RUN) {
            const cx = (minX + maxX) / 2;
            const cy = (minY + maxY) / 2;
            tiles.sort((a, b) => {
                const ax = (a.bounds.left + a.bounds.right) / 2 - cx;
                const ay = (a.bounds.bottom + a.bounds.top) / 2 - cy;
                const bx = (b.bounds.left + b.bounds.right) / 2 - cx;
                const by = (b.bounds.bottom + b.bounds.top) / 2 - cy;
                return (ax * ax + ay * ay) - (bx * bx + by * by);
            });
            tiles = tiles.slice(0, MAX_TILES_PER_RUN);
        }

        return tiles;
    }

    function orderSegmentsList(segs) {
        if (segs.length === 0) return [];
        if (segs.length === 1) {
            const s = segs[0];
            const rev = !s.attributes.fwdDirection && s.attributes.revDirection;
            return [{ seg: s, reversed: rev }];
        }

        const remaining = [...segs];
        const first = remaining.shift();
        const firstRev = !first.attributes.fwdDirection && first.attributes.revDirection;
        const chain = [{ seg: first, reversed: firstRev }];

        let added = true;
        while (remaining.length > 0 && added) {
            added = false;
            const head = chain[0];
            const tail = chain[chain.length - 1];

            const headNode = head.reversed ? head.seg.attributes.toNodeID : head.seg.attributes.fromNodeID;
            const tailNode = tail.reversed ? tail.seg.attributes.fromNodeID : tail.seg.attributes.toNodeID;

            for (let i = 0; i < remaining.length; i++) {
                const s = remaining[i];
                const fNode = s.attributes.fromNodeID;
                const tNode = s.attributes.toNodeID;

                if (fNode === tailNode) {
                    chain.push({ seg: s, reversed: false });
                    remaining.splice(i, 1);
                    added = true;
                    break;
                } else if (tNode === tailNode) {
                    chain.push({ seg: s, reversed: true });
                    remaining.splice(i, 1);
                    added = true;
                    break;
                } else if (tNode === headNode) {
                    chain.unshift({ seg: s, reversed: false });
                    remaining.splice(i, 1);
                    added = true;
                    break;
                } else if (fNode === headNode) {
                    chain.unshift({ seg: s, reversed: true });
                    remaining.splice(i, 1);
                    added = true;
                    break;
                }
            }
        }
        return chain;
    }

    function isChainClosedLoop(chain) {
        if (chain.length < 2) return false;
        const head = chain[0];
        const tail = chain[chain.length - 1];
        const headNode = head.reversed ? head.seg.attributes.toNodeID : head.seg.attributes.fromNodeID;
        const tailNode = tail.reversed ? tail.seg.attributes.fromNodeID : tail.seg.attributes.toNodeID;
        return headNode != null && headNode === tailNode;
    }

    function getOrderedSegments() {
        let selected = [];

        if (typeof W.selectionManager.getSelectedDataModelObjects === 'function') {
            selected = W.selectionManager.getSelectedDataModelObjects()
                .filter(obj => obj && obj.type === 'segment');
        }
        if (selected.length === 0 && typeof W.selectionManager.getSegmentSelection === 'function') {
            const segSel = W.selectionManager.getSegmentSelection();
            if (segSel && Array.isArray(segSel.segments)) {
                selected = segSel.segments;
            }
        }
        if (selected.length === 0 && typeof W.selectionManager.getSelectedFeatures === 'function') {
            selected = W.selectionManager.getSelectedFeatures()
                .map(f => f.model || f)
                .filter(obj => obj && obj.type === 'segment');
        }

        const chain = orderSegmentsList(selected);
        const skippedCount = Math.max(0, selected.length - chain.length);
        return { chain, skippedCount };
    }

    function getAllModelSegments() {
        return typeof W.model.segments.getObjectArray === 'function'
            ? W.model.segments.getObjectArray()
            : Object.values(W.model.segments.objects || {});
    }

    function getVisibleDrivableSegments(extent) {
        const allSegs = getAllModelSegments();

        return allSegs.filter(seg => {
            if (!seg || !seg.attributes) return false;
            const rt = seg.attributes.roadType;
            const allowedType = AUTOSCAN_MAIN_ROAD_TYPES.has(rt) ||
                (settings.includeExtraRoads && AUTOSCAN_EXTRA_ROAD_TYPES.has(rt));
            if (!allowedType) return false;
            if (!seg.attributes.fwdDirection && !seg.attributes.revDirection) return false;

            const geom = seg.getOLGeometry ? seg.getOLGeometry() : seg.geometry;
            if (!geom || !geom.components || geom.components.length < 2) return false;

            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
            for (const p of geom.components) {
                if (p.x < minX) minX = p.x;
                if (p.y < minY) minY = p.y;
                if (p.x > maxX) maxX = p.x;
                if (p.y > maxY) maxY = p.y;
            }
            return !(maxX < extent.left || minX > extent.right || maxY < extent.bottom || minY > extent.top);
        });
    }

    function sleep(ms) {
        return new Promise(resolve => setTimeout(resolve, ms));
    }

    function randomDelayMs() {
        return REQUEST_DELAY_MIN_MS + Math.floor(Math.random() * (REQUEST_DELAY_MAX_MS - REQUEST_DELAY_MIN_MS + 1));
    }

    function fetchTileData(url) {
        if (tileCache.has(url)) {
            return Promise.resolve({ status: 200, tileData: tileCache.get(url), fromCache: true });
        }

        return new Promise((resolve) => {
            GM_xmlhttpRequest({
                method: 'GET',
                url: url,
                responseType: 'blob',
                onload: (res) => {
                    if (res.status === 429) {
                        resolve({ status: 429, tileData: null, fromCache: false });
                        return;
                    }
                    if (res.status !== 200 || !res.response) {
                        resolve({ status: res.status, tileData: null, fromCache: false });
                        return;
                    }
                    const img = new Image();
                    const objUrl = URL.createObjectURL(res.response);
                    img.onload = () => {
                        URL.revokeObjectURL(objUrl);
                        const canvas = document.createElement('canvas');
                        canvas.width = img.width;
                        canvas.height = img.height;
                        const ctx = canvas.getContext('2d', { willReadFrequently: true });
                        ctx.drawImage(img, 0, 0);
                        const imgData = ctx.getImageData(0, 0, img.width, img.height);
                        const tileData = {
                            width: img.width,
                            height: img.height,
                            data: imgData.data
                        };

                        if (tileCache.size >= MAX_CACHE_TILES) {
                            const oldestKey = tileCache.keys().next().value;
                            tileCache.delete(oldestKey);
                        }
                        tileCache.set(url, tileData);
                        resolve({ status: 200, tileData, fromCache: false });
                    };
                    img.onerror = () => {
                        URL.revokeObjectURL(objUrl);
                        resolve({ status: 0, tileData: null, fromCache: false });
                    };
                    img.src = objUrl;
                },
                onerror: () => resolve({ status: 0, tileData: null, fromCache: false })
            });
        });
    }

    async function loadTilesThrottled(tilesToFetch, onProgress) {
        const loadedTiles = [];
        let rateLimited = false;
        let nextIndex = 0;
        let completed = 0;

        async function worker() {
            while (nextIndex < tilesToFetch.length && !rateLimited) {
                const tile = tilesToFetch[nextIndex++];
                const res = await fetchTileData(tile.url);
                completed++;
                if (typeof onProgress === 'function') {
                    onProgress(completed, tilesToFetch.length);
                }
                if (res.status === 429) {
                    rateLimited = true;
                    return;
                }
                if (res.tileData) {
                    loadedTiles.push({
                        bounds: tile.bounds,
                        width: res.tileData.width,
                        height: res.tileData.height,
                        data: res.tileData.data
                    });
                }
                if (!res.fromCache && nextIndex < tilesToFetch.length) {
                    await sleep(randomDelayMs());
                }
            }
        }

        const workers = [];
        const count = Math.min(MAX_CONCURRENT_REQUESTS, tilesToFetch.length);
        for (let i = 0; i < count; i++) {
            workers.push(worker());
        }
        await Promise.all(workers);

        return { loadedTiles, rateLimited };
    }

    function rgbToHsv(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        const d = max - min;
        let h = 0;
        const s = max === 0 ? 0 : d / max;
        const v = max;

        if (d !== 0) {
            switch (max) {
                case r: h = ((g - b) / d + (g < b ? 6 : 0)) * 60; break;
                case g: h = ((b - r) / d + 2) * 60; break;
                case b: h = ((r - g) / d + 4) * 60; break;
            }
        }
        return { h, s, v };
    }

    function angleDiff(a, b) {
        let d = Math.abs(a - b) % 360;
        return d > 180 ? 360 - d : d;
    }

    function azimuthToExpectedHue(azimuth) {
        let h = settings.hueInvert ? (360 - azimuth) : azimuth;
        return (h + settings.hueOffset + 360) % 360;
    }

    function getPixelHsvFromTiles(loadedTiles, x, y) {
        for (const t of loadedTiles) {
            if (x >= t.bounds.left && x <= t.bounds.right && y >= t.bounds.bottom && y <= t.bounds.top) {
                const px = Math.floor(((x - t.bounds.left) / (t.bounds.right - t.bounds.left)) * t.width);
                const py = Math.floor(((t.bounds.top - y) / (t.bounds.top - t.bounds.bottom)) * t.height);
                if (px < 0 || px >= t.width || py < 0 || py >= t.height) return null;
                const idx = (py * t.width + px) * 4;
                const a = t.data[idx + 3];
                if (a < 80) return null;
                return rgbToHsv(t.data[idx], t.data[idx + 1], t.data[idx + 2]);
            }
        }
        return null;
    }

    // --- Гибридная склейка сегментов в непрерывные цепочки для авто-скана ---
    function getSegmentExitVector(seg, atFromNode) {
        const geom = seg.getOLGeometry ? seg.getOLGeometry() : seg.geometry;
        const pts = geom.components;
        if (!pts || pts.length < 2) return null;

        let dx = 0, dy = 0;
        if (atFromNode) {
            for (let i = 1; i < pts.length; i++) {
                dx = pts[i].x - pts[0].x;
                dy = pts[i].y - pts[0].y;
                if (Math.hypot(dx, dy) >= 2.0 || i === pts.length - 1) break;
            }
        } else {
            const last = pts.length - 1;
            for (let i = last - 1; i >= 0; i--) {
                dx = pts[i].x - pts[last].x;
                dy = pts[i].y - pts[last].y;
                if (Math.hypot(dx, dy) >= 2.0 || i === 0) break;
            }
        }

        const len = Math.hypot(dx, dy);
        return len > 1e-3 ? { x: dx / len, y: dy / len } : null;
    }

    function estimateEndGpsDensity(seg, atFromNode, loadedTiles) {
        const geom = seg.getOLGeometry ? seg.getOLGeometry() : seg.geometry;
        const pts = geom.components;
        if (!pts || pts.length < 2) return 0;

        const pStart = atFromNode ? pts[0] : pts[pts.length - 1];
        const vec = getSegmentExitVector(seg, atFromNode);
        if (!vec) return 0;

        const ux = vec.x;
        const uy = vec.y;
        const nx = -uy;
        const ny = ux;

        const azOut = (Math.atan2(ux, uy) * 180 / Math.PI + 360) % 360;
        const azIn = (azOut + 180) % 360;
        const hueOut = azimuthToExpectedHue(azOut);
        const hueIn = azimuthToExpectedHue(azIn);

        const outAllowed = atFromNode ? seg.attributes.fwdDirection : seg.attributes.revDirection;
        const inAllowed = atFromNode ? seg.attributes.revDirection : seg.attributes.fwdDirection;

        let hits = 0;
        const maxDist = Math.min(12, Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y));
        const sampleDists = [maxDist * 0.25, maxDist * 0.55, maxDist * 0.85];
        const halfCor = Math.min(6, settings.corridorMeters);

        for (const d of sampleDists) {
            const cx = pStart.x + ux * d;
            const cy = pStart.y + uy * d;
            for (let lat = -halfCor; lat <= halfCor; lat += 1.0) {
                const hsv = getPixelHsvFromTiles(loadedTiles, cx + nx * lat, cy + ny * lat);
                if (!hsv || hsv.s < 0.25 || hsv.v < 0.18) continue;
                if ((outAllowed && angleDiff(hsv.h, hueOut) <= settings.hueTolerance) ||
                    (inAllowed && angleDiff(hsv.h, hueIn) <= settings.hueTolerance)) {
                    hits++;
                }
            }
        }
        return hits;
    }

    function buildAutoScanChains(normalSegs, loadedTiles, rbNodesSet) {
        if (normalSegs.length === 0) return [];

        const nodeToEnds = new Map();
        for (const seg of normalSegs) {
            const fNode = seg.attributes.fromNodeID;
            const tNode = seg.attributes.toNodeID;
            if (fNode != null && !rbNodesSet.has(fNode)) {
                if (!nodeToEnds.has(fNode)) nodeToEnds.set(fNode, []);
                nodeToEnds.get(fNode).push({ seg, atFromNode: true });
            }
            if (tNode != null && !rbNodesSet.has(tNode)) {
                if (!nodeToEnds.has(tNode)) nodeToEnds.set(tNode, []);
                nodeToEnds.get(tNode).push({ seg, atFromNode: false });
            }
        }

        const links = new Map();
        const densityCache = new Map();
        const getEndDensity = (end) => {
            const key = `${end.seg.attributes.id}:${end.atFromNode ? 'f' : 't'}`;
            if (!densityCache.has(key)) {
                densityCache.set(key, estimateEndGpsDensity(end.seg, end.atFromNode, loadedTiles));
            }
            return densityCache.get(key);
        };

        for (const ends of nodeToEnds.values()) {
            if (ends.length < 2) continue;

            const candidates = [];
            for (let i = 0; i < ends.length; i++) {
                for (let j = i + 1; j < ends.length; j++) {
                    const a = ends[i];
                    const b = ends[j];
                    if (a.seg === b.seg) continue;

                    const aTwo = !!(a.seg.attributes.fwdDirection && a.seg.attributes.revDirection);
                    const bTwo = !!(b.seg.attributes.fwdDirection && b.seg.attributes.revDirection);
                    if (aTwo !== bTwo) continue;

                    if (!aTwo) {
                        const aFlowsOut = a.atFromNode ? a.seg.attributes.fwdDirection : a.seg.attributes.revDirection;
                        const bFlowsOut = b.atFromNode ? b.seg.attributes.fwdDirection : b.seg.attributes.revDirection;
                        if (aFlowsOut === bFlowsOut) continue;
                    }

                    const vA = getSegmentExitVector(a.seg, a.atFromNode);
                    const vB = getSegmentExitVector(b.seg, b.atFromNode);
                    if (!vA || !vB) continue;

                    const dot = -(vA.x * vB.x + vA.y * vB.y);
                    const clamped = Math.max(-1, Math.min(1, dot));
                    const turnAngleDeg = Math.acos(clamped) * 180 / Math.PI;
                    if (turnAngleDeg > MAX_CHAIN_TURN_ANGLE_DEG) continue;

                    let score = -turnAngleDeg * 2.5;
                    if (a.seg.attributes.primaryStreetID != null &&
                        a.seg.attributes.primaryStreetID === b.seg.attributes.primaryStreetID) {
                        score += 1000;
                    }
                    if (a.seg.attributes.roadType === b.seg.attributes.roadType) {
                        score += 300;
                    }
                    if (ends.length > 2) {
                        score += (getEndDensity(a) + getEndDensity(b)) * 12;
                    }

                    candidates.push({ a, b, score });
                }
            }

            candidates.sort((x, y) => y.score - x.score);
            const used = new Set();
            for (const c of candidates) {
                const keyA = `${c.a.seg.attributes.id}:${c.a.atFromNode ? 'f' : 't'}`;
                const keyB = `${c.b.seg.attributes.id}:${c.b.atFromNode ? 'f' : 't'}`;
                if (used.has(keyA) || used.has(keyB)) continue;
                used.add(keyA);
                used.add(keyB);
                links.set(keyA, { seg: c.b.seg, atFromNode: c.b.atFromNode });
                links.set(keyB, { seg: c.a.seg, atFromNode: c.a.atFromNode });
            }
        }

        const visitedSegs = new Set();
        const chains = [];

        const buildChainFrom = (startSeg, startAtFrom) => {
            const chain = [];
            let currSeg = startSeg;
            let enteredAtFrom = startAtFrom;

            while (currSeg && !visitedSegs.has(currSeg.attributes.id)) {
                visitedSegs.add(currSeg.attributes.id);
                const reversed = !enteredAtFrom;
                chain.push({ seg: currSeg, reversed });

                const exitKey = `${currSeg.attributes.id}:${enteredAtFrom ? 't' : 'f'}`;
                const next = links.get(exitKey);
                if (!next) break;
                currSeg = next.seg;
                enteredAtFrom = next.atFromNode;
            }
            return chain;
        };

        for (const seg of normalSegs) {
            const id = seg.attributes.id;
            if (visitedSegs.has(id)) continue;
            const hasF = links.has(`${id}:f`);
            const hasT = links.has(`${id}:t`);
            if (!hasF || !hasT) {
                const startAtFrom = !hasF;
                const ch = buildChainFrom(seg, startAtFrom);
                if (ch.length > 0) chains.push(ch);
            }
        }

        for (const seg of normalSegs) {
            if (visitedSegs.has(seg.attributes.id)) continue;
            const ch = buildChainFrom(seg, true);
            if (ch.length > 0) chains.push(ch);
        }

        return chains;
    }

    function cloneLine(line) {
        return {
            ...line,
            points: line.points.map(p => new OpenLayers.Geometry.Point(p.x, p.y))
        };
    }

    function evaluateDoubtful(validCount, totalCount, densitySum) {
        if (validCount < CONFIDENT_MIN_SLICES) return true;
        const coverage = totalCount > 0 ? (validCount / totalCount) : 0;
        if (coverage < CONFIDENT_MIN_COVERAGE) return true;
        const avgDensity = validCount > 0 ? (densitySum / validCount) : 0;
        if (avgDensity < CONFIDENT_MIN_AVG_DENSITY) return true;
        return false;
    }

    function extractValidRuns(slices, isClosedLoop = false) {
        if (isClosedLoop) {
            const validIdx = [];
            let densitySum = 0;
            for (let k = 0; k < slices.length; k++) {
                if (slices[k].allowed && slices[k].offset !== null) {
                    validIdx.push(k);
                    densitySum += (slices[k].density || 0);
                }
            }
            if (validIdx.length < 2) return [];

            const n = slices.length;
            const filled = slices.map(s => ({ ...s }));
            for (let g = 0; g < validIdx.length; g++) {
                const a = validIdx[g];
                const b = validIdx[(g + 1) % validIdx.length];
                const span = (b - a + n) % n;
                if (span > 1) {
                    const offA = filled[a].offset;
                    const offB = filled[b].offset;
                    for (let step = 1; step < span; step++) {
                        const idx = (a + step) % n;
                        filled[idx].offset = offA + (offB - offA) * (step / span);
                    }
                }
            }
            return [{
                startIndex: 0,
                samples: filled,
                isDoubtful: evaluateDoubtful(validIdx.length, n, densitySum)
            }];
        }

        const runs = [];
        let i = 0;

        while (i < slices.length) {
            if (!slices[i].allowed) {
                i++;
                continue;
            }

            const blockStart = i;
            while (i < slices.length && slices[i].allowed) i++;
            const block = slices.slice(blockStart, i);

            const validIdx = [];
            let densitySum = 0;
            for (let k = 0; k < block.length; k++) {
                if (block[k].offset !== null) {
                    validIdx.push(k);
                    densitySum += (block[k].density || 0);
                }
            }
            if (validIdx.length < 1 || block.length < 2) continue;

            const filled = block.map(s => ({ ...s }));
            const firstV = validIdx[0];
            const lastV = validIdx[validIdx.length - 1];

            for (let k = 0; k < firstV; k++) {
                filled[k].offset = block[firstV].offset;
            }
            for (let k = lastV + 1; k < filled.length; k++) {
                filled[k].offset = block[lastV].offset;
            }
            for (let g = 0; g < validIdx.length - 1; g++) {
                const a = validIdx[g];
                const b = validIdx[g + 1];
                if (b - a > 1) {
                    const offA = filled[a].offset;
                    const offB = filled[b].offset;
                    for (let k = a + 1; k < b; k++) {
                        filled[k].offset = offA + (offB - offA) * ((k - a) / (b - a));
                    }
                }
            }

            if (filled.length >= 2) {
                runs.push({
                    startIndex: blockStart,
                    samples: filled,
                    isDoubtful: evaluateDoubtful(validIdx.length, block.length, densitySum)
                });
            }
        }

        return runs;
    }

    function filterAndSmoothOffsets(samples, smoothMeters, isClosedLoop = false) {
        const n = samples.length;
        if (n < 3) return samples;

        const medRadius = 3;
        const medianed = samples.map((item, i) => {
            const vals = [];
            for (let j = -medRadius; j <= medRadius; j++) {
                const idx = isClosedLoop ? ((i + j + n) % n) : (i + j);
                if (idx >= 0 && idx < n) vals.push(samples[idx].offset);
            }
            vals.sort((a, b) => a - b);
            return { ...item, offset: vals[Math.floor(vals.length / 2)] };
        });

        const effectiveSmooth = isClosedLoop
            ? Math.min(smoothMeters, Math.max(8, n * settings.stepMeters * 0.25))
            : smoothMeters;

        const sigma = Math.max(2, effectiveSmooth / 2.2);
        const radiusSteps = Math.max(2, Math.round(effectiveSmooth / settings.stepMeters));

        return medianed.map((item, i) => {
            let sum = 0;
            let weightSum = 0;
            for (let j = -radiusSteps; j <= radiusSteps; j++) {
                const idx = isClosedLoop ? ((i + j + n * 10) % n) : (i + j);
                if (idx >= 0 && idx < n) {
                    const dist = j * settings.stepMeters;
                    const w = Math.exp(-(dist * dist) / (2 * sigma * sigma));
                    sum += medianed[idx].offset * w;
                    weightSum += w;
                }
            }
            return { ...item, offset: sum / weightSum };
        });
    }

    function enforceMinTurningRadius(pts, minRadius = MIN_TURNING_RADIUS_M, isClosedLoop = false) {
        if (pts.length < 3) return pts;

        let clean = pts;
        if (!isClosedLoop) {
            clean = [pts[0]];
            for (let i = 1; i < pts.length - 1; i++) {
                const prev = clean[clean.length - 1];
                const curr = pts[i];
                const next = pts[i + 1];

                const v1x = curr.x - prev.x;
                const v1y = curr.y - prev.y;
                const v2x = next.x - curr.x;
                const v2y = next.y - curr.y;

                const l1 = Math.hypot(v1x, v1y);
                const l2 = Math.hypot(v2x, v2y);
                if (l1 < 0.25 || l2 < 0.25) continue;

                const cosAngle = (v1x * v2x + v1y * v2y) / (l1 * l2);
                if (cosAngle < -0.1) continue;

                clean.push(curr);
            }
            clean.push(pts[pts.length - 1]);
        }

        if (clean.length < 3) return clean;

        const maxPasses = 12;
        for (let pass = 0; pass < maxPasses; pass++) {
            let changed = false;
            const n = clean.length;
            const nextPts = isClosedLoop ? [] : [clean[0]];
            const startI = isClosedLoop ? 0 : 1;
            const endI = isClosedLoop ? n : n - 1;

            for (let i = startI; i < endI; i++) {
                const a = clean[(i - 1 + n) % n];
                const b = clean[i];
                const c = clean[(i + 1) % n];

                const ab = Math.hypot(b.x - a.x, b.y - a.y);
                const bc = Math.hypot(c.x - b.x, c.y - b.y);
                const ac = Math.hypot(c.x - a.x, c.y - a.y);

                const area2 = Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x));
                const radius = area2 > 1e-6 ? (ab * bc * ac) / (2 * area2) : Infinity;
                const dot = (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y);

                if (dot < 0 || radius < minRadius) {
                    const midX = (a.x + c.x) / 2;
                    const midY = (a.y + c.y) / 2;
                    nextPts.push(new OpenLayers.Geometry.Point(
                        b.x * 0.4 + midX * 0.6,
                        b.y * 0.4 + midY * 0.6
                    ));
                    changed = true;
                } else {
                    nextPts.push(b);
                }
            }

            if (!isClosedLoop) nextPts.push(clean[n - 1]);
            clean = nextPts;
            if (!changed) break;
        }

        return clean;
    }

    function chaikinSmooth(pts, iterations = 2, isClosedLoop = false) {
        if (pts.length < 3) return pts;
        let current = pts;
        for (let iter = 0; iter < iterations; iter++) {
            const next = isClosedLoop ? [] : [current[0]];
            const count = isClosedLoop ? current.length : current.length - 1;
            for (let i = 0; i < count; i++) {
                const p0 = current[i];
                const p1 = current[(i + 1) % current.length];
                next.push(new OpenLayers.Geometry.Point(0.75 * p0.x + 0.25 * p1.x, 0.75 * p0.y + 0.25 * p1.y));
                next.push(new OpenLayers.Geometry.Point(0.25 * p0.x + 0.75 * p1.x, 0.25 * p0.y + 0.75 * p1.y));
            }
            if (!isClosedLoop) next.push(current[current.length - 1]);
            current = next;
        }
        return current;
    }

    function simplifyDouglasPeucker(pts, tolerance) {
        if (pts.length <= 2) return pts;

        const sqDistToSeg = (p, a, b) => {
            let x = a.x, y = a.y;
            let dx = b.x - x, dy = b.y - y;
            if (dx !== 0 || dy !== 0) {
                const t = ((p.x - x) * dx + (p.y - y) * dy) / (dx * dx + dy * dy);
                if (t > 1) { x = b.x; y = b.y; }
                else if (t > 0) { x += dx * t; y += dy * t; }
            }
            dx = p.x - x;
            dy = p.y - y;
            return dx * dx + dy * dy;
        };

        const sqTol = tolerance * tolerance;
        let maxSqDist = 0;
        let index = 0;

        for (let i = 1; i < pts.length - 1; i++) {
            const d = sqDistToSeg(pts[i], pts[0], pts[pts.length - 1]);
            if (d > maxSqDist) {
                index = i;
                maxSqDist = d;
            }
        }

        if (maxSqDist > sqTol) {
            const left = simplifyDouglasPeucker(pts.slice(0, index + 1), tolerance);
            const right = simplifyDouglasPeucker(pts.slice(index), tolerance);
            return left.slice(0, -1).concat(right);
        }
        return [pts[0], pts[pts.length - 1]];
    }

    function simplifyClosedLoop(pts, tolerance) {
        if (pts.length < 4) return pts;
        const mid = Math.floor(pts.length / 2);
        const half1 = simplifyDouglasPeucker(pts.slice(0, mid + 1), tolerance);
        const half2 = simplifyDouglasPeucker(pts.slice(mid).concat([pts[0]]), tolerance);
        return half1.slice(0, -1).concat(half2);
    }

    function blendLineEndpoint(points, isStart, dx, dy) {
        if (points.length < 2) return;
        let totalLen = 0;
        for (let i = 0; i < points.length - 1; i++) {
            totalLen += Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y);
        }
        const blendLen = Math.min(SNAP_BLEND_LEN_M, totalLen * 0.45);
        if (blendLen < 0.1) return;

        let acc = 0;
        if (isStart) {
            points[0].x += dx;
            points[0].y += dy;
            for (let i = 1; i < points.length; i++) {
                acc += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
                if (acc >= blendLen) break;
                const w = 0.5 * (1 + Math.cos((Math.PI * acc) / blendLen));
                points[i].x += dx * w;
                points[i].y += dy * w;
            }
        } else {
            const last = points.length - 1;
            points[last].x += dx;
            points[last].y += dy;
            for (let i = last - 1; i >= 0; i--) {
                acc += Math.hypot(points[i].x - points[i + 1].x, points[i].y - points[i + 1].y);
                if (acc >= blendLen) break;
                const w = 0.5 * (1 + Math.cos((Math.PI * acc) / blendLen));
                points[i].x += dx * w;
                points[i].y += dy * w;
            }
        }
    }

    function closestPointOnPolyline(pt, poly) {
        let bestX = poly[0].x;
        let bestY = poly[0].y;
        let bestSq = Infinity;

        for (let i = 0; i < poly.length - 1; i++) {
            const a = poly[i];
            const b = poly[i + 1];
            const dx = b.x - a.x;
            const dy = b.y - a.y;
            const lenSq = dx * dx + dy * dy;
            let t = 0;
            if (lenSq > 1e-6) {
                t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq));
            }
            const cx = a.x + dx * t;
            const cy = a.y + dy * t;
            const sq = (pt.x - cx) * (pt.x - cx) + (pt.y - cy) * (pt.y - cy);
            if (sq < bestSq) {
                bestSq = sq;
                bestX = cx;
                bestY = cy;
            }
        }
        return { x: bestX, y: bestY, dist: Math.sqrt(bestSq) };
    }

    function snapToRoundabouts(lines, rbNodeToPoly) {
        if (rbNodeToPoly.size === 0) return;

        for (const line of lines) {
            if (line.isRoundabout || line.isDoubtful || line.points.length < 2) continue;

            if (line.startNodeID != null && rbNodeToPoly.has(line.startNodeID)) {
                const poly = rbNodeToPoly.get(line.startNodeID);
                const pt = line.points[0];
                const closest = closestPointOnPolyline(pt, poly);
                if (closest.dist <= MAX_RB_SNAP_DIST_M) {
                    blendLineEndpoint(line.points, true, closest.x - pt.x, closest.y - pt.y);
                }
            }

            if (line.endNodeID != null && rbNodeToPoly.has(line.endNodeID)) {
                const poly = rbNodeToPoly.get(line.endNodeID);
                const pt = line.points[line.points.length - 1];
                const closest = closestPointOnPolyline(pt, poly);
                if (closest.dist <= MAX_RB_SNAP_DIST_M) {
                    blendLineEndpoint(line.points, false, closest.x - pt.x, closest.y - pt.y);
                }
            }
        }
    }

    function snapIntersections(lines, rbNodeToPoly) {
        const nodeMap = new Map();

        for (const line of lines) {
            if (!line.canSnap || line.isDoubtful || line.points.length < 2) continue;
            if (line.startNodeID != null && !rbNodeToPoly.has(line.startNodeID)) {
                if (!nodeMap.has(line.startNodeID)) nodeMap.set(line.startNodeID, []);
                nodeMap.get(line.startNodeID).push({ line, isStart: true });
            }
            if (line.endNodeID != null && !rbNodeToPoly.has(line.endNodeID)) {
                if (!nodeMap.has(line.endNodeID)) nodeMap.set(line.endNodeID, []);
                nodeMap.get(line.endNodeID).push({ line, isStart: false });
            }
        }

        for (const endpoints of nodeMap.values()) {
            if (endpoints.length < 2) continue;

            let sumX = 0;
            let sumY = 0;
            const coords = endpoints.map(ep => {
                const pt = ep.isStart ? ep.line.points[0] : ep.line.points[ep.line.points.length - 1];
                sumX += pt.x;
                sumY += pt.y;
                return pt;
            });

            const targetX = sumX / endpoints.length;
            const targetY = sumY / endpoints.length;

            for (let i = 0; i < endpoints.length; i++) {
                const ep = endpoints[i];
                const pt = coords[i];
                const dx = targetX - pt.x;
                const dy = targetY - pt.y;
                if (Math.hypot(dx, dy) <= MAX_SNAP_DIST_M) {
                    blendLineEndpoint(ep.line.points, ep.isStart, dx, dy);
                }
            }
        }
    }

    // --- Расчёт обоих вариантов геометрии (two и avg) для цепочки сегментов ---
    function computeChainLines(chain, loadedTiles, isClosedLoop = false) {
        const subSegments = [];
        for (const item of chain) {
            const geom = item.seg.getOLGeometry ? item.seg.getOLGeometry() : item.seg.geometry;
            const pts = [...geom.components];
            if (item.reversed) pts.reverse();

            const fwdAllowed = item.reversed ? item.seg.attributes.revDirection : item.seg.attributes.fwdDirection;
            const revAllowed = item.reversed ? item.seg.attributes.fwdDirection : item.seg.attributes.revDirection;

            for (let i = 0; i < pts.length - 1; i++) {
                subSegments.push({ p1: pts[i], p2: pts[i + 1], fwdAllowed, revAllowed });
            }
        }

        const firstItem = chain[0];
        const lastItem = chain[chain.length - 1];
        const chainStartNodeID = firstItem.reversed ? firstItem.seg.attributes.toNodeID : firstItem.seg.attributes.fromNodeID;
        const chainEndNodeID = lastItem.reversed ? lastItem.seg.attributes.fromNodeID : lastItem.seg.attributes.toNodeID;

        const allSlicesFwd = [];
        const allSlicesRev = [];
        let hasTwoWay = false;

        const sliceStep = 0.5;
        const halfCorridor = settings.corridorMeters;
        const sliceCount = Math.floor((halfCorridor * 2) / sliceStep) + 1;
        const alongOffsets = [-2.0, -1.0, 0, 1.0, 2.0];

        for (let subIdx = 0; subIdx < subSegments.length; subIdx++) {
            const sub = subSegments[subIdx];
            const dx = sub.p2.x - sub.p1.x;
            const dy = sub.p2.y - sub.p1.y;
            const len = Math.hypot(dx, dy);
            if (len < 0.5) continue;

            const ux = dx / len;
            const uy = dy / len;
            const nx = -uy;
            const ny = ux;

            const azFwd = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
            const azRev = (azFwd + 180) % 360;

            const hueFwd = azimuthToExpectedHue(azFwd);
            const hueRev = azimuthToExpectedHue(azRev);

            const steps = Math.max(1, Math.floor(len / settings.stepMeters));
            if (sub.fwdAllowed && sub.revAllowed) hasTwoWay = true;

            const startStep = subIdx === 0 ? 0 : 1;
            const endStep = (isClosedLoop && subIdx === subSegments.length - 1) ? steps - 1 : steps;

            for (let s = startStep; s <= endStep; s++) {
                const t = s / steps;
                const cx = sub.p1.x + dx * t;
                const cy = sub.p1.y + dy * t;

                const densityFwd = new Float32Array(sliceCount);
                const densityRev = new Float32Array(sliceCount);

                for (let k = 0; k < sliceCount; k++) {
                    const latOffset = -halfCorridor + k * sliceStep;
                    for (const lonOffset of alongOffsets) {
                        const sx = cx + nx * latOffset + ux * lonOffset;
                        const sy = cy + ny * latOffset + uy * lonOffset;

                        const hsv = getPixelHsvFromTiles(loadedTiles, sx, sy);
                        if (!hsv || hsv.s < 0.25 || hsv.v < 0.18) continue;

                        if (sub.fwdAllowed && angleDiff(hsv.h, hueFwd) <= settings.hueTolerance) {
                            densityFwd[k] += 1;
                        }
                        if (sub.revAllowed && angleDiff(hsv.h, hueRev) <= settings.hueTolerance) {
                            densityRev[k] += 1;
                        }
                    }
                }

                const findWeightedPeak = (densityArr) => {
                    const win = Math.round(2.5 / sliceStep);
                    let bestSum = 0;
                    let bestIdx = -1;

                    for (let k = 0; k < sliceCount; k++) {
                        let sum = 0;
                        for (let w = -win; w <= win; w++) {
                            const idx = k + w;
                            if (idx >= 0 && idx < sliceCount) sum += densityArr[idx];
                        }
                        if (sum > bestSum) {
                            bestSum = sum;
                            bestIdx = k;
                        }
                    }

                    if (bestSum < settings.minDensity || bestIdx === -1) return null;

                    let weightedSum = 0;
                    let totalWeight = 0;
                    for (let w = -win; w <= win; w++) {
                        const idx = bestIdx + w;
                        if (idx >= 0 && idx < sliceCount && densityArr[idx] > 0) {
                            const offset = -halfCorridor + idx * sliceStep;
                            weightedSum += offset * densityArr[idx];
                            totalWeight += densityArr[idx];
                        }
                    }
                    return totalWeight > 0 ? { offset: weightedSum / totalWeight, density: bestSum } : null;
                };

                const peakFwd = sub.fwdAllowed ? findWeightedPeak(densityFwd) : null;
                const peakRev = sub.revAllowed ? findWeightedPeak(densityRev) : null;

                allSlicesFwd.push({
                    cx, cy, nx, ny,
                    offset: peakFwd ? peakFwd.offset : null,
                    density: peakFwd ? peakFwd.density : 0,
                    allowed: !!sub.fwdAllowed
                });
                allSlicesRev.push({
                    cx, cy, nx, ny,
                    offset: peakRev ? peakRev.offset : null,
                    density: peakRev ? peakRev.density : 0,
                    allowed: !!sub.revAllowed
                });
            }
        }

        const fwdRuns = extractValidRuns(allSlicesFwd, isClosedLoop);
        const revRuns = extractValidRuns(allSlicesRev, isClosedLoop);
        const totalSlices = allSlicesFwd.length;

        const buildPoints = (filledSamples) => {
            const smoothed = filterAndSmoothOffsets(filledSamples, settings.smoothMeters, isClosedLoop);
            const rawPts = smoothed.map(s => new OpenLayers.Geometry.Point(
                s.cx + s.nx * s.offset,
                s.cy + s.ny * s.offset
            ));
            const noKinks = enforceMinTurningRadius(rawPts, MIN_TURNING_RADIUS_M, isClosedLoop);
            const curvedPts = chaikinSmooth(noKinks, 2, isClosedLoop);
            return isClosedLoop
                ? simplifyClosedLoop(curvedPts, 0.15)
                : simplifyDouglasPeucker(curvedPts, 0.15);
        };

        // 1. Вариант «Две линии по направлениям»
        const linesTwo = [];
        const canSnapOneWay = !hasTwoWay && !isClosedLoop;

        for (const run of fwdRuns) {
            const isFullStart = run.startIndex === 0;
            const isFullEnd = (run.startIndex + run.samples.length) === totalSlices;
            linesTwo.push({
                points: buildPoints(run.samples),
                color1: '#ffffff',
                color2: '#0055ff',
                withArrows: true,
                canSnap: canSnapOneWay && !run.isDoubtful,
                isRoundabout: isClosedLoop,
                isDoubtful: run.isDoubtful,
                startNodeID: isFullStart ? chainStartNodeID : null,
                endNodeID: isFullEnd ? chainEndNodeID : null
            });
        }
        for (const run of revRuns) {
            const isFullStart = run.startIndex === 0;
            const isFullEnd = (run.startIndex + run.samples.length) === totalSlices;
            linesTwo.push({
                points: buildPoints(run.samples).reverse(),
                color1: '#ffffff',
                color2: '#0055ff',
                withArrows: true,
                canSnap: canSnapOneWay && !run.isDoubtful,
                isRoundabout: isClosedLoop,
                isDoubtful: run.isDoubtful,
                startNodeID: isFullEnd ? chainEndNodeID : null,
                endNodeID: isFullStart ? chainStartNodeID : null
            });
        }

        // 2. Вариант «Одна усреднённая линия» (усредняются ТОЛЬКО двусторонние участки)
        let linesAvg = [];
        if (!isClosedLoop && hasTwoWay) {
            const fwdMap = new Map();
            const revMap = new Map();
            fwdRuns.forEach(r => r.samples.forEach((s, idx) => fwdMap.set(r.startIndex + idx, s)));
            revRuns.forEach(r => r.samples.forEach((s, idx) => revMap.set(r.startIndex + idx, s)));

            const avgSlices = [];
            const oneWayFwdSlices = [];
            const oneWayRevSlices = [];

            for (let idx = 0; idx < totalSlices; idx++) {
                const rawF = allSlicesFwd[idx];
                const rawR = allSlicesRev[idx];
                const isTwoWaySlice = rawF.allowed && rawR.allowed;

                if (isTwoWaySlice) {
                    const f = fwdMap.get(idx);
                    const r = revMap.get(idx);
                    const combinedDensity = (rawF.density || 0) + (rawR.density || 0);
                    const hasRaw = (rawF.offset !== null) || (rawR.offset !== null);
                    let offset = null;
                    if (f && r) offset = (f.offset + r.offset) / 2;
                    else if (f) offset = f.offset;
                    else if (r) offset = r.offset;

                    avgSlices.push({
                        cx: rawF.cx, cy: rawF.cy, nx: rawF.nx, ny: rawF.ny,
                        offset,
                        density: hasRaw ? combinedDensity : 0,
                        hasRaw,
                        allowed: true
                    });
                    oneWayFwdSlices.push({ ...rawF, offset: null, allowed: false });
                    oneWayRevSlices.push({ ...rawR, offset: null, allowed: false });
                } else if (rawF.allowed) {
                    avgSlices.push({ cx: rawF.cx, cy: rawF.cy, nx: rawF.nx, ny: rawF.ny, offset: null, density: 0, hasRaw: false, allowed: false });
                    oneWayFwdSlices.push({ ...rawF, allowed: true });
                    oneWayRevSlices.push({ ...rawR, offset: null, allowed: false });
                } else if (rawR.allowed) {
                    avgSlices.push({ cx: rawF.cx, cy: rawF.cy, nx: rawF.nx, ny: rawF.ny, offset: null, density: 0, hasRaw: false, allowed: false });
                    oneWayFwdSlices.push({ ...rawF, offset: null, allowed: false });
                    oneWayRevSlices.push({ ...rawR, allowed: true });
                } else {
                    avgSlices.push({ cx: rawF.cx, cy: rawF.cy, nx: rawF.nx, ny: rawF.ny, offset: null, density: 0, hasRaw: false, allowed: false });
                    oneWayFwdSlices.push({ ...rawF, offset: null, allowed: false });
                    oneWayRevSlices.push({ ...rawR, offset: null, allowed: false });
                }
            }

            const avgRuns = extractValidRuns(avgSlices, false);
            for (const run of avgRuns) {
                let rawValid = 0;
                let rawDensitySum = 0;
                for (const s of run.samples) {
                    if (s.hasRaw) {
                        rawValid++;
                        rawDensitySum += s.density;
                    }
                }
                const isDoubtful = evaluateDoubtful(rawValid, run.samples.length, rawDensitySum);
                const isFullStart = run.startIndex === 0;
                const isFullEnd = (run.startIndex + run.samples.length) === totalSlices;

                linesAvg.push({
                    points: buildPoints(run.samples),
                    color1: '#ffffff',
                    color2: '#ff3b00',
                    withArrows: false,
                    canSnap: !isDoubtful,
                    isRoundabout: false,
                    isDoubtful,
                    startNodeID: isFullStart ? chainStartNodeID : null,
                    endNodeID: isFullEnd ? chainEndNodeID : null
                });
            }

            const owFwdRuns = extractValidRuns(oneWayFwdSlices, false);
            for (const run of owFwdRuns) {
                const isFullStart = run.startIndex === 0;
                const isFullEnd = (run.startIndex + run.samples.length) === totalSlices;
                linesAvg.push({
                    points: buildPoints(run.samples),
                    color1: '#ffffff',
                    color2: '#0055ff',
                    withArrows: true,
                    canSnap: !run.isDoubtful,
                    isRoundabout: false,
                    isDoubtful: run.isDoubtful,
                    startNodeID: isFullStart ? chainStartNodeID : null,
                    endNodeID: isFullEnd ? chainEndNodeID : null
                });
            }

            const owRevRuns = extractValidRuns(oneWayRevSlices, false);
            for (const run of owRevRuns) {
                const isFullStart = run.startIndex === 0;
                const isFullEnd = (run.startIndex + run.samples.length) === totalSlices;
                linesAvg.push({
                    points: buildPoints(run.samples).reverse(),
                    color1: '#ffffff',
                    color2: '#0055ff',
                    withArrows: true,
                    canSnap: !run.isDoubtful,
                    isRoundabout: false,
                    isDoubtful: run.isDoubtful,
                    startNodeID: isFullEnd ? chainEndNodeID : null,
                    endNodeID: isFullStart ? chainStartNodeID : null
                });
            }
        } else {
            linesAvg = linesTwo.map(cloneLine);
        }

        return { two: linesTwo, avg: linesAvg };
    }

    // --- Режим 1: Построение по выделенным сегментам ---
    async function runAnalysis() {
        if (isRunning) return;
        isRunning = true;
        setActionButtonsDisabled(true);

        try {
            syncSettingsFromUI();
            lastRenderedData = null;
            clearVectorLayer();

            const { chain, skippedCount } = getOrderedSegments();
            if (chain.length === 0) {
                setStatus(L.errSelect, 'error');
                showToast(L.errSelect, 'error');
                return;
            }

            const tileConfig = detectGpsTileConfig();
            if (!tileConfig) {
                setStatus(L.errGps, 'error');
                showToast(L.errGps, 'error');
                return;
            }

            const pad = settings.corridorMeters + 15;
            let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;

            for (const item of chain) {
                const geom = item.seg.getOLGeometry ? item.seg.getOLGeometry() : item.seg.geometry;
                for (const p of geom.components) {
                    minX = Math.min(minX, p.x);
                    minY = Math.min(minY, p.y);
                    maxX = Math.max(maxX, p.x);
                    maxY = Math.max(maxY, p.y);
                }
            }

            const tilesToFetch = getNormalizedTilesForBounds(
                minX - pad, minY - pad, maxX + pad, maxY + pad,
                tileConfig.zoom, tileConfig.baseUrl
            );

            setStatus(L.loadingTiles(0, tilesToFetch.length), 'info', 0);
            const { loadedTiles, rateLimited } = await loadTilesThrottled(tilesToFetch, (done, total) => {
                setStatus(L.loadingTiles(done, total), 'info', done / total);
            });

            if (rateLimited) {
                setStatus(L.errRateLimit, 'error');
                showToast(L.errRateLimit, 'error', 6000);
                return;
            }
            if (loadedTiles.length === 0) {
                setStatus(L.errTiles, 'error');
                showToast(L.errTiles, 'error');
                return;
            }

            setStatus(L.analyzing, 'info', 1);
            const closedLoop = isChainClosedLoop(chain);
            lastRenderedData = computeChainLines(chain, loadedTiles, closedLoop);
            const warnMsg = skippedCount > 0 ? L.warnDisconnected(skippedCount) : null;
            renderCurrentMode(warnMsg);
        } finally {
            isRunning = false;
            setActionButtonsDisabled(false);
        }
    }

    // --- Режим 2: Авто-скан всех видимых дорог с гибридной склейкой в цепочки ---
    async function runAutoScan() {
        if (isRunning) return;
        isRunning = true;
        setActionButtonsDisabled(true);

        try {
            syncSettingsFromUI();
            lastRenderedData = null;
            clearVectorLayer();

            const tileConfig = detectGpsTileConfig();
            if (!tileConfig) {
                setStatus(L.errGps, 'error');
                showToast(L.errGps, 'error');
                return;
            }
            if (tileConfig.zoom < MIN_AUTOSCAN_ZOOM) {
                setStatus(L.errZoom, 'warning');
                showToast(L.errZoom, 'warning');
                return;
            }

            const extent = getMapExtent3857();
            if (!extent) {
                setStatus(L.errGps, 'error');
                showToast(L.errGps, 'error');
                return;
            }

            const visibleSegs = getVisibleDrivableSegments(extent);
            if (visibleSegs.length === 0) {
                setStatus(L.errNoVisibleSegs, 'warning');
                showToast(L.errNoVisibleSegs, 'warning');
                return;
            }

            const tilesToFetch = getNormalizedTilesForBounds(
                extent.left, extent.bottom, extent.right, extent.top,
                tileConfig.zoom, tileConfig.baseUrl
            );

            setStatus(L.loadingTiles(0, tilesToFetch.length), 'info', 0);
            const { loadedTiles, rateLimited } = await loadTilesThrottled(tilesToFetch, (done, total) => {
                setStatus(L.loadingTiles(done, total), 'info', done / total);
            });

            if (rateLimited) {
                setStatus(L.errRateLimit, 'error');
                showToast(L.errRateLimit, 'error', 6000);
                return;
            }
            if (loadedTiles.length === 0) {
                setStatus(L.errTiles, 'error');
                showToast(L.errTiles, 'error');
                return;
            }

            setStatus(L.analyzing, 'info', 1);
            const allLinesTwo = [];
            const allLinesAvg = [];
            const normalSegs = [];
            const visibleJunctionIds = new Set();
            const rbNodeToPoly = new Map();
            const allRbNodes = new Set();

            for (const seg of visibleSegs) {
                if (seg.attributes.junctionID != null) {
                    visibleJunctionIds.add(seg.attributes.junctionID);
                } else {
                    normalSegs.push(seg);
                }
            }

            if (visibleJunctionIds.size > 0) {
                const allModelSegs = getAllModelSegments();
                const rbMap = new Map();
                for (const seg of allModelSegs) {
                    const jid = seg && seg.attributes ? seg.attributes.junctionID : null;
                    if (jid != null && visibleJunctionIds.has(jid)) {
                        if (!rbMap.has(jid)) rbMap.set(jid, []);
                        rbMap.get(jid).push(seg);
                    }
                }

                for (const rbSegs of rbMap.values()) {
                    for (const seg of rbSegs) {
                        if (seg.attributes.fromNodeID != null) allRbNodes.add(seg.attributes.fromNodeID);
                        if (seg.attributes.toNodeID != null) allRbNodes.add(seg.attributes.toNodeID);
                    }
                    const rbChain = orderSegmentsList(rbSegs);
                    const closedLoop = isChainClosedLoop(rbChain);
                    const res = computeChainLines(rbChain, loadedTiles, closedLoop);
                    allLinesTwo.push(...res.two);
                    allLinesAvg.push(...res.avg);

                    if (closedLoop && res.two.length > 0 && res.two[0].points.length >= 3 && !res.two[0].isDoubtful) {
                        const rbPoly = res.two[0].points;
                        for (const seg of rbSegs) {
                            if (seg.attributes.fromNodeID != null) rbNodeToPoly.set(seg.attributes.fromNodeID, rbPoly);
                            if (seg.attributes.toNodeID != null) rbNodeToPoly.set(seg.attributes.toNodeID, rbPoly);
                        }
                    }
                }
            }

            const autoChains = buildAutoScanChains(normalSegs, loadedTiles, allRbNodes);

            for (let i = 0; i < autoChains.length; i++) {
                const ch = autoChains[i];
                const closedLoop = isChainClosedLoop(ch);
                const res = computeChainLines(ch, loadedTiles, closedLoop);
                allLinesTwo.push(...res.two);
                allLinesAvg.push(...res.avg);
                if (i % 6 === 5) await sleep(0);
            }

            snapIntersections(allLinesTwo, rbNodeToPoly);
            snapToRoundabouts(allLinesTwo, rbNodeToPoly);

            snapIntersections(allLinesAvg, rbNodeToPoly);
            snapToRoundabouts(allLinesAvg, rbNodeToPoly);

            lastRenderedData = { two: allLinesTwo, avg: allLinesAvg };
            renderCurrentMode();
        } finally {
            isRunning = false;
            setActionButtonsDisabled(false);
        }
    }

    function createLineGeometry(points) {
        return new OpenLayers.Geometry.LineString(
            points.map(p => new OpenLayers.Geometry.Point(p.x, p.y))
        );
    }

    function buildArrowFeatures(points, arrowColor, isDoubtful = false) {
        const arrows = [];
        const spacing = 25;
        let distAcc = spacing / 2;
        const radius = getArrowRadius(settings.lineWidth);

        const makeArrow = (x, y, rotation) => new OpenLayers.Feature.Vector(
            new OpenLayers.Geometry.Point(x, y),
            { role: 'arrow' },
            {
                graphicName: 'triangle',
                pointRadius: radius,
                rotation: rotation,
                fillColor: arrowColor,
                fillOpacity: isDoubtful ? 0.45 : 0.92,
                strokeColor: '#000000',
                strokeWidth: 1.5,
                strokeOpacity: isDoubtful ? 0.40 : 0.85
            }
        );

        for (let i = 0; i < points.length - 1; i++) {
            const p1 = points[i];
            const p2 = points[i + 1];
            const dx = p2.x - p1.x;
            const dy = p2.y - p1.y;
            const segLen = Math.hypot(dx, dy);
            if (segLen < 0.1) continue;

            const az = (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
            let pos = distAcc;

            while (pos <= segLen) {
                const ratio = pos / segLen;
                arrows.push(makeArrow(p1.x + dx * ratio, p1.y + dy * ratio, az));
                pos += spacing;
            }
            distAcc = pos - segLen;
        }

        if (arrows.length === 0 && points.length >= 2) {
            const midIdx = Math.floor((points.length - 1) / 2);
            const p1 = points[midIdx];
            const p2 = points[midIdx + 1];
            const az = (Math.atan2(p2.x - p1.x, p2.y - p1.y) * 180 / Math.PI + 360) % 360;
            arrows.push(makeArrow((p1.x + p2.x) / 2, (p1.y + p2.y) / 2, az));
        }

        return arrows;
    }

    function drawLine(points, color1, color2, withArrows = true, isDoubtful = false) {
        const features = [];
        const w = settings.lineWidth;

        if (isDoubtful) {
            features.push(new OpenLayers.Feature.Vector(createLineGeometry(points), { role: 'border' }, {
                strokeColor: '#000000',
                strokeWidth: w + 2,
                strokeOpacity: 0.18,
                strokeDashstyle: 'dash',
                strokeLinecap: 'butt',
                strokeLinejoin: 'round'
            }));

            features.push(new OpenLayers.Feature.Vector(createLineGeometry(points), { role: 'dash' }, {
                strokeColor: color2,
                strokeWidth: w,
                strokeOpacity: 0.38,
                strokeDashstyle: 'dash',
                strokeLinecap: 'butt',
                strokeLinejoin: 'round'
            }));

            if (withArrows) {
                features.push(...buildArrowFeatures(points, color2, true));
            }
        } else {
            features.push(new OpenLayers.Feature.Vector(createLineGeometry(points), { role: 'border' }, {
                strokeColor: '#000000',
                strokeWidth: w + 2,
                strokeOpacity: 0.35,
                strokeLinecap: 'butt',
                strokeLinejoin: 'round'
            }));

            features.push(new OpenLayers.Feature.Vector(createLineGeometry(points), { role: 'base' }, {
                strokeColor: color1,
                strokeWidth: w,
                strokeOpacity: 0.60,
                strokeLinecap: 'butt',
                strokeLinejoin: 'round'
            }));

            features.push(new OpenLayers.Feature.Vector(createLineGeometry(points), { role: 'dash' }, {
                strokeColor: color2,
                strokeWidth: w,
                strokeOpacity: 0.65,
                strokeDashstyle: 'longdash',
                strokeLinecap: 'butt',
                strokeLinejoin: 'round'
            }));

            if (withArrows) {
                features.push(...buildArrowFeatures(points, color2, false));
            }
        }

        vectorLayer.addFeatures(features);
    }

    bootstrap();
})();
