'use strict';

const SETTINGS_KEY = 'buerorechner.settings.v1';
const ENTRIES_KEY = 'buerorechner.entries.v2';
const ENTRIES_KEY_V1 = 'buerorechner.entries.v1';

/* ---------- Pro / Abo (Stripe) ----------
 * Sobald der Stripe-Zahlungslink (Payment Link) existiert, einfach zwischen
 * die Anführungszeichen bei checkoutUrl eintragen, z. B.:
 *   checkoutUrl: 'https://buy.stripe.com/xxxxxxxx'
 * In Stripe beim Zahlungslink als Ziel-URL nach der Zahlung die App-Adresse
 * mit "?pro=1" am Ende angeben – dann schaltet sich die App automatisch frei.
 */
const PRO_CONFIG = {
  checkoutUrl: '',                 // hier kommt der Stripe-Zahlungslink hin
  priceText: '1,99 € pro Monat, monatlich kündbar',
  testCode: 'BUERO-PRO-TEST'       // Test-Code zum Freischalten ohne Bezahlung
};
const PRO_KEY = 'buerorechner.pro.v1';

function isPro() {
  try { return localStorage.getItem(PRO_KEY) === '1'; } catch { return false; }
}

function setPro(active) {
  try {
    if (active) localStorage.setItem(PRO_KEY, '1');
    else localStorage.removeItem(PRO_KEY);
  } catch { /* egal */ }
  renderProStatus();
}

function proActivateFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('pro') !== '1') return false;
    setPro(true);
    params.delete('pro');
    const rest = params.toString();
    window.history.replaceState(null, '', window.location.pathname + (rest ? '?' + rest : ''));
    return true;
  } catch { return false; }
}

function renderProStatus() {
  if (!els.proStatus) return;
  const pro = isPro();
  els.proStatus.textContent = pro
    ? 'Status: ⭐ Pro aktiv – automatische Foto-Erkennung freigeschaltet.'
    : `Status: Gratis-Version. Pro (${PRO_CONFIG.priceText}): automatische Foto-Erkennung (OCR).`;
  els.proStatus.className = pro ? 'hint success' : 'hint';
  if (els.btnPro) els.btnPro.hidden = pro;
  if (els.btnProOff) els.btnProOff.hidden = !pro;
}

const DEFAULT_SETTINGS = {
  wochenstunden: 40,
  arbeitstage: 5,
  vertragProzent: 20,
  grenzeProzent: 20
};

/* ---------- Hilfsfunktionen ---------- */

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
  const rounded = round2(h);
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

/*
 * Einträge: pro Datum
 *   plan:  { buero, mobil }             – heutige Planung
 *   basis: { netto, bueroPct, mobilPct, – Zeitkonto-Stand (bereits
 *           buero, mobil }                gearbeitet im Monat)
 */
function normalizeV1Entry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const entry = { plan: null, basis: null, updatedAt: raw.updatedAt || null };
  const netto = Number.isFinite(raw.netto) ? raw.netto : null;
  const bueroPct = Number.isFinite(raw.bueroPct) ? raw.bueroPct : null;
  const mobilPct = Number.isFinite(raw.mobilPct) ? raw.mobilPct : null;
  if (netto !== null && netto > 0 && (bueroPct !== null || mobilPct !== null)) {
    const hours = computeHoursFromZeitkonto(netto, bueroPct, mobilPct);
    if (hours) {
      entry.basis = { netto, bueroPct, mobilPct, buero: hours.buero, mobil: hours.mobil };
    }
  }
  if (!entry.basis && Number.isFinite(raw.buero) && Number.isFinite(raw.mobil) &&
      (raw.buero > 0 || raw.mobil > 0)) {
    entry.plan = { buero: raw.buero, mobil: raw.mobil };
  }
  return (entry.plan || entry.basis) ? entry : null;
}

function entriesLoad() {
  try {
    const raw = localStorage.getItem(ENTRIES_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* weiter zur Migration */ }
  const migrated = {};
  try {
    const rawV1 = localStorage.getItem(ENTRIES_KEY_V1);
    if (rawV1) {
      const old = JSON.parse(rawV1);
      for (const [date, rawEntry] of Object.entries(old)) {
        const norm = normalizeV1Entry(rawEntry);
        if (norm) migrated[date] = norm;
      }
      localStorage.setItem(ENTRIES_KEY, JSON.stringify(migrated));
    }
  } catch { /* Start mit leerem Stand */ }
  return migrated;
}

function entriesSave(entries) {
  localStorage.setItem(ENTRIES_KEY, JSON.stringify(entries));
}

function monthKey(isoDate) {
  return isoDate.slice(0, 7);
}

function todayISO() {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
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

/*
 * Prognose-Berechnung:
 * Basis = letzter Zeitkonto-Stand im Monat (bereits gearbeitete Zeit),
 * plus alle Tagesplanungen NACH dem Basis-Datum (optional plus die
 * noch nicht gespeicherte Planung des ausgewählten Tages).
 */
function computeState(key, opts = {}) {
  const selectedDate = opts.selectedDate || null;
  const extra = opts.extra || null;
  const dates = Object.keys(entries)
    .filter((d) => monthKey(d) === key && (!selectedDate || d <= selectedDate))
    .sort();

  let basis = null;
  let basisDate = null;
  for (const d of dates) {
    if (entries[d] && entries[d].basis) {
      basis = entries[d].basis;
      basisDate = d;
    }
  }

  let planBuero = 0;
  let planMobil = 0;
  for (const d of dates) {
    if (basisDate && d <= basisDate) continue;         // im Zeitkonto-Stand enthalten
    if (selectedDate && d === selectedDate) continue;  // Formularwerte zählen stattdessen
    const plan = entries[d] && entries[d].plan;
    if (plan) {
      planBuero += plan.buero;
      planMobil += plan.mobil;
    }
  }
  if (extra) {
    planBuero += extra.buero;
    planMobil += extra.mobil;
  }

  let buero = planBuero;
  let mobil = planMobil;
  let netto = planBuero + planMobil;
  if (basis) {
    buero += basis.buero;
    mobil += basis.mobil;
    netto = basis.netto + planBuero + planMobil;
  }

  const percent = officePercent(buero, mobil);
  return {
    basis,
    basisDate,
    planBuero: round2(planBuero),
    planMobil: round2(planMobil),
    buero: round2(buero),
    mobil: round2(mobil),
    netto: round2(netto),
    percent,
    verdict: evaluatePercent(percent, settings.grenzeProzent)
  };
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
  return last === null ? null : round2(last);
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

/* Prozentwert in derselben Zeile wie das Schlüsselwort – auch wenn das % -Zeichen
   von der OCR unterschlagen wurde (Prozentwerte am Zeitkonto haben Dezimalstellen) */
function findPercentOnLine(line) {
  const withPct = line.match(/(\d{1,3}(?:[.,]\d{1,2})?)\s*%/g);
  if (withPct && withPct.length) {
    const last = withPct[withPct.length - 1].match(/(\d{1,3}(?:[.,]\d{1,2})?)/);
    const v = parseNumber(last[1]);
    if (Number.isFinite(v) && v >= 0 && v <= 100) return v;
  }
  const decimals = line.match(/(?<![\d:])\d{1,2}[.,]\d{1,2}(?![\d:])/g);
  if (decimals && decimals.length) {
    const v = parseNumber(decimals[decimals.length - 1]);
    if (Number.isFinite(v) && v >= 0 && v <= 100) return v;
  }
  return null;
}

function findPercentOnKeywordLine(text, keywordPattern) {
  const re = new RegExp(keywordPattern, 'i');
  for (const line of String(text).split(/\n+/)) {
    if (!re.test(line)) continue;
    const v = findPercentOnLine(line);
    if (v !== null) return v;
  }
  return null;
}

/* Letzter Fallback: genau zwei Prozentwerte im Text, die zusammen 100 ergeben
   → der größere ist „mobiles Arbeiten“ (so baut das Zeitkonto die Zeilen auf) */
function findTwoPercentsSumming100(text) {
  const all = [...String(text).matchAll(/(\d{1,3}(?:[.,]\d{1,2})?)\s*%/g)]
    .map((m) => parseNumber(m[1]))
    .filter((v) => Number.isFinite(v) && v >= 0 && v <= 100);
  const distinct = [...new Set(all)];
  if (distinct.length !== 2) return null;
  const [a, b] = distinct;
  if (Math.abs(a + b - 100) >= 1) return null;
  return { mobilPct: Math.max(a, b), bueroPct: Math.min(a, b) };
}

function parseZeitkonto(text) {
  if (!text) return null;
  const netto = findLastTimeAfter(text, 'Netto\\s*Arbeitszeit');
  const mobil = findLastTimeAfter(text, 'mobiles?\\s*Arbeiten');
  const rest = findLastTimeAfter(text, 'restliche[ns]?\\s*(?:gearbeitete[ns]?)?\\s*(?:Arbeits)?\\s*Zeit');
  let mobilPct = findLastPercentAfter(text, 'mobiles?\\s*Arbeiten');
  let bueroPct = findLastPercentAfter(text, 'restliche[ns]?\\s*(?:gearbeitete[ns]?)?\\s*(?:Arbeits)?\\s*Zeit');
  if (mobilPct === null) mobilPct = findPercentOnKeywordLine(text, 'mobiles?\\s*Arbeiten');
  if (bueroPct === null) bueroPct = findPercentOnKeywordLine(text, 'restliche[ns]?\\s*(?:gearbeitete[ns]?)?\\s*(?:Arbeits)?\\s*Zeit');
  if (mobilPct === null && bueroPct === null) {
    const two = findTwoPercentsSumming100(text);
    if (two) { mobilPct = two.mobilPct; bueroPct = two.bueroPct; }
  }
  if (netto === null && mobil === null && rest === null && mobilPct === null && bueroPct === null) return null;
  return { netto, mobil, buero: rest, mobilPct, bueroPct };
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
  if (!isPro()) {
    setOcrStatus('🔒 Automatische Foto-Erkennung gibt es in der Pro-Version. Du kannst die Werte von Hand eintragen oder unten in den Einstellungen Pro freischalten.', true);
    return;
  }
  setOcrStatus('Foto wird ausgewertet …');
  try {
    const text = await ocrImage(blob, (m) => {
      if (m.status === 'recognizing text') {
        setOcrStatus(`Foto wird ausgewertet … ${Math.round(m.progress * 100)} %`);
      }
    });
    const parsed = parseZeitkonto(text);
    if (!parsed || (parsed.netto === null && parsed.bueroPct === null && parsed.mobilPct === null)) {
      setOcrStatus('Automatische Erkennung nicht erfolgreich – bitte Werte manuell eintragen.', true);
      return;
    }
    if (parsed.netto !== null) els.entryNetto.value = parsed.netto;
    if (parsed.bueroPct !== null) els.entryBueroPct.value = parsed.bueroPct;
    if (parsed.mobilPct !== null) els.entryMobilPct.value = parsed.mobilPct;
    renderBasisInfo();
    renderPrognose();
    const parts = [];
    if (parsed.netto !== null) parts.push(`Netto ${formatHours(parsed.netto)} h`);
    if (parsed.bueroPct !== null) parts.push(`Büro ${parsed.bueroPct.toLocaleString('de-DE')} %`);
    if (parsed.mobilPct !== null) parts.push(`Mobile ${parsed.mobilPct.toLocaleString('de-DE')} %`);
    setOcrStatus(`Erkannt: ${parts.join(' · ')} – bitte prüfen und als Zeitkonto-Stand speichern.`);
  } catch {
    setOcrStatus('Automatische Erkennung nicht möglich (offline oder keine Verbindung) – bitte Werte manuell eintragen.', true);
  }
}

/* ---------- UI-Elemente ---------- */

const els = {
  tabs: document.querySelectorAll('.tab'),
  tabButtons: document.querySelectorAll('.tabbtn'),
  entryDate: document.getElementById('entry-date'),
  btnCamera: document.getElementById('btn-camera'),
  btnFile: document.getElementById('btn-file'),
  photoCamera: document.getElementById('photo-camera'),
  photoFile: document.getElementById('photo-file'),
  cameraView: document.getElementById('camera-view'),
  cameraVideo: document.getElementById('camera-video'),
  cameraShot: document.getElementById('camera-shot'),
  cameraCancel: document.getElementById('camera-cancel'),
  cameraBrightness: document.getElementById('camera-brightness'),
  ocrStatus: document.getElementById('ocr-status'),
  ocrRetry: document.getElementById('ocr-retry'),
  photoPreview: document.getElementById('photo-preview'),
  photoImg: document.getElementById('photo-img'),
  photoRemove: document.getElementById('photo-remove'),
  entryNetto: document.getElementById('entry-netto'),
  entryBueroPct: document.getElementById('entry-buero-pct'),
  entryMobilPct: document.getElementById('entry-mobil-pct'),
  basisInfo: document.getElementById('basis-info'),
  basisSave: document.getElementById('basis-save'),
  planBuero: document.getElementById('plan-buero'),
  planMobil: document.getElementById('plan-mobil'),
  dailyInfo: document.getElementById('daily-info'),
  planSave: document.getElementById('plan-save'),
  entryDelete: document.getElementById('entry-delete'),
  progCard: document.getElementById('prog-card'),
  progPercent: document.getElementById('prog-percent'),
  progVerdict: document.getElementById('prog-verdict'),
  progDetail: document.getElementById('prog-detail'),
  progFill: document.getElementById('prog-fill'),
  progLimit: document.getElementById('prog-limit'),
  settingsForm: document.getElementById('settings-form'),
  setWochenstunden: document.getElementById('set-wochenstunden'),
  setArbeitstage: document.getElementById('set-arbeitstage'),
  setVertrag: document.getElementById('set-vertrag'),
  setGrenze: document.getElementById('set-grenze'),
  settingsSaved: document.getElementById('settings-saved'),
  dataReset: document.getElementById('data-reset'),
  proStatus: document.getElementById('pro-status'),
  btnPro: document.getElementById('btn-pro'),
  proCode: document.getElementById('pro-code'),
  btnProCode: document.getElementById('btn-pro-code'),
  btnProOff: document.getElementById('btn-pro-off')
};

/* Fehlt ein Element (z. B. bei gemischten Caches), stirbt die App nicht komplett */
function on(el, event, handler) {
  if (el && typeof el.addEventListener === 'function') {
    el.addEventListener(event, handler);
  }
}

let settings = settingsLoad();
let entries = entriesLoad();
let selectedPhotoBlob = null;
let cameraStream = null;

/* ---------- UI: Tabs ---------- */

function switchTab(name) {
  els.tabButtons.forEach((btn) => btn.classList.toggle('active', btn.dataset.tab === name));
  els.tabs.forEach((tab) => { tab.hidden = tab.id !== `tab-${name}`; });
  if (name === 'tag') renderPrognose();
}

els.tabButtons.forEach((btn) => {
  on(btn, 'click', () => switchTab(btn.dataset.tab));
});

/* ---------- UI: Zeitkonto-Stand (Basis) ---------- */

function basisForm() {
  const netto = parseFlexibleHours(els.entryNetto.value);
  const bueroPct = parseNumber(els.entryBueroPct.value);
  const mobilPct = parseNumber(els.entryMobilPct.value);
  const hours = computeHoursFromZeitkonto(netto, bueroPct, mobilPct);
  if (!hours) return null;
  return {
    netto,
    bueroPct: Number.isFinite(bueroPct) ? bueroPct : null,
    mobilPct: Number.isFinite(mobilPct) ? mobilPct : null,
    buero: hours.buero,
    mobil: hours.mobil
  };
}

function renderBasisInfo() {
  const basis = basisForm();
  if (!basis) {
    els.basisInfo.textContent = 'Zeitguthaben und mindestens einen Prozentwert eintragen – oder aus dem Foto automatisch übernehmen.';
    els.basisInfo.className = 'hint';
    return;
  }
  els.basisInfo.textContent =
    `Bisher im Monat gearbeitet: Büro ${formatHours(basis.buero)} h · Mobile ${formatHours(basis.mobil)} h (Netto ${formatHours(basis.netto)} h)`;
  els.basisInfo.className = 'hint success';
}

on(els.entryNetto, 'input', () => { renderBasisInfo(); renderPrognose(); });
on(els.entryBueroPct, 'input', () => { renderBasisInfo(); renderPrognose(); });
on(els.entryMobilPct, 'input', () => { renderBasisInfo(); renderPrognose(); });

on(els.basisSave, 'click', () => {
  const date = els.entryDate.value;
  const basis = basisForm();
  if (!date) {
    els.basisInfo.textContent = 'Bitte zuerst ein Datum wählen.';
    els.basisInfo.className = 'hint warn';
    return;
  }
  if (!basis) {
    els.basisInfo.textContent = 'Bitte Zeitguthaben und mindestens einen Prozentwert angeben.';
    els.basisInfo.className = 'hint warn';
    return;
  }
  const entry = entries[date] || { plan: null, basis: null, updatedAt: null };
  entry.basis = basis;
  entry.updatedAt = new Date().toISOString();
  entries[date] = entry;
  entriesSave(entries);
  if (selectedPhotoBlob) compressAndStorePhoto(date, selectedPhotoBlob);
  els.basisInfo.textContent = `Zeitkonto-Stand für ${new Date(`${date}T12:00:00`).toLocaleDateString('de-DE')} gespeichert.`;
  els.basisInfo.className = 'hint success';
  updateEntryDelete();
  renderPrognose();
});

/* ---------- UI: Tagesplanung ---------- */

function updateDailyInfo() {
  const target = dailyTarget(settings);
  const buero = parseNumber(els.planBuero.value);
  const mobil = parseNumber(els.planMobil.value);
  if (!target) {
    els.dailyInfo.textContent = '';
    return;
  }
  if (!Number.isFinite(buero) && !Number.isFinite(mobil)) {
    els.dailyInfo.textContent = `Soll an diesem Tag: ${formatHours(target)} h`;
    els.dailyInfo.className = 'hint';
    return;
  }
  const total = (Number.isFinite(buero) ? buero : 0) + (Number.isFinite(mobil) ? mobil : 0);
  if (total > target + 0.01) {
    els.dailyInfo.textContent = `Soll: ${formatHours(target)} h — geplant sind ${formatHours(total)} h, das liegt über dem Soll.`;
    els.dailyInfo.className = 'hint warn';
  } else {
    els.dailyInfo.textContent = `Soll: ${formatHours(target)} h — geplant sind ${formatHours(total)} h.`;
    els.dailyInfo.className = 'hint';
  }
}

on(els.planBuero, 'input', () => { updateDailyInfo(); renderPrognose(); });
on(els.planMobil, 'input', () => { updateDailyInfo(); renderPrognose(); });

on(els.planSave, 'click', () => {
  const date = els.entryDate.value;
  const buero = parseNumber(els.planBuero.value);
  const mobil = parseNumber(els.planMobil.value);
  if (!date) {
    els.dailyInfo.textContent = 'Bitte zuerst ein Datum wählen.';
    els.dailyInfo.className = 'hint warn';
    return;
  }
  if (!Number.isFinite(buero) || !Number.isFinite(mobil)) {
    els.dailyInfo.textContent = 'Bitte Büro- und Mobile-Stunden eingeben (auch 0 ist erlaubt).';
    els.dailyInfo.className = 'hint warn';
    return;
  }
  const entry = entries[date] || { plan: null, basis: null, updatedAt: null };
  entry.plan = { buero, mobil };
  entry.updatedAt = new Date().toISOString();
  entries[date] = entry;
  entriesSave(entries);
  if (selectedPhotoBlob) compressAndStorePhoto(date, selectedPhotoBlob);
  els.dailyInfo.textContent = `Planung für ${new Date(`${date}T12:00:00`).toLocaleDateString('de-DE')} gespeichert.`;
  els.dailyInfo.className = 'hint success';
  updateEntryDelete();
  renderPrognose();
});

function updateEntryDelete() {
  const date = els.entryDate.value;
  els.entryDelete.hidden = !(date && entries[date]);
}

on(els.entryDelete, 'click', async () => {
  const date = els.entryDate.value;
  if (!date || !entries[date]) return;
  if (!confirm(`Eintrag für ${new Date(`${date}T12:00:00`).toLocaleDateString('de-DE')} wirklich löschen?`)) return;
  delete entries[date];
  entriesSave(entries);
  await photoDelete(date).catch(() => {});
  els.planBuero.value = '';
  els.planMobil.value = '';
  els.entryNetto.value = '';
  els.entryBueroPct.value = '';
  els.entryMobilPct.value = '';
  selectedPhotoBlob = null;
  els.photoImg.src = '';
  els.photoPreview.hidden = true;
  renderBasisInfo();
  updateDailyInfo();
  updateEntryDelete();
  renderPrognose();
});

/* ---------- UI: Prognose ---------- */

function formPlan() {
  const buero = parseNumber(els.planBuero.value);
  const mobil = parseNumber(els.planMobil.value);
  if (!Number.isFinite(buero) || !Number.isFinite(mobil)) return null;
  return { buero, mobil };
}

function fillResultCard(card, percentEl, verdictEl, detailEl, fillEl, limitEl, state) {
  card.classList.remove('ok', 'bad');
  if (state.percent === null) {
    percentEl.textContent = '–';
    verdictEl.textContent = 'Noch keine Werte';
    detailEl.textContent = `Grenze: ${settings.grenzeProzent} %`;
    fillEl.style.width = '0';
  } else {
    card.classList.add(state.verdict === 'ok' ? 'ok' : 'bad');
    percentEl.textContent = `${state.percent.toLocaleString('de-DE', { maximumFractionDigits: 1 })} %`;
    const delta = Math.abs(state.percent - settings.grenzeProzent);
    if (state.verdict === 'ok') {
      verdictEl.textContent = `Über der Grenze (+${delta.toLocaleString('de-DE', { maximumFractionDigits: 1 })} %-Punkte)`;
    } else {
      verdictEl.textContent = `Unter der Grenze (−${delta.toLocaleString('de-DE', { maximumFractionDigits: 1 })} %-Punkte)`;
    }
    detailEl.textContent = state.detailText || '';
    fillEl.style.width = `${Math.min(100, state.percent)}%`;
    fillEl.style.background = state.verdict === 'ok' ? 'var(--green)' : 'var(--red)';
  }
  limitEl.style.left = `${settings.grenzeProzent}%`;
}

function renderPrognose() {
  const date = els.entryDate.value;
  if (!date) {
    fillResultCard(els.progCard, els.progPercent, els.progVerdict, els.progDetail,
      els.progFill, els.progLimit, { percent: null });
    return;
  }
  const plan = formPlan();
  const state = computeState(monthKey(date), {
    selectedDate: date,
    extra: plan && (plan.buero > 0 || plan.mobil > 0) ? plan : null
  });

  const parts = [];
  if (state.basis) {
    parts.push(`Zeitkonto-Stand vom ${new Date(`${state.basisDate}T12:00:00`).toLocaleDateString('de-DE')}: Netto ${formatHours(state.basis.netto)} h`);
  }
  parts.push(`Büro ${formatHours(state.buero)} h · Mobile ${formatHours(state.mobil)} h`);
  state.detailText = parts.join(' · ');
  fillResultCard(els.progCard, els.progPercent, els.progVerdict, els.progDetail,
    els.progFill, els.progLimit, state);
}

/* ---------- UI: Foto (In-App-Kamera + Dateiauswahl) ---------- */

async function acceptPhotoBlob(blob) {
  if (!blob) return;
  selectedPhotoBlob = blob;
  els.photoImg.src = URL.createObjectURL(blob);
  els.photoPreview.hidden = false;
  await recognizePhoto(blob);
}

function openPhotoPicker(input) {
  if (!input) return;
  input.value = '';
  input.click();
}

on(els.btnFile, 'click', () => openPhotoPicker(els.photoFile));

async function openCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    openPhotoPicker(els.photoCamera); // Fallback: Kamera über das System
    return;
  }
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'environment', width: { ideal: 1920 } },
      audio: false
    });
    applyCameraExposureTune(cameraStream);
    els.cameraVideo.srcObject = cameraStream;
    els.cameraView.hidden = false;
    applyCameraBrightness();
  } catch {
    openPhotoPicker(els.photoCamera); // Kein Kamerazugriff: System-Kamera als Fallback
  }
}

/* Gegen Überbelichtung: falls das Handy es unterstützt, Belichtungskorrektur
   leicht nach unten stellen (weisses Papier lässt Kameras sonst zu hell belichten). */
function applyCameraExposureTune(stream) {
  try {
    const track = stream && stream.getVideoTracks && stream.getVideoTracks()[0];
    if (!track || typeof track.getCapabilities !== 'function') return;
    const caps = track.getCapabilities() || {};
    const ec = caps.exposureCompensation;
    if (ec && Number.isFinite(ec.min) && Number.isFinite(ec.max) && ec.min < 0) {
      const value = Math.max(ec.min, -1); // ca. 1 Stufe dunkler
      track.applyConstraints({ advanced: [{ exposureCompensation: value }] }).catch(() => {});
    }
  } catch { /* nicht unterstützt – egal */ }
}

function cameraBrightnessLoad() {
  const v = Number(localStorage.getItem('buerorechner.cameraBrightness'));
  return Number.isFinite(v) && v >= 50 && v <= 150 ? v : 100;
}

function cameraBrightnessSave(value) {
  try { localStorage.setItem('buerorechner.cameraBrightness', String(value)); } catch { /* egal */ }
}

/* Helligkeit für Live-Vorschau (CSS) und Aufnahme (Canvas) anwenden */
function applyCameraBrightness() {
  const v = cameraBrightnessLoad();
  if (els.cameraBrightness) els.cameraBrightness.value = String(v);
  els.cameraVideo.style.filter = v === 100 ? '' : `brightness(${v / 100})`;
}

function applyBrightnessToCanvas(ctx, width, height) {
  const v = cameraBrightnessLoad();
  if (v === 100) return;
  if (v < 100) {
    ctx.globalCompositeOperation = 'multiply'; // abdunkeln
    const g = Math.round(255 * v / 100);
    ctx.fillStyle = `rgb(${g},${g},${g})`;
  } else {
    ctx.globalCompositeOperation = 'lighter'; // aufhellen
    const g = Math.round(128 * (v - 100) / 50);
    ctx.fillStyle = `rgb(${g},${g},${g})`;
  }
  ctx.fillRect(0, 0, width, height);
  ctx.globalCompositeOperation = 'source-over';
}

function closeCamera() {
  if (cameraStream) {
    cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = null;
  }
  els.cameraVideo.srcObject = null;
  els.cameraView.hidden = true;
}

async function shootCamera() {
  const video = els.cameraVideo;
  if (!video || !video.videoWidth) return;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas nicht verfügbar');
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    applyBrightnessToCanvas(ctx, canvas.width, canvas.height);
    closeCamera();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
    await acceptPhotoBlob(blob);
  } catch {
    closeCamera();
    openPhotoPicker(els.photoCamera); // Fallback: System-Kamera
  }
}

on(els.btnCamera, 'click', openCamera);
on(els.cameraShot, 'click', shootCamera);
on(els.cameraCancel, 'click', closeCamera);
on(els.cameraBrightness, 'input', () => {
  const v = Number(els.cameraBrightness.value);
  if (Number.isFinite(v) && v >= 50 && v <= 150) {
    cameraBrightnessSave(v);
    applyCameraBrightness();
  }
});

async function handlePhotoInput(input) {
  const file = input && input.files && input.files[0];
  if (!file) return;
  try {
    // Original-Bild übergeben: Die OCR bekommt die volle Auflösung
    // (kleine Prozent-Schrift bleibt lesbar). Komprimiert wird erst beim Speichern.
    await acceptPhotoBlob(file);
  } catch {
    setOcrStatus('Foto konnte nicht verarbeitet werden.', true);
  }
  input.value = '';
}

/* Für die Ablage in IndexedDB komprimieren (Original bleibt nur für die OCR in der Sitzung) */
async function compressAndStorePhoto(date, blob) {
  try {
    const small = await compressImage(blob);
    await photoPut(date, small);
  } catch { /* Foto-Ablage ist optional, Berechnung läuft ohne */ }
}

on(els.photoCamera, 'change', function () { handlePhotoInput(this); });
on(els.photoFile, 'change', function () { handlePhotoInput(this); });

on(els.ocrRetry, 'click', () => recognizePhoto(selectedPhotoBlob));

on(els.photoRemove, 'click', async () => {
  const date = els.entryDate.value;
  if (date) await photoDelete(date).catch(() => {});
  selectedPhotoBlob = null;
  els.photoImg.src = '';
  els.photoPreview.hidden = true;
});

/* ---------- Datum wechseln ---------- */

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

async function onDateChange() {
  const date = els.entryDate.value;
  const entry = entries[date];
  if (entry) {
    if (entry.basis) {
      els.entryNetto.value = entry.basis.netto;
      els.entryBueroPct.value = entry.basis.bueroPct ?? '';
      els.entryMobilPct.value = entry.basis.mobilPct ?? '';
    } else {
      els.entryNetto.value = '';
      els.entryBueroPct.value = '';
      els.entryMobilPct.value = '';
    }
    if (entry.plan) {
      els.planBuero.value = entry.plan.buero;
      els.planMobil.value = entry.plan.mobil;
    } else {
      els.planBuero.value = '';
      els.planMobil.value = '';
    }
  } else {
    els.entryNetto.value = '';
    els.entryBueroPct.value = '';
    els.entryMobilPct.value = '';
    els.planBuero.value = '';
    els.planMobil.value = '';
  }
  renderBasisInfo();
  updateDailyInfo();
  updateEntryDelete();
  await loadPhotoPreview(date);
  renderPrognose();
}

on(els.entryDate, 'change', onDateChange);

/* ---------- UI: Einstellungen ---------- */

function fillSettingsForm() {
  els.setWochenstunden.value = settings.wochenstunden;
  els.setArbeitstage.value = settings.arbeitstage;
  els.setVertrag.value = settings.vertragProzent;
  els.setGrenze.value = settings.grenzeProzent;
}

on(els.settingsForm, 'submit', (event) => {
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
  renderPrognose();
});

on(els.dataReset, 'click', () => {
  if (!confirm('Wirklich alle Einträge löschen?')) return;
  entries = {};
  entriesSave(entries);
  updateEntryDelete();
  renderPrognose();
});

/* ---------- UI: Pro / Abo ---------- */

on(els.btnPro, 'click', () => {
  if (!PRO_CONFIG.checkoutUrl) {
    els.proStatus.textContent = 'Der Zahlungslink ist noch nicht eingerichtet. Stripe-Link in app.js bei PRO_CONFIG.checkoutUrl eintragen.';
    els.proStatus.className = 'hint warn';
    return;
  }
  window.open(PRO_CONFIG.checkoutUrl, '_blank', 'noopener');
});

on(els.btnProCode, 'click', () => {
  const code = (els.proCode.value || '').trim();
  if (code === PRO_CONFIG.testCode) {
    setPro(true);
    els.proCode.value = '';
  } else {
    els.proStatus.textContent = 'Dieser Code ist leider nicht gültig.';
    els.proStatus.className = 'hint warn';
  }
});

on(els.btnProOff, 'click', () => {
  if (confirm('Pro wirklich deaktivieren?')) setPro(false);
});

/* ---------- Init ---------- */

els.entryDate.value = todayISO();
fillSettingsForm();
onDateChange();
renderProStatus();
if (proActivateFromUrl()) {
  // Nach der Stripe-Zahlung zurückgeleitet: kurze Erfolgsmeldung
  setTimeout(() => {
    els.proStatus.textContent = '⭐ Danke! Pro ist jetzt aktiv – automatische Foto-Erkennung freigeschaltet.';
    els.proStatus.className = 'hint success';
  }, 100);
}
switchTab('tag');

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}
