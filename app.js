/* =========================================================
   DayLog — 1日の行動予定＆実績記録アプリ
   Pure Vanilla JS / LocalStorage Persistence / PC & Mobile
   ========================================================= */

(function () {
  'use strict';

  const STORAGE_KEY = 'daylog_data_v1';
  const TIMER_KEY = 'daylog_active_timer_v1';
  const SYNC_CONFIG_KEY = 'daylog_github_sync_v1';
  const GCAL_GAS_KEY = 'daylog_gcal_gas_v1';
  const GIST_FILENAME = 'daylog-sync-data.json';
  const GIST_DESCRIPTION = 'DayLog Sync Data (Do not rename)';
  const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

  const CATEGORIES = [
    { id: 'work',   name: '仕事',      color: '#4f46e5', bg: 'rgba(79, 70, 229, 0.12)',  border: 'rgba(79, 70, 229, 0.30)' },
    { id: 'study',  name: '学習',      color: '#0284c7', bg: 'rgba(2, 132, 199, 0.12)',  border: 'rgba(2, 132, 199, 0.30)' },
    { id: 'life',   name: '家事・生活', color: '#0d9488', bg: 'rgba(13, 148, 136, 0.12)', border: 'rgba(13, 148, 136, 0.30)' },
    { id: 'health', name: '運動・健康', color: '#16a34a', bg: 'rgba(22, 163, 74, 0.12)',  border: 'rgba(22, 163, 74, 0.30)' },
    { id: 'meal',   name: '食事',      color: '#ea580c', bg: 'rgba(234, 88, 12, 0.12)',  border: 'rgba(234, 88, 12, 0.30)' },
    { id: 'break',  name: '休憩・趣味', color: '#db2777', bg: 'rgba(219, 39, 119, 0.12)', border: 'rgba(219, 39, 119, 0.30)' },
    { id: 'move',   name: '移動',      color: '#7c3aed', bg: 'rgba(124, 58, 237, 0.12)', border: 'rgba(124, 58, 237, 0.30)' },
    { id: 'other',  name: 'その他',     color: '#64748b', bg: 'rgba(100, 116, 139, 0.12)', border: 'rgba(100, 116, 139, 0.30)' }
  ];

  const MOODS = {
    great: '◎ 最高',
    good: '○ 順調',
    normal: '△ 普通',
    tough: '× 大変'
  };

  /* ---------------------------------------------------------
     State & Persistence
     --------------------------------------------------------- */
  let store = loadStore();
  let currentDateKey = getTodayKey();
  let calendarCursor = parseDateKey(currentDateKey);
  let mobileTab = 'plan'; // 'plan' | 'log' | 'compare' | 'insights'
  let activeTimer = loadActiveTimer();
  let timerIntervalId = null;
  let reflectionSaveTimer = null;

  // GitHub Gist Sync state
  let syncConfig = loadSyncConfig();
  let syncUiState = 'idle'; // 'idle' | 'syncing' | 'synced' | 'error'
  let syncLastError = '';
  let isSyncing = false;
  let pendingSyncAfterCurrent = false;
  let syncDebounceTimer = null;

  // Google Calendar GAS Auto-Sync state
  let gcalConfig = loadGcalConfig();

  // Modal temporary selection state
  let selectedCategory = 'work';
  let selectedMood = '';
  let timerCategory = 'work';
  let gcalModalKind = 'plan';

  function defaultStore() {
    return {
      version: 1,
      updatedAt: 0,
      templatesUpdatedAt: 0,
      days: {},       // { 'YYYY-MM-DD': { plans: [], logs: [], reflection: { rating: 0, good: '', improve: '' }, updatedAt: number } }
      templates: [],  // [ { id, name, items: [ { title, startMin, endMin, category, memo } ] } ]
      settings: {
        theme: 'light',
        timeRange: '5-24'
      }
    };
  }

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultStore();
      const parsed = JSON.parse(raw);
      return {
        version: 1,
        updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
        templatesUpdatedAt: typeof parsed.templatesUpdatedAt === 'number' ? parsed.templatesUpdatedAt : 0,
        days: parsed.days && typeof parsed.days === 'object' ? parsed.days : {},
        templates: Array.isArray(parsed.templates) ? parsed.templates : [],
        settings: Object.assign({ theme: 'light', timeRange: '5-24' }, parsed.settings || {})
      };
    } catch (e) {
      console.error('Failed to load store:', e);
      return defaultStore();
    }
  }

  function saveStore(options = { sync: true }) {
    try {
      store.updatedAt = Date.now();
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
      if (options.sync !== false && syncConfig.token) {
        scheduleCloudSync();
      }
    } catch (e) {
      console.error('Failed to save store:', e);
      showToast('保存容量の上限に達しました。バックアップをおすすめします。');
    }
  }

  function loadSyncConfig() {
    try {
      const raw = localStorage.getItem(SYNC_CONFIG_KEY);
      if (!raw) return { token: '', gistId: '', lastSyncedAt: 0, username: '' };
      const parsed = JSON.parse(raw);
      return {
        token: typeof parsed.token === 'string' ? parsed.token : '',
        gistId: typeof parsed.gistId === 'string' ? parsed.gistId : '',
        lastSyncedAt: typeof parsed.lastSyncedAt === 'number' ? parsed.lastSyncedAt : 0,
        username: typeof parsed.username === 'string' ? parsed.username : ''
      };
    } catch {
      return { token: '', gistId: '', lastSyncedAt: 0, username: '' };
    }
  }

  function saveSyncConfig() {
    try {
      localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(syncConfig));
    } catch (e) {
      console.error('Failed to save sync config:', e);
    }
  }

  function loadGcalConfig() {
    try {
      const raw = localStorage.getItem(GCAL_GAS_KEY);
      if (!raw) return { url: '', secret: '', autoSync: true, calendarName: '' };
      const parsed = JSON.parse(raw);
      return {
        url: typeof parsed.url === 'string' ? parsed.url : '',
        secret: typeof parsed.secret === 'string' ? parsed.secret : '',
        autoSync: parsed.autoSync !== false,
        calendarName: typeof parsed.calendarName === 'string' ? parsed.calendarName : ''
      };
    } catch {
      return { url: '', secret: '', autoSync: true, calendarName: '' };
    }
  }

  function saveGcalConfig() {
    try {
      localStorage.setItem(GCAL_GAS_KEY, JSON.stringify(gcalConfig));
    } catch (e) {
      console.error('Failed to save gcal config:', e);
    }
  }

  function touchDay(dateKey) {
    const day = getDayData(dateKey);
    day.updatedAt = Date.now();
    return day;
  }

  function touchTemplates() {
    store.templatesUpdatedAt = Date.now();
  }

  function loadActiveTimer() {
    try {
      const raw = localStorage.getItem(TIMER_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function saveActiveTimer(timer) {
    activeTimer = timer;
    if (timer) {
      localStorage.setItem(TIMER_KEY, JSON.stringify(timer));
    } else {
      localStorage.removeItem(TIMER_KEY);
    }
  }

  function getDayData(dateKey) {
    if (!store.days[dateKey]) {
      store.days[dateKey] = {
        plans: [],
        logs: [],
        reflection: { rating: 0, good: '', improve: '' }
      };
    }
    const day = store.days[dateKey];
    if (!Array.isArray(day.plans)) day.plans = [];
    if (!Array.isArray(day.logs)) day.logs = [];
    if (!day.reflection) day.reflection = { rating: 0, good: '', improve: '' };
    return day;
  }

  function peekDayData(dateKey) {
    return store.days[dateKey] || null;
  }

  /* ---------------------------------------------------------
     Date & Time Utilities
     --------------------------------------------------------- */
  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatDateKey(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  function getTodayKey() {
    return formatDateKey(new Date());
  }

  function parseDateKey(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  function addDays(dateKey, delta) {
    const d = parseDateKey(dateKey);
    d.setDate(d.getDate() + delta);
    return formatDateKey(d);
  }

  function minutesToTimeStr(min) {
    const clamped = Math.max(0, Math.min(2880, Math.round(min)));
    if (clamped === 1440) return '24:00';
    if (clamped > 1440) {
      const next = clamped - 1440;
      if (next === 1440) return '翌24:00';
      return `翌${pad2(Math.floor(next / 60))}:${pad2(next % 60)}`;
    }
    const h = Math.floor(clamped / 60);
    const m = clamped % 60;
    return `${pad2(h)}:${pad2(m)}`;
  }

  function minutesToInputTime(min) {
    const normalized = ((Math.round(min) % 1440) + 1440) % 1440;
    const h = Math.floor(normalized / 60);
    const m = normalized % 60;
    return `${pad2(h)}:${pad2(m)}`;
  }

  function inputTimeToMinutes(str) {
    if (!str || !str.includes(':')) return 0;
    const [h, m] = str.split(':').map(Number);
    return h * 60 + m;
  }

  function formatDuration(minutes) {
    const abs = Math.abs(Math.round(minutes));
    const h = Math.floor(abs / 60);
    const m = abs % 60;
    if (h === 0) return `${m}分`;
    if (m === 0) return `${h}時間`;
    return `${h}時間${m}分`;
  }

  function formatSignedDiff(minutes) {
    const r = Math.round(minutes);
    if (r === 0) return '±0分';
    const sign = r > 0 ? '+' : '−';
    return `${sign}${formatDuration(Math.abs(r))}`;
  }

  function generateId(prefix = 'id') {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  }

  function getCategory(id) {
    return CATEGORIES.find((c) => c.id === id) || CATEGORIES[CATEGORIES.length - 1];
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /* ---------------------------------------------------------
     DOM References
     --------------------------------------------------------- */
  const el = {
    workspace: document.getElementById('workspace'),
    currentDateLabel: document.getElementById('currentDateLabel'),
    currentWeekdayBadge: document.getElementById('currentWeekdayBadge'),
    btnPrevDay: document.getElementById('btnPrevDay'),
    btnNextDay: document.getElementById('btnNextDay'),
    btnToday: document.getElementById('btnToday'),
    btnOpenCalendar: document.getElementById('btnOpenCalendar'),
    btnSyncStatus: document.getElementById('btnSyncStatus'),
    syncStatusLabel: document.getElementById('syncStatusLabel'),
    btnTimerToggle: document.getElementById('btnTimerToggle'),
    timerBtnLabel: document.getElementById('timerBtnLabel'),
    btnTemplates: document.getElementById('btnTemplates'),
    btnDataMenu: document.getElementById('btnDataMenu'),

    liveTimerBar: document.getElementById('liveTimerBar'),
    liveTimerTitle: document.getElementById('liveTimerTitle'),
    liveTimerClock: document.getElementById('liveTimerClock'),
    liveTimerMeta: document.getElementById('liveTimerMeta'),
    btnStopAndLog: document.getElementById('btnStopAndLog'),
    btnCancelTimer: document.getElementById('btnCancelTimer'),

    statPlanTotal: document.getElementById('statPlanTotal'),
    statPlanCount: document.getElementById('statPlanCount'),
    statLogTotal: document.getElementById('statLogTotal'),
    statLogCount: document.getElementById('statLogCount'),
    statDiffTotal: document.getElementById('statDiffTotal'),
    selectTimeRange: document.getElementById('selectTimeRange'),
    btnCopyAllToLog: document.getElementById('btnCopyAllToLog'),
    btnOpenGcalModal: document.getElementById('btnOpenGcalModal'),
    gcalStatusDot: document.getElementById('gcalStatusDot'),
    gcalBtnLabel: document.getElementById('gcalBtnLabel'),

    btnAddPlan: document.getElementById('btnAddPlan'),
    btnAddLog: document.getElementById('btnAddLog'),
    timelineScroll: document.getElementById('timelineScroll'),
    timelineGrid: document.getElementById('timelineGrid'),
    timeGutter: document.getElementById('timeGutter'),
    slotsPlan: document.getElementById('slotsPlan'),
    slotsLog: document.getElementById('slotsLog'),
    eventsPlan: document.getElementById('eventsPlan'),
    eventsLog: document.getElementById('eventsLog'),
    nowLine: document.getElementById('nowLine'),
    nowBadge: document.getElementById('nowBadge'),

    categoryChart: document.getElementById('categoryChart'),
    planChecklist: document.getElementById('planChecklist'),
    planCheckSummary: document.getElementById('planCheckSummary'),
    dayRating: document.getElementById('dayRating'),
    reflectionGood: document.getElementById('reflectionGood'),
    reflectionImprove: document.getElementById('reflectionImprove'),
    reflectionSaveStatus: document.getElementById('reflectionSaveStatus'),

    btnMobileFab: document.getElementById('btnMobileFab'),

    // Entry modal
    entryModal: document.getElementById('entryModal'),
    entryForm: document.getElementById('entryForm'),
    entryId: document.getElementById('entryId'),
    entryKind: document.getElementById('entryKind'),
    entryDateKey: document.getElementById('entryDateKey'),
    entrySourceDateNote: document.getElementById('entrySourceDateNote'),
    entryKindPill: document.getElementById('entryKindPill'),
    entryModalTitle: document.getElementById('entryModalTitle'),
    kindSwitcher: document.getElementById('kindSwitcher'),
    entryTitle: document.getElementById('entryTitle'),
    entryStart: document.getElementById('entryStart'),
    entryEnd: document.getElementById('entryEnd'),
    entryEndNextDay: document.getElementById('entryEndNextDay'),
    entryTimePreview: document.getElementById('entryTimePreview'),
    categoryPicker: document.getElementById('categoryPicker'),
    logMoodGroup: document.getElementById('logMoodGroup'),
    moodPicker: document.getElementById('moodPicker'),
    entryMemo: document.getElementById('entryMemo'),
    btnDeleteEntry: document.getElementById('btnDeleteEntry'),
    btnCopySingleToLog: document.getElementById('btnCopySingleToLog'),
    btnAddSingleToGcal: document.getElementById('btnAddSingleToGcal'),
    btnSaveEntry: document.getElementById('btnSaveEntry'),

    // Timer modal
    timerModal: document.getElementById('timerModal'),
    timerForm: document.getElementById('timerForm'),
    timerTitleInput: document.getElementById('timerTitleInput'),
    timerCategoryPicker: document.getElementById('timerCategoryPicker'),

    // Calendar modal
    calendarModal: document.getElementById('calendarModal'),
    calMonthLabel: document.getElementById('calMonthLabel'),
    calGrid: document.getElementById('calGrid'),
    calPrevMonth: document.getElementById('calPrevMonth'),
    calNextMonth: document.getElementById('calNextMonth'),

    // Templates modal
    templatesModal: document.getElementById('templatesModal'),
    templateNameInput: document.getElementById('templateNameInput'),
    btnSaveTemplate: document.getElementById('btnSaveTemplate'),
    templateList: document.getElementById('templateList'),

    // Data & Settings modal
    dataModal: document.getElementById('dataModal'),
    toggleDarkMode: document.getElementById('toggleDarkMode'),
    btnLoadSample: document.getElementById('btnLoadSample'),
    btnOpenSyncFromSettings: document.getElementById('btnOpenSyncFromSettings'),
    btnExportJson: document.getElementById('btnExportJson'),
    btnImportJsonTrigger: document.getElementById('btnImportJsonTrigger'),
    importJsonFile: document.getElementById('importJsonFile'),
    btnExportCsv: document.getElementById('btnExportCsv'),
    btnPrintDay: document.getElementById('btnPrintDay'),
    btnClearToday: document.getElementById('btnClearToday'),
    btnClearAll: document.getElementById('btnClearAll'),

    // Sync modal
    syncModal: document.getElementById('syncModal'),
    syncStatusCard: document.getElementById('syncStatusCard'),
    syncModalBadge: document.getElementById('syncModalBadge'),
    syncLastTime: document.getElementById('syncLastTime'),
    syncModalMessage: document.getElementById('syncModalMessage'),
    syncConnectedActions: document.getElementById('syncConnectedActions'),
    btnSyncNow: document.getElementById('btnSyncNow'),
    btnDisconnectSync: document.getElementById('btnDisconnectSync'),
    syncForm: document.getElementById('syncForm'),
    githubTokenInput: document.getElementById('githubTokenInput'),
    btnToggleTokenVis: document.getElementById('btnToggleTokenVis'),
    btnConnectSync: document.getElementById('btnConnectSync'),

    // Google Calendar modal
    gcalModal: document.getElementById('gcalModal'),
    gcalStatusCard: document.getElementById('gcalStatusCard'),
    gcalModalBadge: document.getElementById('gcalModalBadge'),
    gcalCalendarName: document.getElementById('gcalCalendarName'),
    gcalModalMessage: document.getElementById('gcalModalMessage'),
    gcalConnectedActions: document.getElementById('gcalConnectedActions'),
    btnGcalSyncToday: document.getElementById('btnGcalSyncToday'),
    btnDisconnectGcal: document.getElementById('btnDisconnectGcal'),
    gcalGasForm: document.getElementById('gcalGasForm'),
    gcalGasUrlInput: document.getElementById('gcalGasUrlInput'),
    gcalSecretInput: document.getElementById('gcalSecretInput'),
    btnRegenGcalSecret: document.getElementById('btnRegenGcalSecret'),
    toggleGcalAutoSync: document.getElementById('toggleGcalAutoSync'),
    btnSaveGcalGas: document.getElementById('btnSaveGcalGas'),
    btnCopyGasCode: document.getElementById('btnCopyGasCode'),
    gcalKindToggle: document.getElementById('gcalKindToggle'),
    gcalEventList: document.getElementById('gcalEventList'),
    btnExportDayPlanIcs: document.getElementById('btnExportDayPlanIcs'),
    btnExportDayLogIcs: document.getElementById('btnExportDayLogIcs'),
    btnExportAllPlanIcs: document.getElementById('btnExportAllPlanIcs'),

    toastContainer: document.getElementById('toastContainer')
  };

  /* ---------------------------------------------------------
     Toast
     --------------------------------------------------------- */
  function showToast(message) {
    const node = document.createElement('div');
    node.className = 'toast';
    node.textContent = message;
    el.toastContainer.appendChild(node);
    setTimeout(() => {
      node.style.opacity = '0';
      node.style.transition = 'opacity 0.25s';
      setTimeout(() => node.remove(), 260);
    }, 2600);
  }

  /* ---------------------------------------------------------
     Theme & Mobile Tab Handling
     --------------------------------------------------------- */
  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme === 'dark' ? 'dark' : 'light');
    el.toggleDarkMode.checked = theme === 'dark';
  }

  function setMobileTab(tab) {
    mobileTab = tab;
    el.workspace.setAttribute('data-mobile-tab', tab);

    document.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    document.querySelectorAll('.bnav-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.bnav === tab);
    });
  }

  /* ---------------------------------------------------------
     Time Range Calculation
     --------------------------------------------------------- */
  /* ---------------------------------------------------------
     Cross-Midnight Display Helpers & Time Range Calculation
     --------------------------------------------------------- */
  function getDisplayEntriesForDate(dateKey, kind) {
    const prop = kind === 'log' ? 'logs' : 'plans';
    const result = [];

    // 1. Carryover entries from previous day (endMin > 1440)
    const prevKey = addDays(dateKey, -1);
    const prevDay = peekDayData(prevKey);
    if (prevDay && Array.isArray(prevDay[prop])) {
      for (const item of prevDay[prop]) {
        if (item.endMin > 1440) {
          const carryEnd = Math.min(1440, item.endMin - 1440);
          if (carryEnd > 0) {
            result.push({
              ...item,
              _sourceDateKey: prevKey,
              _isCarryover: true,
              _continuesNext: false,
              _displayStartMin: 0,
              _displayEndMin: carryEnd
            });
          }
        }
      }
    }

    // 2. Entries starting on dateKey
    const day = peekDayData(dateKey);
    if (day && Array.isArray(day[prop])) {
      for (const item of day[prop]) {
        const dispStart = Math.max(0, Math.min(1439, item.startMin));
        const dispEnd = Math.min(1440, item.endMin);
        if (dispEnd > dispStart) {
          result.push({
            ...item,
            _sourceDateKey: dateKey,
            _isCarryover: false,
            _continuesNext: item.endMin > 1440,
            _displayStartMin: dispStart,
            _displayEndMin: dispEnd
          });
        }
      }
    }

    return result;
  }

  function getVisibleHourBounds() {
    const [prefStart, prefEnd] = (store.settings.timeRange || '5-24').split('-').map(Number);
    let startHour = prefStart;
    let endHour = prefEnd;

    const all = [
      ...getDisplayEntriesForDate(currentDateKey, 'plan'),
      ...getDisplayEntriesForDate(currentDateKey, 'log')
    ];
    for (const item of all) {
      const sH = Math.floor(item._displayStartMin / 60);
      const eH = Math.ceil(item._displayEndMin / 60);
      if (sH < startHour) startHour = sH;
      if (eH > endHour) endHour = eH;
    }
    return { startHour: Math.max(0, startHour), endHour: Math.min(24, Math.max(startHour + 1, endHour)) };
  }

  function getHourHeightPx() {
    const val = getComputedStyle(document.documentElement).getPropertyValue('--hour-height').trim();
    return parseFloat(val) || 64;
  }

  /* ---------------------------------------------------------
     Overlap Layout Algorithm for Timeline Events
     --------------------------------------------------------- */
  function computeEventLayout(items) {
    if (!items.length) return [];

    const sorted = items
      .map((item) => ({ ...item }))
      .sort((a, b) => (a._displayStartMin - b._displayStartMin) || ((b._displayEndMin - b._displayStartMin) - (a._displayEndMin - a._displayStartMin)));

    // Partition into connected overlapping clusters
    const clusters = [];
    let currentCluster = [];
    let clusterEnd = -1;

    for (const ev of sorted) {
      if (currentCluster.length === 0 || ev._displayStartMin < clusterEnd) {
        currentCluster.push(ev);
        clusterEnd = Math.max(clusterEnd, ev._displayEndMin);
      } else {
        clusters.push(currentCluster);
        currentCluster = [ev];
        clusterEnd = ev._displayEndMin;
      }
    }
    if (currentCluster.length > 0) clusters.push(currentCluster);

    const positioned = [];
    for (const cluster of clusters) {
      const colEndTimes = [];
      for (const ev of cluster) {
        let placedCol = -1;
        for (let c = 0; c < colEndTimes.length; c++) {
          if (colEndTimes[c] <= ev._displayStartMin) {
            placedCol = c;
            colEndTimes[c] = ev._displayEndMin;
            break;
          }
        }
        if (placedCol === -1) {
          placedCol = colEndTimes.length;
          colEndTimes.push(ev._displayEndMin);
        }
        ev._col = placedCol;
      }
      const totalCols = colEndTimes.length;
      for (const ev of cluster) {
        ev._totalCols = totalCols;
        positioned.push(ev);
      }
    }
    return positioned;
  }

  /* ---------------------------------------------------------
     Render Functions
     --------------------------------------------------------- */
  function renderAll() {
    renderHeader();
    renderSummaryStats();
    renderTimeline();
    renderInsights();
  }

  function renderHeader() {
    const d = parseDateKey(currentDateKey);
    const wd = d.getDay();
    el.currentDateLabel.textContent = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
    el.currentWeekdayBadge.textContent = WEEKDAYS[wd];
    el.currentWeekdayBadge.classList.remove('is-sun', 'is-sat');
    if (wd === 0) el.currentWeekdayBadge.classList.add('is-sun');
    if (wd === 6) el.currentWeekdayBadge.classList.add('is-sat');
  }

  function renderSummaryStats() {
    const plans = getDisplayEntriesForDate(currentDateKey, 'plan');
    const logs = getDisplayEntriesForDate(currentDateKey, 'log');

    const planMins = plans.reduce((acc, p) => acc + Math.max(0, p._displayEndMin - p._displayStartMin), 0);
    const logMins = logs.reduce((acc, l) => acc + Math.max(0, l._displayEndMin - l._displayStartMin), 0);
    const diff = logMins - planMins;

    el.statPlanTotal.textContent = formatDuration(planMins);
    el.statPlanCount.textContent = `${plans.length}件`;
    el.statLogTotal.textContent = formatDuration(logMins);
    el.statLogCount.textContent = `${logs.length}件`;
    el.statDiffTotal.textContent = formatSignedDiff(diff);
  }

  function renderTimeline() {
    const { startHour, endHour } = getVisibleHourBounds();
    const hourPx = getHourHeightPx();
    const totalHours = endHour - startHour;
    const totalHeight = totalHours * hourPx;

    el.timelineGrid.style.height = `${totalHeight}px`;

    // Build Time Gutter & Clickable Slots
    let gutterHtml = '';
    let slotsPlanHtml = '';
    let slotsLogHtml = '';

    for (let h = startHour; h < endHour; h++) {
      const top = (h - startHour) * hourPx;
      gutterHtml += `<div class="time-hour-label" style="top:${top}px">${pad2(h)}:00</div>`;
      slotsPlanHtml += `<div class="hour-slot" data-kind="plan" data-hour="${h}"></div>`;
      slotsLogHtml += `<div class="hour-slot" data-kind="log" data-hour="${h}"></div>`;
    }
    gutterHtml += `<div class="time-hour-label" style="top:${totalHeight - 6}px">${pad2(endHour)}:00</div>`;

    el.timeGutter.innerHTML = gutterHtml;
    el.slotsPlan.innerHTML = slotsPlanHtml;
    el.slotsLog.innerHTML = slotsLogHtml;

    // Render Events (including carryover from previous day)
    renderLaneEvents(el.eventsPlan, getDisplayEntriesForDate(currentDateKey, 'plan'), 'plan', startHour, hourPx);
    renderLaneEvents(el.eventsLog, getDisplayEntriesForDate(currentDateKey, 'log'), 'log', startHour, hourPx);

    updateNowLine(startHour, endHour, hourPx);
  }

  function renderLaneEvents(container, items, kind, startHour, hourPx) {
    const laidOut = computeEventLayout(items);
    const frag = document.createDocumentFragment();

    for (const item of laidOut) {
      const cat = getCategory(item.category);
      const dispStart = item._displayStartMin;
      const dispEnd = item._displayEndMin;
      const startOffsetMin = dispStart - startHour * 60;
      const dispDurationMin = Math.max(5, dispEnd - dispStart);
      const topPx = (startOffsetMin / 60) * hourPx + 1;
      const heightPx = Math.max(24, (dispDurationMin / 60) * hourPx - 2);

      const widthPct = 100 / item._totalCols;
      const leftPct = item._col * widthPct;

      const block = document.createElement('div');
      block.className = 'event-block';
      if (heightPx < 40) block.classList.add('is-compact');
      if (item._continuesNext) block.classList.add('is-continues-next');
      if (item._isCarryover) block.classList.add('is-carryover');

      block.style.top = `${topPx}px`;
      block.style.height = `${heightPx}px`;
      block.style.left = `calc(${leftPct}% + 3px)`;
      block.style.width = `calc(${widthPct}% - 6px)`;
      block.style.setProperty('--cat-color', cat.color);
      block.style.setProperty('--cat-bg', cat.bg);
      block.style.setProperty('--cat-border', cat.border);

      const timeStr = item._isCarryover
        ? `前日${minutesToTimeStr(item.startMin)}–${minutesToTimeStr(dispEnd)}`
        : `${minutesToTimeStr(item.startMin)}–${minutesToTimeStr(item.endMin)}`;
      const durStr = formatDuration(item.endMin - item.startMin);

      if (heightPx < 40) {
        block.innerHTML = `
          <span class="event-time">${escapeHtml(timeStr)}</span>
          <span class="event-title">${escapeHtml(item.title)}</span>
        `;
      } else {
        const copyBtnHtml = (kind === 'plan' && !item._isCarryover)
          ? `<button type="button" class="event-quick-copy" data-copy-plan="${escapeHtml(item.id)}" title="実績へコピー">→記録</button>`
          : (item._isCarryover ? '<span class="carryover-chip">前日から継続</span>' : '');
        const memoHtml = (item.memo && heightPx >= 64)
          ? `<div class="event-memo">${escapeHtml(item.memo)}</div>`
          : '';
        const moodHtml = (kind === 'log' && item.mood && MOODS[item.mood])
          ? `<span class="event-mood-badge">${escapeHtml(MOODS[item.mood])}</span>`
          : '';
        const overnightTag = item._continuesNext
          ? `<span class="carryover-chip">翌日へ継続</span>`
          : '';
        const badgesHtml = heightPx >= 52
          ? `<div class="event-badges">
               <span class="event-cat-tag">${escapeHtml(cat.name)}</span>
               <span class="event-mood-badge">${escapeHtml(durStr)}</span>
               ${overnightTag}
               ${moodHtml}
             </div>`
          : '';

        block.innerHTML = `
          <div class="event-top-row">
            <span class="event-time">${escapeHtml(timeStr)}</span>
            ${copyBtnHtml}
          </div>
          <div class="event-title">${escapeHtml(item.title)}</div>
          ${memoHtml}
          ${badgesHtml}
        `;
      }

      // Bottom edge resize handle (mouse drag to adjust duration; hidden on start-day of overnight event where end is on next day)
      if (!item._continuesNext) {
        const resizeHandle = document.createElement('div');
        resizeHandle.className = 'event-resize-handle';
        resizeHandle.title = '上下にドラッグして長さを変更（Shiftキーで5分刻み）';
        block.appendChild(resizeHandle);
      }

      // Mouse drag to move time or resize duration
      block.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || e.pointerType === 'touch') return;
        if (e.target.closest('button')) return;

        const isResize = Boolean(e.target.closest('.event-resize-handle'));
        // On a carryover block from previous day, only bottom-edge resize is draggable (clicking body opens editor)
        if (item._isCarryover && !isResize) return;

        const originY = e.clientY;
        const originStartMin = item.startMin;
        const originEndMin = item.endMin;
        const durationMin = Math.max(5, originEndMin - originStartMin);
        const sourceKey = item._sourceDateKey;

        let moved = false;
        let curStartMin = originStartMin;
        let curEndMin = originEndMin;
        let dragPill = null;

        const timeLabelEl = block.querySelector('.event-time');

        const updatePillPos = (clientX, clientY) => {
          if (!dragPill) return;
          const x = Math.min(window.innerWidth - 210, Math.max(8, clientX + 14));
          const y = Math.min(window.innerHeight - 40, Math.max(8, clientY - 18));
          dragPill.style.left = `${x}px`;
          dragPill.style.top = `${y}px`;
        };

        const onPointerMove = (moveEvent) => {
          const dy = moveEvent.clientY - originY;
          if (!moved && Math.abs(dy) <= 4) return;

          if (!moved) {
            moved = true;
            block.classList.add(isResize ? 'is-resizing' : 'is-dragging');
            document.body.classList.add(isResize ? 'is-timeline-resizing' : 'is-timeline-dragging');
            dragPill = document.createElement('div');
            dragPill.className = 'drag-time-pill';
            document.body.appendChild(dragPill);
          }

          const step = moveEvent.shiftKey ? 5 : 15;
          const rawDeltaMin = (dy / hourPx) * 60;
          const snappedDelta = Math.round(rawDeltaMin / step) * step;

          if (isResize) {
            curStartMin = originStartMin;
            if (item._isCarryover) {
              const originCarryEnd = originEndMin - 1440;
              const newCarryEnd = Math.max(step, Math.min(1440, originCarryEnd + snappedDelta));
              curEndMin = 1440 + newCarryEnd;
              const newHeightPx = Math.max(24, (newCarryEnd / 60) * hourPx - 2);
              block.style.height = `${newHeightPx}px`;
            } else {
              curEndMin = Math.max(originStartMin + step, Math.min(1440, originEndMin + snappedDelta));
              const newHeightPx = Math.max(24, ((curEndMin - curStartMin) / 60) * hourPx - 2);
              block.style.height = `${newHeightPx}px`;
            }
          } else {
            // Moving start-day block: allow moving start up to 23:45 (crossing midnight automatically if duration extends past 24:00)
            const maxStart = Math.min(1440 - step, 2880 - durationMin);
            curStartMin = Math.max(0, Math.min(maxStart, originStartMin + snappedDelta));
            curEndMin = curStartMin + durationMin;
            const visibleEnd = Math.min(1440, curEndMin);
            const newTopPx = ((curStartMin - startHour * 60) / 60) * hourPx + 1;
            const newHeightPx = Math.max(24, ((visibleEnd - curStartMin) / 60) * hourPx - 2);
            block.style.top = `${newTopPx}px`;
            block.style.height = `${newHeightPx}px`;
          }

          const previewTime = item._isCarryover
            ? `前日${minutesToTimeStr(curStartMin)}–${minutesToTimeStr(curEndMin - 1440)}`
            : `${minutesToTimeStr(curStartMin)}–${minutesToTimeStr(curEndMin)}`;
          if (timeLabelEl) timeLabelEl.textContent = previewTime;
          if (dragPill) {
            dragPill.textContent = `${minutesToTimeStr(curStartMin)} 〜 ${minutesToTimeStr(curEndMin)}（${formatDuration(curEndMin - curStartMin)}）`;
            updatePillPos(moveEvent.clientX, moveEvent.clientY);
          }
        };

        const cleanup = (commit) => {
          window.removeEventListener('pointermove', onPointerMove);
          window.removeEventListener('pointerup', onPointerUp);
          window.removeEventListener('pointercancel', onPointerCancel);
          block.classList.remove('is-dragging', 'is-resizing');
          document.body.classList.remove('is-timeline-dragging', 'is-timeline-resizing');
          if (dragPill) {
            dragPill.remove();
            dragPill = null;
          }

          if (!moved) return;
          block._suppressClick = true;
          setTimeout(() => { block._suppressClick = false; }, 0);

          if (commit && (curStartMin !== originStartMin || curEndMin !== originEndMin)) {
            const day = touchDay(sourceKey);
            const list = kind === 'log' ? day.logs : day.plans;
            const realItem = list.find((entry) => entry.id === item.id);
            if (realItem) {
              realItem.startMin = curStartMin;
              realItem.endMin = curEndMin;
              saveStore();
              renderAll();
              showToast(`「${realItem.title}」を ${minutesToTimeStr(curStartMin)}〜${minutesToTimeStr(curEndMin)} に変更しました`);
              if (kind === 'plan') {
                syncPlanUpsertToGcal(sourceKey, realItem);
              }
              return;
            }
          }
          renderTimeline();
        };

        const onPointerUp = () => cleanup(true);
        const onPointerCancel = () => cleanup(false);

        window.addEventListener('pointermove', onPointerMove);
        window.addEventListener('pointerup', onPointerUp);
        window.addEventListener('pointercancel', onPointerCancel);
      });

      block.addEventListener('click', (e) => {
        if (block._suppressClick) {
          block._suppressClick = false;
          return;
        }
        const copyTrigger = e.target.closest('[data-copy-plan]');
        if (copyTrigger) {
          e.stopPropagation();
          copySinglePlanToLog(item.id, item._sourceDateKey);
          return;
        }
        openEntryModal(kind, { entry: item, sourceDateKey: item._sourceDateKey });
      });

      frag.appendChild(block);
    }

    container.innerHTML = '';
    container.appendChild(frag);
  }

  function updateNowLine(startHour, endHour, hourPx) {
    if (currentDateKey !== getTodayKey()) {
      el.nowLine.classList.add('hidden');
      return;
    }
    const now = new Date();
    const nowMin = now.getHours() * 60 + now.getMinutes();
    if (nowMin < startHour * 60 || nowMin > endHour * 60) {
      el.nowLine.classList.add('hidden');
      return;
    }
    const topPx = ((nowMin - startHour * 60) / 60) * hourPx;
    el.nowLine.style.top = `${topPx}px`;
    el.nowBadge.textContent = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
    el.nowLine.classList.remove('hidden');
  }

  function renderInsights() {
    const day = peekDayData(currentDateKey);
    const ownPlans = day ? day.plans : [];
    const ownLogs = day ? day.logs : [];
    const dispPlans = getDisplayEntriesForDate(currentDateKey, 'plan');
    const dispLogs = getDisplayEntriesForDate(currentDateKey, 'log');
    const reflection = (day && day.reflection) ? day.reflection : { rating: 0, good: '', improve: '' };

    // 1. Category Comparison Chart (minutes belonging to currentDateKey)
    const totals = {};
    for (const cat of CATEGORIES) {
      totals[cat.id] = { cat, plan: 0, log: 0 };
    }
    for (const p of dispPlans) {
      const id = totals[p.category] ? p.category : 'other';
      totals[id].plan += Math.max(0, p._displayEndMin - p._displayStartMin);
    }
    for (const l of dispLogs) {
      const id = totals[l.category] ? l.category : 'other';
      totals[id].log += Math.max(0, l._displayEndMin - l._displayStartMin);
    }

    const activeRows = Object.values(totals).filter((r) => r.plan > 0 || r.log > 0);
    if (activeRows.length === 0) {
      el.categoryChart.innerHTML = '<div class="empty-state">予定または実績を登録するとカテゴリ別に集計されます</div>';
    } else {
      const maxMin = Math.max(60, ...activeRows.map((r) => Math.max(r.plan, r.log)));
      el.categoryChart.innerHTML = activeRows.map((r) => {
        const pPct = Math.round((r.plan / maxMin) * 100);
        const lPct = Math.round((r.log / maxMin) * 100);
        return `
          <div class="cat-row">
            <div class="cat-row-top">
              <span class="cat-row-name">
                <span class="cat-swatch" style="background:${r.cat.color}"></span>
                ${escapeHtml(r.cat.name)}
              </span>
              <span class="cat-row-vals">予定 ${formatDuration(r.plan)} / 実績 ${formatDuration(r.log)}</span>
            </div>
            <div class="cat-bars">
              <div class="bar-track"><div class="bar-fill bar-fill-plan" style="width:${pPct}%"></div></div>
              <div class="bar-track"><div class="bar-fill bar-fill-log" style="width:${lPct}%"></div></div>
            </div>
          </div>
        `;
      }).join('');
    }

    // 2. Today's Plan Checklist (shows whether copied/logged)
    const linkedIds = new Set(ownLogs.map((l) => l.linkedPlanId).filter(Boolean));
    const sortedPlans = [...ownPlans].sort((a, b) => a.startMin - b.startMin);
    const loggedCount = sortedPlans.filter((p) => linkedIds.has(p.id)).length;
    el.planCheckSummary.textContent = `${loggedCount} / ${sortedPlans.length} 記録済`;

    if (sortedPlans.length === 0) {
      el.planChecklist.innerHTML = '<div class="empty-state">この日の行動予定はまだありません</div>';
    } else {
      el.planChecklist.innerHTML = sortedPlans.map((p) => {
        const isLogged = linkedIds.has(p.id);
        return `
          <div class="plan-check-item">
            <div class="plan-check-info">
              <div class="plan-check-title">${escapeHtml(p.title)}</div>
              <div class="plan-check-time">${minutesToTimeStr(p.startMin)}〜${minutesToTimeStr(p.endMin)}（${formatDuration(p.endMin - p.startMin)}）</div>
            </div>
            <button type="button" class="btn-mini-log ${isLogged ? 'is-done' : ''}" data-checklist-copy="${escapeHtml(p.id)}">
              ${isLogged ? '記録済' : '実績へコピー'}
            </button>
          </div>
        `;
      }).join('');
    }

    // 3. Reflection inputs
    renderStarRating(reflection.rating || 0);
    if (document.activeElement !== el.reflectionGood) {
      el.reflectionGood.value = reflection.good || '';
    }
    if (document.activeElement !== el.reflectionImprove) {
      el.reflectionImprove.value = reflection.improve || '';
    }
  }

  function renderStarRating(value) {
    el.dayRating.querySelectorAll('.star-btn').forEach((btn) => {
      const v = Number(btn.dataset.value);
      btn.classList.toggle('active', v <= value);
    });
  }

  /* ---------------------------------------------------------
     Entry Modal (Create / Edit Plan or Log)
     --------------------------------------------------------- */
  function buildCategoryPicker(container, activeId, onPick) {
    container.innerHTML = CATEGORIES.map((c) => `
      <button type="button"
        class="cat-choice ${c.id === activeId ? 'selected' : ''}"
        data-cat="${c.id}"
        style="--choice-color:${c.color}; --choice-bg:${c.bg}">
        <span class="cat-swatch" style="background:${c.color}"></span>
        ${escapeHtml(c.name)}
      </button>
    `).join('');

    container.querySelectorAll('.cat-choice').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.dataset.cat;
        container.querySelectorAll('.cat-choice').forEach((b) => b.classList.remove('selected'));
        btn.classList.add('selected');
        onPick(cid);
      });
    });
  }

  function setModalKindUI(kind, isEditing) {
    el.entryKind.value = kind;
    const isLog = kind === 'log';
    el.entryKindPill.textContent = isLog ? '実績記録' : '行動予定';
    el.entryKindPill.classList.toggle('is-log', isLog);
    el.entryModalTitle.textContent = isEditing
      ? (isLog ? '実績記録を編集' : '行動予定を編集')
      : (isLog ? '実績を記録' : '行動予定を追加');
    el.btnSaveEntry.classList.toggle('is-log', isLog);
    el.logMoodGroup.classList.toggle('hidden', !isLog);

    el.kindSwitcher.classList.toggle('hidden', isEditing);
    el.kindSwitcher.querySelectorAll('.kind-opt').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.kind === kind);
    });

    el.btnCopySingleToLog.classList.toggle('hidden', !(isEditing && !isLog));
    el.btnAddSingleToGcal.classList.toggle('hidden', !isEditing);
  }

  function resolveEntryFormMinutes() {
    const startMin = inputTimeToMinutes(el.entryStart.value);
    const rawEndMin = inputTimeToMinutes(el.entryEnd.value);
    const isNextDay = Boolean(el.entryEndNextDay.checked);

    let endMin;
    if (isNextDay) {
      // Next day: 00:00 means 24:00 (1440), 02:00 means 翌02:00 (1560), etc.
      endMin = 1440 + rawEndMin;
    } else if (el.entryEnd.value === '00:00' && startMin > 0) {
      endMin = 1440;
    } else {
      endMin = rawEndMin;
    }
    return { startMin, endMin };
  }

  function updateEntryTimePreview() {
    const { startMin, endMin } = resolveEntryFormMinutes();
    const diff = endMin - startMin;
    el.entryTimePreview.classList.remove('is-overnight');
    if (diff <= 0) {
      el.entryTimePreview.textContent = '時刻を確認してください';
      return;
    }
    if (diff > 1440) {
      el.entryTimePreview.textContent = '24時間以内で設定してください';
      return;
    }
    if (endMin > 1440) {
      el.entryTimePreview.classList.add('is-overnight');
      el.entryTimePreview.textContent = `日またぎ：${minutesToTimeStr(startMin)}〜${minutesToTimeStr(endMin)}（${formatDuration(diff)}）`;
    } else {
      el.entryTimePreview.textContent = `${minutesToTimeStr(startMin)}〜${minutesToTimeStr(endMin)}（${formatDuration(diff)}）`;
    }
  }

  function openEntryModal(kind, options = {}) {
    const entry = options.entry || null;
    const isEditing = Boolean(entry);
    const sourceDateKey = options.sourceDateKey || (entry && entry._sourceDateKey) || currentDateKey;

    el.entryId.value = isEditing ? entry.id : '';
    el.entryDateKey.value = sourceDateKey;
    setModalKindUI(kind, isEditing);

    if (sourceDateKey !== currentDateKey) {
      el.entrySourceDateNote.textContent = `※ 前日（${sourceDateKey}）から日をまたぐ予定を編集しています`;
      el.entrySourceDateNote.classList.remove('hidden');
    } else {
      el.entrySourceDateNote.classList.add('hidden');
      el.entrySourceDateNote.textContent = '';
    }

    if (isEditing) {
      el.entryTitle.value = entry.title || '';
      el.entryStart.value = minutesToInputTime(entry.startMin);
      const isOvernight = entry.endMin > 1440;
      el.entryEndNextDay.checked = isOvernight;
      if (isOvernight) {
        el.entryEnd.value = minutesToInputTime(entry.endMin - 1440);
      } else {
        el.entryEnd.value = entry.endMin === 1440 ? '00:00' : minutesToInputTime(entry.endMin);
      }
      el.entryMemo.value = entry.memo || '';
      selectedCategory = entry.category || 'work';
      selectedMood = entry.mood || '';
      el.btnDeleteEntry.classList.remove('hidden');
    } else {
      const now = new Date();
      const defaultStart = typeof options.startMin === 'number'
        ? options.startMin
        : Math.min(23 * 60 + 45, Math.floor((now.getHours() * 60 + now.getMinutes()) / 15) * 15);
      const defaultEnd = defaultStart + 60;
      const isOvernight = defaultEnd > 1440;

      el.entryTitle.value = '';
      el.entryStart.value = minutesToInputTime(defaultStart);
      el.entryEndNextDay.checked = isOvernight;
      el.entryEnd.value = isOvernight
        ? minutesToInputTime(defaultEnd - 1440)
        : (defaultEnd === 1440 ? '00:00' : minutesToInputTime(defaultEnd));
      el.entryMemo.value = '';
      selectedCategory = 'work';
      selectedMood = '';
      el.btnDeleteEntry.classList.add('hidden');
    }

    updateEntryTimePreview();

    buildCategoryPicker(el.categoryPicker, selectedCategory, (cid) => {
      selectedCategory = cid;
    });
    updateMoodButtons();

    openModal('entryModal');
    setTimeout(() => el.entryTitle.focus(), 60);
  }

  function updateMoodButtons() {
    el.moodPicker.querySelectorAll('.mood-btn').forEach((btn) => {
      btn.classList.toggle('selected', btn.dataset.mood === selectedMood);
    });
  }

  function handleSaveEntry(e) {
    e.preventDefault();
    const id = el.entryId.value;
    const kind = el.entryKind.value === 'log' ? 'log' : 'plan';
    const targetDateKey = el.entryDateKey.value || currentDateKey;
    const title = el.entryTitle.value.trim();
    if (!title) {
      showToast('内容・タイトルを入力してください');
      return;
    }

    let { startMin, endMin } = resolveEntryFormMinutes();
    if (!el.entryEndNextDay.checked && endMin <= startMin) {
      // Automatically interpret earlier end time as next day if user didn't check the box
      endMin = 1440 + inputTimeToMinutes(el.entryEnd.value);
    }

    if (endMin <= startMin) {
      showToast('終了時刻は開始時刻より後に設定してください');
      return;
    }
    if (endMin - startMin > 1440) {
      showToast('1件の予定は24時間以内で設定してください');
      return;
    }

    const day = touchDay(targetDateKey);
    const list = kind === 'log' ? day.logs : day.plans;

    let savedItem = null;
    if (id) {
      const idx = list.findIndex((item) => item.id === id);
      if (idx !== -1) {
        list[idx] = {
          ...list[idx],
          title,
          startMin,
          endMin,
          category: selectedCategory,
          memo: el.entryMemo.value.trim(),
          mood: kind === 'log' ? selectedMood : undefined
        };
        savedItem = list[idx];
      }
      showToast(kind === 'log' ? '実績を更新しました' : '予定を更新しました');
    } else {
      savedItem = {
        id: generateId(kind),
        title,
        startMin,
        endMin,
        category: selectedCategory,
        memo: el.entryMemo.value.trim(),
        mood: kind === 'log' ? selectedMood : undefined
      };
      list.push(savedItem);
      showToast(kind === 'log' ? '実績を記録しました' : '予定を追加しました');
    }

    saveStore();
    closeModal('entryModal');
    renderAll();

    if (kind === 'plan' && savedItem) {
      syncPlanUpsertToGcal(targetDateKey, savedItem);
    }
  }

  function handleDeleteEntry() {
    const id = el.entryId.value;
    const kind = el.entryKind.value === 'log' ? 'log' : 'plan';
    const targetDateKey = el.entryDateKey.value || currentDateKey;
    if (!id) return;

    const day = touchDay(targetDateKey);
    let deletedPlan = null;
    if (kind === 'log') {
      day.logs = day.logs.filter((item) => item.id !== id);
    } else {
      deletedPlan = day.plans.find((item) => item.id === id) || null;
      day.plans = day.plans.filter((item) => item.id !== id);
    }
    saveStore();
    closeModal('entryModal');
    renderAll();
    showToast('削除しました');

    if (kind === 'plan' && deletedPlan) {
      syncPlanDeleteToGcal(targetDateKey, deletedPlan);
    }
  }

  /* ---------------------------------------------------------
     Copy Plan -> Log
     --------------------------------------------------------- */
  function copySinglePlanToLog(planId, sourceDateKey = currentDateKey) {
    const targetDateKey = sourceDateKey || currentDateKey;
    const day = touchDay(targetDateKey);
    const plan = day.plans.find((p) => p.id === planId);
    if (!plan) return;

    const newLog = {
      id: generateId('log'),
      title: plan.title,
      startMin: plan.startMin,
      endMin: plan.endMin,
      category: plan.category,
      memo: plan.memo || '',
      mood: 'good',
      linkedPlanId: plan.id
    };
    day.logs.push(newLog);
    saveStore();
    renderAll();
    showToast(`「${plan.title}」を実績へコピーしました`);
  }

  function copyAllPlansToLog() {
    const day = getDayData(currentDateKey);
    if (day.plans.length === 0) {
      showToast('コピーできる予定がありません');
      return;
    }
    const existingLinked = new Set(day.logs.map((l) => l.linkedPlanId).filter(Boolean));
    const toCopy = day.plans.filter((p) => !existingLinked.has(p.id));
    if (toCopy.length === 0) {
      showToast('すべての予定がすでに実績へコピー済みです');
      return;
    }
    if (!confirm(`未コピーの予定 ${toCopy.length} 件を「実際の記録」へコピーしますか？`)) {
      return;
    }
    touchDay(currentDateKey);
    for (const plan of toCopy) {
      day.logs.push({
        id: generateId('log'),
        title: plan.title,
        startMin: plan.startMin,
        endMin: plan.endMin,
        category: plan.category,
        memo: plan.memo || '',
        mood: '',
        linkedPlanId: plan.id
      });
    }
    saveStore();
    renderAll();
    showToast(`${toCopy.length}件の予定を実績へコピーしました`);
  }

  /* ---------------------------------------------------------
     Live Activity Timer (Real-time Logging)
     --------------------------------------------------------- */
  function updateLiveTimerUI() {
    if (!activeTimer) {
      el.liveTimerBar.classList.add('hidden');
      el.btnTimerToggle.classList.remove('is-running');
      el.timerBtnLabel.textContent = '計測開始';
      if (timerIntervalId) {
        clearInterval(timerIntervalId);
        timerIntervalId = null;
      }
      return;
    }

    el.liveTimerBar.classList.remove('hidden');
    el.btnTimerToggle.classList.add('is-running');
    el.timerBtnLabel.textContent = '計測中';
    el.liveTimerTitle.textContent = activeTimer.title;

    const startDate = new Date(activeTimer.startTimestamp);
    el.liveTimerMeta.textContent = `開始 ${pad2(startDate.getHours())}:${pad2(startDate.getMinutes())}`;

    const tick = () => {
      if (!activeTimer) return;
      const elapsedSec = Math.max(0, Math.floor((Date.now() - activeTimer.startTimestamp) / 1000));
      const h = Math.floor(elapsedSec / 3600);
      const m = Math.floor((elapsedSec % 3600) / 60);
      const s = elapsedSec % 60;
      el.liveTimerClock.textContent = `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
    };
    tick();
    if (!timerIntervalId) {
      timerIntervalId = setInterval(tick, 1000);
    }
  }

  function openTimerModal() {
    if (activeTimer) {
      // If already running, jump to stop confirmation
      stopTimerAndRecord();
      return;
    }
    el.timerTitleInput.value = '';
    timerCategory = 'work';
    buildCategoryPicker(el.timerCategoryPicker, timerCategory, (cid) => {
      timerCategory = cid;
    });
    openModal('timerModal');
    setTimeout(() => el.timerTitleInput.focus(), 60);
  }

  function handleStartTimer(e) {
    e.preventDefault();
    const title = el.timerTitleInput.value.trim();
    if (!title) return;

    const now = new Date();
    saveActiveTimer({
      title,
      category: timerCategory,
      startTimestamp: now.getTime(),
      dateKey: formatDateKey(now)
    });
    closeModal('timerModal');
    updateLiveTimerUI();
    showToast(`「${title}」の計測を開始しました`);
  }

  function stopTimerAndRecord() {
    if (!activeTimer) return;
    const startDate = new Date(activeTimer.startTimestamp);
    const endDate = new Date();
    const targetDateKey = activeTimer.dateKey || formatDateKey(startDate);

    const startMin = startDate.getHours() * 60 + startDate.getMinutes();
    let endMin = endDate.getHours() * 60 + endDate.getMinutes();
    if (formatDateKey(endDate) !== targetDateKey) {
      const elapsedMin = Math.max(5, Math.min(1440, Math.round((endDate.getTime() - startDate.getTime()) / 60000)));
      endMin = Math.min(2880, startMin + elapsedMin);
    }
    if (endMin <= startMin) {
      endMin = Math.min(2880, startMin + 5);
    }

    const day = touchDay(targetDateKey);
    const newLog = {
      id: generateId('log'),
      title: activeTimer.title,
      startMin,
      endMin,
      category: activeTimer.category || 'work',
      memo: 'タイマー計測で記録',
      mood: 'good'
    };
    day.logs.push(newLog);
    saveStore();
    saveActiveTimer(null);
    updateLiveTimerUI();

    currentDateKey = targetDateKey;
    renderAll();
    showToast(`「${newLog.title}」を実績に記録しました`);
  }

  /* ---------------------------------------------------------
     Calendar Modal
     --------------------------------------------------------- */
  function renderCalendar() {
    const year = calendarCursor.getFullYear();
    const month = calendarCursor.getMonth();
    el.calMonthLabel.textContent = `${year}年${month + 1}月`;

    const firstDay = new Date(year, month, 1);
    const startOffset = firstDay.getDay();
    const gridStart = new Date(year, month, 1 - startOffset);
    const todayKey = getTodayKey();

    let html = '';
    for (let i = 0; i < 42; i++) {
      const d = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
      const key = formatDateKey(d);
      const isOther = d.getMonth() !== month;
      const isToday = key === todayKey;
      const isSelected = key === currentDateKey;
      const dayData = peekDayData(key);
      const prevDayData = peekDayData(addDays(key, -1));
      const hasPlan = (dayData && dayData.plans && dayData.plans.length > 0) ||
        (prevDayData && prevDayData.plans && prevDayData.plans.some((p) => p.endMin > 1440));
      const hasLog = (dayData && dayData.logs && dayData.logs.length > 0) ||
        (prevDayData && prevDayData.logs && prevDayData.logs.some((l) => l.endMin > 1440));

      const classes = ['cal-day'];
      if (isOther) classes.push('is-other-month');
      if (isToday) classes.push('is-today');
      if (isSelected) classes.push('is-selected');

      html += `
        <button type="button" class="${classes.join(' ')}" data-cal-date="${key}">
          <span>${d.getDate()}</span>
          <span class="cal-dots">
            ${hasPlan ? '<i class="dot-sm dot-plan"></i>' : ''}
            ${hasLog ? '<i class="dot-sm dot-log"></i>' : ''}
          </span>
        </button>
      `;
    }
    el.calGrid.innerHTML = html;
  }

  /* ---------------------------------------------------------
     Templates Modal
     --------------------------------------------------------- */
  function renderTemplates() {
    if (store.templates.length === 0) {
      el.templateList.innerHTML = '<div class="empty-state">まだテンプレートがありません。今日の予定を作成して保存してみましょう。</div>';
      return;
    }
    el.templateList.innerHTML = store.templates.map((tpl) => `
      <div class="template-item">
        <div>
          <strong>${escapeHtml(tpl.name)}</strong>
          <div class="template-meta">${tpl.items.length}件の予定</div>
        </div>
        <div class="template-actions">
          <button type="button" class="btn-teal-ghost" data-apply-tpl="${escapeHtml(tpl.id)}">この日に適用</button>
          <button type="button" class="btn-danger-ghost" data-del-tpl="${escapeHtml(tpl.id)}">削除</button>
        </div>
      </div>
    `).join('');
  }

  function handleSaveTemplate() {
    const name = el.templateNameInput.value.trim();
    if (!name) {
      showToast('テンプレート名を入力してください');
      return;
    }
    const day = peekDayData(currentDateKey);
    if (!day || day.plans.length === 0) {
      showToast('この日の「行動予定」が0件のため保存できません');
      return;
    }
    store.templates.unshift({
      id: generateId('tpl'),
      name,
      items: day.plans.map(({ title, startMin, endMin, category, memo }) => ({
        title, startMin, endMin, category, memo: memo || ''
      }))
    });
    touchTemplates();
    saveStore();
    el.templateNameInput.value = '';
    renderTemplates();
    showToast(`テンプレート「${name}」を保存しました`);
  }

  function applyTemplateToCurrentDay(tplId) {
    const tpl = store.templates.find((t) => t.id === tplId);
    if (!tpl) return;
    const day = getDayData(currentDateKey);
    if (day.plans.length > 0) {
      if (!confirm('現在の予定に追加しますか？（既存の予定は残ります）')) return;
    }
    touchDay(currentDateKey);
    const addedPlans = [];
    for (const item of tpl.items) {
      const newPlan = {
        id: generateId('plan'),
        title: item.title,
        startMin: item.startMin,
        endMin: item.endMin,
        category: item.category,
        memo: item.memo || ''
      };
      day.plans.push(newPlan);
      addedPlans.push(newPlan);
    }
    saveStore();
    closeModal('templatesModal');
    renderAll();
    showToast(`「${tpl.name}」を適用しました`);
    if (isGcalAutoEnabled() && addedPlans.length > 0) {
      syncPlansBatchToGcal(currentDateKey, addedPlans, { silent: true });
    }
  }

  /* ---------------------------------------------------------
     Sample Data & Export / Import
     --------------------------------------------------------- */
  function loadSampleData() {
    const day = getDayData(currentDateKey);
    if ((day.plans.length > 0 || day.logs.length > 0) &&
        !confirm('この日にサンプルの予定と実績を追加しますか？')) {
      return;
    }
    touchDay(currentDateKey);

    const p1 = generateId('plan');
    const p2 = generateId('plan');
    const p3 = generateId('plan');
    const p4 = generateId('plan');
    const p5 = generateId('plan');

    day.plans.push(
      { id: p1, title: '朝のストレッチ＆支度', startMin: 7 * 60, endMin: 7 * 60 + 45, category: 'health', memo: '水分補給と軽い体操' },
      { id: p2, title: '企画書・資料作成', startMin: 9 * 60, endMin: 11 * 60 + 30, category: 'work', memo: 'ドラフト完成を目標' },
      { id: p3, title: 'ランチ＆休憩', startMin: 12 * 60, endMin: 13 * 60, category: 'meal', memo: '' },
      { id: p4, title: 'ミーティング＆メール対応', startMin: 13 * 60 + 30, endMin: 15 * 60 + 30, category: 'work', memo: '週次定例と返信' },
      { id: p5, title: '英語・資格の勉強', startMin: 19 * 60 + 30, endMin: 20 * 60 + 30, category: 'study', memo: '単語とリスニング' }
    );

    day.logs.push(
      { id: generateId('log'), title: '朝のストレッチ＆支度', startMin: 7 * 60 + 10, endMin: 7 * 60 + 50, category: 'health', memo: '10分寝坊したがスッキリ', mood: 'good', linkedPlanId: p1 },
      { id: generateId('log'), title: '企画書・資料作成', startMin: 9 * 60, endMin: 12 * 60 + 15, category: 'work', memo: '予想より構成に時間がかかったが完成！', mood: 'great', linkedPlanId: p2 },
      { id: generateId('log'), title: 'ランチ＆休憩', startMin: 12 * 60 + 15, endMin: 13 * 60 + 10, category: 'meal', memo: '少し遅めに昼食', mood: 'normal', linkedPlanId: p3 },
      { id: generateId('log'), title: '急ぎの問い合わせ対応', startMin: 15 * 60 + 30, endMin: 16 * 60 + 15, category: 'work', memo: '予定外の割り込みタスク', mood: 'tough' }
    );

    day.reflection = {
      rating: 4,
      good: '午前中の企画書を最後までやり切れた。',
      improve: '資料作成の見積もりが45分甘かったので次回はバッファを入れる。'
    };

    saveStore();
    closeModal('dataModal');
    renderAll();
    scrollToHour(7);
    showToast('サンプルデータを読み込みました');
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }

  function exportJson() {
    const json = JSON.stringify(store, null, 2);
    downloadFile(`daylog-backup-${getTodayKey()}.json`, json, 'application/json');
    showToast('JSONバックアップを保存しました');
  }

  function importJson(file) {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed || typeof parsed.days !== 'object') {
          throw new Error('Invalid format');
        }
        if (!confirm('バックアップデータを取り込みます。現在のデータと統合（同じ日付は上書き）しますか？')) {
          return;
        }
        const nowTs = Date.now();
        for (const [dk, dVal] of Object.entries(parsed.days)) {
          store.days[dk] = Object.assign({ plans: [], logs: [], reflection: { rating: 0, good: '', improve: '' } }, dVal, { updatedAt: nowTs });
        }
        if (Array.isArray(parsed.templates)) {
          const existingIds = new Set(store.templates.map((t) => t.id));
          for (const tpl of parsed.templates) {
            if (!existingIds.has(tpl.id)) store.templates.push(tpl);
          }
          touchTemplates();
        }
        saveStore();
        closeModal('dataModal');
        renderAll();
        showToast('バックアップを復元しました');
      } catch {
        showToast('JSONファイルの形式が正しくありません');
      }
    };
    reader.readAsText(file);
  }

  function exportCsv() {
    const rows = [['日付', '種別', '開始', '終了', '所要(分)', 'タイトル', 'カテゴリ', '手応え', 'メモ']];
    const dateKeys = Object.keys(store.days).sort();
    for (const dk of dateKeys) {
      const day = store.days[dk];
      for (const p of (day.plans || [])) {
        rows.push([
          dk, '予定', minutesToTimeStr(p.startMin), minutesToTimeStr(p.endMin),
          String(p.endMin - p.startMin), p.title, getCategory(p.category).name, '', p.memo || ''
        ]);
      }
      for (const l of (day.logs || [])) {
        rows.push([
          dk, '実績', minutesToTimeStr(l.startMin), minutesToTimeStr(l.endMin),
          String(l.endMin - l.startMin), l.title, getCategory(l.category).name,
          (l.mood && MOODS[l.mood]) ? MOODS[l.mood] : '', l.memo || ''
        ]);
      }
    }
    const csvCell = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const csvText = '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
    downloadFile(`daylog-export-${getTodayKey()}.csv`, csvText, 'text/csv;charset=utf-8');
    showToast('CSVファイルを出力しました');
  }

  /* ---------------------------------------------------------
     GitHub Secret Gist Cloud Sync
     --------------------------------------------------------- */
  function formatDateTimeShort(ts) {
    if (!ts) return 'まだ同期されていません';
    const d = new Date(ts);
    return `${d.getMonth() + 1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }

  function hasDayContent(day) {
    if (!day) return false;
    const hasPlans = Array.isArray(day.plans) && day.plans.length > 0;
    const hasLogs = Array.isArray(day.logs) && day.logs.length > 0;
    const ref = day.reflection || {};
    const hasRef = Boolean(ref.rating) || Boolean((ref.good || '').trim()) || Boolean((ref.improve || '').trim());
    return hasPlans || hasLogs || hasRef;
  }

  function buildSyncPayload() {
    return {
      version: 1,
      updatedAt: store.updatedAt || Date.now(),
      templatesUpdatedAt: store.templatesUpdatedAt || 0,
      days: store.days,
      templates: store.templates
    };
  }

  function mergeStores(localStore, remoteData) {
    const mergedDays = {};
    const localDays = localStore.days || {};
    const remoteDays = (remoteData && remoteData.days && typeof remoteData.days === 'object') ? remoteData.days : {};

    const allKeys = new Set([...Object.keys(localDays), ...Object.keys(remoteDays)]);
    let localChanged = false;
    let remoteNeedsUpdate = false;

    for (const dk of allKeys) {
      const ld = localDays[dk];
      const rd = remoteDays[dk];

      if (ld && !rd) {
        mergedDays[dk] = ld;
        if (hasDayContent(ld) || ld.updatedAt) remoteNeedsUpdate = true;
      } else if (!ld && rd) {
        mergedDays[dk] = rd;
        if (hasDayContent(rd) || rd.updatedAt) localChanged = true;
      } else {
        const lt = typeof ld.updatedAt === 'number' ? ld.updatedAt : 0;
        const rt = typeof rd.updatedAt === 'number' ? rd.updatedAt : 0;

        if (rt > lt) {
          mergedDays[dk] = rd;
          localChanged = true;
        } else if (lt > rt) {
          mergedDays[dk] = ld;
          remoteNeedsUpdate = true;
        } else {
          // Both timestamps equal (e.g. legacy un-timestamped data = 0)
          const lHas = hasDayContent(ld);
          const rHas = hasDayContent(rd);
          if (!lHas && rHas) {
            mergedDays[dk] = rd;
            localChanged = true;
          } else if (lHas && !rHas) {
            mergedDays[dk] = ld;
            remoteNeedsUpdate = true;
          } else {
            mergedDays[dk] = ld;
          }
        }
      }
    }

    // Merge templates using templatesUpdatedAt
    const lTplTs = typeof localStore.templatesUpdatedAt === 'number' ? localStore.templatesUpdatedAt : 0;
    const rTplTs = typeof remoteData?.templatesUpdatedAt === 'number' ? remoteData.templatesUpdatedAt : 0;
    const localTemplates = Array.isArray(localStore.templates) ? localStore.templates : [];
    const remoteTemplates = Array.isArray(remoteData?.templates) ? remoteData.templates : [];

    let mergedTemplates = localTemplates;
    let mergedTemplatesUpdatedAt = lTplTs;

    if (rTplTs > lTplTs || (localTemplates.length === 0 && remoteTemplates.length > 0 && lTplTs === 0)) {
      mergedTemplates = remoteTemplates;
      mergedTemplatesUpdatedAt = rTplTs;
      if (JSON.stringify(localTemplates) !== JSON.stringify(remoteTemplates)) {
        localChanged = true;
      }
    } else if (lTplTs > rTplTs || (localTemplates.length > 0 && remoteTemplates.length === 0)) {
      mergedTemplates = localTemplates;
      mergedTemplatesUpdatedAt = lTplTs || Date.now();
      remoteNeedsUpdate = true;
    }

    return {
      merged: {
        ...localStore,
        days: mergedDays,
        templates: mergedTemplates,
        templatesUpdatedAt: mergedTemplatesUpdatedAt,
        updatedAt: Math.max(localStore.updatedAt || 0, remoteData?.updatedAt || 0, Date.now())
      },
      localChanged,
      remoteNeedsUpdate
    };
  }

  function updateSyncUI() {
    const connected = Boolean(syncConfig.token);

    // Header button
    el.btnSyncStatus.classList.remove('is-synced', 'is-syncing', 'is-error');
    if (!connected) {
      el.syncStatusLabel.textContent = '同期設定';
      el.btnSyncStatus.title = 'GitHubクラウド同期を設定';
    } else if (syncUiState === 'syncing') {
      el.btnSyncStatus.classList.add('is-syncing');
      el.syncStatusLabel.textContent = '同期中...';
      el.btnSyncStatus.title = 'GitHubと同期しています';
    } else if (syncUiState === 'error') {
      el.btnSyncStatus.classList.add('is-error');
      el.syncStatusLabel.textContent = '同期エラー';
      el.btnSyncStatus.title = syncLastError || '同期エラーが発生しました';
    } else {
      el.btnSyncStatus.classList.add('is-synced');
      el.syncStatusLabel.textContent = '同期済';
      el.btnSyncStatus.title = `最終同期: ${formatDateTimeShort(syncConfig.lastSyncedAt)}`;
    }

    // Modal status card
    el.syncStatusCard.classList.remove('is-synced', 'is-error');
    if (!connected) {
      el.syncModalBadge.textContent = '未接続';
      el.syncLastTime.textContent = 'まだ同期されていません';
      el.syncModalMessage.textContent = 'GitHubトークンを設定すると、別のPCやスマホと自動で予定・記録が同期されます。';
      el.syncConnectedActions.classList.add('hidden');
      el.btnConnectSync.textContent = 'このトークンで接続して同期';
    } else {
      el.syncConnectedActions.classList.remove('hidden');
      el.syncLastTime.textContent = `最終同期: ${formatDateTimeShort(syncConfig.lastSyncedAt)}`;
      el.btnConnectSync.textContent = 'トークンを更新して再同期';

      if (syncUiState === 'syncing') {
        el.syncModalBadge.textContent = '同期中...';
        el.syncModalMessage.textContent = 'GitHubの非公開領域（Secret Gist）と最新データをやり取りしています...';
      } else if (syncUiState === 'error') {
        el.syncStatusCard.classList.add('is-error');
        el.syncModalBadge.textContent = '同期エラー';
        el.syncModalMessage.textContent = syncLastError || '通信エラーが発生しました。ネットワークまたはトークンを確認してください。';
      } else {
        el.syncStatusCard.classList.add('is-synced');
        el.syncModalBadge.textContent = '接続中（非公開Gist）';
        const userNote = syncConfig.username ? `GitHubアカウント（@${syncConfig.username}）` : 'GitHub';
        el.syncModalMessage.textContent = `${userNote}の非公開Gistに自動同期されます。編集すると自動で保存され、別端末で開くと最新データが反映されます。`;
      }
    }
  }

  async function githubRequest(url, token, options = {}) {
    const res = await fetch(url, {
      ...options,
      cache: 'no-store',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/vnd.github+json',
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...(options.headers || {})
      }
    });
    if (!res.ok) {
      let detail = '';
      try {
        const errJson = await res.json();
        detail = errJson.message || '';
      } catch {
        // ignore
      }
      const err = new Error(detail || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  function formatGitHubError(err) {
    if (err && err.status === 401) {
      return 'トークンが無効または期限切れです。新しいトークンを作成して入力してください。';
    }
    if (err && err.status === 403) {
      return 'アクセス権限が不足しています。トークン作成時に「gist」にチェックが入っているか確認してください。';
    }
    if (err && err.status === 404) {
      return '保存先Gistが見つかりませんでした。もう一度「今すぐ同期」を押すと自動で再作成します。';
    }
    return 'オフラインまたは通信エラーのため同期できませんでした（端末内には保存済みです）。';
  }

  async function findExistingDayLogGist(token) {
    const gists = await githubRequest('https://api.github.com/gists?per_page=100', token);
    if (!Array.isArray(gists)) return null;
    return gists.find((g) => g.files && Object.prototype.hasOwnProperty.call(g.files, GIST_FILENAME)) || null;
  }

  async function createDayLogGist(token) {
    const payload = buildSyncPayload();
    return githubRequest('https://api.github.com/gists', token, {
      method: 'POST',
      body: JSON.stringify({
        description: GIST_DESCRIPTION,
        public: false,
        files: {
          [GIST_FILENAME]: {
            content: JSON.stringify(payload, null, 2)
          }
        }
      })
    });
  }

  async function pushToDayLogGist(token, gistId) {
    const payload = buildSyncPayload();
    return githubRequest(`https://api.github.com/gists/${gistId}`, token, {
      method: 'PATCH',
      body: JSON.stringify({
        description: GIST_DESCRIPTION,
        files: {
          [GIST_FILENAME]: {
            content: JSON.stringify(payload, null, 2)
          }
        }
      })
    });
  }

  async function syncWithGitHub(options = {}) {
    const { silent = false, forcePush = false } = options;
    const token = (syncConfig.token || '').trim();
    if (!token) return false;

    if (isSyncing) {
      pendingSyncAfterCurrent = true;
      return false;
    }

    isSyncing = true;
    syncUiState = 'syncing';
    syncLastError = '';
    updateSyncUI();

    try {
      // 1. Discover or create Gist if gistId not yet linked
      if (!syncConfig.gistId) {
        const existing = await findExistingDayLogGist(token);
        if (existing) {
          syncConfig.gistId = existing.id;
          if (existing.owner && existing.owner.login) {
            syncConfig.username = existing.owner.login;
          }
          saveSyncConfig();
        } else {
          const created = await createDayLogGist(token);
          syncConfig.gistId = created.id;
          if (created.owner && created.owner.login) {
            syncConfig.username = created.owner.login;
          }
          syncConfig.lastSyncedAt = Date.now();
          saveSyncConfig();
          syncUiState = 'synced';
          updateSyncUI();
          if (!silent) showToast('GitHubに非公開の同期データを作成しました');
          return true;
        }
      }

      // 2. Fetch current remote Gist
      let remoteGist;
      try {
        remoteGist = await githubRequest(`https://api.github.com/gists/${syncConfig.gistId}`, token);
      } catch (err) {
        if (err && err.status === 404) {
          // Gist was deleted on GitHub; clear ID and recreate/rediscover once
          syncConfig.gistId = '';
          saveSyncConfig();
          const existing = await findExistingDayLogGist(token);
          if (existing) {
            syncConfig.gistId = existing.id;
            saveSyncConfig();
            remoteGist = await githubRequest(`https://api.github.com/gists/${syncConfig.gistId}`, token);
          } else {
            const created = await createDayLogGist(token);
            syncConfig.gistId = created.id;
            if (created.owner && created.owner.login) syncConfig.username = created.owner.login;
            syncConfig.lastSyncedAt = Date.now();
            saveSyncConfig();
            syncUiState = 'synced';
            updateSyncUI();
            if (!silent) showToast('同期先を再作成して保存しました');
            return true;
          }
        } else {
          throw err;
        }
      }

      if (remoteGist.owner && remoteGist.owner.login) {
        syncConfig.username = remoteGist.owner.login;
      }

      const fileObj = remoteGist.files && remoteGist.files[GIST_FILENAME];
      let remoteData = null;
      if (fileObj) {
        let rawContent = fileObj.content || '';
        if (fileObj.truncated && fileObj.raw_url) {
          const rawRes = await fetch(fileObj.raw_url, { cache: 'no-store' });
          rawContent = await rawRes.text();
        }
        try {
          remoteData = JSON.parse(rawContent);
        } catch {
          remoteData = null;
        }
      }

      // 3. Merge date-by-date
      const { merged, localChanged, remoteNeedsUpdate } = mergeStores(store, remoteData || {});
      if (localChanged) {
        store = merged;
        saveStore({ sync: false });
        renderAll();
      }

      // 4. Push merged state if local had newer edits or forcePush
      if (remoteNeedsUpdate || forcePush || !fileObj) {
        await pushToDayLogGist(token, syncConfig.gistId);
      }

      syncConfig.lastSyncedAt = Date.now();
      saveSyncConfig();
      syncUiState = 'synced';
      updateSyncUI();
      if (!silent) {
        showToast(localChanged ? '最新データを同期して反映しました' : 'GitHubと同期しました');
      }
      return true;
    } catch (err) {
      console.error('GitHub Sync Error:', err);
      syncUiState = 'error';
      syncLastError = formatGitHubError(err);
      updateSyncUI();
      if (!silent) showToast(syncLastError);
      return false;
    } finally {
      isSyncing = false;
      if (pendingSyncAfterCurrent) {
        pendingSyncAfterCurrent = false;
        scheduleCloudSync(400);
      }
    }
  }

  function scheduleCloudSync(delayMs = 1500) {
    if (!syncConfig.token) return;
    clearTimeout(syncDebounceTimer);
    syncDebounceTimer = setTimeout(() => {
      syncWithGitHub({ silent: true, forcePush: true });
    }, delayMs);
  }

  function openSyncModal() {
    el.githubTokenInput.value = syncConfig.token || '';
    el.githubTokenInput.type = 'password';
    el.btnToggleTokenVis.textContent = '表示';
    updateSyncUI();
    openModal('syncModal');
  }

  async function handleConnectSync(e) {
    e.preventDefault();
    const token = el.githubTokenInput.value.trim();
    if (!token) {
      showToast('GitHubトークンを入力してください');
      return;
    }
    const tokenChanged = token !== syncConfig.token;
    syncConfig.token = token;
    if (tokenChanged) {
      syncConfig.gistId = '';
      syncConfig.username = '';
    }
    saveSyncConfig();
    el.btnConnectSync.disabled = true;
    try {
      await syncWithGitHub({ silent: false });
    } finally {
      el.btnConnectSync.disabled = false;
    }
  }

  function handleDisconnectSync() {
    if (!confirm('この端末のGitHub同期を解除しますか？（端末内のデータとGitHub上のデータはどちらも消えません）')) {
      return;
    }
    clearTimeout(syncDebounceTimer);
    syncConfig = { token: '', gistId: '', lastSyncedAt: 0, username: '' };
    saveSyncConfig();
    syncUiState = 'idle';
    syncLastError = '';
    el.githubTokenInput.value = '';
    updateSyncUI();
    showToast('GitHub同期を解除しました');
  }

  /* ---------------------------------------------------------
     Google Calendar One-Way Upload (Template URL & .ics)
     --------------------------------------------------------- */
  function formatLocalIcsDateTime(dateKey, min) {
    const clamped = Math.max(0, Math.min(2880, Math.round(min)));
    const dayOffset = Math.floor(clamped / 1440);
    const remMin = clamped % 1440;
    const targetKey = dayOffset > 0 ? addDays(dateKey, dayOffset) : dateKey;
    const [y, m, d] = targetKey.split('-');
    const hh = pad2(Math.floor(remMin / 60));
    const mm = pad2(remMin % 60);
    return `${y}${m}${d}T${hh}${mm}00`;
  }

  function buildGoogleCalendarUrl(dateKey, item, kind) {
    const startStr = formatLocalIcsDateTime(dateKey, item.startMin);
    const endStr = formatLocalIcsDateTime(dateKey, item.endMin);
    const catName = getCategory(item.category).name;
    const title = kind === 'log' ? `[実績] ${item.title}` : item.title;

    const details = [`カテゴリ: ${catName}`];
    if (kind === 'log' && item.mood && MOODS[item.mood]) {
      details.push(`手応え: ${MOODS[item.mood]}`);
    }
    if (item.memo && item.memo.trim()) {
      details.push(item.memo.trim());
    }
    details.push('（DayLogより登録）');

    const params = new URLSearchParams({
      action: 'TEMPLATE',
      text: title,
      dates: `${startStr}/${endStr}`,
      details: details.join('\n'),
      ctz: 'Asia/Tokyo'
    });
    return `https://calendar.google.com/calendar/render?${params.toString()}`;
  }

  function escapeIcsText(str) {
    return String(str ?? '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r\n|\r|\n/g, '\\n');
  }

  function formatUtcStamp(date) {
    return `${date.getUTCFullYear()}${pad2(date.getUTCMonth() + 1)}${pad2(date.getUTCDate())}T${pad2(date.getUTCHours())}${pad2(date.getUTCMinutes())}${pad2(date.getUTCSeconds())}Z`;
  }

  function buildIcsContent(records) {
    const dtStamp = formatUtcStamp(new Date());
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//DayLog//Daily Schedule//JA',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:DayLog',
      'X-WR-TIMEZONE:Asia/Tokyo',
      'BEGIN:VTIMEZONE',
      'TZID:Asia/Tokyo',
      'BEGIN:STANDARD',
      'DTSTART:19700101T000000',
      'TZOFFSETFROM:+0900',
      'TZOFFSETTO:+0900',
      'TZNAME:JST',
      'END:STANDARD',
      'END:VTIMEZONE'
    ];

    for (const rec of records) {
      const { dateKey, item, kind } = rec;
      const catName = getCategory(item.category).name;
      const summary = kind === 'log' ? `[実績] ${item.title}` : item.title;
      const descParts = [`カテゴリ: ${catName}`];
      if (kind === 'log' && item.mood && MOODS[item.mood]) {
        descParts.push(`手応え: ${MOODS[item.mood]}`);
      }
      if (item.memo && item.memo.trim()) {
        descParts.push(item.memo.trim());
      }
      descParts.push('（DayLogより出力）');

      lines.push(
        'BEGIN:VEVENT',
        `UID:${escapeIcsText(item.id || generateId('ev'))}@daylog.local`,
        `DTSTAMP:${dtStamp}`,
        `DTSTART;TZID=Asia/Tokyo:${formatLocalIcsDateTime(dateKey, item.startMin)}`,
        `DTEND;TZID=Asia/Tokyo:${formatLocalIcsDateTime(dateKey, item.endMin)}`,
        `SUMMARY:${escapeIcsText(summary)}`,
        `DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`,
        `CATEGORIES:${escapeIcsText(catName)}`,
        'END:VEVENT'
      );
    }

    lines.push('END:VCALENDAR', '');
    return lines.join('\r\n');
  }

  function exportIcs(scope) {
    const records = [];
    let filename = `daylog-${currentDateKey}.ics`;

    if (scope === 'day-plan' || scope === 'day-log') {
      const day = peekDayData(currentDateKey);
      const kind = scope === 'day-log' ? 'log' : 'plan';
      const list = day ? (kind === 'log' ? day.logs : day.plans) : [];
      const sorted = [...list].sort((a, b) => a.startMin - b.startMin);
      for (const item of sorted) {
        records.push({ dateKey: currentDateKey, item, kind });
      }
      filename = `daylog-${kind}-${currentDateKey}.ics`;
    } else if (scope === 'all-plan') {
      const dateKeys = Object.keys(store.days).sort();
      for (const dk of dateKeys) {
        const day = store.days[dk];
        const sorted = [...(day.plans || [])].sort((a, b) => a.startMin - b.startMin);
        for (const item of sorted) {
          records.push({ dateKey: dk, item, kind: 'plan' });
        }
      }
      filename = `daylog-all-plans-${getTodayKey()}.ics`;
    }

    if (records.length === 0) {
      showToast('出力できる予定・記録がありません');
      return;
    }

    const icsText = buildIcsContent(records);
    downloadFile(filename, icsText, 'text/calendar;charset=utf-8');
    showToast(`${records.length}件を .ics ファイルで保存しました`);
  }

  function renderGcalModal() {
    el.gcalKindToggle.querySelectorAll('.gcal-toggle-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.gcalKind === gcalModalKind);
    });

    const day = peekDayData(currentDateKey);
    const list = day ? (gcalModalKind === 'log' ? day.logs : day.plans) : [];
    const sorted = [...list].sort((a, b) => a.startMin - b.startMin);

    if (sorted.length === 0) {
      el.gcalEventList.innerHTML = `<div class="empty-state">${currentDateKey} の${gcalModalKind === 'log' ? '実績記録' : '行動予定'}はまだありません</div>`;
      return;
    }

    el.gcalEventList.innerHTML = sorted.map((item) => {
      const url = buildGoogleCalendarUrl(currentDateKey, item, gcalModalKind);
      return `
        <div class="gcal-event-item">
          <div class="gcal-event-info">
            <div class="gcal-event-title">${escapeHtml(item.title)}</div>
            <div class="gcal-event-time">${minutesToTimeStr(item.startMin)}〜${minutesToTimeStr(item.endMin)}（${formatDuration(item.endMin - item.startMin)}）</div>
          </div>
          <a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" class="btn-gcal-open">Googleカレンダーへ ↗</a>
        </div>
      `;
    }).join('');
  }

  function openGcalModal() {
    gcalModalKind = 'plan';
    if (!gcalConfig.secret) {
      el.gcalSecretInput.value = generateRandomSecret();
    } else {
      el.gcalSecretInput.value = gcalConfig.secret;
    }
    el.gcalGasUrlInput.value = gcalConfig.url || '';
    el.toggleGcalAutoSync.checked = gcalConfig.autoSync !== false;
    updateGcalUI();
    renderGcalModal();
    openModal('gcalModal');
  }

  /* ---------------------------------------------------------
     Google Calendar Auto-Sync via Google Apps Script (GAS)
     --------------------------------------------------------- */
  function isGcalConnected() {
    return Boolean((gcalConfig.url || '').trim() && (gcalConfig.secret || '').trim());
  }

  function isGcalAutoEnabled() {
    return isGcalConnected() && gcalConfig.autoSync !== false;
  }

  function generateRandomSecret() {
    const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
    let s = 'daylog_';
    for (let i = 0; i < 10; i++) {
      s += chars[Math.floor(Math.random() * chars.length)];
    }
    return s;
  }

  function formatLocalIsoWithOffset(dateKey, min) {
    const clamped = Math.max(0, Math.min(2880, Math.round(min)));
    const dayOffset = Math.floor(clamped / 1440);
    const remMin = clamped % 1440;
    const targetKey = dayOffset > 0 ? addDays(dateKey, dayOffset) : dateKey;
    const [y, m, d] = targetKey.split('-').map(Number);
    const hh = Math.floor(remMin / 60);
    const mm = remMin % 60;
    const localDate = new Date(y, m - 1, d, hh, mm, 0);
    const offsetMin = -localDate.getTimezoneOffset();
    const sign = offsetMin >= 0 ? '+' : '-';
    const absOff = Math.abs(offsetMin);
    const offH = pad2(Math.floor(absOff / 60));
    const offM = pad2(absOff % 60);
    return `${y}-${pad2(m)}-${pad2(d)}T${pad2(hh)}:${pad2(mm)}:00${sign}${offH}:${offM}`;
  }

  function buildGasEventPayload(dateKey, item) {
    const catName = getCategory(item.category).name;
    const descParts = [`カテゴリ: ${catName}`];
    if (item.memo && item.memo.trim()) descParts.push(item.memo.trim());
    descParts.push('（DayLogより自動連携）');
    return {
      id: item.id,
      gcalEventId: item.gcalEventId || '',
      title: item.title,
      startIso: formatLocalIsoWithOffset(dateKey, item.startMin),
      endIso: formatLocalIsoWithOffset(dateKey, item.endMin),
      description: descParts.join('\n')
    };
  }

  async function callGcalGas(payload, overrideConfig = null) {
    const cfg = overrideConfig || gcalConfig;
    const url = (cfg.url || '').trim();
    const secret = (cfg.secret || '').trim();
    if (!url || !secret) {
      throw new Error('GASのURLまたは合言葉が未設定です');
    }
    const res = await fetch(url, {
      method: 'POST',
      redirect: 'follow',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...payload, secret })
    });
    if (!res.ok) {
      throw new Error(`Google Apps Script との通信に失敗しました (HTTP ${res.status})`);
    }
    let data;
    try {
      data = await res.json();
    } catch {
      throw new Error('GASからの応答を読み取れませんでした。デプロイ設定「アクセスできるユーザー：全員」を確認してください。');
    }
    if (!data || !data.ok) {
      throw new Error((data && data.error) || 'Googleカレンダー連携でエラーが発生しました');
    }
    return data;
  }

  async function syncPlanUpsertToGcal(dateKey, planItem) {
    if (!isGcalAutoEnabled() || !planItem) return;
    try {
      const res = await callGcalGas({
        action: 'upsert',
        ...buildGasEventPayload(dateKey, planItem)
      });
      if (res.gcalEventId) {
        const day = peekDayData(dateKey);
        const real = day && day.plans.find((p) => p.id === planItem.id);
        if (real && real.gcalEventId !== res.gcalEventId) {
          real.gcalEventId = res.gcalEventId;
          touchDay(dateKey);
          saveStore();
        }
      }
    } catch (err) {
      console.error('GCal upsert error:', err);
      showToast(`Googleカレンダー反映に失敗: ${err.message}`);
    }
  }

  async function syncPlanDeleteToGcal(dateKey, deletedPlan) {
    if (!isGcalAutoEnabled() || !deletedPlan) return;
    try {
      const res = await callGcalGas({
        action: 'delete',
        ...buildGasEventPayload(dateKey, deletedPlan)
      });
      if (res.deleted) {
        showToast(`Googleカレンダーからも「${deletedPlan.title}」を削除しました`);
      }
    } catch (err) {
      console.error('GCal delete error:', err);
      showToast(`Googleカレンダー側の削除に失敗: ${err.message}`);
    }
  }

  async function syncPlansBatchToGcal(dateKey, plans, options = {}) {
    const { silent = false } = options;
    if (!isGcalConnected() || !plans || plans.length === 0) {
      if (!silent) showToast('反映できる予定がありません');
      return;
    }
    try {
      const events = plans.map((p) => buildGasEventPayload(dateKey, p));
      const res = await callGcalGas({ action: 'syncBatch', events });
      const results = Array.isArray(res.results) ? res.results : [];
      const day = peekDayData(dateKey);
      let updatedAny = false;
      if (day) {
        for (const r of results) {
          if (!r.gcalEventId) continue;
          const real = day.plans.find((p) => p.id === r.id);
          if (real && real.gcalEventId !== r.gcalEventId) {
            real.gcalEventId = r.gcalEventId;
            updatedAny = true;
          }
        }
      }
      if (updatedAny) {
        touchDay(dateKey);
        saveStore();
      }
      if (!silent) {
        showToast(`${results.length}件の予定をGoogleカレンダーへ反映しました`);
      }
    } catch (err) {
      console.error('GCal batch sync error:', err);
      if (!silent) showToast(`Googleカレンダー反映に失敗: ${err.message}`);
    }
  }

  async function deletePlansBatchFromGcal(dateKey, plansSnapshot) {
    if (!isGcalAutoEnabled() || !plansSnapshot || plansSnapshot.length === 0) return;
    try {
      const events = plansSnapshot.map((p) => buildGasEventPayload(dateKey, p));
      const res = await callGcalGas({ action: 'deleteBatch', events });
      if (res.deletedCount > 0) {
        showToast(`Googleカレンダーからも ${res.deletedCount}件 の予定を削除しました`);
      }
    } catch (err) {
      console.error('GCal batch delete error:', err);
      showToast(`Googleカレンダー側の一括削除に失敗: ${err.message}`);
    }
  }

  function updateGcalUI() {
    const connected = isGcalConnected();
    const autoOn = isGcalAutoEnabled();

    // Summary strip button indicator
    el.gcalStatusDot.classList.toggle('hidden', !autoOn);
    el.gcalBtnLabel.textContent = autoOn ? 'Googleカレンダー連携中' : 'Googleカレンダー';

    // Modal status card
    el.gcalStatusCard.classList.remove('is-synced', 'is-error');
    if (connected) {
      el.gcalStatusCard.classList.add('is-synced');
      el.gcalModalBadge.textContent = autoOn ? '自動連携：オン' : '連携中（手動のみ）';
      el.gcalCalendarName.textContent = gcalConfig.calendarName ? `対象: ${gcalConfig.calendarName}` : '';
      el.gcalModalMessage.textContent = autoOn
        ? 'DayLogで予定を追加・移動・編集・削除すると、Googleカレンダーにも自動で反映されます。'
        : '自動反映はオフです。「今日の予定を今すぐ反映」から手動で送れます。';
      el.gcalConnectedActions.classList.remove('hidden');
    } else {
      el.gcalModalBadge.textContent = '自動連携：未設定';
      el.gcalCalendarName.textContent = '';
      el.gcalModalMessage.textContent = 'Google Apps Script（無料・日本語画面）を設定すると、DayLogでの予定の「追加・移動・編集・削除」が自動でGoogleカレンダーに反映されます。';
      el.gcalConnectedActions.classList.add('hidden');
    }
  }

  function getGasBridgeSource(secret) {
    const safeSecret = String(secret || 'daylog_secret').replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    return `const SECRET_KEY = '${safeSecret}';

function doPost(e) {
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const data = JSON.parse(raw);
    if (!data || data.secret !== SECRET_KEY) {
      return jsonResponse({ ok: false, error: '合言葉（シークレットキー）が一致しません。' });
    }
    const cal = CalendarApp.getDefaultCalendar();
    const action = data.action;

    if (action === 'ping') {
      return jsonResponse({ ok: true, calendarName: cal.getName() });
    }
    if (action === 'upsert') {
      return jsonResponse(upsertSingleEvent_(cal, data));
    }
    if (action === 'delete') {
      return jsonResponse(deleteSingleEvent_(cal, data));
    }
    if (action === 'syncBatch') {
      const events = Array.isArray(data.events) ? data.events : [];
      const results = events.map(function (ev) {
        const r = upsertSingleEvent_(cal, ev);
        return { id: ev.id, gcalEventId: r.gcalEventId || '' };
      });
      return jsonResponse({ ok: true, results: results });
    }
    if (action === 'deleteBatch') {
      const events = Array.isArray(data.events) ? data.events : [];
      let deletedCount = 0;
      events.forEach(function (ev) {
        const r = deleteSingleEvent_(cal, ev);
        if (r.deleted) deletedCount++;
      });
      return jsonResponse({ ok: true, deletedCount: deletedCount });
    }
    return jsonResponse({ ok: false, error: '未対応のアクションです: ' + action });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

function upsertSingleEvent_(cal, item) {
  const title = String(item.title || '無題の予定');
  const startDate = new Date(item.startIso);
  const endDate = new Date(item.endIso);
  const description = String(item.description || '');
  if (isNaN(startDate.getTime()) || isNaN(endDate.getTime()) || endDate <= startDate) {
    return { ok: false, error: '開始・終了時刻が不正です。' };
  }
  let ev = null;
  if (item.gcalEventId) {
    try { ev = cal.getEventById(item.gcalEventId); } catch (_) { ev = null; }
  }
  if (ev) {
    ev.setTitle(title);
    ev.setTime(startDate, endDate);
    ev.setDescription(description);
    return { ok: true, gcalEventId: ev.getId(), updated: true };
  }
  const created = cal.createEvent(title, startDate, endDate, { description: description });
  return { ok: true, gcalEventId: created.getId(), created: true };
}

function deleteSingleEvent_(cal, item) {
  if (item.gcalEventId) {
    try {
      const ev = cal.getEventById(item.gcalEventId);
      if (ev) {
        ev.deleteEvent();
        return { ok: true, deleted: true };
      }
    } catch (_) {}
  }
  if (item.title && item.startIso && item.endIso) {
    const startDate = new Date(item.startIso);
    const endDate = new Date(item.endIso);
    if (!isNaN(startDate.getTime()) && !isNaN(endDate.getTime()) && endDate > startDate) {
      const candidates = cal.getEvents(startDate, endDate);
      for (let i = 0; i < candidates.length; i++) {
        const c = candidates[i];
        if (
          c.getTitle() === item.title &&
          c.getStartTime().getTime() === startDate.getTime() &&
          c.getEndTime().getTime() === endDate.getTime()
        ) {
          c.deleteEvent();
          return { ok: true, deleted: true };
        }
      }
    }
  }
  return { ok: true, deleted: false };
}

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}`;
  }

  async function copyGasCode() {
    let secret = el.gcalSecretInput.value.trim();
    if (!secret) {
      secret = generateRandomSecret();
      el.gcalSecretInput.value = secret;
    }
    const code = getGasBridgeSource(secret);
    try {
      await navigator.clipboard.writeText(code);
      showToast('合言葉入りのGASコードをコピーしました！Apps Scriptに貼り付けてください');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = code;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast('合言葉入りのGASコードをコピーしました！');
    }
  }

  async function handleSaveGcalGas(e) {
    e.preventDefault();
    const url = el.gcalGasUrlInput.value.trim();
    const secret = el.gcalSecretInput.value.trim();
    const autoSync = el.toggleGcalAutoSync.checked;

    if (!url || !url.startsWith('https://script.google.com/')) {
      showToast('https://script.google.com/... で始まるウェブアプリのURLを入力してください');
      return;
    }
    if (!secret) {
      showToast('合言葉（シークレットキー）を入力してください');
      return;
    }

    el.btnSaveGcalGas.disabled = true;
    el.btnSaveGcalGas.textContent = '接続テスト中...';
    try {
      const res = await callGcalGas({ action: 'ping' }, { url, secret });
      gcalConfig = {
        url,
        secret,
        autoSync,
        calendarName: res.calendarName || ''
      };
      saveGcalConfig();
      updateGcalUI();
      showToast(`Googleカレンダー（${gcalConfig.calendarName || '接続成功'}）と連携しました！`);
    } catch (err) {
      el.gcalStatusCard.classList.remove('is-synced');
      el.gcalStatusCard.classList.add('is-error');
      el.gcalModalBadge.textContent = '接続エラー';
      el.gcalModalMessage.textContent = err.message;
      showToast(err.message);
    } finally {
      el.btnSaveGcalGas.disabled = false;
      el.btnSaveGcalGas.textContent = '接続テストして保存する';
    }
  }

  function handleDisconnectGcal() {
    if (!confirm('この端末のGoogleカレンダー自動連携を解除しますか？（予定データは消えません）')) return;
    gcalConfig = { url: '', secret: '', autoSync: true, calendarName: '' };
    saveGcalConfig();
    el.gcalGasUrlInput.value = '';
    el.gcalSecretInput.value = generateRandomSecret();
    updateGcalUI();
    showToast('Googleカレンダー自動連携を解除しました');
  }

  function openCurrentFormInGcal() {
    const title = el.entryTitle.value.trim();
    if (!title) {
      showToast('内容・タイトルを入力してください');
      return;
    }
    const kind = el.entryKind.value === 'log' ? 'log' : 'plan';
    const targetDateKey = el.entryDateKey.value || currentDateKey;
    let { startMin, endMin } = resolveEntryFormMinutes();
    if (!el.entryEndNextDay.checked && endMin <= startMin) {
      endMin = 1440 + inputTimeToMinutes(el.entryEnd.value);
    }
    if (endMin <= startMin || endMin - startMin > 1440) {
      showToast('時刻を確認してください（24時間以内）');
      return;
    }
    const url = buildGoogleCalendarUrl(targetDateKey, {
      title,
      startMin,
      endMin,
      category: selectedCategory,
      memo: el.entryMemo.value.trim(),
      mood: kind === 'log' ? selectedMood : ''
    }, kind);
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  /* ---------------------------------------------------------
     Modal Open/Close Helpers
     --------------------------------------------------------- */
  function openModal(id) {
    const modal = document.getElementById(id);
    if (modal) modal.classList.remove('hidden');
  }

  function closeModal(id) {
    const modal = document.getElementById(id);
    if (modal) modal.classList.add('hidden');
  }

  function scrollToHour(hour) {
    const { startHour } = getVisibleHourBounds();
    const hourPx = getHourHeightPx();
    const target = Math.max(0, (hour - startHour) * hourPx - 20);
    el.timelineScroll.scrollTop = target;
  }

  /* ---------------------------------------------------------
     Event Wiring
     --------------------------------------------------------- */
  function bindEvents() {
    // Date navigation
    el.btnPrevDay.addEventListener('click', () => {
      currentDateKey = addDays(currentDateKey, -1);
      renderAll();
    });
    el.btnNextDay.addEventListener('click', () => {
      currentDateKey = addDays(currentDateKey, 1);
      renderAll();
    });
    el.btnToday.addEventListener('click', () => {
      currentDateKey = getTodayKey();
      renderAll();
    });

    // Calendar modal
    el.btnOpenCalendar.addEventListener('click', () => {
      calendarCursor = parseDateKey(currentDateKey);
      renderCalendar();
      openModal('calendarModal');
    });
    el.calPrevMonth.addEventListener('click', () => {
      calendarCursor = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth() - 1, 1);
      renderCalendar();
    });
    el.calNextMonth.addEventListener('click', () => {
      calendarCursor = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth() + 1, 1);
      renderCalendar();
    });
    el.calGrid.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cal-date]');
      if (!btn) return;
      currentDateKey = btn.dataset.calDate;
      closeModal('calendarModal');
      renderAll();
    });

    // Time range selector
    el.selectTimeRange.value = store.settings.timeRange || '5-24';
    el.selectTimeRange.addEventListener('change', () => {
      store.settings.timeRange = el.selectTimeRange.value;
      saveStore({ sync: false });
      renderTimeline();
    });

    // Copy all plans to log & Google Calendar upload / GAS auto-sync
    el.btnCopyAllToLog.addEventListener('click', copyAllPlansToLog);
    el.btnOpenGcalModal.addEventListener('click', openGcalModal);
    el.gcalGasForm.addEventListener('submit', handleSaveGcalGas);
    el.btnCopyGasCode.addEventListener('click', copyGasCode);
    el.btnRegenGcalSecret.addEventListener('click', () => {
      el.gcalSecretInput.value = generateRandomSecret();
      showToast('新しい合言葉を作成しました（GASコードもコピーし直してください）');
    });
    el.btnGcalSyncToday.addEventListener('click', () => {
      const day = peekDayData(currentDateKey);
      syncPlansBatchToGcal(currentDateKey, day ? day.plans : [], { silent: false });
    });
    el.btnDisconnectGcal.addEventListener('click', handleDisconnectGcal);
    el.gcalKindToggle.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-gcal-kind]');
      if (!btn) return;
      gcalModalKind = btn.dataset.gcalKind;
      renderGcalModal();
    });
    el.btnExportDayPlanIcs.addEventListener('click', () => exportIcs('day-plan'));
    el.btnExportDayLogIcs.addEventListener('click', () => exportIcs('day-log'));
    el.btnExportAllPlanIcs.addEventListener('click', () => exportIcs('all-plan'));

    // Add buttons
    el.btnAddPlan.addEventListener('click', () => openEntryModal('plan'));
    el.btnAddLog.addEventListener('click', () => openEntryModal('log'));
    el.btnMobileFab.addEventListener('click', () => {
      openEntryModal(mobileTab === 'log' ? 'log' : 'plan');
    });

    // Click empty hour slot on timeline
    const handleSlotClick = (e) => {
      const slot = e.target.closest('.hour-slot');
      if (!slot) return;
      const kind = slot.dataset.kind;
      const hour = Number(slot.dataset.hour);
      const rect = slot.getBoundingClientRect();
      const offsetY = e.clientY - rect.top;
      const half = offsetY >= rect.height / 2 ? 30 : 0;
      openEntryModal(kind, { startMin: hour * 60 + half });
    };
    el.slotsPlan.addEventListener('click', handleSlotClick);
    el.slotsLog.addEventListener('click', handleSlotClick);

    // Mobile tabs & bottom nav
    document.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => setMobileTab(btn.dataset.tab));
    });
    document.querySelectorAll('.bnav-btn').forEach((btn) => {
      btn.addEventListener('click', () => setMobileTab(btn.dataset.bnav));
    });

    // Entry modal controls
    el.kindSwitcher.addEventListener('click', (e) => {
      const btn = e.target.closest('.kind-opt');
      if (!btn) return;
      setModalKindUI(btn.dataset.kind, false);
    });

    el.entryStart.addEventListener('change', () => {
      updateEntryTimePreview();
    });
    el.entryEnd.addEventListener('change', () => {
      const s = inputTimeToMinutes(el.entryStart.value);
      const e = inputTimeToMinutes(el.entryEnd.value);
      // Auto-check "next day" when user picks an end time earlier than start time (e.g. 22:00 -> 02:00)
      if (e > 0 && e <= s) {
        el.entryEndNextDay.checked = true;
      } else if (e > s && el.entryEndNextDay.checked) {
        // Keep user choice if they explicitly checked next day, just refresh preview
      }
      updateEntryTimePreview();
    });
    el.entryEndNextDay.addEventListener('change', updateEntryTimePreview);

    document.querySelectorAll('.chip-btn[data-dur]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dur = Number(btn.dataset.dur);
        const startMin = inputTimeToMinutes(el.entryStart.value);
        const endMin = Math.min(startMin + 1440, startMin + dur);
        if (endMin > 1440) {
          el.entryEndNextDay.checked = true;
          el.entryEnd.value = minutesToInputTime(endMin - 1440);
        } else {
          el.entryEndNextDay.checked = false;
          el.entryEnd.value = endMin === 1440 ? '00:00' : minutesToInputTime(endMin);
        }
        updateEntryTimePreview();
      });
    });

    el.moodPicker.addEventListener('click', (e) => {
      const btn = e.target.closest('.mood-btn');
      if (!btn) return;
      selectedMood = selectedMood === btn.dataset.mood ? '' : btn.dataset.mood;
      updateMoodButtons();
    });

    el.entryForm.addEventListener('submit', handleSaveEntry);
    el.btnDeleteEntry.addEventListener('click', handleDeleteEntry);
    el.btnCopySingleToLog.addEventListener('click', () => {
      const planId = el.entryId.value;
      const sourceDateKey = el.entryDateKey.value || currentDateKey;
      closeModal('entryModal');
      copySinglePlanToLog(planId, sourceDateKey);
    });
    el.btnAddSingleToGcal.addEventListener('click', openCurrentFormInGcal);

    // Checklist quick copy
    el.planChecklist.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-checklist-copy]');
      if (!btn) return;
      copySinglePlanToLog(btn.dataset.checklistCopy);
    });

    // Reflection auto-save
    el.dayRating.addEventListener('click', (e) => {
      const btn = e.target.closest('.star-btn');
      if (!btn) return;
      const val = Number(btn.dataset.value);
      const day = touchDay(currentDateKey);
      day.reflection.rating = day.reflection.rating === val ? 0 : val;
      saveStore();
      renderStarRating(day.reflection.rating);
      el.reflectionSaveStatus.textContent = '保存済';
    });

    const onReflectionInput = () => {
      el.reflectionSaveStatus.textContent = '保存中...';
      clearTimeout(reflectionSaveTimer);
      reflectionSaveTimer = setTimeout(() => {
        const day = touchDay(currentDateKey);
        day.reflection.good = el.reflectionGood.value;
        day.reflection.improve = el.reflectionImprove.value;
        saveStore();
        el.reflectionSaveStatus.textContent = '保存済';
      }, 300);
    };
    el.reflectionGood.addEventListener('input', onReflectionInput);
    el.reflectionImprove.addEventListener('input', onReflectionInput);

    // Timer
    el.btnTimerToggle.addEventListener('click', openTimerModal);
    el.timerForm.addEventListener('submit', handleStartTimer);
    el.btnStopAndLog.addEventListener('click', stopTimerAndRecord);
    el.btnCancelTimer.addEventListener('click', () => {
      if (confirm('計測中のタイマーを破棄しますか？')) {
        saveActiveTimer(null);
        updateLiveTimerUI();
        showToast('計測をキャンセルしました');
      }
    });

    // Templates
    el.btnTemplates.addEventListener('click', () => {
      renderTemplates();
      openModal('templatesModal');
    });
    el.btnSaveTemplate.addEventListener('click', handleSaveTemplate);
    el.templateList.addEventListener('click', (e) => {
      const applyBtn = e.target.closest('[data-apply-tpl]');
      if (applyBtn) {
        applyTemplateToCurrentDay(applyBtn.dataset.applyTpl);
        return;
      }
      const delBtn = e.target.closest('[data-del-tpl]');
      if (delBtn) {
        store.templates = store.templates.filter((t) => t.id !== delBtn.dataset.delTpl);
        touchTemplates();
        saveStore();
        renderTemplates();
        showToast('テンプレートを削除しました');
      }
    });

    // GitHub Cloud Sync modal & triggers
    el.btnSyncStatus.addEventListener('click', openSyncModal);
    el.btnOpenSyncFromSettings.addEventListener('click', () => {
      closeModal('dataModal');
      openSyncModal();
    });
    el.syncForm.addEventListener('submit', handleConnectSync);
    el.btnSyncNow.addEventListener('click', () => syncWithGitHub({ silent: false }));
    el.btnDisconnectSync.addEventListener('click', handleDisconnectSync);
    el.btnToggleTokenVis.addEventListener('click', () => {
      const isHidden = el.githubTokenInput.type === 'password';
      el.githubTokenInput.type = isHidden ? 'text' : 'password';
      el.btnToggleTokenVis.textContent = isHidden ? '隠す' : '表示';
    });

    // Settings & Data modal
    el.btnDataMenu.addEventListener('click', () => openModal('dataModal'));
    el.toggleDarkMode.addEventListener('change', () => {
      store.settings.theme = el.toggleDarkMode.checked ? 'dark' : 'light';
      saveStore({ sync: false });
      applyTheme(store.settings.theme);
    });
    el.btnLoadSample.addEventListener('click', loadSampleData);
    el.btnExportJson.addEventListener('click', exportJson);
    el.btnImportJsonTrigger.addEventListener('click', () => el.importJsonFile.click());
    el.importJsonFile.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) importJson(file);
      e.target.value = '';
    });
    el.btnExportCsv.addEventListener('click', exportCsv);
    el.btnPrintDay.addEventListener('click', () => {
      closeModal('dataModal');
      setTimeout(() => window.print(), 120);
    });
    el.btnClearToday.addEventListener('click', () => {
      if (!confirm(`${currentDateKey} の予定・記録・振り返りをすべて消去しますか？`)) return;
      const existingDay = peekDayData(currentDateKey);
      const plansSnapshot = existingDay && Array.isArray(existingDay.plans) ? [...existingDay.plans] : [];
      store.days[currentDateKey] = {
        plans: [],
        logs: [],
        reflection: { rating: 0, good: '', improve: '' },
        updatedAt: Date.now()
      };
      saveStore();
      closeModal('dataModal');
      renderAll();
      showToast('この日のデータを消去しました');
      if (plansSnapshot.length > 0) {
        deletePlansBatchFromGcal(currentDateKey, plansSnapshot);
      }
    });
    el.btnClearAll.addEventListener('click', () => {
      if (!confirm('全日程のデータとテンプレートを完全に初期化しますか？この操作は元に戻せません。')) return;
      const nowTs = Date.now();
      const clearedDays = {};
      for (const dk of Object.keys(store.days)) {
        clearedDays[dk] = {
          plans: [],
          logs: [],
          reflection: { rating: 0, good: '', improve: '' },
          updatedAt: nowTs
        };
      }
      store = defaultStore();
      store.days = clearedDays;
      store.templatesUpdatedAt = nowTs;
      saveStore();
      saveActiveTimer(null);
      updateLiveTimerUI();
      applyTheme('light');
      el.selectTimeRange.value = '5-24';
      closeModal('dataModal');
      renderAll();
      showToast('全データを初期化しました');
    });

    // Auto-pull latest data when returning to this tab on another PC / smartphone
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && syncConfig.token) {
        const elapsed = Date.now() - (syncConfig.lastSyncedAt || 0);
        if (elapsed > 15000) {
          syncWithGitHub({ silent: true });
        }
      }
    });

    // Close modals via close button, backdrop click, or Escape key
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.add('hidden');
      });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        document.querySelectorAll('.modal-backdrop:not(.hidden)').forEach((m) => m.classList.add('hidden'));
      }
    });

    // Keep now-line fresh every minute
    setInterval(() => {
      const { startHour, endHour } = getVisibleHourBounds();
      updateNowLine(startHour, endHour, getHourHeightPx());
    }, 60 * 1000);
  }

  /* ---------------------------------------------------------
     Initialize
     --------------------------------------------------------- */
  function init() {
    applyTheme(store.settings.theme);
    setMobileTab('plan');
    bindEvents();
    renderAll();
    updateLiveTimerUI();
    updateSyncUI();
    updateGcalUI();

    // Auto-pull latest data on startup if GitHub Sync is configured
    if (syncConfig.token) {
      syncWithGitHub({ silent: true });
    }

    // Scroll to sensible starting hour (current hour - 1, or 7:00)
    const nowHour = new Date().getHours();
    scrollToHour(Math.max(6, Math.min(18, nowHour - 1)));
  }

  init();
})();
