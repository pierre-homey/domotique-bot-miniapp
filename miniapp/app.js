'use strict';

(() => {
  const API_BASE = '/api/app/fr.tools.telegram';
  const telegram = window.Telegram?.WebApp;
  const initData = telegram?.initData || '';
  const byId = id => document.getElementById(id);
  const iconFor = {
    light: '💡', thermostat: '🌡️', blinds: '🪟', security: '🚨', surveillance: '📷',
    plug: '🔌', music: '🎵', water: '💧', garden: '🌿', home: '🏠', bolt: '⚡',
  };
  // Tabler Icons (https://tabler.io/icons) — MIT, see TABLER-LICENSE.
  const ICONS = {
    home: [
      'M5 12l-2 0l9 -9l9 9l-2 0',
      'M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-7',
      'M9 21v-6a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v6',
    ],
    'layout-grid': [
      'M4 5a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4',
      'M14 5a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4',
      'M4 15a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4',
      'M14 15a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4',
    ],
    'player-play': ['M7 4v16l13 -8l-13 -8'],
    check: ['M5 12l5 5l10 -10'],
    x: ['M18 6l-12 12', 'M6 6l12 12'],
    clock: [
      'M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0',
      'M12 7v5l3 3',
    ],
    'loader-2': ['M12 3a9 9 0 1 0 9 9'],
    'clock-plus': [
      'M20.984 12.535a9 9 0 1 0 -8.468 8.45',
      'M16 19h6',
      'M19 16v6',
      'M12 7v5l3 3',
    ],
    'calendar-plus': [
      'M12.5 21h-6.5a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v5',
      'M16 3v4',
      'M8 3v4',
      'M4 11h16',
      'M16 19h6',
      'M19 16v6',
    ],
    trash: [
      'M4 7l16 0',
      'M10 11l0 6',
      'M14 11l0 6',
      'M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12',
      'M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3',
    ],
    'chevron-left': ['M15 6l-6 6l6 6'],
    'chevron-right': ['M9 6l6 6l-6 6'],
    'circle-plus': [
      'M3 12a9 9 0 1 0 18 0a9 9 0 0 0 -18 0',
      'M9 12l6 0',
      'M12 9l0 6',
    ],
    search: [
      'M10 10m-7 0a7 7 0 1 0 14 0a7 7 0 1 0 -14 0',
      'M21 21l-6 -6',
    ],
  };
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function svgIcon(name) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    svg.classList.add('icon');
    for (const d of ICONS[name] || ICONS.home) {
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d);
      svg.append(path);
    }
    return svg;
  }

  function hydrateIcons() {
    for (const host of document.querySelectorAll('[data-icon]')) {
      host.replaceChildren(svgIcon(host.dataset.icon));
    }
  }

  let state = { categories: [], actions: [], readings: [], schedules: [], timezone: 'Europe/Paris' };
  let activeCategoryId = null;
  let activeActionId = null;
  const readingValues = new Map();
  const readingPaints = new Map();
  const readingRefreshTimers = new Map();
  const readingRefreshTokens = new Map();
  const READING_REFRESH_POLL_MS = 2000;
  let categoryQuery = '';
  let scheduleCategoryId = null;
  let selectedActionId = null;
  let scheduleKind = 'once';
  let scheduleEditing = false;
  let scheduleReturnView = 'categories-view';
  let noticeTimer;
  let runResetTimer;
  let runPending = false;
  let requestPending = false;

  function showNotice(message, failed = false) {
    const notice = byId('notice');
    notice.textContent = message;
    notice.hidden = false;
    notice.toggleAttribute('data-error', failed);
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { notice.hidden = true; }, 4500);
  }

  async function api(path, payload = {}) {
    const response = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData, ...payload }),
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
    });
    let result;
    try { result = await response.json(); } catch { result = {}; }
    if (!response.ok) throw new Error(result.error || result.message || `http_${response.status}`);
    return result;
  }

  function dayString(date) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: state.timezone,
      year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.year}-${values.month}-${values.day}`;
  }

  function addDays(day, amount) {
    const [year, month, date] = day.split('-').map(Number);
    const value = new Date(Date.UTC(year, month - 1, date + amount));
    return `${value.getUTCFullYear()}-${String(value.getUTCMonth() + 1).padStart(2, '0')}-${String(value.getUTCDate()).padStart(2, '0')}`;
  }

  function actionFor(id) {
    return state.actions.find(action => action.id === id);
  }

  function readingFor(id) {
    return state.readings.find(reading => reading.id === id);
  }

  function categoryFor(id) {
    return state.categories.find(category => category.id === id);
  }

  const graphemeSegmenter = typeof Intl !== 'undefined' && Intl.Segmenter
    ? new Intl.Segmenter('fr', { granularity: 'grapheme' })
    : null;
  const EMOJI_START = /^(?:\p{Extended_Pictographic}|\p{Emoji_Presentation}|\p{Regional_Indicator})/u;

  function splitActionLabel(label) {
    const text = typeof label === 'string' ? label : '';
    let first = '';
    if (graphemeSegmenter) {
      for (const part of graphemeSegmenter.segment(text)) {
        first = part.segment;
        break;
      }
    } else {
      first = Array.from(text)[0] || '';
    }
    if (!first || !(EMOJI_START.test(first) || first.includes('\u20E3'))) return { icon: null, name: text };
    return { icon: first, name: text.slice(first.length).trim() };
  }

  function compareText(left, right) {
    return left.localeCompare(right, 'fr', { sensitivity: 'base' });
  }

  function actionSortKey(action) {
    let name = typeof action?.label === 'string' ? action.label.trim() : '';
    while (name) {
      const parts = splitActionLabel(name);
      if (!parts.icon) break;
      name = parts.name.trim();
    }
    return name;
  }

  function sortCategories(categories) {
    return [...categories];
  }

  function sortActions(actions) {
    return [...actions].sort((left, right) => compareText(actionSortKey(left), actionSortKey(right)));
  }

  function iconButton(label, iconName, className, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.append(svgIcon(iconName));
    button.title = label;
    button.setAttribute('aria-label', label);
    button.addEventListener('click', action);
    return button;
  }

  function categoryMeta(category) {
    const actions = state.actions.filter(action => action.categoryId === category.id).length;
    const readings = state.readings.filter(reading => reading.categoryId === category.id).length;
    const parts = [];
    if (actions > 0) parts.push(`${actions} action${actions > 1 ? 's' : ''}`);
    if (readings > 0) parts.push(`${readings} lecture${readings > 1 ? 's' : ''}`);
    return parts.length > 0 ? parts.join(' · ') : 'Aucune action';
  }

  function categoryRow(category, onSelect, metaText = categoryMeta(category)) {
    const row = document.createElement('li');
    row.className = 'category-row';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'category-open';
    const icon = document.createElement('span');
    icon.className = 'category-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = iconFor[category.icon] || iconFor.home;
    const copy = document.createElement('span');
    copy.className = 'category-copy';
    const name = document.createElement('span');
    name.className = 'category-name';
    name.textContent = category.name;
    const meta = document.createElement('span');
    meta.className = 'category-count';
    meta.textContent = metaText;
    copy.append(name, meta);
    const chevron = document.createElement('span');
    chevron.className = 'category-chevron';
    chevron.setAttribute('aria-hidden', 'true');
    chevron.append(svgIcon('chevron-right'));
    button.append(icon, copy, chevron);
    button.addEventListener('click', onSelect);
    row.append(button);
    return row;
  }

  function actionRow(action, onSelect, onRun) {
    const row = document.createElement('li');
    row.className = onRun ? 'category-row action-row' : 'category-row';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'category-open';
    const icon = document.createElement('span');
    icon.className = 'category-icon';
    icon.setAttribute('aria-hidden', 'true');
    const parts = splitActionLabel(action.label);
    if (parts.icon) {
      icon.textContent = parts.icon;
    } else if (onRun) {
      const category = categoryFor(action.categoryId);
      icon.textContent = iconFor[category?.icon] || iconFor.home;
    } else {
      icon.append(svgIcon('player-play'));
    }
    const copy = document.createElement('span');
    copy.className = 'category-copy';
    const name = document.createElement('span');
    name.className = 'category-name';
    name.textContent = parts.name;
    copy.append(name);
    button.append(icon, copy);
    if (!parts.name) button.setAttribute('aria-label', action.label);
    button.addEventListener('click', onSelect);
    row.append(button);
    if (onRun) {
      const run = iconButton(`Lancer ${parts.name || action.label}`, 'player-play', 'icon-action action-run', () => onRun(run));
      row.append(run);
    } else {
      const chevron = document.createElement('span');
      chevron.className = 'category-chevron';
      chevron.setAttribute('aria-hidden', 'true');
      chevron.append(svgIcon('chevron-right'));
      button.append(chevron);
    }
    return row;
  }

  function renderCategoryList() {
    const host = byId('category-list');
    host.replaceChildren();
    const query = categoryQuery.trim().toLowerCase();
    const categories = sortCategories(state.categories.filter(category => {
      if (!query) return true;
      if (category.name.toLowerCase().includes(query)) return true;
      return state.actions.some(action => action.categoryId === category.id && action.label.toLowerCase().includes(query));
    }));
    const showCreate = !query && state.actions.length > 0;
    byId('categories-heading').textContent = query ? 'Résultats' : 'Mes catégories';
    const empty = byId('categories-empty');
    empty.hidden = categories.length > 0;
    empty.textContent = query ? 'Aucun résultat.' : 'Aucune catégorie configurée dans Homey.';
    host.hidden = !showCreate && categories.length === 0;
    if (showCreate) {
      const row = document.createElement('li');
      row.className = 'category-row';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'category-open create-row';
      const icon = document.createElement('span');
      icon.className = 'create-icon';
      icon.setAttribute('aria-hidden', 'true');
      icon.append(svgIcon('circle-plus'));
      const label = document.createElement('span');
      label.className = 'create-label';
      label.textContent = 'Programmer une action';
      button.append(icon, label);
      button.addEventListener('click', () => openScheduleWizard());
      row.append(button);
      host.append(row);
    }
    for (const category of categories) {
      host.append(categoryRow(category, () => openCategory(category.id)));
    }
  }

  function openCategory(id) {
    activeCategoryId = id;
    showView('actions-view');
  }

  function paintReading(readingId) {
    readingPaints.get(readingId)?.();
  }

  function invalidateReadingRefresh(readingId) {
    clearTimeout(readingRefreshTimers.get(readingId));
    readingRefreshTimers.delete(readingId);
    const token = (readingRefreshTokens.get(readingId) || 0) + 1;
    readingRefreshTokens.set(readingId, token);
    return token;
  }

  function readingRefreshCurrent(readingId, token) {
    return (readingRefreshTokens.get(readingId) || 0) === token;
  }

  async function loadReading(reading, { haptic = false } = {}) {
    if (readingValues.get(reading.id)?.status === 'loading') return;
    const token = invalidateReadingRefresh(reading.id);
    readingValues.set(reading.id, { status: 'loading' });
    paintReading(reading.id);
    try {
      const result = await api('/readings/read', { readingId: reading.id });
      if (!readingRefreshCurrent(reading.id, token)) return;
      readingValues.set(reading.id, { status: 'ok', value: result.value, type: result.type });
      if (haptic) telegram?.HapticFeedback?.notificationOccurred('success');
    } catch {
      if (!readingRefreshCurrent(reading.id, token)) return;
      readingValues.set(reading.id, { status: 'error' });
      if (haptic) telegram?.HapticFeedback?.notificationOccurred('error');
    }
    paintReading(reading.id);
  }

  function loadCategoryReadings() {
    for (const reading of state.readings.filter(item => item.categoryId === activeCategoryId && item.type !== 'image')) {
      loadReading(reading);
    }
  }

  function openImageViewer(src, label) {
    const viewer = byId('image-viewer');
    const image = byId('image-viewer-img');
    image.src = src;
    image.alt = label || '';
    viewer.hidden = false;
  }

  function closeImageViewer() {
    const viewer = byId('image-viewer');
    viewer.hidden = true;
    byId('image-viewer-img').removeAttribute('src');
  }

  function formatReadingValue(reading, entry) {
    if (reading.type === 'image') {
      if (!entry) return { kind: 'hint', text: 'Voir' };
      if (entry.status === 'loading' || entry.status === 'waiting') return { kind: 'loading' };
      if (entry.status === 'error') return { kind: 'error', text: 'Indisponible' };
      return { kind: 'hint', text: 'Voir' };
    }
    if (!entry) return null;
    if (entry.status === 'loading' || entry.status === 'waiting') return { kind: 'loading' };
    if (entry.status === 'error') return { kind: 'error', text: 'Indisponible' };
    const { value, type } = entry;
    if (type === 'boolean') return { kind: 'badge', yes: value === true, text: value === true ? 'Oui' : 'Non' };
    if (type === 'number') {
      const formatted = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(value);
      return { kind: 'text', text: reading.unit ? `${formatted} ${reading.unit}` : formatted };
    }
    return { kind: 'text', text: String(value ?? '') };
  }

  function readingRow(reading) {
    const row = document.createElement('li');
    row.className = 'reading-row';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'reading-open';
    const icon = document.createElement('span');
    icon.className = 'category-icon';
    icon.setAttribute('aria-hidden', 'true');
    const parts = splitActionLabel(reading.label);
    if (parts.icon) {
      icon.textContent = parts.icon;
    } else {
      const category = categoryFor(reading.categoryId);
      icon.textContent = iconFor[category?.icon] || iconFor.home;
    }
    const copy = document.createElement('span');
    copy.className = 'category-copy';
    const name = document.createElement('span');
    name.className = 'category-name';
    name.textContent = parts.name;
    copy.append(name);
    button.append(icon, copy);
    button.setAttribute('aria-label', reading.type === 'image'
      ? `Voir ${parts.name || reading.label}`
      : `Actualiser ${parts.name || reading.label}`);
    const valueHost = document.createElement('span');
    valueHost.className = 'reading-value muted';
    valueHost.textContent = '—';
    const paint = () => {
      const entry = readingValues.get(reading.id);
      const display = formatReadingValue(reading, entry);
      valueHost.className = 'reading-value';
      valueHost.replaceChildren();
      if (!display) {
        valueHost.classList.add('muted');
        valueHost.textContent = '—';
      } else if (display.kind === 'loading') {
        const spinner = document.createElement('span');
        spinner.className = 'reading-spinner';
        spinner.setAttribute('aria-label', 'Chargement');
        valueHost.append(spinner);
      } else if (display.kind === 'error') {
        valueHost.classList.add('error');
        valueHost.textContent = display.text;
      } else if (display.kind === 'hint') {
        valueHost.classList.add('hint');
        valueHost.textContent = display.text;
      } else if (display.kind === 'badge') {
        const badge = document.createElement('span');
        badge.className = `reading-badge ${display.yes ? 'yes' : 'no'}`;
        badge.textContent = display.text;
        valueHost.append(badge);
      } else {
        valueHost.textContent = display.text;
      }
    };
    paint();
    readingPaints.set(reading.id, paint);
    row.addEventListener('click', async () => {
      await loadReading(reading, { haptic: true });
      if (reading.type !== 'image') return;
      const entry = readingValues.get(reading.id);
      if (entry?.status === 'ok') openImageViewer(entry.value, parts.name || reading.label);
    });
    row.append(button, valueHost);
    return row;
  }

  function renderActions() {
    const category = categoryFor(activeCategoryId);
    byId('category-title').textContent = category?.name || 'Catégorie';
    const readings = sortActions(state.readings.filter(reading => reading.categoryId === activeCategoryId));
    const readingHost = byId('reading-list');
    readingHost.replaceChildren();
    readingPaints.clear();
    readingHost.hidden = readings.length === 0;
    byId('readings-heading').hidden = readings.length === 0;
    for (const reading of readings) readingHost.append(readingRow(reading));
    const host = byId('action-list');
    const actions = sortActions(state.actions.filter(action => action.categoryId === activeCategoryId));
    host.replaceChildren();
    host.hidden = actions.length === 0;
    byId('actions-heading').hidden = actions.length === 0;
    byId('actions-empty').hidden = actions.length > 0 || readings.length > 0;
    for (const action of actions) {
      host.append(actionRow(action, () => openAction(action.id), button => runActionFromList(action.id, button)));
    }
  }

  function openAction(id) {
    activeActionId = id;
    showView('action-view');
  }

  function dateTime(iso) {
    return new Intl.DateTimeFormat('fr-FR', {
      timeZone: state.timezone,
      day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
    }).format(new Date(iso));
  }

  function cronTime(expr) {
    const match = expr?.match(/^(\d+)\s+(\d+)\s+\*\s+\*\s+\*$/);
    if (!match) return null;
    return `${match[2].padStart(2, '0')}:${match[1].padStart(2, '0')}`;
  }

  function dailyTime(schedule) {
    const effective = cronTime(schedule.expr);
    if (!effective) return 'Heure non disponible';
    const requested = schedule.offsetMinutes > 0 ? cronTime(schedule.requestedExpr) : null;
    return requested ? `${requested} → ${effective}` : effective;
  }

  function renderActionSchedules() {
    const host = byId('action-schedule-list');
    host.replaceChildren();
    const schedules = state.schedules
      .filter(schedule => schedule.actionId === activeActionId)
      .sort((left, right) => left.nextRun.localeCompare(right.nextRun));
    host.hidden = schedules.length === 0;
    byId('action-schedule-empty').hidden = schedules.length > 0;
    for (const schedule of schedules) {
      const row = document.createElement('li');
      row.className = 'schedule-row';
      const copy = document.createElement('div');
      copy.className = 'schedule-copy';
      const title = document.createElement('div');
      title.className = 'schedule-title';
      title.textContent = schedule.kind === 'daily' ? 'Tous les jours' : 'Une fois';
      const detail = document.createElement('div');
      detail.className = 'schedule-detail';
      if (schedule.kind === 'daily') {
        detail.textContent = dailyTime(schedule);
      } else {
        const effective = dateTime(schedule.at);
        detail.textContent = schedule.offsetMinutes > 0 && schedule.requestedAt
          ? `${dateTime(schedule.requestedAt)} → ${effective}`
          : effective;
      }
      copy.append(title, detail);
      row.append(copy, iconButton('Supprimer la programmation', 'trash', 'icon-only delete-schedule', () => deleteSchedule(schedule.id)));
      host.append(row);
    }
  }

  function renderActionView() {
    const action = actionFor(activeActionId);
    const category = action ? categoryFor(action.categoryId) : null;
    const schedulable = action?.schedulable !== false;
    byId('action-title').textContent = action?.label || 'Action';
    const label = byId('action-category-label');
    label.textContent = category?.name || '';
    label.hidden = !category;
    byId('action-schedule').hidden = !schedulable;
    byId('action-buttons').classList.toggle('single', !schedulable);
    byId('action-schedules-heading').hidden = !schedulable;
    byId('action-schedule-empty').hidden = !schedulable;
    const single = schedulable && action?.scheduleMode === 'single';
    const modeNote = byId('action-schedule-mode-note');
    modeNote.textContent = single ? 'Programmation unique : modifier remplace l’existante.' : '';
    modeNote.hidden = !single;
    byId('action-schedule').querySelector('span:not([data-icon])').textContent = existingSingleSchedule(action) ? 'Modifier' : 'Programmer';
    resetRunButton();
    if (schedulable) {
      renderActionSchedules();
    } else {
      const host = byId('action-schedule-list');
      host.replaceChildren();
      host.hidden = true;
    }
  }

  function render() {
    if (!state.categories.some(category => category.id === activeCategoryId)) {
      activeCategoryId = sortCategories(state.categories)[0]?.id ?? null;
    }
    if (!state.actions.some(action => action.id === activeActionId)) {
      activeActionId = null;
    }
    renderCategoryList();
    renderActions();
    if (!byId('action-view').hidden) renderActionView();
    if (!byId('schedule-category-view').hidden) renderScheduleCategories();
    if (!byId('schedule-action-view').hidden) renderScheduleActions();
    byId('timezone-note').textContent = `Heure locale Homey · ${state.timezone}`;
    byId('connection-state').dataset.active = 'true';
  }

  async function loadState() {
    const result = await api('/state');
    state = result;
    render();
  }

  function startParamValue() {
    const params = telegram?.initDataUnsafe;
    const candidates = [
      params?.start_param,
      new URLSearchParams(window.location.search).get('tgWebAppStartParam'),
      new URLSearchParams(window.location.hash.slice(1)).get('tgWebAppStartParam'),
    ];
    return candidates.find(value => typeof value === 'string' && value) ?? '';
  }

  function openActionFromStartParam() {
    const param = startParamValue();
    if (!param || !/^[A-Za-z0-9_-]{1,64}$/.test(param)) return;
    const scheduleMatch = param.match(/^schedule_(a_[a-f0-9]{6})$/);
    const actionId = scheduleMatch ? scheduleMatch[1] : param;
    const action = state.actions.find(item => item.id === actionId);
    if (!action) return;
    activeCategoryId = action.categoryId;
    if (scheduleMatch) {
      if (action.schedulable === false) return openAction(action.id);
      openSchedule(action.id);
      return;
    }
    openAction(action.id);
  }

  const RUN_STATES = {
    idle: { icon: 'player-play', label: 'Lancer', className: '' },
    pending: { icon: 'loader-2', label: 'En cours…', className: 'pending' },
    launched: { icon: 'check', label: 'Lancé', className: 'done' },
    done: { icon: 'check', label: 'Fait', className: 'done' },
    error: { icon: 'x', label: 'Erreur', className: 'error' },
    acknowledged: { icon: 'clock', label: 'Pris en compte', className: 'acknowledged' },
  };
  const RUN_CLASSES = ['pending', 'done', 'error', 'acknowledged'];

  function runStateForResult(result) {
    if (result === 'done' || result === 'error' || result === 'acknowledged') return result;
    return null;
  }

  function setRunButtonState(state) {
    const button = byId('action-run');
    const iconHost = button.querySelector('[data-icon]');
    const label = button.querySelector('[data-label]');
    const entry = RUN_STATES[state] || RUN_STATES.idle;
    for (const name of RUN_CLASSES) button.classList.toggle(name, entry.className === name);
    button.disabled = state !== 'idle' || runPending;
    iconHost.dataset.icon = entry.icon;
    iconHost.replaceChildren(svgIcon(entry.icon));
    label.textContent = entry.label;
  }

  function paintRunIconButton(button, state) {
    const entry = RUN_STATES[state] || RUN_STATES.idle;
    for (const name of RUN_CLASSES) button.classList.toggle(name, entry.className === name);
    button.replaceChildren(svgIcon(entry.icon));
  }

  function resetRunButton() {
    clearTimeout(runResetTimer);
    runResetTimer = null;
    setRunButtonState('idle');
  }

  function runResultState(awaitReply, result) {
    if (!awaitReply) return 'launched';
    return runStateForResult(result) || 'acknowledged';
  }

  function refreshReadingById(readingId, maxDelayMs = 0) {
    if (!readingId) return;
    const reading = readingFor(readingId);
    if (!reading) return;
    const current = readingValues.get(reading.id);
    if (!(maxDelayMs > 0) || current?.status !== 'ok') {
      loadReading(reading);
      return;
    }
    const baseline = current.value;
    const token = invalidateReadingRefresh(reading.id);
    const startedAt = Date.now();
    const interval = Math.min(READING_REFRESH_POLL_MS, maxDelayMs);
    readingValues.set(reading.id, { status: 'waiting' });
    paintReading(reading.id);
    const finish = entry => {
      if (!readingRefreshCurrent(reading.id, token)) return;
      readingValues.set(reading.id, entry);
      paintReading(reading.id);
    };
    const schedule = delay => {
      const timer = setTimeout(async () => {
        readingRefreshTimers.delete(reading.id);
        if (!readingRefreshCurrent(reading.id, token)) return;
        try {
          const result = await api('/readings/read', { readingId: reading.id });
          if (!readingRefreshCurrent(reading.id, token)) return;
          const elapsed = Date.now() - startedAt;
          if (result.value !== baseline || elapsed >= maxDelayMs) {
            finish({ status: 'ok', value: result.value, type: result.type });
            return;
          }
          schedule(Math.min(interval, maxDelayMs - elapsed));
        } catch {
          if (!readingRefreshCurrent(reading.id, token)) return;
          const elapsed = Date.now() - startedAt;
          if (elapsed >= maxDelayMs) {
            finish({ status: 'error' });
            return;
          }
          schedule(Math.min(interval, maxDelayMs - elapsed));
        }
      }, delay);
      readingRefreshTimers.set(reading.id, timer);
    };
    schedule(interval);
  }

  async function runAction(actionId) {
    if (runPending || !actionId) return;
    const action = actionFor(actionId);
    const awaitReply = action?.awaitReply === true;
    runPending = true;
    clearTimeout(runResetTimer);
    runResetTimer = null;
    setRunButtonState(awaitReply ? 'pending' : 'idle');
    try {
      const result = await api('/run', { actionId });
      runPending = false;
      const state = runResultState(awaitReply, result.result);
      setRunButtonState(state);
      refreshReadingById(result.refreshReadingId, result.refreshReadingDelayMs);
      telegram?.HapticFeedback?.notificationOccurred(state === 'error' ? 'error' : 'success');
      runResetTimer = setTimeout(() => {
        runResetTimer = null;
        setRunButtonState('idle');
      }, 1800);
    } catch (error) {
      runPending = false;
      setRunButtonState('idle');
      showNotice(error.message === 'unknown_action' ? 'Cette action n’est plus disponible.' : 'Impossible de lancer cette action.', true);
    }
  }

  async function runActionFromList(actionId, button) {
    if (!actionId || button.disabled) return;
    const action = actionFor(actionId);
    const awaitReply = action?.awaitReply === true;
    button.disabled = true;
    if (awaitReply) paintRunIconButton(button, 'pending');
    try {
      const result = await api('/run', { actionId });
      const state = runResultState(awaitReply, result.result);
      paintRunIconButton(button, state);
      refreshReadingById(result.refreshReadingId, result.refreshReadingDelayMs);
      telegram?.HapticFeedback?.notificationOccurred(state === 'error' ? 'error' : 'success');
      setTimeout(() => {
        paintRunIconButton(button, 'idle');
        button.disabled = false;
      }, 1800);
    } catch (error) {
      button.disabled = false;
      paintRunIconButton(button, 'idle');
      showNotice(error.message === 'unknown_action' ? 'Cette action n’est plus disponible.' : 'Impossible de lancer cette action.', true);
    }
  }

  function setScheduleKind(kind) {
    scheduleKind = kind;
    for (const button of document.querySelectorAll('[data-kind]')) {
      button.setAttribute('aria-pressed', String(button.dataset.kind === kind));
    }
    byId('date-field').hidden = kind !== 'once';
    byId('schedule-date').required = kind === 'once';
  }

  function renderScheduleCategories() {
    const host = byId('schedule-category-list');
    host.replaceChildren();
    const categories = state.categories
      .map(category => ({
        category,
        count: state.actions.filter(action => action.categoryId === category.id && action.schedulable !== false).length,
      }))
      .filter(entry => entry.count > 0);
    const empty = byId('schedule-category-empty');
    empty.hidden = categories.length > 0;
    empty.textContent = state.categories.length === 0
      ? 'Aucune catégorie configurée dans Homey.'
      : 'Aucune action planifiable.';
    host.hidden = categories.length === 0;
    for (const { category, count } of categories) {
      host.append(categoryRow(category, () => chooseScheduleCategory(category.id), `${count} action${count > 1 ? 's' : ''}`));
    }
  }

  function renderScheduleActions() {
    const category = categoryFor(scheduleCategoryId);
    const label = byId('schedule-action-category-label');
    label.textContent = category?.name || '';
    label.hidden = !category;
    const host = byId('schedule-action-list');
    host.replaceChildren();
    const actions = sortActions(state.actions.filter(action => action.categoryId === scheduleCategoryId && action.schedulable !== false));
    host.hidden = actions.length === 0;
    byId('schedule-action-empty').hidden = actions.length > 0;
    for (const action of actions) {
      host.append(actionRow(action, () => chooseScheduleAction(action.id)));
    }
  }

  function openScheduleWizard() {
    scheduleCategoryId = null;
    selectedActionId = null;
    renderScheduleCategories();
    showView('schedule-category-view');
  }

  function chooseScheduleCategory(id) {
    scheduleCategoryId = id;
    renderScheduleActions();
    showView('schedule-action-view');
  }

  function chooseScheduleAction(id) {
    selectedActionId = id;
    scheduleReturnView = 'schedule-action-view';
    openScheduleConfig();
    showView('schedule-view');
  }

  function openSchedule(actionId) {
    selectedActionId = actionId;
    scheduleReturnView = 'action-view';
    openScheduleConfig();
    showView('schedule-view');
  }

  function localTimeString(iso) {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: state.timezone,
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(iso));
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return `${values.hour}:${values.minute}`;
  }

  function existingSingleSchedule(action) {
    if (!action || action.scheduleMode !== 'single') return null;
    const schedules = state.schedules
      .filter(schedule => schedule.actionId === action.id)
      .sort((left, right) => String(left.nextRun).localeCompare(String(right.nextRun)));
    return schedules[0] || null;
  }

  function openScheduleConfig() {
    const action = actionFor(selectedActionId);
    const category = action ? categoryFor(action.categoryId) : null;
    const parts = splitActionLabel(action?.label || '');
    byId('schedule-action-icon').textContent = parts.icon || (category ? (iconFor[category.icon] || iconFor.home) : '');
    byId('schedule-action-name').textContent = parts.name;
    byId('schedule-action-category').textContent = category?.name || '';
    byId('schedule-date').min = dayString(new Date());
    byId('schedule-date').max = addDays(byId('schedule-date').min, 366);
    byId('schedule-date').value = byId('schedule-date').min;
    byId('schedule-time').value = '07:00';
    const existing = existingSingleSchedule(action);
    const editing = Boolean(existing);
    byId('schedule-title').textContent = editing ? 'Modifier la programmation' : 'Programmer';
    byId('schedule-submit').textContent = editing ? 'Enregistrer' : 'Programmer';
    scheduleEditing = editing;
    if (existing) {
      setScheduleKind(existing.kind === 'daily' ? 'daily' : 'once');
      if (existing.kind === 'daily') {
        byId('schedule-time').value = cronTime(existing.offsetMinutes > 0 ? existing.requestedExpr : existing.expr) || '07:00';
      } else {
        const source = existing.offsetMinutes > 0 && existing.requestedAt ? existing.requestedAt : existing.at;
        byId('schedule-date').value = dayString(new Date(source));
        byId('schedule-time').value = localTimeString(source);
      }
    }
    const offset = Number.isInteger(action?.offsetMinutes) && action.offsetMinutes > 0 ? action.offsetMinutes : 0;
    const offsetNote = byId('schedule-offset-note');
    offsetNote.textContent = offset > 0 ? `Offset de ${offset} min : l’action s’exécutera ${offset} min avant l’heure choisie.` : '';
    offsetNote.hidden = offset === 0;
    const single = action?.scheduleMode === 'single';
    const singleNote = byId('schedule-single-note');
    singleNote.textContent = single
      ? (editing
        ? 'Cette action n’accepte qu’une programmation : cette modification remplace l’existante.'
        : 'Cette action n’accepte qu’une programmation.')
      : '';
    singleNote.hidden = !single;
    if (!editing) setScheduleKind('once');
  }

  async function submitSchedule(event) {
    event?.preventDefault();
    if (requestPending || !selectedActionId) return;
    const form = byId('schedule-form');
    if (!form.reportValidity()) return;
    requestPending = true;
    telegram?.MainButton?.showProgress();
    telegram?.MainButton?.disable();
    byId('schedule-submit').disabled = true;
    try {
      const payload = {
        actionId: selectedActionId,
        kind: scheduleKind,
        time: byId('schedule-time').value,
        ...(scheduleKind === 'once' ? { date: byId('schedule-date').value } : {}),
      };
      const action = actionFor(selectedActionId);
      const edited = Boolean(existingSingleSchedule(action));
      await api('/schedules/create', payload);
      if (action) {
        activeCategoryId = action.categoryId;
        activeActionId = action.id;
      }
      await loadState();
      scheduleEditing = false;
      showView('action-view');
      showNotice(edited ? 'Programmation modifiée.' : 'Programmation enregistrée.');
      telegram?.HapticFeedback?.notificationOccurred('success');
    } catch (error) {
      const messages = {
        unknown_action: 'Cette action n’est plus disponible.',
        not_schedulable: 'Cette action n’est pas planifiable.',
        limit_reached: 'La limite de 10 programmations est atteinte.',
        past_date: 'Choisis une date et une heure futures.',
        invalid_time: 'Cette heure locale n’existe pas lors du changement d’heure.',
        invalid_date: 'La date doit être dans l’année à venir.',
      };
      showNotice(messages[error.message] || 'Impossible d’enregistrer la programmation.', true);
      telegram?.HapticFeedback?.notificationOccurred('error');
    } finally {
      requestPending = false;
      telegram?.MainButton?.hideProgress();
      telegram?.MainButton?.enable();
      byId('schedule-submit').disabled = false;
    }
  }

  async function deleteSchedule(id) {
    try {
      await api(`/schedules/${encodeURIComponent(id)}/delete`);
      await loadState();
      showNotice('Programmation supprimée.');
    } catch {
      showNotice('Impossible de supprimer cette programmation.', true);
    }
  }

  function showView(id) {
    const schedule = id === 'schedule-view';
    const action = id === 'action-view';
    const actions = id === 'actions-view';
    const wizardCategory = id === 'schedule-category-view';
    const wizardAction = id === 'schedule-action-view';
    byId('categories-view').hidden = id !== 'categories-view';
    byId('actions-view').hidden = !actions;
    byId('action-view').hidden = !action;
    byId('schedule-category-view').hidden = !wizardCategory;
    byId('schedule-action-view').hidden = !wizardAction;
    byId('schedule-view').hidden = !schedule;
    if (actions) {
      renderActions();
      loadCategoryReadings();
    }
    if (action) renderActionView();
    else resetRunButton();
    if (telegram?.MainButton) {
      if (schedule) {
        telegram.MainButton.setText(scheduleEditing ? 'Enregistrer' : 'Programmer');
        telegram.MainButton.show();
      } else {
        telegram.MainButton.hide();
      }
    }
    if (schedule || action || actions || wizardCategory || wizardAction) telegram.BackButton?.show();
    else telegram.BackButton?.hide();
  }

  function goBack() {
    if (!byId('schedule-view').hidden) {
      scheduleEditing = false;
      showView(scheduleReturnView);
    }
    else if (!byId('schedule-action-view').hidden) showView('schedule-category-view');
    else if (!byId('schedule-category-view').hidden) showView('categories-view');
    else if (!byId('action-view').hidden) showView('actions-view');
    else if (!byId('actions-view').hidden) showView('categories-view');
  }

  byId('category-search').addEventListener('input', event => {
    categoryQuery = event.target.value;
    renderCategoryList();
  });
  document.querySelectorAll('[data-kind]').forEach(button => {
    button.addEventListener('click', () => setScheduleKind(button.dataset.kind));
  });
  byId('schedule-form').addEventListener('submit', submitSchedule);
  byId('schedule-submit').addEventListener('click', submitSchedule);
  byId('action-run').addEventListener('click', () => runAction(activeActionId));
  byId('action-schedule').addEventListener('click', () => openSchedule(activeActionId));
  byId('image-viewer').addEventListener('click', closeImageViewer);
  byId('image-viewer-close').addEventListener('click', closeImageViewer);
  telegram?.MainButton?.onClick(() => submitSchedule());
  telegram?.BackButton?.onClick(() => goBack());

  hydrateIcons();
  if (telegram?.MainButton) byId('schedule-submit').hidden = true;
  if (telegram) {
    telegram.ready();
    telegram.expand();
    const mobile = ['ios', 'android'].includes(telegram.platform);
    if (mobile && telegram.isVersionAtLeast?.('8.0')) telegram.requestFullscreen?.();
    telegram.setHeaderColor?.('#17212b');
    telegram.setBackgroundColor?.('#17212b');
    telegram.setBottomBarColor?.('#17212b');
    telegram.MainButton?.setParams?.({ color: '#5288c1', text_color: '#ffffff' });
  }
  if (!initData) {
    showNotice('Ouvre cette application depuis Telegram pour continuer.', true);
    byId('connection-state').dataset.active = 'false';
    return;
  }
  loadState().then(openActionFromStartParam).catch(error => {
    const messages = {
      telegram_chat_not_linked: 'Cette discussion Telegram n’est pas associée dans les réglages Homey.',
      telegram_chat_disabled: 'Cette discussion Telegram est temporairement désactivée dans les réglages Homey.',
      telegram_private_only: 'La Mini App s’ouvre uniquement en discussion privée. Ouvre-la depuis ta discussion privée avec le bot.',
      telegram_group_admin_required: 'Le bot doit être administrateur de ce groupe pour vérifier ses membres.',
      telegram_user_not_in_group: 'Ton compte Telegram ne fait pas partie du groupe associé.',
      telegram_auth_invalid: 'La session Telegram a expiré. Ferme puis rouvre l’application.',
      homey_offline: 'Homey n’est pas connecté au serveur de la Mini App.',
      homey_timeout: 'Homey n’a pas répondu à temps.',
    };
    showNotice(messages[error.message] || 'Impossible de joindre Homey.', true);
    byId('connection-state').dataset.active = 'false';
  });
})();