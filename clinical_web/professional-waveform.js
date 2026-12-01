const windowSeconds = 5;
const laneHeight = 76;
const plotHeight = 4 * laneHeight;
const colors = ["#0f766e", "#13739a", "#4b5b72", "#82613e"];

export function samples(clip, key) {
  const values = clip.channels?.[key];
  if (!Array.isArray(values)) return [];
  const rate = clip.sample_rate_hz;
  return values.map((value, i) => ({
    value, time: clip.channels.times?.[i] ?? (rate > 0 ? i / rate : NaN),
  })).filter(({value, time}) => Number.isFinite(value) && Number.isFinite(time) && time >= 0 && time <= windowSeconds);
}

export function channelsFor(clip) {
  const vib = clip.channels?.vib_v?.length;
  return [
    ["emg1_uv", "SEMG-1 舌骨上肌群", "μV"],
    ["emg2_uv", "SEMG-2 舌骨下肌群", "μV"],
    [vib ? "vib_v" : "pressure_kpa", "Vib. / PVDF 颈部机械振动", vib ? "V" : "kPa"],
    ["audio_db", "Sound 吞咽声学包络", "dB"],
  ];
}

export function drawWaveforms(canvas, clip) {
  const width = 900;
  const scale = Math.min(devicePixelRatio || 1, 2);
  canvas.width = width * scale;
  canvas.height = plotHeight * scale;
  const ctx = canvas.getContext("2d");
  ctx.scale(scale, scale);
  const x = time => width * time / windowSeconds;
  ctx.fillStyle = "#fffdfb";
  ctx.fillRect(0, 0, width, plotHeight);
  const cursor = Number.isFinite(clip.cursor_sec) ? clip.cursor_sec : 2.5;
  ctx.fillStyle = "#e9f5f2";
  ctx.fillRect(x(Math.max(0, cursor - 2)), 0, x(Math.min(5, cursor + 2)) - x(Math.max(0, cursor - 2)), plotHeight);
  for (let tick = 0; tick <= 50; tick++) {
    ctx.beginPath();
    ctx.strokeStyle = tick % 10 === 0 ? "#c8dbdc" : "#e7eeee";
    ctx.moveTo(x(tick / 10), 0); ctx.lineTo(x(tick / 10), plotHeight); ctx.stroke();
  }
  const metrics = clip.event_metrics || {};
  const anchors = [
    [metrics.onset_sec, "#0f766e", 0, 2, "sEMG 起动"],
    [metrics.pvdf_peak_sec, "#425674", 2, 3, "PVDF 峰值"],
  ];
  for (const [row, [key]] of channelsFor(clip).entries()) {
    const y0 = row * laneHeight;
    for (const offset of [0, 19, 38, 57]) {
      ctx.beginPath(); ctx.strokeStyle = offset ? "#e7eeee" : "#c8dbdc";
      ctx.moveTo(0, y0 + offset); ctx.lineTo(width, y0 + offset); ctx.stroke();
    }
    const points = samples(clip, key);
    if (!points.length) {
      ctx.fillStyle = "#50636b"; ctx.font = "13px system-ui"; ctx.fillText("无已上传样点", 14, y0 + 43);
      continue;
    }
    let min = Infinity, max = -Infinity;
    for (const {value} of points) { min = Math.min(min, value); max = Math.max(max, value); }
    const y = value => y0 + 64 - (max === min ? 24 : (value - min) / (max - min) * 48);
    ctx.beginPath(); ctx.strokeStyle = colors[row]; ctx.lineWidth = 1.35;
    points.forEach(({time, value}, i) => i ? ctx.lineTo(x(time), y(value)) : ctx.moveTo(x(time), y(value)));
    ctx.stroke(); ctx.lineWidth = 1;
    if (row === 3 && Number.isFinite(metrics.wet_voice_sec) && metrics.wet_voice_sec >= 0 && metrics.wet_voice_sec <= 5) {
      const point = points.reduce((nearest, pt) => Math.abs(pt.time - metrics.wet_voice_sec) < Math.abs(nearest.time - metrics.wet_voice_sec) ? pt : nearest);
      ctx.strokeStyle = "#b42335"; ctx.lineWidth = 2; ctx.beginPath();
      ctx.arc(x(point.time), Math.max(y0 + 13, Math.min(y0 + 63, y(point.value))), 11, 0, 2 * Math.PI); ctx.stroke(); ctx.lineWidth = 1;
    }
  }
  for (const [time, color, first, end, label] of anchors) {
    if (!Number.isFinite(time) || time < 0 || time > 5) continue;
    ctx.strokeStyle = color; ctx.fillStyle = color; ctx.setLineDash([4, 3]);
    ctx.beginPath(); ctx.moveTo(x(time), first * laneHeight); ctx.lineTo(x(time), end * laneHeight); ctx.stroke();
    ctx.setLineDash([]); ctx.font = "12px system-ui"; ctx.fillText(label, Math.min(width - 80, x(time) + 5), first * laneHeight + 13);
  }
}

export function drawEnvelopeSpectrum(canvas, clip) {
  const points = samples(clip, "audio_db");
  const output = canvas.parentElement.querySelector("[data-spectrum-info]");
  const rate = clip.sample_rate_hz;
  if (!(rate > 0) || points.length < 32) {
    canvas.hidden = true; output.textContent = "当前切片缺少足够的声学包络样点。"; return;
  }
  const block = 32, hop = 8, bins = block / 2 + 1;
  const powers = [];
  for (let start = 0; start + block <= points.length; start += hop) {
    const mean = points.slice(start, start + block).reduce((sum, point) => sum + point.value, 0) / block;
    powers.push(Array.from({ length: bins }, (_, bin) => {
      let re = 0, im = 0;
      for (let i = 0; i < block; i++) {
        const amplitude = (points[start + i].value - mean) * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (block - 1)));
        const phase = 2 * Math.PI * bin * i / block;
        re += amplitude * Math.cos(phase); im -= amplitude * Math.sin(phase);
      }
      return Math.log1p(re * re + im * im);
    }));
  }
  canvas.hidden = false;
  const ctx = canvas.getContext("2d");
  const peak = Math.max(1, ...powers.flat());
  const w = canvas.width / powers.length, h = canvas.height / bins;
  powers.forEach((spectrum, column) => spectrum.forEach((value, bin) => {
    const level = value / peak;
    ctx.fillStyle = `hsl(${204 - 45 * level} 55% ${97 - 64 * level}%)`;
    ctx.fillRect(column * w, (bins - 1 - bin) * h, Math.ceil(w), Math.ceil(h));
  }));
  output.textContent = `包络频率 0–${rate / 2} Hz，时间从左向右；颜色表示相对能量。`;
}
