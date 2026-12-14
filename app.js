'use strict';

const SETTINGS_KEY = 'buerorechner.settings.v1';
const ENTRIES_KEY = 'buerorechner.entries.v1';

const DEFAULT_SETTINGS = {
  wochenstunden: 40,
  arbeitstage: 5,
  vertragProzent: 20,
  grenzeProzent: 20
};

const MONTH_NAMES = [
  'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'
];

function parseNumber(value) {
  if (typeof value !== 'string' || value.trim() === '') return NaN;
  return Number(value.replace(',', '.').trim());
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

/* Akzeptiert "030:25:07", "8:30", "7,5" und "7.5" */
function parseFlexibleHours(value) {
  if (typeof value !== 'string') return NaN;
  const t = value.trim();
  if (t === '') return NaN;
  const m = t.match(/^(\d{1,3}):(\d{1,2})(?::(\d{1,2}))?$/);
  if (m) {
    const h = Number(m[1]) + Number(m[2]) / 60 + Number(m[3] || 0) / 3600;
    return round2(h);
  }
  return parseNumber(t);
}

function formatHours(h) {
  const rounded = Math.round(h * 100) / 100;
  return rounded.toLocaleString('de-DE', { maximumFractionDigits: 2 });
}

function settingsLoad() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function settingsSave(settings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function entriesLoad() {
  try {
    const raw = localStorage.getItem(ENTRIES_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function entriesSave(entries) {
  localStorage.setItem(ENTRIES_KEY, JSON.stringify(entries));
}

function todayISO() {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function monthKey(isoDate) {
  return isoDate.slice(0, 7);
}

function dailyTarget(settings) {
  if (!settings.arbeitstage) return 0;
  return settings.wochenstunden / settings.arbeitstage;
}

function officePercent(buero, mobil) {
  const total = buero + mobil;
  if (total <= 0) return null;
  return (buero / total) * 100;
}

function evaluatePercent(percent, grenze) {
  if (percent === null) return null;
  return percent >= grenze ? 'ok' : 'bad';
}

/* ---------- Fotos (IndexedDB) ---------- */

const PHOTO_DB = 'buerorechner-photos';
const PHOTO_STORE = 'photos';

let photoDbPromise = null;

function photoDb() {
  if (!photoDbPromise) {
    photoDbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(PHOTO_DB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(PHOTO_STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return photoDbPromise;
}

async function photoGet(date) {
  const db = await photoDb();
  return new Promise((resolve, reject) => {
    const req = db.transaction(PHOTO_STORE).objectStore(PHOTO_STORE).get(date);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function photoPut(date, blob) {
  const db = await photoDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PHOTO_STORE, 'readwrite');
    tx.objectStore(PHOTO_STORE).put(blob, date);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function photoDelete(date) {
  const db = await photoDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PHOTO_STORE, 'readwrite');
    tx.objectStore(PHOTO_STORE).delete(date);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function compressImage(file) {
  const bitmap = await createImageBitmap(file);
  const maxDim = 1200;
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Komprimieren fehlgeschlagen'))),
      'image/jpeg',
      0.6
    );
  });
}

/* ---------- Zeitkonto-Erkennung (OCR) ---------- */

function timeToHours(h, m, s) {
  return Number(h) + Number(m) / 60 + Number(s) / 3600;
}

function findLastTimeAfter(text, keywordPattern) {
  const re = new RegExp(
    keywordPattern + '[\\s\\S]{0,80}?(\\d{1,3})[.,;:](\\d{2})[.,;:](\\d{2})(?!\\d)',
    'gi'
  );
  let last = null;
  let match;
  while ((match = re.exec(text)) !== null) {
    const hours = timeToHours(match[1], match[2], match[3]);
    if (Number.isFinite(hours) && hours < 1000) last = hours;
  }
  return last === null ? null : Math.round(last * 100) / 100;
}

function findLastPercentAfter(text, keywordPattern) {
  const re = new RegExp(keywordPattern + '[\\s\\S]{0,80}?(\\d{1,3}(?:[.,]\\d{1,2})?)\\s*%', 'gi');
  let last = null;
  let match;
  while ((match = re.exec(text)) !== null) {
    const value = parseNumber(match[1]);
    if (Number.isFinite(value) && value >= 0 && value <= 100) last = value;
  }
  return last;
}

function parseZeitkonto(text) {
  if (!text) return null;
  const netto = findLastTimeAfter(text, 'Netto\\s*Arbeitszeit');
  const mobil = findLastTimeAfter(text, 'mobiles?\\s*Arbeiten');
  const rest = findLastTimeAfter(text, 'restliche[ns]?\\s*(?:gearbeitete[ns]?)?\\s*(?:Arbeits)?\\s*Zeit');
  const mobilPct = findLastPercentAfter(text, 'mobiles?\\s*Arbeiten');
  const bueroPct = findLastPercentAfter(text, 'restliche[ns]?\\s*(?:gearbeitete[ns]?)?\\s*(?:Arbeits)?\\s*Zeit');
  if (netto === null && mobil === null && rest === null && mobilPct === null && bueroPct === null) return null;
  let buero = rest;
  if (buero === null && netto !== null && mobil !== null) {
    buero = round2(netto - mobil);
  }
  if (buero !== null && buero < 0) buero = null;
  return { netto, mobil, buero, mobilPct, bueroPct };
}

function computeHoursFromZeitkonto(netto, bueroPct, mobilPct) {
  if (!Number.isFinite(netto) || netto <= 0) return null;
  if (Number.isFinite(bueroPct) && bueroPct >= 0 && bueroPct <= 100) {
    const buero = netto * bueroPct / 100;
    return { buero: round2(buero), mobil: round2(netto - buero) };
  }
  if (Number.isFinite(mobilPct) && mobilPct >= 0 && mobilPct <= 100) {
    const mobil = netto * mobilPct / 100;
    return { buero: round2(netto - mobil), mobil: round2(mobil) };
  }
  return null;
}

async function ocrImage(blob, onProgress) {
  if (typeof Tesseract === 'undefined') throw new Error('OCR nicht verfügbar');
  const worker = await Tesseract.createWorker('deu', 1, {
    logger: (m) => {
      if (onProgress && typeof m.progress === 'number') onProgress(m);
    }
  });
  try {
    const { data } = await worker.recognize(blob);
    return data.text;
  } finally {
    await worker.terminate().catch(() => {});
  }
}

function setOcrStatus(text, isError) {
  els.ocrStatus.hidden = !text;
  els.ocrStatus.textContent = text;
  els.ocrStatus.className = isError ? 'hint warn' : 'hint';
}

async function recognizePhoto(blob) {
  if (!blob) return;
  setOcrStatus('Foto wird ausgewertet …');
  try {
    const text = await ocrImage(blob, (m) => {
      if (m.status === 'recognizing text') {
        setOcrStatus(`Foto wird ausgewertet … ${Math.round(m.progress * 100)} %`);
      }
    });
    const parsed = parseZeitkonto(text);
    if (!parsed) {
      setOcrStatus('Automatische Erkennung nicht erfolgreich – bitte Werte manuell eintragen.', true);
      return;
    }
    if (parsed.netto !== null) els.entryNetto.value = parsed.netto;
    if (parsed.bueroPct !== null) els.entryBueroPct.value = parsed.bueroPct;
    if (parsed.mobilPct !== null) els.entryMobilPct.value = parsed.mobilPct;
    updateHoursFromZeitkonto();
    const computed = computeHoursFromZeitkonto(parsed.netto, parsed.bueroPct, parsed.mobilPct);
    if (parsed.buero !== null) els.entryBuero.value = parsed.buero;
    if (parsed.mobil !== null) els.entryMobil.value = parsed.mobil;
    if (computed) {
      els.entryBuero.value = computed.buero;
      els.entryMobil.value = computed.mobil;
    }
    const parts = [];
    if (parsed.netto !== null) parts.push(`Netto ${formatHours(parsed.netto)} h`);
    if (parsed.bueroPct !== null) parts.push(`Büro ${parsed.bueroPct.toLocaleString('de-DE')} %`);
    if (parsed.mobilPct !== null) parts.push(`Mobile ${parsed.mobilPct.toLocaleString('de-DE')} %`);
    if (computed) {
      parts.push(`→ Büro ${formatHours(computed.buero)} h · Mobile ${formatHours(computed.mobil)} h`);
    }
    setOcrStatus(`Erkannt: ${parts.join(' · ')} – bitte prüfen und speichern.`);
    updateDailyInfo();
  } catch (error) {
    setOcrStatus('Automatische Erkennung nicht möglich (offline oder keine Verbindung) – bitte Stunden manuell eintragen.', true);
  }
}

/* ---------- UI: Tabs ---------- */

const els = {
  tabs: document.querySelectorAll('.tab'),
  tabButtons: document.querySelectorAll('.tabbtn'),
  entryForm: document.getElementById('entry-form'),
  entryDate: document.getElementById('entry-date'),
  entryPhoto: document.getElementById('entry-photo'),
  ocrStatus: document.getElementById('ocr-status'),
  ocrRetry: document.getElementById('ocr-retry'),
  photoPreview: document.getElementById('photo-preview'),
  photoImg: document.getElementById('photo-img'),
  photoRemove: document.getElementById('photo-remove'),
  entryBuero: document.getElementById('entry-buero'),
  entryMobil: document.getElementById('entry-mobil'),
  entryNetto: document.getElementById('entry-netto'),
  entryBueroPct: document.getElementById('entry-buero-pct'),
  entryMobilPct: document.getElementById('entry-mobil-pct'),
  dailyInfo: document.getElementById('daily-info'),
  entrySubmit: document.getElementById('entry-submit'),
  entryCancel: document.getElementById('entry-cancel'),
  monthPrev: document.getElementById('month-prev'),
  monthNext: document.getElementById('month-next'),
  monthLabel: document.getElementById('month-label'),
  monthResult: document.getElementById('month-result'),
  monthPercent: document.getElementById('month-percent'),
  monthVerdict: document.getElementById('month-verdict'),
  monthDetail: document.getElementById('month-detail'),
  meterFill: document.getElementById('meter-fill'),
  meterLimit: document.getElementById('meter-limit'),
  monthSummary: document.getElementById('month-summary'),
  dayList: document.getElementById('day-list'),
  settingsForm: document.getElementById('settings-form'),
  setWochenstunden: document.getElementById('set-wochenstunden'),
  setArbeitstage: document.getElementById('set-arbeitstage'),
  setVertrag: document.getElementById('set-vertrag'),
  setGrenze: document.getElementById('set-grenze'),
  settingsSaved: document.getElementById('settings-saved'),
  dataReset: document.getElementById('data-reset')
};

let settings = settingsLoad();
let entries = entriesLoad();
let viewingMonth = monthKey(todayISO());
let selectedPhotoBlob = null;
let editingDate = null;

function switchTab(name) {
  els.tabButtons.forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === name));
  els.tabs.forEach((tab) => { tab.hidden = tab.id !== `tab-${name}`; });
  if (name === 'monat') renderMonth();
}

els.tabButtons.forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

/* ---------- UI: Tageserfassung ---------- */

function updateHoursFromZeitkonto() {
  const netto = parseFlexibleHours(els.entryNetto.value);
  const bueroPct = parseNumber(els.entryBueroPct.value);
  const mobilPct = parseNumber(els.entryMobilPct.value);
  const result = computeHoursFromZeitkonto(netto, bueroPct, mobilPct);
  if (result) {
    els.entryBuero.value = result.buero;
    els.entryMobil.value = result.mobil;
  }
  updateDailyInfo();
}

function updateDailyInfo() {
  const target = dailyTarget(settings);
  if (!target) {
    els.dailyInfo.textContent = '';
    return;
  }
  const buero = parseNumber(els.entryBuero.value) || 0;
  const mobil = parseNumber(els.entryMobil.value) || 0;
  const total = buero + mobil;
  let text = `Soll an diesem Tag: ${formatHours(target)} h`;
  if (total > target + 0.01) {
    text += ` — geplant sind ${formatHours(total)} h, das liegt über dem Soll.`;
    els.dailyInfo.className = 'hint warn';
  } else if (total > 0) {
    text += ` — geplant sind ${formatHours(total)} h.`;
    els.dailyInfo.className = 'hint';
  } else {
    els.dailyInfo.className = 'hint';
  }
  els.dailyInfo.textContent = text;
}

async function loadPhotoPreview(date) {
  selectedPhotoBlob = null;
  setOcrStatus('');
  const blob = await photoGet(date).catch(() => null);
  if (blob) {
    selectedPhotoBlob = blob;
    els.photoImg.src = URL.createObjectURL(blob);
    els.photoPreview.hidden = false;
  } else {
    els.photoImg.src = '';
    els.photoPreview.hidden = true;
  }
}

function setEditing(date) {
  const entry = entries[date];
  editingDate = entry ? date : null;
  els.entrySubmit.textContent = entry ? 'Eintrag aktualisieren' : 'Eintrag speichern';
  els.entryCancel.hidden = !entry;
}

async function onDateChange() {
  const date = els.entryDate.value;
  const entry = entries[date];
  if (entry) {
    els.entryBuero.value = entry.buero;
    els.entryMobil.value = entry.mobil;
    els.entryNetto.value = entry.netto ?? '';
    els.entryBueroPct.value = entry.bueroPct ?? '';
    els.entryMobilPct.value = entry.mobilPct ?? '';
  } else {
    els.entryBuero.value = '';
    els.entryMobil.value = '';
    els.entryNetto.value = '';
    els.entryBueroPct.value = '';
    els.entryMobilPct.value = '';
  }
  setEditing(date);
  await loadPhotoPreview(date);
  updateDailyInfo();
}

els.entryDate.addEventListener('change', onDateChange);
els.entryBuero.addEventListener('input', updateDailyInfo);
els.entryMobil.addEventListener('input', updateDailyInfo);
els.entryNetto.addEventListener('input', updateHoursFromZeitkonto);
els.entryBueroPct.addEventListener('input', updateHoursFromZeitkonto);
els.entryMobilPct.addEventListener('input', updateHoursFromZeitkonto);

/* Vor dem Öffnen der Auswahl zurücksetzen, damit dieselbe Datei
   erneut gewählt werden kann und das change-Event zuverlässig feuert */
els.entryPhoto.addEventListener('click', () => {
  els.entryPhoto.value = '';
});

els.entryPhoto.addEventListener('change', async () => {
  const file = els.entryPhoto.files && els.entryPhoto.files[0];
  if (!file) return;
  try {
    selectedPhotoBlob = await compressImage(file);
    els.photoImg.src = URL.createObjectURL(selectedPhotoBlob);
    els.photoPreview.hidden = false;
    await recognizePhoto(selectedPhotoBlob);
  } catch {
    setOcrStatus('Foto konnte nicht verarbeitet werden.', true);
  }
  els.entryPhoto.value = '';
});

els.ocrRetry.addEventListener('click', () => recognizePhoto(selectedPhotoBlob));

els.photoRemove.addEventListener('click', async () => {
  const date = els.entryDate.value;
  if (date) await photoDelete(date).catch(() => {});
  selectedPhotoBlob = null;
  els.photoImg.src = '';
  els.photoPreview.hidden = true;
});

els.entryCancel.addEventListener('click', () => {
  els.entryBuero.value = '';
  els.entryMobil.value = '';
  setEditing(els.entryDate.value);
  updateDailyInfo();
});

els.entryForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const date = els.entryDate.value;
  const buero = parseNumber(els.entryBuero.value);
  const mobil = parseNumber(els.entryMobil.value);
  if (!date) {
    els.dailyInfo.textContent = 'Bitte ein Datum wählen.';
    els.dailyInfo.className = 'hint warn';
    return;
  }
  if (!Number.isFinite(buero) || buero < 0 || !Number.isFinite(mobil) || mobil < 0) {
    els.dailyInfo.textContent = 'Bitte gültige Stunden eingeben.';
    els.dailyInfo.className = 'hint warn';
    return;
  }
  const netto = parseFlexibleHours(els.entryNetto.value);
  const bueroPct = parseNumber(els.entryBueroPct.value);
  const mobilPct = parseNumber(els.entryMobilPct.value);
  entries[date] = {
    buero,
    mobil,
    ...(Number.isFinite(netto) ? { netto } : {}),
    ...(Number.isFinite(bueroPct) ? { bueroPct } : {}),
    ...(Number.isFinite(mobilPct) ? { mobilPct } : {}),
    updatedAt: new Date().toISOString()
  };
  entriesSave(entries);
  if (selectedPhotoBlob) {
    await photoPut(date, selectedPhotoBlob).catch(() => {});
  }
  setEditing(date);
  updateDailyInfo();
  if (viewingMonth === monthKey(date)) renderMonth();
});

/* ---------- UI: Monatsübersicht ---------- */

function shiftMonth(delta) {
  const [y, m] = viewingMonth.split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  viewingMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  renderMonth();
}

els.monthPrev.addEventListener('click', () => shiftMonth(-1));
els.monthNext.addEventListener('click', () => shiftMonth(1));

function monthEntries(key) {
  return Object.entries(entries)
    .filter(([date]) => monthKey(date) === key)
    .sort(([a], [b]) => a.localeCompare(b));
}

function renderMonth() {
  const [y, m] = viewingMonth.split('-').map(Number);
  els.monthLabel.textContent = `${MONTH_NAMES[m - 1]} ${y}`;

  const dayEntries = monthEntries(viewingMonth);
  const sumBuero = dayEntries.reduce((acc, [, e]) => acc + e.buero, 0);
  const sumMobil = dayEntries.reduce((acc, [, e]) => acc + e.mobil, 0);
  const percent = officePercent(sumBuero, sumMobil);
  const verdict = evaluatePercent(percent, settings.grenzeProzent);

  els.monthSummary.innerHTML = '';
  const summaryItems = [
    { label: 'Büro (h)', value: formatHours(sumBuero) },
    { label: 'Mobile (h)', value: formatHours(sumMobil) },
    { label: 'Gesamt (h)', value: formatHours(sumBuero + sumMobil) }
  ];
  for (const item of summaryItems) {
    const div = document.createElement('div');
    div.className = 'summary-item';
    const value = document.createElement('div');
    value.className = 'summary-value';
    value.textContent = item.value;
    const label = document.createElement('div');
    label.className = 'summary-label';
    label.textContent = item.label;
    div.append(value, label);
    els.monthSummary.append(div);
  }

  els.monthResult.classList.remove('ok', 'bad');
  if (percent === null) {
    els.monthPercent.textContent = '–';
    els.monthVerdict.textContent = 'Noch keine Einträge';
    els.monthDetail.textContent = `Grenze: ${settings.grenzeProzent} %`;
    els.meterFill.style.width = '0';
  } else {
    els.monthPercent.textContent = `${percent.toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`;
    if (verdict === 'ok') {
      els.monthResult.classList.add('ok');
      const delta = percent - settings.grenzeProzent;
      els.monthVerdict.textContent = `Über der Grenze (+${delta.toLocaleString('de-DE', { maximumFractionDigits: 1 })} %-Punkte)`;
      els.monthDetail.textContent = `Grenze: ${settings.grenzeProzent} % · Vertrag: ${settings.vertragProzent} %`;
    } else {
      els.monthResult.classList.add('bad');
      const delta = settings.grenzeProzent - percent;
      const missing = (sumBuero + sumMobil) * settings.grenzeProzent / 100 - sumBuero;
      els.monthVerdict.textContent = `Unter der Grenze (−${delta.toLocaleString('de-DE', { maximumFractionDigits: 1 })} %-Punkte)`;
      els.monthDetail.textContent = `Es fehlen ${formatHours(missing)} h Büro · Grenze: ${settings.grenzeProzent} %`;
    }
    els.meterFill.style.width = `${Math.min(100, percent)}%`;
    els.meterFill.style.background = verdict === 'ok' ? 'var(--green)' : 'var(--red)';
  }
  els.meterLimit.style.left = `${settings.grenzeProzent}%`;

  els.dayList.innerHTML = '';
  if (dayEntries.length === 0) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = 'Keine Einträge in diesem Monat.';
    els.dayList.append(li);
    return;
  }

  for (const [date, entry] of dayEntries) {
    const li = document.createElement('li');
    li.className = 'day-item';

    const dayPercent = officePercent(entry.buero, entry.mobil);
    const dayVerdict = evaluatePercent(dayPercent, settings.grenzeProzent);

    const dateEl = document.createElement('span');
    dateEl.className = 'day-date';
    dateEl.textContent = new Date(`${date}T12:00:00`).toLocaleDateString('de-DE', {
      weekday: 'short', day: '2-digit', month: '2-digit'
    });

    const hoursEl = document.createElement('span');
    hoursEl.className = 'day-hours';
    hoursEl.textContent = `Büro ${formatHours(entry.buero)} h · Mobil ${formatHours(entry.mobil)} h`;

    const badge = document.createElement('span');
    badge.className = `day-badge ${dayVerdict || ''}`;
    badge.textContent = dayPercent === null ? '–'
      : `${dayPercent.toLocaleString('de-DE', { maximumFractionDigits: 0 })} %`;

    const actions = document.createElement('span');
    actions.className = 'day-actions';
    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'btn-small';
    editBtn.textContent = '✎';
    editBtn.setAttribute('aria-label', `Eintrag ${date} bearbeiten`);
    editBtn.addEventListener('click', () => {
      els.entryDate.value = date;
      onDateChange();
      switchTab('tag');
    });
    const deleteBtn = document.createElement('button');
    deleteBtn.type = 'button';
    deleteBtn.className = 'btn-small danger';
    deleteBtn.textContent = '✕';
    deleteBtn.setAttribute('aria-label', `Eintrag ${date} löschen`);
    deleteBtn.addEventListener('click', async () => {
      delete entries[date];
      entriesSave(entries);
      await photoDelete(date).catch(() => {});
      renderMonth();
    });
    actions.append(editBtn, deleteBtn);

    li.append(dateEl, hoursEl, badge, actions);
    els.dayList.append(li);
  }
}

/* ---------- UI: Einstellungen ---------- */

function fillSettingsForm() {
  els.setWochenstunden.value = settings.wochenstunden;
  els.setArbeitstage.value = settings.arbeitstage;
  els.setVertrag.value = settings.vertragProzent;
  els.setGrenze.value = settings.grenzeProzent;
}

els.settingsForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const wochenstunden = parseNumber(els.setWochenstunden.value);
  const arbeitstage = parseNumber(els.setArbeitstage.value);
  const vertragProzent = parseNumber(els.setVertrag.value);
  const grenzeProzent = parseNumber(els.setGrenze.value);

  if (!(wochenstunden > 0) || !(arbeitstage >= 1 && arbeitstage <= 7) ||
      !(vertragProzent >= 0 && vertragProzent <= 100) ||
      !(grenzeProzent >= 0 && grenzeProzent <= 100)) {
    els.settingsSaved.textContent = 'Bitte gültige Werte eingeben.';
    els.settingsSaved.className = 'hint warn';
    return;
  }

  settings = { wochenstunden, arbeitstage, vertragProzent, grenzeProzent };
  settingsSave(settings);
  els.settingsSaved.textContent = 'Einstellungen gespeichert.';
  els.settingsSaved.className = 'hint success';
  updateDailyInfo();
  renderMonth();
});

els.dataReset.addEventListener('click', () => {
  if (!confirm('Wirklich alle Einträge löschen?')) return;
  entries = {};
  entriesSave(entries);
  renderMonth();
});

/* ---------- Init ---------- */

els.entryDate.value = todayISO();
fillSettingsForm();
onDateChange();
renderMonth();
switchTab('tag');

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}
