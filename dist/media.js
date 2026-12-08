import { fitSize, analyzeFrame, chooseFrames } from './engine.js';

export function waitEvent(target, event, signal, timeout = 15000) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(new DOMException('Cancelled', 'AbortError')); return; }
    const cleanup = () => { clearTimeout(timer); target.removeEventListener(event, done); target.removeEventListener('error', fail); signal?.removeEventListener('abort', abort); };
    const done = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(new Error('This browser could not decode this video. Try an H.264 MP4, or open the original MOV in Safari.')); };
    const abort = () => { cleanup(); reject(new DOMException('Cancelled', 'AbortError')); };
    const timer = setTimeout(() => { cleanup(); reject(new Error('The video took too long to decode. Try a shorter clip saved as an H.264 MP4.')); }, timeout);
    target.addEventListener(event, done, { once: true }); target.addEventListener('error', fail, { once: true }); signal?.addEventListener('abort', abort, { once: true });
  });
}

export async function loadVideo(url, signal) {
  const video = document.createElement('video');
  video.muted = true; video.playsInline = true; video.preload = 'auto';
  // Keeping the decoder in the document also supports Safari's media lifecycle.
  video.className = 'decoder'; video.setAttribute('aria-hidden', 'true'); video.tabIndex = -1;
  document.body.append(video);
  try {
    const loaded = waitEvent(video, 'loadeddata', signal);
    video.src = url; video.load(); await loaded;
    if (!Number.isFinite(video.duration) || video.duration <= 0 || !video.videoWidth) throw new Error('This video has no readable duration or picture. Export it as a standard MP4 and try again.');
    return video;
  } catch (error) { disposeVideo(video); throw error; }
}

export function disposeVideo(video) { if (video) { video.pause(); video.removeAttribute('src'); video.load(); video.remove(); } }

export async function seekVideo(video, time, signal) {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  const target = Math.min(Math.max(0, time), Math.max(0, video.duration - .025));
  if (Math.abs(video.currentTime - target) < .0001 && video.readyState >= 2) return;
  const seeked = waitEvent(video, 'seeked', signal);
  video.currentTime = target; await seeked;
  if (video.readyState < 2) await waitEvent(video, 'loadeddata', signal);
}

export function captureFrame(video, edge = 4096) {
  const { width, height } = fitSize(video.videoWidth, video.videoHeight, edge);
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, 0, 0, width, height);
  return canvas;
}

export function canvasImage(canvas) { return canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height); }

export function imageCanvas(image) {
  const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
  canvas.getContext('2d').putImageData(new ImageData(image.data, image.width, image.height), 0, 0); return canvas;
}

export function resizeCanvas(source, edge) {
  const { width, height } = fitSize(source.width, source.height, edge);
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  canvas.getContext('2d').drawImage(source, 0, 0, width, height); return canvas;
}

export async function scanVideo(video, start, end, signal, progress) {
  const duration = end - start;
  const count = Math.max(8, Math.min(120, Math.ceil(duration * 6)));
  const frames = [];
  for (let i = 0; i < count; i++) {
    const time = start + (duration - Math.min(.04, duration / 10)) * i / (count - 1);
    await seekVideo(video, time, signal);
    const canvas = captureFrame(video, 240);
    const metrics = analyzeFrame(canvasImage(canvas));
    frames.push({ time, ...metrics, thumbnail: canvas.toDataURL('image/jpeg', .72) });
    progress((i + 1) / count, i + 1, count);
    // Give the browser a chance to paint progress and receive cancellation.
    await new Promise(resolve => setTimeout(resolve, 0));
  }
  return { frames, picks: chooseFrames(frames, duration) };
}

export function toBlob(canvas, type = 'image/jpeg', quality = .95) {
  return new Promise((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('The image could not be exported. Try a smaller crop or another browser.')), type, quality));
}
