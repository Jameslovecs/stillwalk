import { cropRect, enhance, blendFrames } from './engine.js';
import { loadVideo, disposeVideo, seekVideo, captureFrame, canvasImage, imageCanvas, resizeCanvas, scanVideo, toBlob } from './media.js';

const $ = id => document.getElementById(id);
const defaults = { look: 'natural', amount: 65, exposure: 0, warmth: 0, vibrance: 12, sharpness: 25 };
let settings = { ...defaults };
let video, sourceURL, fileName = '', aborter, session = 0, start = 0, end = 0;
let frames = [], picks = [], selected = null, sourceCanvas, blendedCanvas, renderedCanvas;
let ratio = 0, position = 50, original = false, busy = false, exporting = false;
let renderVersion = 0, renderTimer, timelineTimer, toastTimer, workerId = 0;
const pending = new Map();
let worker;
try {
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }) => { const task = pending.get(data.id); if (!task) return; pending.delete(data.id); data.error ? task.reject(new Error(data.error)) : task.resolve(data.result); };
  worker.onerror = () => { for (const task of pending.values()) task.reject(new Error('Image processing stopped. Please try again or choose a smaller video.')); pending.clear(); worker?.terminate(); worker = null; };
} catch { worker = null; }

function processImage(type, image, extras = {}) {
  if (!worker) return Promise.resolve(type === 'blend' ? blendFrames(image, extras.neighbors) : enhance(image, extras.settings));
  return new Promise((resolve, reject) => {
    const id = ++workerId; pending.set(id, { resolve, reject });
    const transfer = [image.data.buffer, ...(extras.neighbors || []).map(item => item.data.buffer)];
    worker.postMessage({ id, type, image, ...extras }, transfer);
  });
}

function timestamp(seconds, precise = false) {
  const minutes = Math.floor(seconds / 60);
  const remainder = precise ? (seconds % 60).toFixed(2).padStart(5, '0') : Math.floor(seconds % 60).toString().padStart(2, '0');
  return `${minutes}:${remainder}`;
}
function showView(name) { for (const id of ['upload', 'trim', 'processing', 'editor']) $(`${id}-view`).hidden = id !== name; }
function showError(error) { if (error.name === 'AbortError') return; $('error-message').textContent = error.message || 'Something went wrong. Please try another video.'; $('error-message').hidden = false; }
function clearError() { $('error-message').hidden = true; $('error-message').textContent = ''; }
function toast(message) { clearTimeout(toastTimer); $('toast').textContent = message; $('toast').hidden = false; toastTimer = setTimeout(() => $('toast').hidden = true, 4500); }
function setBusy(value, text = 'Opening this moment…') {
  busy = value;
  $('image-loading').hidden = !value; $('image-loading-text').textContent = text;
  document.querySelectorAll('.pick, .edit-panel button, .edit-panel input, .edit-panel select, #use-moment, #timeline, #previous-frame, #next-frame').forEach(button => button.disabled = value);
}

function clearSession() {
  session++; renderVersion++; aborter?.abort(); clearTimeout(renderTimer); clearTimeout(timelineTimer);
  disposeVideo(video); video = null;
  $('trim-preview').pause(); $('trim-preview').removeAttribute('src'); $('trim-preview').load();
  if (sourceURL?.startsWith('blob:')) URL.revokeObjectURL(sourceURL);
  sourceURL = null; sourceCanvas = null; blendedCanvas = null; renderedCanvas = null;
  frames = []; picks = []; selected = null; busy = false; exporting = false;
  $('picks').replaceChildren(); $('timeline-strip').replaceChildren();
  $('photo-canvas').width = 1; $('photo-canvas').height = 1;
  $('export-status').textContent = '';
  setBusy(false);
  document.body.classList.remove('has-results');
  resetSettings(); clearError(); showView('upload');
}

function resetSettings() {
  settings = { ...defaults }; ratio = 0; position = 50; original = false; blendedCanvas = null;
  for (const name of Object.keys(defaults).filter(key => key !== 'look')) { $(name).value = defaults[name]; $(`${name}-value`).textContent = defaults[name]; }
  document.querySelectorAll('[data-look]').forEach(button => { button.classList.toggle('active', button.dataset.look === 'natural'); button.setAttribute('aria-pressed', button.dataset.look === 'natural'); });
  document.querySelectorAll('[data-ratio]').forEach(button => { button.classList.toggle('active', button.dataset.ratio === '0'); button.setAttribute('aria-pressed', button.dataset.ratio === '0'); });
  $('blend').checked = false; $('blend-note').textContent = 'Gently reduce noise using nearby frames. Best for steady scenes.';
  $('position').value = '50'; $('position-value').textContent = '50'; $('crop-position').hidden = true;
  $('compare').textContent = 'Show original'; $('compare').setAttribute('aria-pressed', 'false');
}

async function openFile(file, sample = false) {
  clearSession(); aborter = new AbortController(); const token = session;
  try {
    if (!sample && !file) return;
    if (!sample && !file.type.startsWith('video/') && !/\.(mp4|mov|webm|m4v|ogv|ogg)$/i.test(file.name)) throw new Error('Please choose a video file, such as an MP4, MOV, or WebM.');
    if (!sample && file.size > 250 * 1024 * 1024) throw new Error('This video is over 250 MB. Trim or compress it on your device, then try again.');
    fileName = sample ? 'A moment in the flowers' : file.name.replace(/\.[^.]+$/, '');
    sourceURL = sample ? new URL('./assets/flower.mp4', import.meta.url).href : URL.createObjectURL(file);
    showView('processing'); $('scan-progress').value = 0; $('processing-title').textContent = 'Opening your video…'; $('processing-detail').textContent = 'Reading the video on your device.';
    $('studio').scrollIntoView({ behavior: 'smooth', block: 'start' });
    const opened = await loadVideo(sourceURL, aborter.signal);
    if (token !== session) { disposeVideo(opened); return; }
    video = opened; start = 0; end = Math.min(video.duration, 30);
    if (video.duration > 30.05) {
      $('trim-info').textContent = `Your video is ${timestamp(video.duration)} long. Choose up to 30 seconds to find your photos.`;
      $('trim-start').value = '0'; $('trim-start').max = Math.max(0, video.duration - 1).toFixed(1); $('trim-duration').value = '10';
      $('trim-preview').src = sourceURL; showView('trim');
    } else { await runScan(token); }
  } catch (error) { if (token !== session) return; showView('upload'); showError(error); disposeVideo(video); video = null; }
}

async function runScan(token = session) {
  clearError(); $('trim-preview').pause(); showView('processing');
  $('processing-title').textContent = 'Finding your keepers…'; $('scan-progress').value = 0;
  try {
    const result = await scanVideo(video, start, end, aborter.signal, (progress, index, total) => {
      $('scan-progress').value = progress * 100;
      $('processing-detail').textContent = `Comparing sharpness and light · ${index} of ${total} moments`;
    });
    if (token !== session) return;
    frames = result.frames; picks = result.picks;
    $('clip-info').textContent = `${fileName} · ${(end - start).toFixed(1)} sec · ${frames.length} moments compared`;
    $('timeline').min = start; $('timeline').max = Math.max(start, end - .04); $('timeline').value = picks[0].time;
    $('timeline-time').textContent = timestamp(picks[0].time, true);
    $('timeline-strip').replaceChildren(...Array.from({ length: 8 }, (_, i) => { const img = new Image(); img.alt = ''; img.src = frames[Math.round(i * (frames.length - 1) / 7)].thumbnail; return img; }));
    document.body.classList.add('has-results'); showView('editor'); renderPicks();
    await selectMoment(picks[0]);
    if (token !== session) return;
    $('studio').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) { if (token !== session) return; showView('upload'); showError(error); }
}

function renderPicks() {
  $('picks').replaceChildren(...picks.map((frame, index) => {
    const button = document.createElement('button'); button.className = `pick${selected === frame ? ' active' : ''}`; button.type = 'button';
    button.setAttribute('aria-pressed', selected === frame); button.setAttribute('aria-label', `${index === 0 ? 'Best pick' : frame.manual ? 'Your moment' : `Another moment ${index + 1}`} at ${timestamp(frame.time, true)}`);
    const img = new Image(); img.src = frame.thumbnail; img.alt = `Video frame at ${timestamp(frame.time, true)}`;
    const meta = document.createElement('span'); meta.className = 'pick-meta';
    const label = document.createElement('span'); label.textContent = index === 0 ? 'Best pick' : frame.manual ? 'Your moment' : `Moment ${index + 1}`;
    const time = document.createElement('span'); time.textContent = timestamp(frame.time, true); meta.append(label, time); button.append(img, meta);
    button.addEventListener('click', () => selectMoment(frame)); return button;
  }));
}

async function selectMoment(frame, manualPreview = false) {
  if (busy || exporting || !video) return;
  clearTimeout(timelineTimer);
  clearError(); const token = session; renderVersion++; setBusy(true);
  try {
    await seekVideo(video, frame.time, aborter.signal);
    if (token !== session) return;
    sourceCanvas = captureFrame(video);
    if (!frame.thumbnail) frame.thumbnail = resizeCanvas(sourceCanvas, 240).toDataURL('image/jpeg', .72);
    selected = frame; blendedCanvas = null;
    $('blend').checked = false; $('blend-note').textContent = 'Gently reduce noise using nearby frames. Best for steady scenes.';
    $('timeline').value = frame.time; $('timeline-time').textContent = timestamp(frame.time, true);
    $('frame-info').textContent = `${manualPreview ? 'Exploring' : 'Captured'} at ${timestamp(frame.time, true)}`;
    $('export-status').textContent = ''; renderPicks(); await renderPreview();
  } catch (error) { if (token === session) showError(error); }
  finally { if (token === session) setBusy(false); }
}

function cropCanvas(source) {
  const crop = cropRect(source.width, source.height, ratio, position, position);
  const canvas = document.createElement('canvas'); canvas.width = crop.width; canvas.height = crop.height;
  canvas.getContext('2d').drawImage(source, crop.x, crop.y, crop.width, crop.height, 0, 0, crop.width, crop.height); return canvas;
}

function drawPreview() {
  if (!sourceCanvas) return;
  const source = original ? resizeCanvas(sourceCanvas, 1600) : renderedCanvas;
  if (!source) return;
  const cropped = cropCanvas(source), canvas = $('photo-canvas'); canvas.width = cropped.width; canvas.height = cropped.height;
  canvas.getContext('2d').drawImage(cropped, 0, 0);
  $('preview-label').textContent = original ? 'Original frame' : `${settings.look[0].toUpperCase() + settings.look.slice(1)}${$('blend').checked ? ' · blended' : ''}`;
  const dimensions = cropRect(sourceCanvas.width, sourceCanvas.height, ratio, position, position);
  $('dimension-info').textContent = `${dimensions.width} × ${dimensions.height} px`;
}

async function renderPreview() {
  if (!sourceCanvas) return;
  const version = ++renderVersion;
  const source = $('blend').checked && blendedCanvas ? blendedCanvas : sourceCanvas;
  const result = await processImage('enhance', canvasImage(resizeCanvas(source, 1600)), { settings: { ...settings } });
  if (version !== renderVersion) return;
  renderedCanvas = imageCanvas(result); drawPreview();
}
function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => renderPreview().catch(showError), 75);
}

async function toggleBlend() {
  if (!sourceCanvas || busy) return;
  if (!$('blend').checked) { await renderPreview(); return; }
  const token = session; setBusy(true, 'Aligning nearby frames…'); clearError();
  try {
    if (!blendedCanvas) {
      const neighbors = [];
      const times = [selected.time - .08, selected.time + .08].filter(time => time >= start && time <= end - .025);
      for (const time of times) { await seekVideo(video, time, aborter.signal); if (token !== session) return; neighbors.push(canvasImage(captureFrame(video))); }
      const result = await processImage('blend', canvasImage(sourceCanvas), { neighbors });
      if (token !== session) return;
      blendedCanvas = imageCanvas(result);
      if (result.used) { $('blend-note').textContent = `Blended ${result.used + 1} aligned frames. Moving areas keep the original detail. Compare to see if you prefer it.`; }
      else { $('blend').checked = false; blendedCanvas = null; $('blend-note').textContent = 'Nearby frames did not align closely enough. Keeping your original frame to avoid ghosting.'; toast('This moment is better as a single frame.'); }
    }
    await renderPreview();
  } catch (error) { if (token === session) { $('blend').checked = false; showError(error); } }
  finally { if (token === session) setBusy(false); }
}

async function downloadPhoto() {
  if (!sourceCanvas || busy || exporting) return;
  const token = session; exporting = true; setBusy(true, 'Preparing your full-resolution photo…'); clearError();
  const type = $('export-format').value, ext = type === 'image/png' ? 'png' : 'jpg';
  const saveName = `stillwalk-${fileName.replace(/[^a-z0-9_-]/gi, '-').replace(/-+/g, '-').slice(0, 60) || 'moment'}-${selected.time.toFixed(2).replace('.', '-')}.${ext}`;
  try {
    $('export-status').textContent = 'Preparing full resolution…';
    const input = $('blend').checked && blendedCanvas ? blendedCanvas : sourceCanvas;
    const result = await processImage('enhance', canvasImage(input), { settings: { ...settings } });
    if (token !== session) return;
    const canvas = cropCanvas(imageCanvas(result)), blob = await toBlob(canvas, type, .95);
    if (token !== session) return;
    const url = URL.createObjectURL(blob), link = document.createElement('a');
    link.href = url; link.download = saveName; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    $('export-status').textContent = `Ready: ${canvas.width} × ${canvas.height} · ${(blob.size / 1024 / 1024).toFixed(2)} MB. Check your downloads.`;
    toast('Your keeper is ready. Enjoy the rest of your walk.');
  } catch (error) { if (token === session) { showError(error); $('export-status').textContent = 'Could not export. Please try again.'; } }
  finally { if (token === session) { exporting = false; setBusy(false); } }
}

$('choose-video').addEventListener('click', () => $('video-input').click());
$('video-input').addEventListener('change', event => { const file = event.target.files[0]; event.target.value = ''; if (file) openFile(file); });
$('try-sample').addEventListener('click', () => openFile(null, true));
$('cancel-scan').addEventListener('click', clearSession);
document.querySelectorAll('[data-reset]').forEach(button => button.addEventListener('click', clearSession));
let dragCount = 0;
$('dropzone').addEventListener('dragenter', event => { event.preventDefault(); dragCount++; $('dropzone').classList.add('dragging'); });
$('dropzone').addEventListener('dragover', event => event.preventDefault());
$('dropzone').addEventListener('dragleave', () => { if (--dragCount <= 0) $('dropzone').classList.remove('dragging'); });
$('dropzone').addEventListener('drop', event => { event.preventDefault(); dragCount = 0; $('dropzone').classList.remove('dragging'); const files = event.dataTransfer.files; if (files[0]) openFile(files[0]); });
window.addEventListener('dragover', event => event.preventDefault());
window.addEventListener('drop', event => event.preventDefault());
$('scan-trim').addEventListener('click', () => {
  const from = Number($('trim-start').value), length = Number($('trim-duration').value);
  if (!Number.isFinite(from) || !Number.isFinite(length) || from < 0 || from >= video.duration || length < 1 || length > 30) { showError(new Error('Choose a valid start time and a length between 1 and 30 seconds.')); return; }
  start = from; end = Math.min(video.duration, from + length); runScan();
});
$('trim-start').addEventListener('change', () => { if (video) $('trim-preview').currentTime = Math.min(video.duration, Math.max(0, Number($('trim-start').value) || 0)); });
$('compare').addEventListener('click', () => { original = !original; $('compare').setAttribute('aria-pressed', original); $('compare').textContent = original ? 'Show enhanced' : 'Show original'; drawPreview(); });
$('reset-edits').addEventListener('click', () => { if (busy) return; resetSettings(); scheduleRender(); });
document.querySelectorAll('[data-look]').forEach(button => button.addEventListener('click', () => {
  settings.look = button.dataset.look;
  document.querySelectorAll('[data-look]').forEach(other => { other.classList.toggle('active', other === button); other.setAttribute('aria-pressed', other === button); }); scheduleRender();
}));
for (const name of Object.keys(defaults).filter(key => key !== 'look')) $(name).addEventListener('input', event => { settings[name] = Number(event.target.value); $(`${name}-value`).textContent = event.target.value; scheduleRender(); });
document.querySelectorAll('[data-ratio]').forEach(button => button.addEventListener('click', () => {
  ratio = Number(button.dataset.ratio); position = 50; $('position').value = 50; $('position-value').textContent = '50';
  document.querySelectorAll('[data-ratio]').forEach(other => { other.classList.toggle('active', other === button); other.setAttribute('aria-pressed', other === button); }); $('crop-position').hidden = ratio === 0; drawPreview();
}));
$('position').addEventListener('input', event => { position = Number(event.target.value); $('position-value').textContent = event.target.value; drawPreview(); });
$('blend').addEventListener('change', () => toggleBlend().catch(showError));
$('download').addEventListener('click', downloadPhoto);
$('timeline').addEventListener('input', () => {
  $('timeline-time').textContent = timestamp(Number($('timeline').value), true); clearTimeout(timelineTimer);
  $('use-moment').disabled = true; $('download').disabled = true;
  timelineTimer = setTimeout(() => selectMoment({ time: Number($('timeline').value), manual: true }, true), 180);
});
$('previous-frame').addEventListener('click', () => selectMoment({ time: Math.max(start, Number($('timeline').value) - .04), manual: true }, true));
$('next-frame').addEventListener('click', () => selectMoment({ time: Math.max(start, Math.min(end - .025, Number($('timeline').value) + .04)), manual: true }, true));
$('use-moment').addEventListener('click', () => {
  if (!sourceCanvas || busy) return;
  const frame = { time: selected.time, manual: true, thumbnail: resizeCanvas(sourceCanvas, 240).toDataURL('image/jpeg', .75) };
  picks = [...picks.filter(pick => !pick.manual).slice(0, 3), frame]; selected = frame; renderPicks(); $('frame-info').textContent = `Captured at ${timestamp(frame.time, true)}`; toast('Your moment has been added to the picks.');
});
document.querySelectorAll('[data-open]').forEach(button => button.addEventListener('click', () => $(button.dataset.open).showModal()));
document.querySelectorAll('dialog').forEach(dialog => {
  dialog.querySelector('.dialog-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', event => { if (event.target === dialog) { const rect = dialog.getBoundingClientRect(); if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dialog.close(); } });
});
$('hero-video').addEventListener('loadeddata', () => { if ($('hero-video').currentTime < .1) $('hero-video').currentTime = 2; }, { once: true });
