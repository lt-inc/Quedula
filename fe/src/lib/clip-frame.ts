// Artwork is rasterized once, at export resolution. Imported SVGs are only loaded as images.
export const styles = ['pulse', 'orbit', 'paper'] as const;
export type FrameStyle = typeof styles[number];

const palettes = {
  pulse: ['#091028', '#b6ff57', '#484bff'],
  orbit: ['#280e2c', '#ffc49e', '#e84470'],
  paper: ['#ffeacf', '#262439', '#f68455'],
};

function artwork(style: FrameStyle, offset: number) {
  const [base, ink, accent] = palettes[style];
  const shapes = Array.from({ length: 49 }, (_, i) => {
    const amplitude = 10 + Math.abs(Math.sin(i * 0.21 + offset) * Math.cos(i * 0.39)) * 92;
    return style === 'orbit'
      ? `<circle cx="360" cy="1420" r="${200 + i * 10}" stroke-width="2" fill="none"/>`
      : `<path d="M${i * 15} ${1180 - amplitude / 2}v${amplitude}" stroke-width="${style === 'pulse' ? 8 : 3}"/>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="720" height="1280">
    <rect width="720" height="1280" fill="${base}"/>
    <path d="M0 180 L720 60 V1000 L0 1100Z" fill="${accent}" opacity=".28"/>
    <g stroke="${accent}">${shapes}</g>
    <path d="M310 42h100" stroke="${ink}" stroke-width="9"/>
    <path d="M324 1160l36-30 36 30M324 1190l36-30 36 30" stroke="${ink}" stroke-width="10" fill="none"/>
  </svg>`;
}

export async function makeFrame(style: FrameStyle, custom: File | null, title: string, start: number) {
  const blob = custom || new Blob([artwork(style, start)], { type: 'image/svg+xml' });
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 1280;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = palettes[style][0];
    ctx.fillRect(0, 0, 720, 1280);
    ctx.drawImage(image, 0, 0, 720, 1280);
    ctx.fillStyle = palettes[style][1];
    ctx.textAlign = 'center';
    ctx.font = 'bold 46px sans-serif';
    if (custom) {
      ctx.lineWidth = 6;
      ctx.strokeStyle = palettes[style][0];
      ctx.strokeText(title, 360, 147, 650);
    }
    ctx.fillText(title, 360, 147, 650);
    const frame = canvas.toDataURL('image/png');
    if (frame.length > 690000) throw new Error('Frame too large');
    return frame;
  } finally {
    URL.revokeObjectURL(url);
  }
}
