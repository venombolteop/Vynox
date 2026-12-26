import { createCanvas, loadImage } from '@napi-rs/canvas';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ffmpegBase, localMediaInput, runTool } from './jobs.js';

export const clipWidth = 720;
export const clipHeight = 1280;
export const clipSeconds = 15;
type Details = { title: string; artist?: string; dedication?: string; username?: string };
export async function makeVisualizer(ffmpeg: string, input: string, directory: string, output: string,
  details: Details, signal: AbortSignal) {
  const art = join(directory, 'cover.jpg');
  const background = join(directory, 'card.png');
  // Use only embedded artwork in the uploaded audio; no artwork lookup.
  await runTool(ffmpeg, [...ffmpegBase, ...localMediaInput, input, '-map', '0:v:0', '-frames:v', '1',
    '-vf', 'scale=480:480:force_original_aspect_ratio=decrease', art], signal).catch(() => {});
  signal.throwIfAborted();
  const canvas = createCanvas(clipWidth, clipHeight), ctx = canvas.getContext('2d');
  const gradient = ctx.createLinearGradient(0, 0, clipWidth, clipHeight);
  gradient.addColorStop(0, '#151b37'); gradient.addColorStop(1, '#04101d');
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, clipWidth, clipHeight);
  ctx.fillStyle = '#67e8f9'; ctx.textAlign = 'center'; ctx.font = 'bold 28px sans-serif';
  ctx.fillText('VYNOX  ·  VISUALIZER', 360, 96, 630);
  try {
    const image = await loadImage(art);
    const scale = Math.min(500 / image.width, 500 / image.height);
    ctx.drawImage(image, (720 - image.width * scale) / 2, 160 + (500 - image.height * scale) / 2,
      image.width * scale, image.height * scale);
  } catch {
    // Original graphic fallback when the upload has no embedded cover.
    ctx.fillStyle = '#253a60'; ctx.beginPath(); ctx.roundRect(110, 160, 500, 500, 36); ctx.fill();
    for (let radius = 216; radius >= 80; radius -= 24) {
      ctx.beginPath(); ctx.strokeStyle = radius % 48 ? '#6ce2f8' : '#46688e'; ctx.lineWidth = 4;
      ctx.arc(360, 410, radius, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.fillStyle = '#f4faff'; ctx.font = 'bold 100px sans-serif'; ctx.fillText('♪', 360, 444);
  }
  ctx.fillStyle = '#ffffff'; ctx.font = 'bold 44px sans-serif';
  ctx.fillText(details.title.slice(0, 120), 360, 745, 620);
  ctx.fillStyle = '#b5c9e5'; ctx.font = '30px sans-serif';
  if (details.artist) ctx.fillText(details.artist.slice(0, 80), 360, 798, 620);
  if (details.dedication) { ctx.fillStyle = '#f8d6a9'; ctx.font = '27px sans-serif';
    ctx.fillText('For ' + details.dedication.slice(0, 100), 360, 855, 620); }
  ctx.fillStyle = '#091729'; ctx.fillRect(50, 910, 620, 190);
  ctx.fillStyle = '#67e8f9'; ctx.font = 'bold 25px sans-serif';
  ctx.fillText(details.username ? '@' + details.username : 'Vynox', 360, 1205, 620);
  await writeFile(background, await canvas.encode('png'), { mode: 0o600 });
  const filters = '[1:a:0]apad,atrim=0:15,asplit=2[sound][wave];' +
    '[wave]showwaves=s=620x190:mode=line:rate=24:colors=0x67e8f9,format=rgba[w];' +
    '[0:v][w]overlay=50:910:shortest=1,format=yuv420p[v]';
  await runTool(ffmpeg, [...ffmpegBase, '-loop', '1', '-framerate', '24', '-i', background,
    ...localMediaInput, input, '-filter_complex_threads', '2', '-filter_complex', filters,
    '-map', '[v]', '-map', '[sound]', '-t', String(clipSeconds), '-c:v', 'libx264', '-preset', 'veryfast', '-threads', '2',
    '-crf', '25', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', output], signal);
}
