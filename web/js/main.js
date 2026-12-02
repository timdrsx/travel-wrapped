// Page logic: import, options, generation pipeline, download / share.
import { parseTimeline, yearCounts, mergeTimelines, yearSummary } from './parser.js';
import { buildPlan, finalizePlaces, NoDataError } from './planner.js';
import { STYLES, getTileStore } from './tiles.js';
import { resolvePlaces } from './geocode.js';
import { createEncoder, webCodecsAvailable } from './encoder.js';
import { Renderer } from './renderer.js';
import { mountHeroPreview } from './hero-preview.js';
import { renderStyleThumb } from './style-thumbs.js';

const $ = (id) => document.getElementById(id);
const nf = new Intl.NumberFormat('en-US');
const FPS = 30;

let data = null;
let busy = false;
let cancelled = false;
let videoUrl = null;

// ------------------------------------------------------------------ storage

function loadSavedOptions() {
  try {
    return JSON.parse(localStorage.getItem('tw-options') ?? '{}') || {};
  } catch {
    return {};
  }
}

function saveOptions(opts) {
  try {
    localStorage.setItem('tw-options', JSON.stringify(opts));
  } catch {
    // Ignore storage errors (private mode, quota, disabled storage).
  }
}

// ------------------------------------------------------------------ setup

if (!webCodecsAvailable()) $('unsupported').hidden = false;
if (/Android/i.test(navigator.userAgent)) $('android-hint').hidden = false;
mountHeroPreview($('hero-preview'));

$('style').innerHTML = STYLES.map((s, i) =>
  `<label class="style-card">` +
    `<input type="radio" name="style" value="${i}" ${i === 0 ? 'checked' : ''}>` +
    `<span class="style-card-inner">` +
      `<span class="style-thumb">${renderStyleThumb(s.id)}</span>` +
      `<span class="style-name">${s.label}</span>` +
    `</span>` +
  `</label>`).join('');

const saved = loadSavedOptions();
if (saved.title) $('title').value = saved.title;
if (saved.length) document.querySelector(`input[name=length][value="${saved.length}"]`)?.click();
if (saved.style != null) document.querySelector(`input[name=style][value="${saved.style}"]`)?.click();
if (saved.privacy != null) $('privacy').checked = saved.privacy;
if (saved.hideHomeNames != null) $('hideHomeNames').checked = saved.hideHomeNames;

// ------------------------------------------------------------------ import

function setStatus(text, error = false) {
  const s = $('status');
  s.hidden = false;
  s.textContent = text;
  s.classList.toggle('error', error);
}

function updateYearSummary() {
  const box = $('year-summary');
  if (!data || !$('year').value) { box.hidden = true; return; }
  const s = yearSummary(data, +$('year').value);
  const chips = [
    `<b>${s.km > 0 ? '~' : ''}${nf.format(s.km)} km</b>`,
    `<b>${nf.format(s.trips)}</b> ${s.trips === 1 ? 'trip' : 'trips'}`,
    `<b>${nf.format(s.visits)}</b> ${s.visits === 1 ? 'visit' : 'visits'}`,
  ];
  if (s.flights > 0) chips.push(`<b>${nf.format(s.flights)}</b> ${s.flights === 1 ? 'flight' : 'flights'}`);
  chips.push(`<b>${s.months}/12</b> months`);
  let html = chips.map((c) => `<span class="summary-chip">${c}</span>`).join('');
  if (s.points + s.trips + s.visits < 10) {
    html += `<span class="summary-warn">This year has very little data — the video may be short or empty.</span>`;
  }
  box.innerHTML = html;
  box.hidden = false;
}

$('year').addEventListener('change', updateYearSummary);

async function loadSources(sources) {
  if (busy || !sources.length) return false;
  const multi = sources.length > 1;
  setStatus(multi ? `Reading ${nf.format(sources.length)} files…` : 'Reading the file…');
  $('step-options').hidden = true;
  try {
    const parsed = [];
    for (let i = 0; i < sources.length; i++) {
      const text = await sources[i]();
      if (i === 0) {
        setStatus(multi
          ? `Parsing ${nf.format(sources.length)} files…`
          : 'Reading the file… (large files can take a few seconds)');
        await new Promise((r) => setTimeout(r, 20));
      }
      parsed.push(parseTimeline(JSON.parse(text)));
    }
    const d = parsed.length === 1 ? parsed[0] : mergeTimelines(parsed);
    const counts = yearCounts(d);
    if (!counts.length) {
      setStatus(
        multi
          ? 'No trips found in these files. Make sure they are your Timeline exports.'
          : 'No trips found in this file. Make sure it is your Timeline export.',
        true,
      );
      return false;
    }
    data = d;
    const prefix = multi ? `${nf.format(sources.length)} files · ` : '';
    setStatus(`✓ ${prefix}${nf.format(d.pt.length)} points · ${nf.format(d.activities.length)} trips · ${nf.format(d.visits.length)} visits`);
    $('year').innerHTML = counts
      .map(([y, c]) => `<option value="${y}">${y} · ${nf.format(c)} ${c === 1 ? 'record' : 'records'}</option>`)
      .join('');
    updateYearSummary();
    $('step-options').hidden = false;
    $('step-options').scrollIntoView({ behavior: 'smooth', block: 'start' });
    return true;
  } catch (e) {
    console.error(e);
    setStatus(`Could not read ${multi ? 'these files' : 'this file'} (${e.message}).`, true);
    return false;
  }
}

function loadFiles(fileList) {
  if (busy) return;
  const files = Array.from(fileList ?? []);
  if (!files.length) return;
  const jsonFiles = files.filter((f) => /\.json$/i.test(f.name) || f.type === 'application/json');
  const chosen = jsonFiles.length ? jsonFiles : files;
  loadSources(chosen.map((f) => () => f.text()));
}

$('file').addEventListener('change', (e) => {
  if (busy) { e.target.value = ''; return; }
  if (e.target.files?.length) loadFiles(e.target.files);
  e.target.value = '';
});

const drop = $('drop');
['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => {
  e.preventDefault();
  if (!busy) drop.classList.add('over');
}));
['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('over')));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  if (busy) return;
  if (e.dataTransfer?.files?.length) loadFiles(e.dataTransfer.files);
});

const loadDemo = () => loadSources([async () => {
  const res = await fetch('demo/demo-timeline.json');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}]);
$('demo').addEventListener('click', () => { if (!busy) loadDemo(); });

// ------------------------------------------------------------------ generation

const frameYield = () => new Promise((r) => setTimeout(r, 0));

function stage(text, progress) {
  $('stage').textContent = text;
  $('stage').classList.remove('error');
  if (progress != null) $('progress').value = Math.round(progress * 1000);
}

function setBusy(isBusy) {
  busy = isBusy;
  $('step-options').querySelectorAll('input, select, button').forEach((el) => { el.disabled = isBusy; });
  $('file').disabled = isBusy;
  $('demo').disabled = isBusy;
  drop.classList.toggle('disabled', isBusy);
  $('create').textContent = isBusy ? 'Rendering…' : 'Create video';
  const cancelBtn = $('cancel');
  cancelBtn.hidden = !isBusy;
  cancelBtn.disabled = false;
}

async function generate() {
  const year = +$('year').value;
  const totalSec = +document.querySelector('input[name=length]:checked').value;
  const styleIdx = +document.querySelector('input[name=style]:checked').value;
  const privacy = $('privacy').checked;
  const hideHomeNames = $('hideHomeNames').checked;
  const title = $('title').value.trim() || 'My year in motion';
  saveOptions({ title, length: totalSec, style: styleIdx, privacy, hideHomeNames });
  const style = STYLES[styleIdx];

  cancelled = false;
  setBusy(true);
  $('step-render').hidden = false;
  $('render-warn').hidden = true;
  $('actions').hidden = true; $('hint').hidden = true;
  $('result').hidden = true; $('preview').hidden = false;
  if (videoUrl) { URL.revokeObjectURL(videoUrl); videoUrl = null; }
  $('step-render').scrollIntoView({ behavior: 'smooth', block: 'start' });
  const check = () => { if (cancelled) throw new Error('cancelled'); };
  let encoder = null;

  try {
    stage('Preparing your route…', 0);
    await frameYield();
    const plan = buildPlan(data, { year, totalSec, fps: FPS, privacy, hideHomeNames });
    check();

    stage('Finding the cities…', 0);
    await resolvePlaces(plan.places);
    finalizePlaces(plan);
    check();

    const tiles = getTileStore(style);
    const overlay = style.overlay ? getTileStore(style.overlay) : null;
    const renderer = new Renderer(plan, style, tiles, overlay, title);
    const needed = new Set();
    for (let f = 0; f < plan.totalFrames; f++) renderer.tileKeys(f).forEach((k) => needed.add(k));
    const layers = [tiles, overlay].filter(Boolean);
    const total = needed.size * layers.length;
    let failedTiles = 0;
    stage('Downloading the map…', 0);
    for (const [i, store] of layers.entries()) {
      const base = i * needed.size;
      const stats = await store.download(
        needed,
        (d) => stage(`Downloading the map… ${nf.format(base + d)} / ${nf.format(total)}`, (base + d) / total),
        () => cancelled,
      );
      failedTiles += stats?.failed ?? 0;
      check();
    }
    if (failedTiles > 0) {
      const w = $('render-warn');
      w.textContent = `Note: ${nf.format(failedTiles)} map ${failedTiles === 1 ? 'tile' : 'tiles'} failed to download (network/server issue); affected areas may look blurry or dark.`;
      w.hidden = false;
    }

    encoder = await createEncoder(FPS);
    const preview = $('preview').getContext('2d');
    const t0 = performance.now();
    window.__tw = { plan, renderer };
    for (let f = 0; f < plan.totalFrames; f++) {
      check();
      const keys = renderer.tileKeys(f);
      await tiles.prepare(keys);
      if (overlay) await overlay.prepare(keys);
      const canvas = renderer.draw(f);
      await encoder.add(canvas, f);
      if (f % 3 === 0) {
        preview.drawImage(canvas, 0, 0, 360, 640);
        stage(`Rendering the video… ${Math.floor((100 * f) / plan.totalFrames)}%`, f / plan.totalFrames);
        await frameYield();
      }
    }
    stage('Finishing…', 1);
    const blob = await encoder.finish();
    encoder = null;
    console.info(`rendered ${plan.totalFrames} frames in ${Math.round(performance.now() - t0)} ms, ${(blob.size / 1e6).toFixed(1)} MB`);

    videoUrl = URL.createObjectURL(blob);
    const name = `TravelWrapped_${year}.mp4`;
    const video = $('result');
    video.src = videoUrl; video.hidden = false; $('preview').hidden = true;
    $('download').href = videoUrl; $('download').download = name;
    const file = new File([blob], name, { type: 'video/mp4' });
    const share = $('share');
    share.hidden = !(navigator.canShare && navigator.canShare({ files: [file] }));
    share.onclick = () => navigator.share({ files: [file], title: 'Travel Wrapped' }).catch(() => {});
    $('actions').hidden = false; $('hint').hidden = false;
    stage(`✓ Your video is ready (${(blob.size / 1e6).toFixed(1)} MB)`, 1);
  } catch (e) {
    encoder?.abort();
    if (e.message === 'cancelled') stage('Rendering cancelled.');
    else {
      console.error(e);
      stage(e instanceof NoDataError ? e.message : `Error: ${e.message}`);
      $('stage').classList.add('error');
    }
  } finally {
    setBusy(false);
  }
}

$('create').addEventListener('click', () => {
  if (busy) return;
  if (!webCodecsAvailable()) { $('unsupported').hidden = false; return; }
  generate();
});

$('cancel').addEventListener('click', () => {
  if (!busy) return;
  cancelled = true;
  $('cancel').disabled = true;
  stage('Cancelling…');
});

// ?demo=1 loads the fictional year; &auto=1 also starts rendering (handy for testing).
const q = new URLSearchParams(location.search);
if (q.has('demo')) {
  loadDemo().then((ok) => {
    if (!ok) return;
    if (q.has('sec')) document.querySelector(`input[name=length][value="${q.get('sec')}"]`)?.click();
    if (q.has('style')) document.querySelector(`input[name=style][value="${q.get('style')}"]`)?.click();
    if (q.has('auto') && data) generate();
  });
}
