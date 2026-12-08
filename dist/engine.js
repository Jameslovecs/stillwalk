// Pure image functions shared by the browser worker and the Node test suite.
export const clamp = (n, low = 0, high = 255) => Math.min(high, Math.max(low, n));

export function fitSize(width, height, edge = 4096, pixels = 8_400_000) {
  const scale = Math.min(1, edge / Math.max(width, height), Math.sqrt(pixels / (width * height)));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function analyzeFrame({ data, width, height }) {
  const gray = new Float32Array(width * height);
  let sum = 0, clipped = 0, lapSum = 0, lapSq = 0, count = 0;
  for (let i = 0; i < gray.length; i++) {
    const j = i * 4;
    const y = data[j] * .2126 + data[j + 1] * .7152 + data[j + 2] * .0722;
    gray[i] = y; sum += y; if (y < 8 || y > 247) clipped++;
  }
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    const lap = gray[i - 1] + gray[i + 1] + gray[i - width] + gray[i + width] - 4 * gray[i];
    lapSum += lap; lapSq += lap * lap; count++;
  }
  const sharpness = Math.max(0, lapSq / Math.max(1, count) - (lapSum / Math.max(1, count)) ** 2);
  const brightness = sum / gray.length;
  const exposure = Math.max(0, 1 - Math.abs(brightness - 128) / 170 - clipped / gray.length * .7);
  // A small spatial signature helps us avoid near-identical recommendations.
  const signature = [];
  for (let gy = 0; gy < 6; gy++) for (let gx = 0; gx < 8; gx++) {
    const x = Math.min(width - 1, Math.floor((gx + .5) * width / 8));
    const y = Math.min(height - 1, Math.floor((gy + .5) * height / 6));
    signature.push(gray[y * width + x] / 255);
  }
  return { sharpness, brightness, exposure, signature, score: Math.log1p(sharpness) * .78 + exposure * 2.5 };
}

export function chooseFrames(frames, duration, count = 3) {
  if (!frames.length) return [];
  const ranked = [...frames].sort((a, b) => b.score - a.score);
  const selected = [ranked.shift()];
  while (selected.length < count && ranked.length) {
    let best = -Infinity, bestIndex = 0;
    ranked.forEach((frame, index) => {
      const distance = Math.min(...selected.map(other => Math.abs(frame.time - other.time)));
      const diversity = Math.min(...selected.map(other => frame.signature.reduce((s, v, i) => s + Math.abs(v - other.signature[i]), 0) / frame.signature.length));
      const score = frame.score + Math.min(distance / Math.max(.15, duration / 3), 1) * 2 + diversity * 2;
      if (score > best) { best = score; bestIndex = index; }
    });
    selected.push(ranked.splice(bestIndex, 1)[0]);
  }
  return selected;
}

export function cropRect(width, height, ratio = 0, positionX = 50, positionY = 50) {
  let w = width, h = height;
  if (ratio > 0) { if (width / height > ratio) w = Math.round(height * ratio); else h = Math.round(width / ratio); }
  return { x: Math.round((width - w) * clamp(positionX, 0, 100) / 100), y: Math.round((height - h) * clamp(positionY, 0, 100) / 100), width: Math.max(1, w), height: Math.max(1, h) };
}

export function enhance({ data, width, height }, settings = {}) {
  const { amount = 65, exposure = 0, warmth = 0, vibrance = 12, sharpness = 25, look = 'natural' } = settings;
  const output = new Uint8ClampedArray(data.length);
  const strength = amount / 100;
  const hist = new Uint32Array(256);
  for (let i = 0; i < data.length; i += 16) hist[Math.round(data[i] * .2126 + data[i + 1] * .7152 + data[i + 2] * .0722)]++;
  const total = hist.reduce((a, b) => a + b, 0);
  let accum = 0, low = 0, high = 255;
  for (let i = 0; i < 256; i++) { accum += hist[i]; if (accum < total * .005) low = i; if (accum < total * .995) high = i; }
  // Limit automatic contrast to keep skies and shadows plausible.
  low = Math.min(low, 22); high = Math.max(high, 225);
  const contrast = (255 / Math.max(1, high - low) - 1) * strength + 1;
  const gain = 2 ** (exposure / 50);
  const warm = warmth + (look === 'golden' ? 15 : look === 'soft' ? 4 : 0);
  const sat = 1 + vibrance / 100 + (look === 'vivid' ? .14 : look === 'soft' ? -.09 : 0);
  for (let i = 0; i < data.length; i += 4) {
    let r = ((data[i] - low * strength) * contrast) * gain;
    let g = ((data[i + 1] - low * strength) * contrast) * gain;
    let b = ((data[i + 2] - low * strength) * contrast) * gain;
    r += warm * .48; b -= warm * .55;
    const luma = r * .2126 + g * .7152 + b * .0722;
    const adaptiveSat = 1 + (sat - 1) * (1 - Math.min(1, (Math.max(r, g, b) - Math.min(r, g, b)) / 255) * .6);
    r = luma + (r - luma) * adaptiveSat; g = luma + (g - luma) * adaptiveSat; b = luma + (b - luma) * adaptiveSat;
    if (look === 'soft') { r = r * .94 + 8; g = g * .94 + 8; b = b * .94 + 8; }
    output[i] = r; output[i + 1] = g; output[i + 2] = b; output[i + 3] = 255;
  }
  if (sharpness > 0) {
    const copy = new Uint8ClampedArray(output), k = sharpness / 100 * .45;
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
      const i = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const avg = (copy[i - 4 + c] + copy[i + 4 + c] + copy[i - width * 4 + c] + copy[i + width * 4 + c]) / 4;
        output[i + c] = copy[i + c] + clamp(copy[i + c] - avg, -28, 28) * k;
      }
    }
  }
  return { data: output, width, height };
}

function smallGray(frame, maxEdge = 160) {
  const scale = Math.min(1, maxEdge / Math.max(frame.width, frame.height));
  const width = Math.max(1, Math.round(frame.width * scale)), height = Math.max(1, Math.round(frame.height * scale));
  const data = new Float32Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (Math.min(frame.height - 1, Math.floor(y / scale)) * frame.width + Math.min(frame.width - 1, Math.floor(x / scale))) * 4;
    data[y * width + x] = frame.data[i] * .2126 + frame.data[i + 1] * .7152 + frame.data[i + 2] * .0722;
  }
  return { data, width, height, scale };
}

export function findTranslation(reference, neighbor) {
  if (reference.width !== neighbor.width || reference.height !== neighbor.height) return { accepted: false };
  const a = smallGray(reference), b = smallGray(neighbor);
  const radius = Math.min(8, Math.floor(Math.min(a.width, a.height) / 6));
  let best = Infinity, dx = 0, dy = 0;
  for (let oy = -radius; oy <= radius; oy++) for (let ox = -radius; ox <= radius; ox++) {
    let error = 0, count = 0;
    for (let y = radius + 1; y < a.height - radius - 1; y += 2) for (let x = radius + 1; x < a.width - radius - 1; x += 2) {
      error += Math.min(40, Math.abs(a.data[y * a.width + x] - b.data[(y + oy) * b.width + x + ox])); count++;
    }
    const score = count ? error / count : Infinity;
    if (score < best) { best = score; dx = ox; dy = oy; }
  }
  return { dx: Math.round(dx / a.scale), dy: Math.round(dy / a.scale), error: best, accepted: best < 11 && Math.abs(dx) < radius && Math.abs(dy) < radius };
}

export function blendFrames(reference, neighbors) {
  const output = new Uint8ClampedArray(reference.data);
  const aligned = neighbors.map(frame => ({ frame, ...findTranslation(reference, frame) })).filter(item => item.accepted);
  if (!aligned.length) return { ...reference, data: output, used: 0 };
  const { width, height, data } = reference;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 4;
    let r = data[i] * 2, g = data[i + 1] * 2, b = data[i + 2] * 2, weight = 2;
    for (const item of aligned) {
      const nx = x + item.dx, ny = y + item.dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
      const j = (ny * width + nx) * 4, n = item.frame.data;
      const difference = Math.max(Math.abs(n[j] - data[i]), Math.abs(n[j + 1] - data[i + 1]), Math.abs(n[j + 2] - data[i + 2]));
      // Preserve the reference on moving subjects instead of creating double edges.
      const w = Math.max(0, 1 - difference / 24) * .65;
      r += n[j] * w; g += n[j + 1] * w; b += n[j + 2] * w; weight += w;
    }
    output[i] = r / weight; output[i + 1] = g / weight; output[i + 2] = b / weight;
  }
  return { data: output, width, height, used: aligned.length };
}
