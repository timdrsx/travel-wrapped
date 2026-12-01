// Page logic: import, options, generation pipeline, download / share.
import { parseTimeline, yearCounts } from './parser.js';
import { buildPlan, finalizePlaces, NoDataError } from './planner.js';
import { STYLES, TileStore } from './tiles.js';
import { resolvePlaces } from './geocode.js';
import { createEncoder, webCodecsAvailable } from './encoder.js';
import { Renderer } from './renderer.js';

const $ = (id) => document.getElementById(id);
const nf = new Intl.NumberFormat('en-US');
const FPS = 30;

let data = null;
let busy = false;
let cancelled = false;
let videoUrl = null;

// ------------------------------------------------------------------ setup

if (!webCodecsAvailable()) $('unsupported').hidden = false;

$('style').innerHTML = STYLES.map((s, i) =>
  `<label><input type="radio" name="style" value="${i}" ${i === 0 ? 'checked' : ''}><span>${s.label}</span></label>`).join('');

const saved = JSON.parse(localStorage.getItem('tw-options') ?? '{}');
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

async function loadText(getText) {
  setStatus('Reading the file…');
  $('step-options').hidden = true;
  try {
    const text = await getText();
    setStatus('Reading the file… (large files can take a few seconds)');
    await new Promise((r) => setTimeout(r, 20));
    const d = parseTimeline(JSON.parse(text));
    const counts = yearCounts(d);
    if (!counts.length) { setStatus('No trips found in this file. Make sure it is your Timeline export.', true); return; }
    data = d;
    setStatus(`✓ ${nf.format(d.pt.length)} points · ${nf.format(d.activities.length)} trips · ${nf.format(d.visits.length)} visits`);
    $('year').innerHTML = counts.map(([y]) => `<option>${y}</option>`).join('');
    $('step-options').hidden = false;
    $('step-options').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    console.error(e);
    setStatus(`Could not read this file (${e.message}).`, true);
  }
}

$('file').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) loadText(() => f.text()); });
const drop = $('drop');
['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('over')));
drop.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) loadText(() => f.text()); });
$('demo').addEventListener('click', () => loadText(async () => (await fetch('demo/demo-timeline.json')).text()));

// ------------------------------------------------------------------ generation

const frameYield = () => new Promise((r) => setTimeout(r, 0));

function stage(text, progress) {
  $('stage').textContent = text;
  $('stage').classList.remove('error');
  if (progress != null) $('progress').value = Math.round(progress * 1000);
}

async function generate() {
  const year = +$('year').value;
  const totalSec = +document.querySelector('input[name=length]:checked').value;
  const styleIdx = +document.querySelector('input[name=style]:checked').value;
  const privacy = $('privacy').checked;
  const hideHomeNames = $('hideHomeNames').checked;
  const title = $('title').value.trim() || 'My year in motion';
  localStorage.setItem('tw-options', JSON.stringify({ title, length: totalSec, style: styleIdx, privacy, hideHomeNames }));
  const style = STYLES[styleIdx];

  busy = true; cancelled = false;
  $('create').textContent = 'Cancel';
  $('step-render').hidden = false;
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

    const tiles = new TileStore(style);
    const overlay = style.overlay ? new TileStore(style.overlay) : null;
    const renderer = new Renderer(plan, style, tiles, overlay, title);
    const needed = new Set();
    for (let f = 0; f < plan.totalFrames; f++) renderer.tileKeys(f).forEach((k) => needed.add(k));
    const layers = [tiles, overlay].filter(Boolean);
    const total = needed.size * layers.length;
    stage('Downloading the map…', 0);
    for (const [i, store] of layers.entries()) {
      const base = i * needed.size;
      await store.download(needed, (d) => stage(`Downloading the map… ${nf.format(base + d)} / ${nf.format(total)}`, (base + d) / total), () => cancelled);
      check();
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
    busy = false;
    $('create').textContent = 'Create video';
  }
}

$('create').addEventListener('click', () => {
  if (busy) { cancelled = true; return; }
  if (!webCodecsAvailable()) { $('unsupported').hidden = false; return; }
  generate();
});

// ?demo=1 loads the fictional year; &auto=1 also starts rendering (handy for testing).
const q = new URLSearchParams(location.search);
if (q.has('demo')) {
  loadText(async () => (await fetch('demo/demo-timeline.json')).text()).then(() => {
    if (q.has('sec')) document.querySelector(`input[name=length][value="${q.get('sec')}"]`)?.click();
    if (q.has('style')) document.querySelector(`input[name=style][value="${q.get('style')}"]`)?.click();
    if (q.has('auto') && data) generate();
  });
}
