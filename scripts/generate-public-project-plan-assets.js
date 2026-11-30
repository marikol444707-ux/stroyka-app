#!/usr/bin/env node

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, spawn } = require('child_process');
const { pathToFileURL } = require('url');

const root = path.resolve(__dirname, '..', 'public', 'site-assets', 'projects');
const tmpRoot = path.join(os.tmpdir(), 'stroyka-public-project-plans');
const chromeBin = process.env.CHROME_BIN || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const W = 1600;
const H = 900;

const fills = {
  living: '#dfe5e7',
  kitchen: '#d9e0e3',
  bed: '#edf1f2',
  bath: '#e8eef0',
  service: '#e3e8ea',
  hall: '#f7f8f8',
  garage: '#e1e6e8',
  terrace: '#fafafa',
  work: '#e8edef',
  void: '#ffffff',
  scheme: '#eef1f2',
};

const esc = (value) => String(value).replace(/[&<>"]/g, (char) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
}[char]));

const svg = (body) => `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img">
  <defs>
    <filter id="paperShadow" x="-15%" y="-20%" width="130%" height="140%">
      <feDropShadow dx="0" dy="12" stdDeviation="16" flood-color="#1d2733" flood-opacity=".08"/>
    </filter>
    <pattern id="tileGrid" width="24" height="24" patternUnits="userSpaceOnUse">
      <path d="M24 0H0V24" fill="none" stroke="#d8dde0" stroke-width="1"/>
    </pattern>
    <pattern id="hatch" width="18" height="18" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <line x1="0" y1="0" x2="0" y2="18" stroke="#c2c8cc" stroke-width="4" opacity=".45"/>
    </pattern>
  </defs>
  ${body}
</svg>`;

const textBlock = (x, y, lines, opts = {}) => {
  const size = opts.size || 22;
  const weight = opts.weight || 700;
  const fill = opts.fill || '#172033';
  const anchor = opts.anchor || 'middle';
  const gap = Math.round(size * 1.12);
  return lines.map((line, index) => (
    `<text x="${x}" y="${y + index * gap}" font-family="Arial, sans-serif" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${esc(line)}</text>`
  )).join('');
};

const wrapLabel = (label, max = 14) => {
  const words = String(label).split(/\s+/);
  const lines = [];
  let current = '';
  words.forEach((word) => {
    const next = current ? `${current} ${word}` : word;
    if (next.length > max && current) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  });
  if (current) lines.push(current);
  return lines.slice(0, 3);
};

const formatRoomArea = (room) => {
  const value = Number(room.area ?? (room.w * room.h));
  if (!Number.isFinite(value) || value <= 0) return '';
  return value.toFixed(2).replace('.', ',');
};

const roomLabel = (room, box) => {
  if (room.hideLabel) return '';
  const wrapLimit = box.w < 135 ? 8 : box.w < 190 ? 10 : box.w < 260 ? 13 : 16;
  const labelLines = wrapLabel(room.label, wrapLimit).slice(0, box.h < 82 ? 1 : 2);
  const longestLabel = Math.max(...labelLines.map((line) => line.length), 1);
  const labelSize = Math.max(10, Math.min(17, box.w / (longestLabel * .72), box.h / ((labelLines.length + 1) * 1.35)));
  const areaSize = Math.max(9, Math.min(14, labelSize - 1));
  const lineGap = Math.round(labelSize * 1.08);
  const area = formatRoomArea(room);
  const totalLines = labelLines.length + (area ? 1 : 0);
  const labelX = box.x + box.w * (room.labelX ?? .5);
  const startY = box.y + box.h * (room.labelY ?? .55) - ((totalLines - 1) * lineGap) / 2;
  const labelSvg = labelLines.map((line, index) => (
    `<text x="${labelX}" y="${startY + index * lineGap}" font-family="Arial, sans-serif" font-size="${labelSize}" font-weight="600" fill="#555b60" text-anchor="middle" stroke="#f8faf9" stroke-width="4" stroke-linejoin="round" paint-order="stroke">${esc(line)}</text>`
  )).join('');
  const areaSvg = area
    ? `<text x="${labelX}" y="${startY + labelLines.length * lineGap}" font-family="Arial, sans-serif" font-size="${areaSize}" font-weight="500" fill="#70777c" text-anchor="middle" stroke="#f8faf9" stroke-width="3" stroke-linejoin="round" paint-order="stroke">${esc(area)}</text>`
    : '';
  return `${labelSvg}${areaSvg}`;
};

const planHeading = (def) => {
  if (!def.level) return 'План этажа';
  const level = String(def.level).toLowerCase();
  const floorMatch = level.match(/^(\d+)\s*этаж/);
  if (floorMatch) return `План ${floorMatch[1]} этажа`;
  return `План ${level}`;
};

const planDimension = (raw, meters) => {
  const source = raw || String(meters || '');
  const match = String(source).replace(',', '.').match(/(\d+(?:\.\d+)?)/);
  const value = match ? Number(match[1]) : Number(meters);
  if (!Number.isFinite(value) || value <= 0) return source;
  return String(Math.round(value * 1000)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
};

const roomBox = (room, m) => ({
  x: m.ox + room.x * m.s,
  y: m.oy + room.y * m.s,
  w: room.w * m.s,
  h: room.h * m.s,
});

const preferredDoorSide = (room) => {
  if (room.door) return room.door;
  const label = String(room.label || '').toLowerCase();
  if (label.includes('терраса') || label.includes('балкон') || label.includes('кровля')) return null;
  if (label.includes('гараж')) return 'bottom';
  if (label.includes('прихож') || label.includes('тамбур')) return 'right';
  if (label.includes('кух') || label.includes('гостин') || label.includes('холл')) return 'left';
  if (label.includes('сануз') || label.includes('ванн') || label.includes('гардероб') || label.includes('котель')) return 'bottom';
  if (label.includes('лест')) return 'bottom';
  return 'bottom';
};

const drawDoor = (room, box, m) => {
  const side = preferredDoorSide(room);
  if (!side || room.outdoor || room.hideDoor) return '';
  const wall = Math.max(8, 0.1 * m.s);
  const d = Math.max(28, Math.min(54, Math.min(box.w, box.h) * 0.42));
  const stroke = '#9ca3a8';
  const gap = '#ffffff';

  if (side === 'bottom') {
    const x = box.x + Math.min(box.w * .68, Math.max(box.w * .18, box.w - d - wall));
    const y = box.y + box.h;
    return `
      <line x1="${x}" y1="${y}" x2="${x + d}" y2="${y}" stroke="${gap}" stroke-width="${wall}" stroke-linecap="butt"/>
      <path d="M${x} ${y}A${d} ${d} 0 0 1 ${x + d} ${y - d}" fill="none" stroke="${stroke}" stroke-width="1.5"/>
      <line x1="${x}" y1="${y}" x2="${x + d}" y2="${y - d}" stroke="${stroke}" stroke-width="1.4"/>
    `;
  }
  if (side === 'top') {
    const x = box.x + Math.min(box.w * .68, Math.max(box.w * .18, box.w - d - wall));
    const y = box.y;
    return `
      <line x1="${x}" y1="${y}" x2="${x + d}" y2="${y}" stroke="${gap}" stroke-width="${wall}" stroke-linecap="butt"/>
      <path d="M${x} ${y}A${d} ${d} 0 0 0 ${x + d} ${y + d}" fill="none" stroke="${stroke}" stroke-width="1.5"/>
      <line x1="${x}" y1="${y}" x2="${x + d}" y2="${y + d}" stroke="${stroke}" stroke-width="1.4"/>
    `;
  }
  if (side === 'left') {
    const x = box.x;
    const y = box.y + Math.min(box.h * .68, Math.max(box.h * .18, box.h - d - wall));
    return `
      <line x1="${x}" y1="${y}" x2="${x}" y2="${y + d}" stroke="${gap}" stroke-width="${wall}" stroke-linecap="butt"/>
      <path d="M${x} ${y}A${d} ${d} 0 0 0 ${x + d} ${y + d}" fill="none" stroke="${stroke}" stroke-width="1.5"/>
      <line x1="${x}" y1="${y}" x2="${x + d}" y2="${y + d}" stroke="${stroke}" stroke-width="1.4"/>
    `;
  }
  if (side === 'right') {
    const x = box.x + box.w;
    const y = box.y + Math.min(box.h * .68, Math.max(box.h * .18, box.h - d - wall));
    return `
      <line x1="${x}" y1="${y}" x2="${x}" y2="${y + d}" stroke="${gap}" stroke-width="${wall}" stroke-linecap="butt"/>
      <path d="M${x} ${y}A${d} ${d} 0 0 1 ${x - d} ${y + d}" fill="none" stroke="${stroke}" stroke-width="1.5"/>
      <line x1="${x}" y1="${y}" x2="${x - d}" y2="${y + d}" stroke="${stroke}" stroke-width="1.4"/>
    `;
  }
  return '';
};

const drawPatioFurniture = (room, box) => {
  if (!room.outdoor || !String(room.label || '').toLowerCase().includes('терраса')) return '';
  const cx = box.x + box.w * .58;
  const cy = box.y + box.h * .58;
  const tw = Math.min(90, box.w * .24);
  const th = Math.min(36, box.h * .24);
  const loungeW = Math.min(140, box.w * .34);
  const loungeH = Math.min(44, box.h * .28);
  return `
    <rect x="${cx - tw / 2}" y="${cy - th / 2}" width="${tw}" height="${th}" rx="3" fill="#eef1f2" stroke="#b4bbc0" stroke-width="1.4"/>
    <rect x="${cx - tw * .62}" y="${cy - th / 2}" width="${tw * .18}" height="${th}" rx="3" fill="#f8fafb" stroke="#b4bbc0" stroke-width="1.2"/>
    <rect x="${cx + tw * .44}" y="${cy - th / 2}" width="${tw * .18}" height="${th}" rx="3" fill="#f8fafb" stroke="#b4bbc0" stroke-width="1.2"/>
    <rect x="${box.x + box.w * .18}" y="${box.y + box.h * .48}" width="${loungeW}" height="${loungeH}" rx="4" fill="#dfe4e6" stroke="#b4bbc0" stroke-width="1.4"/>
    <line x1="${box.x + box.w * .18 + loungeW / 3}" y1="${box.y + box.h * .48}" x2="${box.x + box.w * .18 + loungeW / 3}" y2="${box.y + box.h * .48 + loungeH}" stroke="#c7cdd0" stroke-width="1"/>
    <line x1="${box.x + box.w * .18 + loungeW * 2 / 3}" y1="${box.y + box.h * .48}" x2="${box.x + box.w * .18 + loungeW * 2 / 3}" y2="${box.y + box.h * .48 + loungeH}" stroke="#c7cdd0" stroke-width="1"/>
  `;
};

const overlap = (a1, a2, b1, b2) => {
  const start = Math.max(a1, b1);
  const end = Math.min(a2, b2);
  return start < end ? [start, end] : null;
};

const subtractIntervals = (base, cuts) => {
  let intervals = [base];
  cuts.forEach((cut) => {
    intervals = intervals.flatMap(([start, end]) => {
      const ov = overlap(start, end, cut[0], cut[1]);
      if (!ov) return [[start, end]];
      const out = [];
      if (start < ov[0]) out.push([start, ov[0]]);
      if (ov[1] < end) out.push([ov[1], end]);
      return out;
    });
  });
  return intervals.filter(([start, end]) => end - start > 0.02);
};

const near = (a, b) => Math.abs(a - b) < 0.001;

const exteriorSegments = (rooms) => {
  const horizontal = [];
  const vertical = [];
  rooms.forEach((room) => {
    [
      { y: room.y, x1: room.x, x2: room.x + room.w, side: 'top' },
      { y: room.y + room.h, x1: room.x, x2: room.x + room.w, side: 'bottom' },
    ].forEach((edge) => {
      const cuts = rooms
        .filter((other) => other !== room)
        .filter((other) => (
          edge.side === 'top'
            ? near(other.y + other.h, edge.y)
            : near(other.y, edge.y)
        ))
        .map((other) => overlap(edge.x1, edge.x2, other.x, other.x + other.w))
        .filter(Boolean);
      subtractIntervals([edge.x1, edge.x2], cuts).forEach(([x1, x2]) => horizontal.push({ y: edge.y, x1, x2 }));
    });

    [
      { x: room.x, y1: room.y, y2: room.y + room.h, side: 'left' },
      { x: room.x + room.w, y1: room.y, y2: room.y + room.h, side: 'right' },
    ].forEach((edge) => {
      const cuts = rooms
        .filter((other) => other !== room)
        .filter((other) => (
          edge.side === 'left'
            ? near(other.x + other.w, edge.x)
            : near(other.x, edge.x)
        ))
        .map((other) => overlap(edge.y1, edge.y2, other.y, other.y + other.h))
        .filter(Boolean);
      subtractIntervals([edge.y1, edge.y2], cuts).forEach(([y1, y2]) => vertical.push({ x: edge.x, y1, y2 }));
    });
  });
  return { horizontal, vertical };
};

const drawExteriorWalls = (rooms, m) => {
  const { horizontal, vertical } = exteriorSegments(rooms);
  const sw = Math.max(7, 0.105 * m.s);
  const stroke = '#2c2f31';
  const horizontalSvg = horizontal.map(({ y, x1, x2 }) => (
    `<line x1="${m.ox + x1 * m.s}" y1="${m.oy + y * m.s}" x2="${m.ox + x2 * m.s}" y2="${m.oy + y * m.s}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="square"/>`
  )).join('');
  const verticalSvg = vertical.map(({ x, y1, y2 }) => (
    `<line x1="${m.ox + x * m.s}" y1="${m.oy + y1 * m.s}" x2="${m.ox + x * m.s}" y2="${m.oy + y2 * m.s}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="square"/>`
  )).join('');
  return `${horizontalSvg}${verticalSvg}`;
};

const drawExteriorCorners = (rooms, m) => {
  const { horizontal, vertical } = exteriorSegments(rooms);
  const points = new Map();
  const addPoint = (x, y, kind) => {
    const key = `${x.toFixed(3)}:${y.toFixed(3)}`;
    const value = points.get(key) || { x, y, kinds: new Set() };
    value.kinds.add(kind);
    points.set(key, value);
  };
  horizontal.forEach(({ y, x1, x2 }) => {
    addPoint(x1, y, 'h');
    addPoint(x2, y, 'h');
  });
  vertical.forEach(({ x, y1, y2 }) => {
    addPoint(x, y1, 'v');
    addPoint(x, y2, 'v');
  });

  const size = Math.max(9, 0.15 * m.s);
  return [...points.values()]
    .filter((point) => point.kinds.has('h') && point.kinds.has('v'))
    .map((point) => {
      const x = m.ox + point.x * m.s;
      const y = m.oy + point.y * m.s;
      return `<rect x="${x - size / 2}" y="${y - size / 2}" width="${size}" height="${size}" fill="#2c2f31"/>`;
    })
    .join('');
};

const drawWindowOpenings = (room, m) => {
  if (room.outdoor || !room.windows?.length) return '';
  const { x, y, w, h } = roomBox(room, m);
  const sw = Math.max(7, 0.105 * m.s);
  return room.windows.map((side) => {
    if (side === 'top') {
      const x1 = x + w * .18;
      const x2 = x + w * .82;
      const mid = (x1 + x2) / 2;
      return `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="#ffffff" stroke-width="${sw * 1.2}" stroke-linecap="butt"/><line x1="${x1}" y1="${y - sw * .18}" x2="${x2}" y2="${y - sw * .18}" stroke="#c3c8cb" stroke-width="1.2"/><line x1="${x1}" y1="${y + sw * .18}" x2="${x2}" y2="${y + sw * .18}" stroke="#c3c8cb" stroke-width="1.2"/><line x1="${mid}" y1="${y - sw * .35}" x2="${mid}" y2="${y + sw * .35}" stroke="#c3c8cb" stroke-width="1"/>`;
    }
    if (side === 'bottom') {
      const x1 = x + w * .18;
      const x2 = x + w * .82;
      const mid = (x1 + x2) / 2;
      return `<line x1="${x1}" y1="${y + h}" x2="${x2}" y2="${y + h}" stroke="#ffffff" stroke-width="${sw * 1.2}" stroke-linecap="butt"/><line x1="${x1}" y1="${y + h - sw * .18}" x2="${x2}" y2="${y + h - sw * .18}" stroke="#c3c8cb" stroke-width="1.2"/><line x1="${x1}" y1="${y + h + sw * .18}" x2="${x2}" y2="${y + h + sw * .18}" stroke="#c3c8cb" stroke-width="1.2"/><line x1="${mid}" y1="${y + h - sw * .35}" x2="${mid}" y2="${y + h + sw * .35}" stroke="#c3c8cb" stroke-width="1"/>`;
    }
    if (side === 'left') {
      const y1 = y + h * .2;
      const y2 = y + h * .8;
      const mid = (y1 + y2) / 2;
      return `<line x1="${x}" y1="${y1}" x2="${x}" y2="${y2}" stroke="#ffffff" stroke-width="${sw * 1.2}" stroke-linecap="butt"/><line x1="${x - sw * .18}" y1="${y1}" x2="${x - sw * .18}" y2="${y2}" stroke="#c3c8cb" stroke-width="1.2"/><line x1="${x + sw * .18}" y1="${y1}" x2="${x + sw * .18}" y2="${y2}" stroke="#c3c8cb" stroke-width="1.2"/><line x1="${x - sw * .35}" y1="${mid}" x2="${x + sw * .35}" y2="${mid}" stroke="#c3c8cb" stroke-width="1"/>`;
    }
    if (side === 'right') {
      const y1 = y + h * .2;
      const y2 = y + h * .8;
      const mid = (y1 + y2) / 2;
      return `<line x1="${x + w}" y1="${y1}" x2="${x + w}" y2="${y2}" stroke="#ffffff" stroke-width="${sw * 1.2}" stroke-linecap="butt"/><line x1="${x + w - sw * .18}" y1="${y1}" x2="${x + w - sw * .18}" y2="${y2}" stroke="#c3c8cb" stroke-width="1.2"/><line x1="${x + w + sw * .18}" y1="${y1}" x2="${x + w + sw * .18}" y2="${y2}" stroke="#c3c8cb" stroke-width="1.2"/><line x1="${x + w - sw * .35}" y1="${mid}" x2="${x + w + sw * .35}" y2="${mid}" stroke="#c3c8cb" stroke-width="1"/>`;
    }
    return '';
  }).join('');
};

const backdrop = (def) => `
  <rect width="${W}" height="${H}" fill="#ffffff"/>
  <text x="800" y="118" font-family="Arial, sans-serif" font-size="28" font-weight="500" fill="#3c3f42" text-anchor="middle">${esc(planHeading(def))}</text>
  <text x="800" y="150" font-family="Arial, sans-serif" font-size="15" font-weight="500" fill="#9aa1a6" text-anchor="middle">${esc(`${def.code} · ${def.title} · ${def.area}`)}</text>
`;

const drawFixture = (room, fixture, box) => {
  const fx = box.x + box.w * (fixture.x ?? 0.08);
  const fy = box.y + box.h * (fixture.y ?? 0.08);
  const fw = box.w * (fixture.w ?? 0.32);
  const fh = box.h * (fixture.h ?? 0.28);
  const stroke = '#a8b0b5';
  const light = '#dce2e4';

  if (fixture.type === 'bed') {
    return `
      <rect x="${fx}" y="${fy}" width="${fw}" height="${fh}" rx="8" fill="${light}" stroke="${stroke}" stroke-width="2"/>
      <rect x="${fx + fw * .08}" y="${fy + fh * .08}" width="${fw * .34}" height="${fh * .22}" rx="4" fill="#eef1f2" stroke="${stroke}" stroke-width="1.4"/>
      <rect x="${fx + fw * .58}" y="${fy + fh * .08}" width="${fw * .34}" height="${fh * .22}" rx="4" fill="#eef1f2" stroke="${stroke}" stroke-width="1.4"/>
    `;
  }
  if (fixture.type === 'singleBed') {
    return `
      <rect x="${fx}" y="${fy}" width="${fw}" height="${fh}" rx="8" fill="${light}" stroke="${stroke}" stroke-width="2"/>
      <rect x="${fx + fw * .08}" y="${fy + fh * .08}" width="${fw * .36}" height="${fh * .28}" rx="4" fill="#eef1f2" stroke="${stroke}" stroke-width="1.4"/>
    `;
  }
  if (fixture.type === 'sofa') {
    return `
      <rect x="${fx}" y="${fy + fh * .36}" width="${fw}" height="${fh * .48}" rx="10" fill="${light}" stroke="${stroke}" stroke-width="2"/>
      <rect x="${fx}" y="${fy}" width="${fw * .36}" height="${fh * .84}" rx="10" fill="${light}" stroke="${stroke}" stroke-width="2"/>
      <rect x="${fx + fw * .46}" y="${fy + fh * .02}" width="${fw * .32}" height="${fh * .28}" rx="6" fill="#eef1f2" stroke="${stroke}" stroke-width="1.5"/>
    `;
  }
  if (fixture.type === 'table') {
    return `
      <rect x="${fx}" y="${fy}" width="${fw}" height="${fh}" rx="8" fill="${light}" stroke="${stroke}" stroke-width="2"/>
      ${[0, 1, 2].map((i) => `<rect x="${fx + fw * (.12 + i * .28)}" y="${fy - 13}" width="${fw * .13}" height="20" rx="4" fill="#fff" stroke="${stroke}" stroke-width="1.4"/>`).join('')}
      ${[0, 1, 2].map((i) => `<rect x="${fx + fw * (.12 + i * .28)}" y="${fy + fh - 7}" width="${fw * .13}" height="20" rx="4" fill="#fff" stroke="${stroke}" stroke-width="1.4"/>`).join('')}
    `;
  }
  if (fixture.type === 'kitchen') {
    return `
      <rect x="${box.x + box.w * .05}" y="${box.y + box.h * .06}" width="${box.w * .9}" height="${Math.max(24, box.h * .13)}" fill="#ffffff" stroke="${stroke}" stroke-width="2"/>
      <rect x="${box.x + box.w * .58}" y="${box.y + box.h * .075}" width="${box.w * .11}" height="${Math.max(14, box.h * .07)}" rx="4" fill="#eef1f2" stroke="${stroke}" stroke-width="1.4"/>
      <circle cx="${box.x + box.w * .78}" cy="${box.y + box.h * .125}" r="${Math.max(5, box.h * .025)}" fill="none" stroke="${stroke}" stroke-width="1.4"/>
      <circle cx="${box.x + box.w * .84}" cy="${box.y + box.h * .125}" r="${Math.max(5, box.h * .025)}" fill="none" stroke="${stroke}" stroke-width="1.4"/>
    `;
  }
  if (fixture.type === 'bath') {
    return `
      <rect x="${fx}" y="${fy}" width="${fw}" height="${fh * .45}" rx="18" fill="#ffffff" stroke="${stroke}" stroke-width="2"/>
      <circle cx="${fx + fw * .18}" cy="${fy + fh * .72}" r="${Math.max(9, fh * .13)}" fill="#ffffff" stroke="${stroke}" stroke-width="2"/>
      <rect x="${fx + fw * .58}" y="${fy + fh * .58}" width="${fw * .32}" height="${fh * .27}" rx="5" fill="#ffffff" stroke="${stroke}" stroke-width="2"/>
    `;
  }
  if (fixture.type === 'shower') {
    return `
      <rect x="${fx}" y="${fy}" width="${fw}" height="${fh}" rx="5" fill="#ffffff" stroke="${stroke}" stroke-width="2"/>
      <path d="M${fx + 8} ${fy + fh - 8}L${fx + fw - 8} ${fy + 8}" stroke="#a8b0b5" stroke-width="2"/>
    `;
  }
  if (fixture.type === 'wc') {
    return `
      <circle cx="${fx + fw * .5}" cy="${fy + fh * .52}" r="${Math.min(fw, fh) * .28}" fill="#ffffff" stroke="${stroke}" stroke-width="2"/>
      <rect x="${fx + fw * .25}" y="${fy}" width="${fw * .5}" height="${fh * .24}" rx="4" fill="#ffffff" stroke="${stroke}" stroke-width="2"/>
    `;
  }
  if (fixture.type === 'wardrobe') {
    return `
      <rect x="${fx}" y="${fy}" width="${fw}" height="${fh}" fill="#ffffff" stroke="${stroke}" stroke-width="2"/>
      ${[1, 2, 3, 4].map((i) => `<line x1="${fx + fw * i / 5}" y1="${fy}" x2="${fx + fw * i / 5}" y2="${fy + fh}" stroke="${stroke}" stroke-width="1.2"/>`).join('')}
    `;
  }
  if (fixture.type === 'stairs') {
    return `
      <rect x="${fx}" y="${fy}" width="${fw}" height="${fh}" fill="#ffffff" stroke="${stroke}" stroke-width="2"/>
      ${[1, 2, 3, 4, 5, 6].map((i) => `<line x1="${fx}" y1="${fy + fh * i / 7}" x2="${fx + fw}" y2="${fy + fh * i / 7}" stroke="${stroke}" stroke-width="1.4"/>`).join('')}
      <path d="M${fx + fw * .2} ${fy + fh * .78}L${fx + fw * .78} ${fy + fh * .22}" stroke="#4b5054" stroke-width="3" marker-end="none"/>
    `;
  }
  if (fixture.type === 'car') {
    return `
      <rect x="${fx}" y="${fy}" width="${fw}" height="${fh}" rx="18" fill="#ffffff" stroke="${stroke}" stroke-width="2.5"/>
      <rect x="${fx + fw * .18}" y="${fy + fh * .18}" width="${fw * .64}" height="${fh * .35}" rx="10" fill="#eef1f2" stroke="${stroke}" stroke-width="1.5"/>
      <circle cx="${fx + fw * .18}" cy="${fy + fh * .88}" r="${fh * .08}" fill="#8b949a"/>
      <circle cx="${fx + fw * .82}" cy="${fy + fh * .88}" r="${fh * .08}" fill="#8b949a"/>
    `;
  }
  if (fixture.type === 'desks') {
    const rows = fixture.rows || 2;
    const cols = fixture.cols || 4;
    const deskW = fw / cols * .72;
    const deskH = fh / rows * .42;
    let out = '';
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const dx = fx + c * (fw / cols) + fw / cols * .12;
        const dy = fy + r * (fh / rows) + fh / rows * .18;
        out += `<rect x="${dx}" y="${dy}" width="${deskW}" height="${deskH}" rx="5" fill="#ffffff" stroke="${stroke}" stroke-width="1.7"/><rect x="${dx + deskW * .28}" y="${dy + deskH + 5}" width="${deskW * .4}" height="${deskH * .45}" rx="5" fill="#aeb6bb" stroke="${stroke}" stroke-width="1"/>`;
      }
    }
    return out;
  }
  if (fixture.type === 'meeting') {
    return `
      <rect x="${fx}" y="${fy}" width="${fw}" height="${fh}" rx="14" fill="#ffffff" stroke="${stroke}" stroke-width="2"/>
      ${[0, 1, 2, 3].map((i) => `<rect x="${fx + fw * (.12 + i * .2)}" y="${fy - 14}" width="${fw * .09}" height="22" rx="4" fill="#fff" stroke="${stroke}" stroke-width="1.2"/>`).join('')}
      ${[0, 1, 2, 3].map((i) => `<rect x="${fx + fw * (.12 + i * .2)}" y="${fy + fh - 8}" width="${fw * .09}" height="22" rx="4" fill="#fff" stroke="${stroke}" stroke-width="1.2"/>`).join('')}
    `;
  }
  if (fixture.type === 'laundry') {
    return `
      <rect x="${fx}" y="${fy}" width="${fw * .44}" height="${fh}" rx="5" fill="#ffffff" stroke="${stroke}" stroke-width="2"/>
      <circle cx="${fx + fw * .22}" cy="${fy + fh * .56}" r="${Math.min(fw, fh) * .12}" fill="none" stroke="${stroke}" stroke-width="2"/>
      <rect x="${fx + fw * .54}" y="${fy}" width="${fw * .44}" height="${fh}" rx="5" fill="#ffffff" stroke="${stroke}" stroke-width="2"/>
      <circle cx="${fx + fw * .76}" cy="${fy + fh * .56}" r="${Math.min(fw, fh) * .12}" fill="none" stroke="${stroke}" stroke-width="2"/>
    `;
  }
  return '';
};

const autoFixtures = (room) => {
  if (room.fixtures) return room.fixtures;
  const label = room.label.toLowerCase();
  if (room.type === 'garage') return [{ type: 'car', x: .16, y: .18, w: .66, h: .56 }];
  if (label.includes('лест')) return [{ type: 'stairs', x: .18, y: .14, w: .64, h: .72 }];
  if (label.includes('кухня-гостиная')) return [
    { type: 'kitchen' },
    { type: 'sofa', x: .53, y: .47, w: .31, h: .28 },
    { type: 'table', x: .34, y: .43, w: .25, h: .19 },
  ];
  if (label.includes('гостиная')) return [
    { type: 'sofa', x: .14, y: .38, w: .36, h: .28 },
    { type: 'table', x: .56, y: .38, w: .28, h: .2 },
  ];
  if (label.includes('кухня')) return [{ type: 'kitchen' }, { type: 'table', x: .42, y: .42, w: .36, h: .22 }];
  if (label.includes('мастер')) return [{ type: 'bed', x: .12, y: .16, w: .45, h: .44 }, { type: 'wardrobe', x: .65, y: .12, w: .18, h: .62 }];
  if (label.includes('спаль') || label.includes('детск') || label.includes('гостевая')) return [{ type: 'bed', x: .12, y: .18, w: .48, h: .42 }, { type: 'wardrobe', x: .68, y: .18, w: .18, h: .5 }];
  if (label.includes('кабинет')) return [{ type: 'desks', x: .18, y: .22, w: .58, h: .48, rows: 1, cols: 1 }];
  if (label.includes('сануз') || label.includes('ванн')) return [{ type: 'bath', x: .12, y: .18, w: .72, h: .58 }];
  if (label.includes('душ')) return [{ type: 'shower', x: .12, y: .18, w: .34, h: .46 }, { type: 'wc', x: .58, y: .19, w: .24, h: .36 }];
  if (label.includes('постир') || label.includes('хоз')) return [{ type: 'laundry', x: .16, y: .22, w: .58, h: .46 }];
  if (label.includes('общий зал')) return [{ type: 'desks', x: .08, y: .16, w: .82, h: .64, rows: room.rows || 2, cols: room.cols || 4 }];
  if (label.includes('переговор')) return [{ type: 'meeting', x: .16, y: .24, w: .68, h: .42 }];
  return [];
};

const drawRoom = (room, m) => {
  const { x, y, w, h } = roomBox(room, m);
  const fill = fills[room.type] || fills.hall;
  const stroke = room.outdoor ? '#b9bec1' : '#2f3133';
  const sw = room.outdoor ? 2.2 : Math.max(2.2, 0.034 * m.s);
  const dash = room.outdoor ? ' stroke-dasharray="8 8"' : '';
  const tile = room.outdoor ? 'url(#tileGrid)' : room.tile ? `url(#tileGrid)` : fill;
  const windows = (room.windows || []).map((side) => {
    if (side === 'top') return `<line x1="${x + w * .2}" y1="${y + sw / 2}" x2="${x + w * .8}" y2="${y + sw / 2}" stroke="#ffffff" stroke-width="${Math.max(7, sw * 1.15)}" stroke-linecap="square"/><line x1="${x + w * .2}" y1="${y + sw / 2}" x2="${x + w * .8}" y2="${y + sw / 2}" stroke="#c4c9cc" stroke-width="1.4"/>`;
    if (side === 'bottom') return `<line x1="${x + w * .2}" y1="${y + h - sw / 2}" x2="${x + w * .8}" y2="${y + h - sw / 2}" stroke="#ffffff" stroke-width="${Math.max(7, sw * 1.15)}" stroke-linecap="square"/><line x1="${x + w * .2}" y1="${y + h - sw / 2}" x2="${x + w * .8}" y2="${y + h - sw / 2}" stroke="#c4c9cc" stroke-width="1.4"/>`;
    if (side === 'left') return `<line x1="${x + sw / 2}" y1="${y + h * .22}" x2="${x + sw / 2}" y2="${y + h * .78}" stroke="#ffffff" stroke-width="${Math.max(7, sw * 1.15)}" stroke-linecap="square"/><line x1="${x + sw / 2}" y1="${y + h * .22}" x2="${x + sw / 2}" y2="${y + h * .78}" stroke="#c4c9cc" stroke-width="1.4"/>`;
    if (side === 'right') return `<line x1="${x + w - sw / 2}" y1="${y + h * .22}" x2="${x + w - sw / 2}" y2="${y + h * .78}" stroke="#ffffff" stroke-width="${Math.max(7, sw * 1.15)}" stroke-linecap="square"/><line x1="${x + w - sw / 2}" y1="${y + h * .22}" x2="${x + w - sw / 2}" y2="${y + h * .78}" stroke="#c4c9cc" stroke-width="1.4"/>`;
    return '';
  }).join('');
  const fixtures = autoFixtures(room).map((fixture) => drawFixture(room, fixture, { x, y, w, h })).join('');
  const fixtureSvg = fixtures ? `<g opacity=".78">${fixtures}</g>` : '';
  const labelSvg = roomLabel(room, { x, y, w, h });
  const patioSvg = drawPatioFurniture(room, { x, y, w, h });

  return `
    <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${tile}" stroke="${stroke}" stroke-width="${sw}"${dash}/>
    ${fixtureSvg}
    ${patioSvg}
    ${labelSvg}
    ${windows}
  `;
};

const drawPlan = (def) => {
  const maxW = 870;
  const maxH = 560;
  const allZones = [...def.rooms, ...(def.outdoor || [])];
  const contentW = Math.max(def.width, ...allZones.map((room) => room.x + room.w));
  const contentH = Math.max(def.height, ...allZones.map((room) => room.y + room.h));
  const s = Math.min(maxW / contentW, maxH / contentH);
  const planW = contentW * s;
  const planH = contentH * s;
  const ox = (W - planW) / 2;
  const oy = 190 + (maxH - planH) / 2;
  const m = { s, ox, oy };
  const outdoor = (def.outdoor || []).map((room) => drawRoom({ ...room, outdoor: true }, m)).join('');
  const rooms = def.rooms.map((room) => drawRoom(room, m)).join('');
  const exteriorWalls = drawExteriorWalls(def.rooms, m);
  const exteriorCorners = drawExteriorCorners(def.rooms, m);
  const windowOpenings = def.rooms.map((room) => drawWindowOpenings(room, m)).join('');
  const doors = def.rooms.map((room) => drawDoor(room, roomBox(room, m), m)).join('');
  const dimStroke = '#c4c8cb';
  const dimText = '#656a6e';
  const leftX = ox - 58;
  const bottomY = oy + planH + 46;
  const bottomDim = `
    <line x1="${ox}" y1="${bottomY}" x2="${ox + planW}" y2="${bottomY}" stroke="${dimStroke}" stroke-width="2"/>
    <line x1="${ox}" y1="${oy + planH}" x2="${ox}" y2="${bottomY + 12}" stroke="${dimStroke}" stroke-width="1.5"/>
    <line x1="${ox + planW}" y1="${oy + planH}" x2="${ox + planW}" y2="${bottomY + 12}" stroke="${dimStroke}" stroke-width="1.5"/>
    <circle cx="${ox}" cy="${bottomY}" r="6" fill="#4b4f52"/>
    <circle cx="${ox + planW}" cy="${bottomY}" r="6" fill="#4b4f52"/>
    <text x="${ox + planW / 2}" y="${bottomY + 30}" font-family="Arial, sans-serif" font-size="18" font-weight="500" fill="${dimText}" text-anchor="middle">${esc(planDimension(def.dimX, def.width))}</text>
  `;
  const leftDim = `
    <line x1="${leftX}" y1="${oy}" x2="${leftX}" y2="${oy + planH}" stroke="${dimStroke}" stroke-width="2"/>
    <line x1="${leftX - 12}" y1="${oy}" x2="${ox}" y2="${oy}" stroke="${dimStroke}" stroke-width="1.5"/>
    <line x1="${leftX - 12}" y1="${oy + planH}" x2="${ox}" y2="${oy + planH}" stroke="${dimStroke}" stroke-width="1.5"/>
    <circle cx="${leftX}" cy="${oy}" r="6" fill="#4b4f52"/>
    <circle cx="${leftX}" cy="${oy + planH}" r="6" fill="#4b4f52"/>
    <text x="${leftX - 10}" y="${oy + planH / 2}" font-family="Arial, sans-serif" font-size="18" font-weight="500" fill="${dimText}" text-anchor="middle" transform="rotate(-90 ${leftX - 10} ${oy + planH / 2})">${esc(planDimension(def.dimY, def.height))}</text>
  `;

  return svg(`
    ${backdrop(def)}
    <g>
      ${leftDim}
      ${bottomDim}
      ${outdoor}
      ${rooms}
      ${exteriorWalls}
      ${exteriorCorners}
      ${windowOpenings}
      ${doors}
    </g>
    <text x="1450" y="842" font-family="Arial, sans-serif" font-size="16" font-weight="600" fill="#c7ccd0" text-anchor="end">${esc(def.code)} · ${esc(def.file)}</text>
  `);
};

const r = (x, y, w, h, label, type, opts = {}) => ({ x, y, w, h, label, type, ...opts });

const definitions = [];
const add = (slug, file, def) => {
  definitions.push({
    slug,
    file,
    code: slug.toUpperCase(),
    ...def,
  });
};

const addHome = (slug, title, area, subtitle, width, height, rooms, outdoor = [], opts = {}) => add(slug, 'plan.png', {
  title, area, subtitle, width, height, rooms, outdoor, ...opts,
});

addHome('h1-01', 'Дом 147 м2 с двумя террасами', '147 м2', '1 этаж', 17.2, 12.4, [
  r(4.1, 0, 3.2, 3.1, 'Спальня', 'bed', { area: 13.56, windows: ['top'], door: 'bottom' }),
  r(7.3, 0, 1.9, 3.1, 'Ванная', 'bath', { area: 7.25, tile: true, door: 'bottom' }),
  r(9.2, 0, 2.0, 3.1, 'Ванная', 'bath', { area: 8.0, tile: true, door: 'bottom' }),
  r(11.2, 0, 3.2, 3.1, 'Спальня', 'bed', { area: 13.71, windows: ['top'], door: 'bottom' }),
  r(14.4, 0, 2.8, 3.1, 'Гардероб', 'service', { area: 5.32, door: 'bottom', fixtures: [{ type: 'wardrobe', x: .08, y: .22, w: .84, h: .36 }] }),
  r(0, 3.1, 2.1, 2.6, 'Гардероб', 'service', { area: 5.91, door: 'right', fixtures: [{ type: 'wardrobe', x: .14, y: .12, w: .64, h: .72 }] }),
  r(2.1, 3.1, 4.0, 3.2, 'Спальня', 'bed', { area: 16.21, windows: ['left'], door: 'top' }),
  r(6.1, 3.1, 2.2, 3.2, 'Холл', 'hall', { area: 7.63, door: 'right' }),
  r(8.3, 3.1, 2.1, 3.2, 'Коридор', 'hall', { area: 9.62, door: 'bottom' }),
  r(10.4, 3.1, 2.6, 2.4, 'Бойлерная', 'service', { area: 8.36, windows: ['right'], door: 'bottom' }),
  r(13.0, 3.1, 4.2, 2.4, 'Кладовая', 'service', { area: 5.89, door: 'left', fixtures: [{ type: 'wardrobe', x: .08, y: .32, w: .84, h: .32 }] }),
  r(4.1, 6.3, 1.7, 2.0, 'Гардероб', 'service', { area: 5.36, door: 'top', fixtures: [{ type: 'wardrobe', x: .16, y: .16, w: .68, h: .48 }] }),
  r(5.8, 6.3, 1.8, 2.0, 'Тамбур', 'hall', { area: 3.45, door: 'right' }),
  r(7.6, 6.3, 2.8, 2.0, 'Холл', 'hall', { area: 7.63, door: 'left' }),
  r(7.6, 8.3, 2.8, 2.0, 'Постирочная', 'service', { area: 5.36, door: 'top' }),
  r(10.4, 5.5, 6.8, 2.3, 'Кухня', 'kitchen', { area: 17.88, windows: ['right'], door: 'left', fixtures: [{ type: 'kitchen' }] }),
  r(10.4, 7.8, 6.8, 4.6, 'Гостиная', 'living', { area: 18.98, windows: ['right', 'bottom'], door: 'right', fixtures: [
    { type: 'sofa', x: .18, y: .54, w: .36, h: .28 },
    { type: 'table', x: .48, y: .18, w: .28, h: .18 },
    { type: 'sofa', x: .54, y: .62, w: .3, h: .24 },
  ] }),
], [
  r(1.6, 8.3, 5.9, 2.4, 'Терраса', 'terrace', { area: 27.4, labelY: .62 }),
  r(17.2, 4.9, 3.3, 5.9, 'Терраса', 'terrace', { area: 37.14, labelY: .28 }),
], { dimX: '20,5 м', dimY: '12,4 м' });

addHome('h1-02', 'Дом 128 м2 с панорамной гостиной', '128 м2', '1 этаж', 15.9, 8.2, [
  r(0, 0, 4.2, 3.2, 'Мастер-спальня', 'bed', { windows: ['top'] }),
  r(4.2, 0, 2.1, 2.1, 'Санузел', 'bath', { tile: true }),
  r(6.3, 0, 2.2, 2.1, 'Гардероб', 'service', { fixtures: [{ type: 'wardrobe', x: .12, y: .18, w: .76, h: .46 }] }),
  r(8.5, 0, 7.4, 5.4, 'Панорамная гостиная', 'living', { windows: ['top', 'right', 'bottom'] }),
  r(0, 3.2, 3.8, 3.2, 'Спальня', 'bed', { windows: ['left'] }),
  r(3.8, 3.2, 3.1, 3.2, 'Спальня', 'bed'),
  r(6.3, 2.1, 2.2, 2, 'Котельная', 'service'),
  r(6.9, 4.1, 1.6, 2.3, 'Санузел', 'bath', { tile: true }),
  r(3.8, 6.4, 4.7, 1.6, 'Прихожая / холл', 'hall'),
], [r(10.1, 5.4, 4.8, 2, 'Панорамная терраса', 'terrace')], { dimX: '15,9 м', dimY: '8,2 м' });

addHome('h1-03', 'L-образный дом 145 м2', '145 м2', '1 этаж', 14.6, 10.2, [
  r(0, 0, 3.2, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(3.2, 0, 3.3, 3.1, 'Мастер-спальня', 'bed', { windows: ['top'] }),
  r(6.5, 0, 6.6, 4.7, 'Кухня-гостиная', 'living', { windows: ['top', 'right'] }),
  r(0, 3.1, 3.2, 3.2, 'Спальня', 'bed', { windows: ['left'] }),
  r(3.2, 3.1, 3.3, 3.2, 'Холл', 'hall'),
  r(6.5, 4.7, 2.2, 2.4, 'Санузел', 'bath', { tile: true }),
  r(0, 6.3, 3.2, 3.2, 'Спальня', 'bed', { windows: ['left', 'bottom'] }),
  r(3.2, 6.3, 2.1, 2.2, 'Санузел', 'bath', { tile: true }),
  r(5.3, 6.3, 2.4, 3.2, 'Постирочная', 'service'),
  r(8.7, 4.7, 2.6, 2.4, 'Котельная', 'service'),
], [r(7.7, 7.1, 5.2, 2.6, 'Внутренняя терраса', 'terrace')], { dimX: '14,6 м', dimY: '10,2 м' });

addHome('b1-01', 'Кирпичный дом 120 м2', '120 м2', '1 этаж', 14.4, 8.8, [
  r(0, 0, 3.5, 3.2, 'Спальня', 'bed', { windows: ['top'] }),
  r(3.5, 0, 2.2, 2.4, 'Санузел', 'bath', { tile: true }),
  r(5.7, 0, 3.3, 3.2, 'Спальня', 'bed', { windows: ['top'] }),
  r(9, 0, 5.4, 5.8, 'Кухня-гостиная', 'living', { windows: ['top', 'right'] }),
  r(0, 3.2, 3.5, 3.2, 'Спальня', 'bed', { windows: ['left'] }),
  r(3.5, 2.4, 3.2, 4, 'Холл', 'hall'),
  r(6.7, 3.2, 2.3, 2.6, 'Котельная', 'service'),
  r(3.5, 6.4, 3.2, 2, 'Тамбур', 'hall'),
], [r(9.4, 5.8, 4.2, 1.7, 'Крыльцо', 'terrace')]);

addHome('b1-02', 'Дом 138 м2 с эркером', '138 м2', '1 этаж', 15.6, 9, [
  r(0, 0, 3.7, 3.2, 'Мастер-спальня', 'bed', { windows: ['top'] }),
  r(3.7, 0, 2.1, 2.1, 'Санузел', 'bath', { tile: true }),
  r(5.8, 0, 3.1, 3.2, 'Кабинет', 'work', { windows: ['top'] }),
  r(8.9, 0, 6.7, 5.5, 'Гостиная с эркером', 'living', { windows: ['top', 'right'] }),
  r(0, 3.2, 3.6, 3.1, 'Спальня', 'bed', { windows: ['left'] }),
  r(3.6, 2.1, 3.2, 4.2, 'Холл', 'hall'),
  r(6.8, 3.2, 2.1, 2.3, 'Санузел', 'bath', { tile: true }),
  r(0, 6.3, 3.6, 2.4, 'Спальня', 'bed', { windows: ['bottom'] }),
  r(3.6, 6.3, 5.3, 1.9, 'Тамбур / гардероб', 'hall'),
], [r(12.2, 5.5, 2.8, 1.7, 'Эркер', 'terrace')]);

addHome('b1-03', 'Кирпичный дом 155 м2 с террасой', '155 м2', '1 этаж', 16.2, 9.7, [
  r(0, 0, 3.4, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(3.4, 0, 3.2, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(6.6, 0, 2.2, 2.4, 'Санузел', 'bath', { tile: true }),
  r(8.8, 0, 7.4, 5.7, 'Кухня-гостиная', 'living', { windows: ['top', 'right'] }),
  r(0, 3.1, 3.4, 3.4, 'Мастер-спальня', 'bed', { windows: ['left'] }),
  r(3.4, 3.1, 3.2, 3.4, 'Спальня', 'bed'),
  r(6.6, 2.4, 2.2, 2.7, 'Санузел', 'bath', { tile: true }),
  r(3.4, 6.5, 3.2, 2.5, 'Холл', 'hall'),
  r(6.6, 5.1, 2.2, 2.2, 'Котельная', 'service'),
], [r(9.1, 5.7, 5.8, 2.3, 'Большая терраса', 'terrace')]);

addHome('fam-01', 'Коттедж 150 м2 для семьи', '150 м2', '1 этаж', 15.4, 9.4, [
  r(0, 0, 3.4, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(3.4, 0, 3.1, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(6.5, 0, 2.2, 2.4, 'Санузел', 'bath', { tile: true }),
  r(8.7, 0, 6.7, 5.8, 'Кухня-гостиная', 'living', { windows: ['top', 'right'] }),
  r(0, 3.1, 3.4, 3.2, 'Спальня', 'bed', { windows: ['left'] }),
  r(3.4, 3.1, 3.1, 3.2, 'Спальня', 'bed'),
  r(6.5, 2.4, 2.2, 2.3, 'Санузел', 'bath', { tile: true }),
  r(3.4, 6.3, 3.1, 2.3, 'Холл', 'hall'),
  r(6.5, 4.7, 2.2, 2.2, 'Кладовая', 'service'),
], [r(9.1, 5.8, 4.8, 2.1, 'Семейная терраса', 'terrace')]);

addHome('fam-02', 'Коттедж 170 м2 со вторым светом', '170 м2', '1 этаж', 16.2, 9.6, [
  r(0, 0, 3.8, 3.3, 'Мастер-спальня', 'bed', { windows: ['top'] }),
  r(3.8, 0, 2.3, 2.3, 'Санузел', 'bath', { tile: true }),
  r(6.1, 0, 3.2, 3.3, 'Кабинет', 'work', { windows: ['top'] }),
  r(9.3, 0, 6.9, 5.9, 'Гостиная второй свет', 'living', { windows: ['top', 'right'] }),
  r(0, 3.3, 3.6, 3.1, 'Спальня', 'bed', { windows: ['left'] }),
  r(3.6, 3.3, 2.5, 3.1, 'Спальня', 'bed'),
  r(6.1, 3.3, 3.2, 2.6, 'Холл / лестница', 'hall', { fixtures: [{ type: 'stairs', x: .24, y: .16, w: .5, h: .64 }] }),
  r(3.6, 6.4, 2.5, 2.1, 'Санузел', 'bath', { tile: true }),
  r(6.1, 5.9, 3.2, 2.2, 'Котельная', 'service'),
], [r(10.2, 5.9, 4.8, 2.1, 'Терраса', 'terrace')]);

addHome('fam-03', 'Коттедж 185 м2 с гостевой комнатой', '185 м2', '1 этаж', 17, 10, [
  r(0, 0, 3.3, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(3.3, 0, 3.2, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(6.5, 0, 3.1, 3.1, 'Гостевая', 'bed', { windows: ['top'] }),
  r(9.6, 0, 7.4, 5.8, 'Кухня-гостиная', 'living', { windows: ['top', 'right'] }),
  r(0, 3.1, 3.3, 3.3, 'Мастер-спальня', 'bed', { windows: ['left'] }),
  r(3.3, 3.1, 3.2, 3.3, 'Спальня', 'bed'),
  r(6.5, 3.1, 2.2, 2.3, 'Санузел', 'bath', { tile: true }),
  r(8.7, 3.1, .9, 2.3, 'Холл', 'hall'),
  r(3.3, 6.4, 3.2, 2.5, 'Постирочная', 'service'),
  r(6.5, 5.4, 3.1, 3.5, 'Холл / кладовая', 'hall'),
], [r(10, 5.8, 5.7, 2.4, 'Терраса', 'terrace')]);

const addTwoFloor = (slug, title, area, subtitle, width, height, floor1, floor2, outdoor1 = [], outdoor2 = [], opts = {}) => {
  add(slug, 'plan-1.png', { title, area, subtitle, level: '1 этаж', width, height, rooms: floor1, outdoor: outdoor1, ...opts });
  add(slug, 'plan-2.png', { title, area, subtitle, level: '2 этаж', width, height, rooms: floor2, outdoor: outdoor2, ...opts });
};

const floorOneBase = [
  r(0, 0, 2.2, 2.2, 'Кабинет', 'work', { windows: ['top'] }),
  r(2.2, 0, 1.8, 2.2, 'Санузел', 'bath', { tile: true }),
  r(4, 0, 2, 2.2, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .18, y: .13, w: .64, h: .72 }] }),
  r(0, 2.2, 2.8, 2.4, 'Холл', 'hall'),
  r(2.8, 2.2, 3.2, 2.4, 'Котельная', 'service'),
  r(0, 4.6, 6, 5.2, 'Кухня-гостиная', 'living', { windows: ['left', 'bottom', 'right'] }),
];

const floorTwoBase = [
  r(0, 0, 3, 3.2, 'Мастер-спальня', 'bed', { windows: ['top'] }),
  r(3, 0, 3, 3.2, 'Спальня', 'bed', { windows: ['top'] }),
  r(0, 3.2, 2.1, 2.2, 'Санузел', 'bath', { tile: true }),
  r(2.1, 3.2, 1.8, 2.2, 'Гардероб', 'service', { fixtures: [{ type: 'wardrobe', x: .16, y: .18, w: .68, h: .5 }] }),
  r(3.9, 3.2, 2.1, 2.2, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .18, y: .13, w: .64, h: .72 }] }),
  r(0, 5.4, 3, 3.1, 'Спальня', 'bed', { windows: ['left', 'bottom'] }),
  r(3, 5.4, 3, 3.1, 'Холл', 'hall'),
];

addTwoFloor('h2-01', 'Дом 117 м2 с террасой и балконом', '117 м2', 'терраса и балкон', 10.9, 8.2, [
  r(0, 0, 2.2, 2.1, 'Тамбур', 'hall'),
  r(2.2, 0, 1.7, 2.1, 'Санузел', 'bath', { tile: true }),
  r(3.9, 0, 2.1, 2.1, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .18, y: .13, w: .64, h: .72 }] }),
  r(6, 0, 2.1, 2.1, 'Котельная', 'service', { windows: ['top'] }),
  r(8.1, 0, 2.8, 2.1, 'Кабинет / гостевая', 'work', { windows: ['top'] }),
  r(0, 2.1, 3.2, 5.4, 'Холл / хранение', 'hall'),
  r(3.2, 2.1, 7.7, 5.4, 'Кухня-гостиная', 'living', { windows: ['right', 'bottom'] }),
], [
  r(0, 0, 3.2, 3.1, 'Мастер-спальня', 'bed', { windows: ['top'] }),
  r(3.2, 0, 2.8, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(6, 0, 2.8, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(8.8, 0, 2.1, 3.1, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .18, y: .16, w: .64, h: .64 }] }),
  r(0, 3.1, 2.2, 2.2, 'Санузел', 'bath', { tile: true }),
  r(2.2, 3.1, 2.1, 2.2, 'Гардероб', 'service', { fixtures: [{ type: 'wardrobe', x: .16, y: .18, w: .68, h: .5 }] }),
  r(4.3, 3.1, 4.5, 2.2, 'Холл', 'hall'),
], [r(4, 7.5, 5.2, 1.4, 'Терраса', 'terrace')], [r(6.2, 5.3, 3.4, 1.3, 'Балкон', 'terrace')], { dimX: '10,9 м', dimY: '8,2 м' });

addTwoFloor('h2-02', 'Дом 174 м2 с четырьмя спальнями', '174 м2', '4 спальни и балконы', 14.1, 8.6, [
  r(0, 0, 3.2, 2.5, 'Кабинет', 'work', { windows: ['top'] }),
  r(3.2, 0, 2, 2.5, 'Санузел', 'bath', { tile: true }),
  r(5.2, 0, 2.2, 2.5, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .2, y: .13, w: .6, h: .72 }] }),
  r(7.4, 0, 2.4, 2.5, 'Котельная', 'service', { windows: ['top'] }),
  r(9.8, 0, 4.3, 2.5, 'Кухня', 'kitchen', { windows: ['top', 'right'] }),
  r(0, 2.5, 5.2, 5.5, 'Холл / гардероб', 'hall'),
  r(5.2, 2.5, 8.9, 5.5, 'Гостиная-столовая', 'living', { windows: ['right', 'bottom'] }),
], [
  r(0, 0, 3.2, 3.1, 'Мастер-спальня', 'bed', { windows: ['top'] }),
  r(3.2, 0, 3, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(6.2, 0, 3, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(9.2, 0, 3.1, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(12.3, 0, 1.8, 3.1, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .18, y: .16, w: .64, h: .64 }] }),
  r(0, 3.1, 2.2, 2.3, 'Санузел', 'bath', { tile: true }),
  r(2.2, 3.1, 2.2, 2.3, 'Постирочная', 'service'),
  r(4.4, 3.1, 4.8, 2.3, 'Холл', 'hall'),
], [r(6.2, 8, 5.8, 1.4, 'Терраса', 'terrace')], [r(.6, 5.4, 2.8, 1.2, 'Балкон', 'terrace'), r(9.2, 5.4, 2.8, 1.2, 'Балкон', 'terrace')], { dimX: '14,1 м', dimY: '8,6 м' });

addTwoFloor('h2-03', 'Дом 235 м2 с террасой и балконом', '235 м2', 'мастер-спальня', 15.9, 8.9, [
  r(0, 0, 3.3, 2.7, 'Кабинет', 'work', { windows: ['top'] }),
  r(3.3, 0, 2.2, 2.7, 'Санузел', 'bath', { tile: true }),
  r(5.5, 0, 2.4, 2.7, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .2, y: .13, w: .6, h: .72 }] }),
  r(7.9, 0, 2.5, 2.7, 'Котельная', 'service', { windows: ['top'] }),
  r(10.4, 0, 5.5, 2.7, 'Кухня', 'kitchen', { windows: ['top', 'right'] }),
  r(0, 2.7, 5.5, 5.5, 'Прихожая / хранение', 'hall'),
  r(5.5, 2.7, 10.4, 5.5, 'Большая гостиная', 'living', { windows: ['right', 'bottom'] }),
], [
  r(0, 0, 3.7, 3.2, 'Мастер-спальня', 'bed', { windows: ['top'] }),
  r(3.7, 0, 2.2, 3.2, 'Гардероб', 'service', { fixtures: [{ type: 'wardrobe', x: .16, y: .18, w: .68, h: .5 }] }),
  r(5.9, 0, 2.2, 3.2, 'Санузел', 'bath', { tile: true }),
  r(8.1, 0, 2.8, 3.2, 'Спальня', 'bed', { windows: ['top'] }),
  r(10.9, 0, 2.7, 3.2, 'Спальня', 'bed', { windows: ['top'] }),
  r(13.6, 0, 2.3, 3.2, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .2, y: .13, w: .6, h: .72 }] }),
  r(0, 3.2, 3.7, 2.7, 'Спальня', 'bed', { windows: ['left'] }),
  r(3.7, 3.2, 2.2, 2.7, 'Санузел', 'bath', { tile: true }),
  r(5.9, 3.2, 2.2, 2.7, 'Постирочная', 'service'),
  r(8.1, 3.2, 5.5, 2.7, 'Семейный холл', 'hall'),
], [r(7, 8.2, 7.2, 1.5, 'Терраса', 'terrace')], [r(8.2, 5.9, 4.8, 1.3, 'Балкон', 'terrace')], { dimX: '15,9 м', dimY: '8,9 м' });

addTwoFloor('b2-01', 'Кирпичный дом 180 м2', '180 м2', 'классический фасад', 9.2, 8.9, [
  r(0, 0, 2.4, 2.4, 'Гостевая', 'bed', { windows: ['top'] }),
  r(2.4, 0, 1.9, 2.4, 'Санузел', 'bath', { tile: true }),
  r(4.3, 0, 2.1, 2.4, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .2, y: .13, w: .6, h: .72 }] }),
  r(6.4, 0, 2.8, 2.4, 'Котельная', 'service', { windows: ['top'] }),
  r(0, 2.4, 9.2, 5.8, 'Кухня-гостиная', 'living', { windows: ['left', 'right', 'bottom'] }),
], floorTwoBase, [r(1.2, 8.2, 6.8, 1.4, 'Терраса', 'terrace')]);

addTwoFloor('b2-02', 'Дом 210 м2 с гаражной зоной', '210 м2', 'хозблок и спальни', 11.2, 9, [
  r(0, 0, 3.4, 3.3, 'Гаражная зона', 'garage', { windows: ['top'] }),
  r(3.4, 0, 2.2, 2.2, 'Хозблок', 'service'),
  r(5.6, 0, 2.1, 2.2, 'Санузел', 'bath', { tile: true }),
  r(7.7, 0, 3.5, 2.2, 'Кабинет', 'work', { windows: ['top'] }),
  r(3.4, 2.2, 2.2, 2.8, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .2, y: .13, w: .6, h: .72 }] }),
  r(5.6, 2.2, 5.6, 5.7, 'Кухня-гостиная', 'living', { windows: ['right', 'bottom'] }),
  r(0, 3.3, 3.4, 4.6, 'Холл', 'hall'),
], [
  r(0, 0, 3.2, 3.1, 'Мастер-спальня', 'bed', { windows: ['top'] }),
  r(3.2, 0, 2.7, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(5.9, 0, 2.7, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(8.6, 0, 2.6, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(0, 3.1, 2.2, 2.3, 'Санузел', 'bath', { tile: true }),
  r(2.2, 3.1, 2.2, 2.3, 'Гардероб', 'service'),
  r(4.4, 3.1, 2.2, 2.3, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .2, y: .13, w: .6, h: .72 }] }),
  r(6.6, 3.1, 4.6, 2.3, 'Холл', 'hall'),
], [r(5.9, 7.9, 4.2, 1.5, 'Терраса', 'terrace')]);

addTwoFloor('b2-03', 'Классический дом 240 м2', '240 м2', '5 спален и кабинет', 11.5, 9.4, [
  r(0, 0, 2.8, 2.7, 'Кабинет', 'work', { windows: ['top'] }),
  r(2.8, 0, 2.2, 2.7, 'Санузел', 'bath', { tile: true }),
  r(5, 0, 2.4, 2.7, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .2, y: .13, w: .6, h: .72 }] }),
  r(7.4, 0, 4.1, 2.7, 'Гостевая', 'bed', { windows: ['top'] }),
  r(0, 2.7, 11.5, 6, 'Кухня-гостиная', 'living', { windows: ['left', 'right', 'bottom'] }),
], [
  r(0, 0, 3, 3.1, 'Мастер-спальня', 'bed', { windows: ['top'] }),
  r(3, 0, 2.8, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(5.8, 0, 2.8, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(8.6, 0, 2.9, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(0, 3.1, 2.4, 2.3, 'Санузел', 'bath', { tile: true }),
  r(2.4, 3.1, 2.2, 2.3, 'Санузел', 'bath', { tile: true }),
  r(4.6, 3.1, 2.3, 2.3, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .2, y: .13, w: .6, h: .72 }] }),
  r(6.9, 3.1, 4.6, 2.3, 'Холл', 'hall'),
], [r(1.4, 8.7, 8.5, 1.5, 'Терраса', 'terrace')]);

addTwoFloor('gar-01', 'Дом 136 м2 с гаражом и террасой', '136 м2', 'гараж 1 авто', 12.8, 8.4, [
  r(0, 0, 3.7, 4.8, 'Гараж', 'garage', { windows: ['top'] }),
  r(3.7, 0, 2.1, 2.4, 'Котельная', 'service'),
  r(5.8, 0, 1.9, 2.4, 'Санузел', 'bath', { tile: true }),
  r(7.7, 0, 2.1, 2.4, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .2, y: .13, w: .6, h: .72 }] }),
  r(9.8, 0, 3, 2.4, 'Кухня', 'kitchen', { windows: ['top', 'right'] }),
  r(0, 4.8, 3.7, 3, 'Прихожая / хранение', 'hall'),
  r(3.7, 2.4, 9.1, 5.4, 'Гостиная-столовая', 'living', { windows: ['right', 'bottom'] }),
], [
  r(0, 0, 3.2, 3.1, 'Мастер-спальня', 'bed', { windows: ['top'] }),
  r(3.2, 0, 3, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(6.2, 0, 3, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(9.2, 0, 3.6, 3.1, 'Лестница / холл', 'hall', { fixtures: [{ type: 'stairs', x: .25, y: .16, w: .48, h: .64 }] }),
  r(0, 3.1, 2.2, 2.2, 'Санузел', 'bath', { tile: true }),
  r(2.2, 3.1, 2.2, 2.2, 'Гардероб', 'service'),
  r(4.4, 3.1, 4.8, 2.2, 'Холл', 'hall'),
], [r(6.5, 7.8, 4.8, 1.4, 'Терраса', 'terrace')], [], { dimX: '12,8 м', dimY: '8,4 м' });

addTwoFloor('gar-02', 'Дом 193 м2 с гаражом и плоской кровлей', '193 м2', 'гараж и кровля-терраса', 15.1, 8.7, [
  r(0, 0, 3.9, 4.9, 'Гараж', 'garage', { windows: ['top'] }),
  r(3.9, 0, 2.2, 2.5, 'Котельная', 'service'),
  r(6.1, 0, 2, 2.5, 'Санузел', 'bath', { tile: true }),
  r(8.1, 0, 2.2, 2.5, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .2, y: .13, w: .6, h: .72 }] }),
  r(10.3, 0, 4.8, 2.5, 'Кабинет', 'work', { windows: ['top', 'right'] }),
  r(0, 4.9, 4.2, 3.1, 'Прихожая / склад', 'hall'),
  r(4.2, 2.5, 10.9, 5.5, 'Кухня-гостиная', 'living', { windows: ['right', 'bottom'] }),
], [
  r(0, 0, 3.6, 3.2, 'Мастер-спальня', 'bed', { windows: ['top'] }),
  r(3.6, 0, 2.2, 3.2, 'Гардероб', 'service', { fixtures: [{ type: 'wardrobe', x: .16, y: .18, w: .68, h: .5 }] }),
  r(5.8, 0, 2.2, 3.2, 'Санузел', 'bath', { tile: true }),
  r(8, 0, 3, 3.2, 'Спальня', 'bed', { windows: ['top'] }),
  r(11, 0, 2.9, 3.2, 'Спальня', 'bed', { windows: ['top'] }),
  r(13.9, 0, 1.2, 3.2, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .08, y: .16, w: .84, h: .64 }] }),
  r(0, 3.2, 3.6, 2.4, 'Холл', 'hall'),
  r(3.6, 3.2, 4.4, 2.4, 'Семейная зона', 'living', { windows: ['bottom'] }),
], [r(5.4, 8, 5.8, 1.4, 'Терраса', 'terrace')], [r(8, 5.6, 5.8, 1.6, 'Кровля-терраса', 'terrace')], { dimX: '15,1 м', dimY: '8,7 м' });

addTwoFloor('gar-03', 'Дом 218 м2 с гаражом и мастер-спальней', '218 м2', 'гараж и мастерская', 16.7, 8.8, [
  r(0, 0, 3.8, 4.6, 'Гараж', 'garage', { windows: ['top'] }),
  r(3.8, 0, 2.7, 4.6, 'Мастерская', 'work', { fixtures: [{ type: 'desks', x: .1, y: .2, w: .75, h: .5, rows: 1, cols: 2 }], windows: ['top'] }),
  r(6.5, 0, 2.2, 2.4, 'Котельная', 'service'),
  r(8.7, 0, 2.1, 2.4, 'Санузел', 'bath', { tile: true }),
  r(10.8, 0, 2.2, 2.4, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .2, y: .13, w: .6, h: .72 }] }),
  r(13, 0, 3.7, 2.4, 'Гостевая', 'bed', { windows: ['top', 'right'] }),
  r(0, 4.6, 6.5, 3.5, 'Прихожая / хранение', 'hall'),
  r(6.5, 2.4, 10.2, 5.7, 'Каминная гостиная', 'living', { windows: ['right', 'bottom'] }),
], [
  r(0, 0, 3.7, 3.2, 'Мастер-спальня', 'bed', { windows: ['top'] }),
  r(3.7, 0, 2.2, 3.2, 'Гардероб', 'service', { fixtures: [{ type: 'wardrobe', x: .16, y: .18, w: .68, h: .5 }] }),
  r(5.9, 0, 2.2, 3.2, 'Санузел', 'bath', { tile: true }),
  r(8.1, 0, 2.8, 3.2, 'Спальня', 'bed', { windows: ['top'] }),
  r(10.9, 0, 2.8, 3.2, 'Спальня', 'bed', { windows: ['top'] }),
  r(13.7, 0, 3, 3.2, 'Спальня', 'bed', { windows: ['top'] }),
  r(0, 3.2, 2.3, 2.4, 'Санузел', 'bath', { tile: true }),
  r(2.3, 3.2, 2.2, 2.4, 'Постирочная', 'service'),
  r(4.5, 3.2, 2.3, 2.4, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .2, y: .13, w: .6, h: .72 }] }),
  r(6.8, 3.2, 7.4, 2.4, 'Семейный холл', 'hall'),
], [r(8.1, 8.1, 5.4, 1.4, 'Терраса', 'terrace')], [], { dimX: '16,7 м', dimY: '8,8 м' });

addTwoFloor('town-01', 'Таунхаус 95 м2', '95 м2', 'секция', 5.4, 10.5, [
  r(0, 0, 2.1, 2.2, 'Прихожая', 'hall'),
  r(2.1, 0, 1.5, 2.2, 'Санузел', 'bath', { tile: true }),
  r(3.6, 0, 1.8, 2.2, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .14, y: .12, w: .7, h: .72 }] }),
  r(0, 2.2, 5.4, 6.8, 'Кухня-гостиная', 'living', { windows: ['left', 'right', 'bottom'] }),
], [
  r(0, 0, 2.7, 3.4, 'Спальня', 'bed', { windows: ['top'] }),
  r(2.7, 0, 2.7, 3.4, 'Спальня', 'bed', { windows: ['top'] }),
  r(0, 3.4, 1.8, 2.2, 'Санузел', 'bath', { tile: true }),
  r(1.8, 3.4, 1.8, 2.2, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .14, y: .12, w: .7, h: .72 }] }),
  r(3.6, 3.4, 1.8, 2.2, 'Гардероб', 'service'),
], [r(.6, 9, 4.2, 1.4, 'Дворик', 'terrace')]);

addTwoFloor('town-02', 'Таунхаус 120 м2 для семьи', '120 м2', 'семейная секция', 6.2, 11, [
  r(0, 0, 2.2, 2.2, 'Прихожая', 'hall'),
  r(2.2, 0, 1.7, 2.2, 'Санузел', 'bath', { tile: true }),
  r(3.9, 0, 2.3, 2.2, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .16, y: .12, w: .68, h: .72 }] }),
  r(0, 2.2, 6.2, 7.1, 'Кухня-гостиная', 'living', { windows: ['left', 'right', 'bottom'] }),
], [
  r(0, 0, 3.1, 3.3, 'Мастер-спальня', 'bed', { windows: ['top'] }),
  r(3.1, 0, 3.1, 3.3, 'Детская', 'bed', { windows: ['top'] }),
  r(0, 3.3, 2.3, 3, 'Детская', 'bed', { windows: ['left'] }),
  r(2.3, 3.3, 1.9, 2.2, 'Санузел', 'bath', { tile: true }),
  r(4.2, 3.3, 2, 2.2, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .16, y: .12, w: .68, h: .72 }] }),
], [r(.7, 9.3, 4.8, 1.4, 'Дворик', 'terrace')]);

addTwoFloor('town-03', 'Таунхаус 135 м2 с кабинетом', '135 м2', 'кабинет и 3 спальни', 6.6, 11.2, [
  r(0, 0, 2.1, 2.2, 'Кабинет', 'work', { windows: ['top'] }),
  r(2.1, 0, 1.7, 2.2, 'Санузел', 'bath', { tile: true }),
  r(3.8, 0, 2.8, 2.2, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .18, y: .12, w: .64, h: .72 }] }),
  r(0, 2.2, 6.6, 7.2, 'Кухня-гостиная', 'living', { windows: ['left', 'right', 'bottom'] }),
], [
  r(0, 0, 3.3, 3.2, 'Мастер-спальня', 'bed', { windows: ['top'] }),
  r(3.3, 0, 3.3, 3.2, 'Спальня', 'bed', { windows: ['top'] }),
  r(0, 3.2, 2.4, 3, 'Спальня', 'bed', { windows: ['left'] }),
  r(2.4, 3.2, 2.1, 2.2, 'Санузел', 'bath', { tile: true }),
  r(4.5, 3.2, 2.1, 2.2, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .18, y: .12, w: .64, h: .72 }] }),
], [r(.7, 9.4, 5.2, 1.4, 'Дворик', 'terrace')]);

const addApartment = (slug, title, area, rooms, width, height, subtitle = 'квартира') => addHome(slug, title, area, subtitle, width, height, rooms, [], { note: 'План ремонта: помещения, мебель и мокрые зоны' });

addApartment('apt-01', 'Ремонт квартиры 45 м2', '45 м2', [
  r(0, 0, 2.4, 2.2, 'Прихожая', 'hall'),
  r(2.4, 0, 2, 2.2, 'Санузел', 'bath', { tile: true }),
  r(4.4, 0, 4.2, 3.4, 'Кухня', 'kitchen', { windows: ['top'] }),
  r(0, 2.2, 4.4, 4.2, 'Спальня', 'bed', { windows: ['left', 'bottom'] }),
  r(4.4, 3.4, 4.2, 3, 'Гостиная', 'living', { windows: ['right', 'bottom'] }),
], 8.6, 6.4);

addApartment('apt-02', 'Ремонт квартиры 72 м2', '72 м2', [
  r(0, 0, 2.4, 2.3, 'Прихожая', 'hall'),
  r(2.4, 0, 2.1, 2.3, 'Санузел', 'bath', { tile: true }),
  r(4.5, 0, 3.2, 3.2, 'Спальня', 'bed', { windows: ['top'] }),
  r(7.7, 0, 3.2, 3.2, 'Спальня', 'bed', { windows: ['top'] }),
  r(0, 2.3, 4.5, 4.9, 'Холл / хранение', 'hall'),
  r(4.5, 3.2, 6.4, 4, 'Кухня-гостиная', 'living', { windows: ['right', 'bottom'] }),
], 10.9, 7.2);

addApartment('apt-03', 'Ремонт квартиры 95 м2', '95 м2', [
  r(0, 0, 2.6, 2.4, 'Прихожая', 'hall'),
  r(2.6, 0, 2.2, 2.4, 'Санузел', 'bath', { tile: true }),
  r(4.8, 0, 3.2, 3.2, 'Спальня', 'bed', { windows: ['top'] }),
  r(8, 0, 3.2, 3.2, 'Спальня', 'bed', { windows: ['top'] }),
  r(0, 2.4, 3.2, 3.3, 'Мастер-спальня', 'bed', { windows: ['left'] }),
  r(3.2, 2.4, 1.8, 2.2, 'Санузел', 'bath', { tile: true }),
  r(5, 3.2, 6.2, 4.4, 'Кухня-гостиная', 'living', { windows: ['right', 'bottom'] }),
  r(0, 5.7, 5, 1.9, 'Холл / гардероб', 'hall'),
], 11.2, 7.6);

addHome('fin-01', 'Отделка дома 120 м2', '120 м2', 'дом', 14, 8.8, [
  r(0, 0, 3.4, 3.2, 'Спальня', 'bed', { windows: ['top'] }),
  r(3.4, 0, 3.2, 3.2, 'Спальня', 'bed', { windows: ['top'] }),
  r(6.6, 0, 2.1, 2.3, 'Санузел', 'bath', { tile: true }),
  r(8.7, 0, 5.3, 5.5, 'Кухня-гостиная', 'living', { windows: ['right', 'top'] }),
  r(0, 3.2, 3.4, 3.2, 'Спальня', 'bed', { windows: ['left'] }),
  r(3.4, 3.2, 3.2, 3.2, 'Холл', 'hall'),
  r(6.6, 2.3, 2.1, 2.4, 'Котельная', 'service'),
], [r(9, 5.5, 4.3, 1.8, 'Терраса', 'terrace')], { note: 'План отделки: комнаты, мокрые зоны и чистовые покрытия' });

addHome('fin-02', 'Отделка дома 160 м2', '160 м2', 'дом с лестницей', 10.5, 9.5, [
  r(0, 0, 3.1, 3, 'Спальня', 'bed', { windows: ['top'] }),
  r(3.1, 0, 2.1, 2.3, 'Санузел', 'bath', { tile: true }),
  r(5.2, 0, 2.2, 2.3, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .2, y: .13, w: .6, h: .72 }] }),
  r(7.4, 0, 3.1, 3, 'Спальня', 'bed', { windows: ['top'] }),
  r(0, 3, 2.8, 3, 'Спальня', 'bed', { windows: ['left'] }),
  r(2.8, 2.3, 2.4, 3.7, 'Холл', 'hall'),
  r(5.2, 2.3, 5.3, 5.5, 'Кухня-гостиная', 'living', { windows: ['right', 'bottom'] }),
  r(0, 6, 2.8, 2.5, 'Санузел', 'bath', { tile: true }),
  r(2.8, 6, 2.4, 2.5, 'Постирочная', 'service'),
], [r(5.8, 7.8, 3.9, 1.5, 'Терраса', 'terrace')], { note: 'План отделки: лестница, теплые полы и мокрые зоны' });

addHome('fin-03', 'Отделка дома 210 м2', '210 м2', '2 этажа', 15.8, 8.8, [
  r(0, 0, 2.8, 2.6, '1 этаж: кабинет', 'work', { windows: ['top'] }),
  r(2.8, 0, 2.1, 2.6, 'Санузел', 'bath', { tile: true }),
  r(4.9, 0, 2.2, 2.6, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .2, y: .13, w: .6, h: .72 }] }),
  r(0, 2.6, 7.1, 5.6, '1 этаж: кухня-гостиная', 'living', { windows: ['left', 'bottom'] }),
  r(7.8, 0, 3, 3.1, '2 этаж: мастер', 'bed', { windows: ['top'] }),
  r(10.8, 0, 2.5, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(13.3, 0, 2.5, 3.1, 'Спальня', 'bed', { windows: ['top'] }),
  r(7.8, 3.1, 2, 2.2, 'Санузел', 'bath', { tile: true }),
  r(9.8, 3.1, 2, 2.2, 'Санузел', 'bath', { tile: true }),
  r(11.8, 3.1, 2.2, 2.2, 'Лестница', 'hall', { fixtures: [{ type: 'stairs', x: .2, y: .13, w: .6, h: .72 }] }),
  r(14, 3.1, 1.8, 2.2, 'Холл', 'hall'),
  r(7.8, 5.3, 3.2, 2.8, 'Спальня', 'bed', { windows: ['bottom'] }),
  r(11, 5.3, 4.8, 2.8, 'Постирочная / хранение', 'service'),
], [r(1.2, 8.2, 5.4, 1.2, 'Терраса', 'terrace')], { note: 'Комбинированный план отделки: 1 и 2 этаж в одной карточке' });

const addSmallRoom = (slug, title, area, width, height, rooms) => addHome(slug, title, area, 'мебель и раскладка', width, height, rooms, [], { note: 'План помещения: сантехника, мебель и рабочие зоны' });

addSmallRoom('bath-01', 'Санузел 4 м2', '4 м2', 2.2, 1.8, [
  r(0, 0, .9, 1.8, 'Душ', 'bath', { tile: true, fixtures: [{ type: 'shower', x: .14, y: .12, w: .68, h: .56 }] }),
  r(.9, 0, .65, .9, 'Унитаз', 'bath', { tile: true, fixtures: [{ type: 'wc', x: .23, y: .18, w: .5, h: .56 }] }),
  r(1.55, 0, .65, .9, 'Раковина', 'bath', { tile: true, fixtures: [{ type: 'bath', x: .1, y: .14, w: .7, h: .45 }] }),
  r(.9, .9, 1.3, .9, 'Стиральная зона', 'service', { fixtures: [{ type: 'laundry', x: .18, y: .16, w: .62, h: .52 }] }),
]);

addSmallRoom('bath-02', 'Ванная 6 м2', '6 м2', 3, 2, [
  r(0, 0, 1.55, 1, 'Ванна', 'bath', { tile: true, fixtures: [{ type: 'bath', x: .08, y: .15, w: .72, h: .55 }] }),
  r(1.55, 0, .75, 1, 'Инсталляция', 'bath', { tile: true, fixtures: [{ type: 'wc', x: .2, y: .18, w: .56, h: .58 }] }),
  r(2.3, 0, .7, 1, 'Тумба', 'bath', { tile: true, fixtures: [{ type: 'bath', x: .12, y: .2, w: .68, h: .42 }] }),
  r(0, 1, 3, 1, 'Теплый пол / проход', 'hall', { tile: true }),
]);

addSmallRoom('bath-03', 'Санузел 9 м2 в доме', '9 м2', 3.4, 2.7, [
  r(0, 0, 1.2, 1.3, 'Душ', 'bath', { tile: true, fixtures: [{ type: 'shower', x: .14, y: .12, w: .68, h: .58 }] }),
  r(1.2, 0, 1.4, 1.3, 'Ванна', 'bath', { tile: true, fixtures: [{ type: 'bath', x: .08, y: .15, w: .78, h: .55 }] }),
  r(2.6, 0, .8, 1.3, 'Унитаз', 'bath', { tile: true, fixtures: [{ type: 'wc', x: .18, y: .18, w: .58, h: .56 }] }),
  r(0, 1.3, 1.8, 1.4, 'Две раковины', 'bath', { tile: true, fixtures: [{ type: 'bath', x: .12, y: .18, w: .68, h: .42 }] }),
  r(1.8, 1.3, 1.6, 1.4, 'Скрытые люки', 'service'),
]);

addSmallRoom('kit-01', 'Кухня-гостиная 28 м2', '28 м2', 6.2, 4.5, [
  r(0, 0, 6.2, 1.2, 'Кухонная линия', 'kitchen', { fixtures: [{ type: 'kitchen' }], windows: ['top'] }),
  r(0, 1.2, 2.8, 3.3, 'Столовая', 'living', { fixtures: [{ type: 'table', x: .2, y: .3, w: .55, h: .24 }] }),
  r(2.8, 1.2, 3.4, 3.3, 'ТВ-зона', 'living', { fixtures: [{ type: 'sofa', x: .18, y: .25, w: .58, h: .34 }], windows: ['right'] }),
]);

addSmallRoom('kit-02', 'Кухня-гостиная 42 м2', '42 м2', 7.8, 5.4, [
  r(0, 0, 7.8, 1.3, 'Кухня + остров', 'kitchen', { fixtures: [{ type: 'kitchen' }, { type: 'table', x: .42, y: .44, w: .24, h: .24 }], windows: ['top'] }),
  r(0, 1.3, 3.6, 4.1, 'Столовая', 'living', { fixtures: [{ type: 'table', x: .2, y: .35, w: .55, h: .22 }], windows: ['left'] }),
  r(3.6, 1.3, 4.2, 4.1, 'Диванная зона', 'living', { fixtures: [{ type: 'sofa', x: .16, y: .28, w: .5, h: .3 }], windows: ['right', 'bottom'] }),
]);

addSmallRoom('kit-03', 'Кухня-гостиная в доме 55 м2', '55 м2', 8.6, 6.2, [
  r(0, 0, 8.6, 1.4, 'Кухня + остров', 'kitchen', { fixtures: [{ type: 'kitchen' }, { type: 'table', x: .42, y: .44, w: .24, h: .24 }], windows: ['top'] }),
  r(0, 1.4, 3.8, 4.8, 'Столовая', 'living', { fixtures: [{ type: 'table', x: .18, y: .32, w: .58, h: .22 }], windows: ['left'] }),
  r(3.8, 1.4, 4.8, 4.8, 'Камин / ТВ-зона', 'living', { fixtures: [{ type: 'sofa', x: .15, y: .3, w: .5, h: .3 }], windows: ['right', 'bottom'] }),
], [r(5, 6.2, 3.2, 1.2, 'Выход на террасу', 'terrace')]);

const addOffice = (slug, title, area, width, height, rooms) => addHome(slug, title, area, 'коммерция', width, height, rooms, [], { note: 'План офиса: рабочие места, переговорные и клиентские зоны' });

addOffice('off-01', 'Офис с общим залом 120 м2', '120 м2', 13, 8.5, [
  r(0, 0, 2.6, 2.2, 'Ресепшен', 'work', { fixtures: [{ type: 'desks', x: .18, y: .25, w: .58, h: .38, rows: 1, cols: 1 }] }),
  r(2.6, 0, 3.2, 2.2, 'Переговорная', 'work', { fixtures: [{ type: 'meeting', x: .14, y: .25, w: .72, h: .42 }] }),
  r(5.8, 0, 1.9, 2.2, 'Кухня', 'kitchen'),
  r(7.7, 0, 1.8, 2.2, 'Санузел', 'bath', { tile: true }),
  r(0, 2.2, 13, 5.6, 'Open space 18 мест', 'work', { fixtures: [{ type: 'desks', x: .08, y: .16, w: .82, h: .64, rows: 3, cols: 6 }], windows: ['left', 'right', 'bottom'] }),
]);

addOffice('off-02', 'Кабинетный офис 180 м2', '180 м2', 14.4, 9.2, [
  r(0, 0, 2.6, 2.2, 'Ресепшен', 'work', { fixtures: [{ type: 'desks', x: .18, y: .25, w: .58, h: .38, rows: 1, cols: 1 }] }),
  r(2.6, 0, 3.4, 2.2, 'Переговорная', 'work', { fixtures: [{ type: 'meeting', x: .14, y: .25, w: .72, h: .42 }] }),
  r(6, 0, 2, 2.2, 'Архив', 'service'),
  r(8, 0, 2, 2.2, 'Кухня', 'kitchen'),
  r(10, 0, 2, 2.2, 'Санузлы', 'bath', { tile: true }),
  r(0, 2.2, 3.6, 3, 'Кабинет 1-2', 'work', { fixtures: [{ type: 'desks', x: .15, y: .22, w: .66, h: .48, rows: 1, cols: 2 }] }),
  r(3.6, 2.2, 3.6, 3, 'Кабинет 3-4', 'work', { fixtures: [{ type: 'desks', x: .15, y: .22, w: .66, h: .48, rows: 1, cols: 2 }] }),
  r(7.2, 2.2, 3.6, 3, 'Кабинет 5-6', 'work', { fixtures: [{ type: 'desks', x: .15, y: .22, w: .66, h: .48, rows: 1, cols: 2 }] }),
  r(10.8, 2.2, 3.6, 3, 'Кабинет 7-8', 'work', { fixtures: [{ type: 'desks', x: .15, y: .22, w: .66, h: .48, rows: 1, cols: 2 }] }),
  r(0, 5.2, 14.4, 3.2, 'Коридор и ожидание', 'hall'),
]);

addOffice('off-03', 'Офис 260 м2 с клиентской зоной', '260 м2', 16, 10.2, [
  r(0, 0, 3.2, 2.4, 'Клиентская зона', 'work', { fixtures: [{ type: 'sofa', x: .12, y: .28, w: .55, h: .32 }] }),
  r(3.2, 0, 3.4, 2.4, 'Ресепшен', 'work', { fixtures: [{ type: 'desks', x: .18, y: .25, w: .58, h: .38, rows: 1, cols: 1 }] }),
  r(6.6, 0, 3.4, 2.4, 'Переговорная', 'work', { fixtures: [{ type: 'meeting', x: .14, y: .25, w: .72, h: .42 }] }),
  r(10, 0, 2, 2.4, 'Кухня', 'kitchen'),
  r(12, 0, 2, 2.4, 'Санузлы', 'bath', { tile: true }),
  r(0, 2.4, 9.2, 5.4, 'Open space', 'work', { fixtures: [{ type: 'desks', x: .08, y: .16, w: .84, h: .64, rows: 3, cols: 5 }], windows: ['left', 'bottom'] }),
  r(9.2, 2.4, 3.4, 2.7, 'Кабинеты', 'work', { fixtures: [{ type: 'desks', x: .15, y: .22, w: .66, h: .48, rows: 1, cols: 2 }] }),
  r(12.6, 2.4, 3.4, 2.7, 'Переговорная 2', 'work', { fixtures: [{ type: 'meeting', x: .14, y: .25, w: .72, h: .42 }] }),
  r(9.2, 5.1, 6.8, 2.7, 'Кабинеты руководства', 'work', { fixtures: [{ type: 'desks', x: .1, y: .22, w: .76, h: .5, rows: 1, cols: 3 }] }),
  r(0, 7.8, 16, 1.8, 'Коридор / хранение', 'hall'),
]);

const schemeTitle = (def) => `
  ${backdrop(def)}
  <g filter="url(#paperShadow)">
    <rect x="170" y="205" width="1260" height="560" rx="22" fill="#ffffff"/>
`;

const drawReconstruction = (def, body, note) => svg(`
  ${schemeTitle(def)}
    ${body}
  </g>
  <text x="110" y="828" font-family="Arial, sans-serif" font-size="22" font-weight="700" fill="#176b56">${esc(note)}</text>
  <text x="1490" y="828" font-family="Arial, sans-serif" font-size="18" font-weight="700" fill="#98a2b3" text-anchor="end">${esc(def.code)} · ${esc(def.file)}</text>
`);

const addScheme = (slug, title, area, subtitle, file, body, note) => add(slug, file, {
  title, area, subtitle, level: 'схема', customSvg: (def) => drawReconstruction(def, body, note),
});

addScheme('rec-01', 'Реконструкция дома 140 м2', '140 м2', 'фасад, кровля, планировка', 'plan.png', `
  <rect x="245" y="330" width="520" height="250" fill="#efe9dc" stroke="#252a2f" stroke-width="8"/>
  <polygon points="225,330 505,250 785,330" fill="#34333a"/>
  <rect x="835" y="330" width="400" height="250" fill="#f6efe3" stroke="#252a2f" stroke-width="8"/>
  <polygon points="815,330 1035,250 1255,330" fill="#2f3338"/>
  <rect x="1035" y="330" width="200" height="250" fill="url(#hatch)" stroke="#176b56" stroke-width="5"/>
  <text x="505" y="620" font-family="Arial, sans-serif" font-size="26" font-weight="800" fill="#667085" text-anchor="middle">существующий дом</text>
  <text x="1035" y="620" font-family="Arial, sans-serif" font-size="26" font-weight="800" fill="#176b56" text-anchor="middle">обновление + инженерия</text>
  <path d="M785 455H835" stroke="#176b56" stroke-width="7" marker-end="none"/>
  <rect x="905" y="395" width="90" height="58" rx="8" fill="#dff6ff" stroke="#252a2f" stroke-width="4"/>
  <rect x="1095" y="395" width="90" height="58" rx="8" fill="#dff6ff" stroke="#252a2f" stroke-width="4"/>
`, 'Схема реконструкции: что остается, что усиливается и где меняется планировка');

addScheme('rec-02', 'Мансарда вместо чердака', '80 м2', 'утепление кровли', 'plan.png', `
  <polygon points="280,610 510,280 740,610" fill="#f7fafc" stroke="#252a2f" stroke-width="8"/>
  <polygon points="860,610 1090,280 1320,610" fill="#f7fafc" stroke="#252a2f" stroke-width="8"/>
  <rect x="405" y="430" width="210" height="150" fill="#fff8ee" stroke="#252a2f" stroke-width="5"/>
  <rect x="965" y="430" width="250" height="150" fill="#fff8ee" stroke="#252a2f" stroke-width="5"/>
  <rect x="615" y="430" width="80" height="150" fill="#eaf4f7" stroke="#252a2f" stroke-width="5"/>
  <rect x="885" y="430" width="80" height="150" fill="#f7f3e8" stroke="#252a2f" stroke-width="5"/>
  <path d="M330 336L510 280L690 336" stroke="#176b56" stroke-width="12" fill="none"/>
  <path d="M910 336L1090 280L1270 336" stroke="#176b56" stroke-width="12" fill="none"/>
  <text x="510" y="650" font-family="Arial, sans-serif" font-size="26" font-weight="800" fill="#176b56" text-anchor="middle">спальни / кабинет</text>
  <text x="1090" y="650" font-family="Arial, sans-serif" font-size="26" font-weight="800" fill="#176b56" text-anchor="middle">утепленный контур</text>
`, 'Схема мансарды: полезная зона, лестница, утепленный кровельный пирог');

addScheme('rec-03', 'Пристройка террасы и кухни', '+35 м2', 'кухня + терраса', 'plan.png', `
  <rect x="285" y="315" width="470" height="260" fill="#efe9dc" stroke="#252a2f" stroke-width="8"/>
  <rect x="755" y="315" width="280" height="260" fill="url(#hatch)" stroke="#176b56" stroke-width="8"/>
  <rect x="755" y="575" width="470" height="120" fill="#f2efe4" stroke="#b7b0a4" stroke-width="5" stroke-dasharray="12 10"/>
  <text x="520" y="455" font-family="Arial, sans-serif" font-size="30" font-weight="800" fill="#1c2530" text-anchor="middle">существующий дом</text>
  <text x="895" y="455" font-family="Arial, sans-serif" font-size="28" font-weight="800" fill="#176b56" text-anchor="middle">новая кухня</text>
  <text x="990" y="650" font-family="Arial, sans-serif" font-size="28" font-weight="800" fill="#667085" text-anchor="middle">терраса</text>
`, 'Схема пристройки: новая кухня-гостиная и связанная терраса');

addScheme('fac-01', 'Утепление фасада 180 м2', '180 м2 фасада', 'утепление и штукатурка', 'plan.png', `
  <rect x="250" y="330" width="560" height="260" fill="#f6efe3" stroke="#252a2f" stroke-width="8"/>
  <polygon points="230,330 530,250 830,330" fill="#34333a"/>
  <rect x="300" y="390" width="110" height="80" fill="#dff6ff" stroke="#252a2f" stroke-width="4"/>
  <rect x="515" y="390" width="110" height="80" fill="#dff6ff" stroke="#252a2f" stroke-width="4"/>
  <rect x="690" y="420" width="70" height="170" fill="#2d3742"/>
  <rect x="930" y="280" width="290" height="370" fill="#f7fafc" stroke="#252a2f" stroke-width="7"/>
  <rect x="970" y="315" width="210" height="55" fill="#e7f2ef" stroke="#176b56" stroke-width="4"/>
  <rect x="970" y="390" width="210" height="55" fill="#fbf2df" stroke="#c7782e" stroke-width="4"/>
  <rect x="970" y="465" width="210" height="55" fill="#f3f4f6" stroke="#6b7280" stroke-width="4"/>
  <text x="1075" y="565" font-family="Arial, sans-serif" font-size="24" font-weight="800" fill="#1c2530" text-anchor="middle">узел стены</text>
`, 'Схема фасада: контур утепления, окна, откосы и слои стены');

addScheme('fac-02', 'Фасад штукатурка + дерево', '220 м2 фасада', 'комбинированная отделка', 'plan.png', `
  <rect x="240" y="330" width="640" height="265" fill="#f6efe3" stroke="#252a2f" stroke-width="8"/>
  <polygon points="220,330 560,245 900,330" fill="#34333a"/>
  <rect x="240" y="330" width="210" height="265" fill="#b99067" opacity=".82"/>
  <rect x="510" y="380" width="120" height="82" fill="#dff6ff" stroke="#252a2f" stroke-width="4"/>
  <rect x="675" y="380" width="120" height="82" fill="#dff6ff" stroke="#252a2f" stroke-width="4"/>
  <rect x="960" y="295" width="310" height="265" fill="#fff" stroke="#252a2f" stroke-width="7"/>
  <rect x="990" y="330" width="250" height="72" fill="#e8eee9" stroke="#176b56" stroke-width="4"/>
  <rect x="990" y="422" width="250" height="72" fill="#b99067" stroke="#8a5d38" stroke-width="4"/>
  <text x="1115" y="612" font-family="Arial, sans-serif" font-size="24" font-weight="800" fill="#1c2530" text-anchor="middle">карта материалов</text>
`, 'Схема фасада: зоны штукатурки, дерева, подсветки и откосов');

addScheme('fac-03', 'Клинкерный фасад', '200 м2 фасада', 'цоколь и отливы', 'plan.png', `
  <rect x="250" y="330" width="610" height="265" fill="#ad6846" stroke="#252a2f" stroke-width="8"/>
  <polygon points="230,330 555,248 880,330" fill="#34333a"/>
  <rect x="250" y="545" width="610" height="50" fill="#6e4b3a"/>
  <rect x="330" y="390" width="120" height="82" fill="#dff6ff" stroke="#252a2f" stroke-width="4"/>
  <rect x="560" y="390" width="120" height="82" fill="#dff6ff" stroke="#252a2f" stroke-width="4"/>
  ${Array.from({ length: 8 }).map((_, i) => `<line x1="${270 + i * 72}" y1="342" x2="${270 + i * 72}" y2="545" stroke="#8f5439" stroke-width="3" opacity=".45"/>`).join('')}
  <rect x="965" y="305" width="300" height="250" fill="#fff" stroke="#252a2f" stroke-width="7"/>
  <rect x="1000" y="340" width="230" height="70" fill="#ad6846" stroke="#8f5439" stroke-width="4"/>
  <rect x="1000" y="430" width="230" height="55" fill="#6e4b3a" stroke="#473126" stroke-width="4"/>
  <text x="1115" y="610" font-family="Arial, sans-serif" font-size="24" font-weight="800" fill="#1c2530" text-anchor="middle">клинкер + цоколь</text>
`, 'Схема фасада: клинкерная плитка, цоколь, отливы и примыкания');

addScheme('roof-01', 'Замена кровли 160 м2', '160 м2 кровли', 'металлочерепица', 'plan.png', `
  <polygon points="315,300 730,300 840,445 730,590 315,590 205,445" fill="#eef2f5" stroke="#252a2f" stroke-width="8"/>
  <line x1="205" y1="445" x2="840" y2="445" stroke="#176b56" stroke-width="6"/>
  <line x1="520" y1="300" x2="520" y2="590" stroke="#176b56" stroke-width="6"/>
  <path d="M390 380L455 445L390 510" stroke="#c7782e" stroke-width="5" fill="none"/>
  <path d="M650 380L585 445L650 510" stroke="#c7782e" stroke-width="5" fill="none"/>
  <rect x="930" y="315" width="300" height="260" fill="#fff" stroke="#252a2f" stroke-width="7"/>
  <rect x="970" y="355" width="220" height="48" fill="#dce7ed" stroke="#6b7280" stroke-width="4"/>
  <rect x="970" y="423" width="220" height="48" fill="#f5efe5" stroke="#c7782e" stroke-width="4"/>
  <rect x="970" y="491" width="220" height="48" fill="#eef5f0" stroke="#176b56" stroke-width="4"/>
`, 'Схема кровли: скаты, конек, водосток и слои замены');

addScheme('roof-02', 'Утепленная мансардная кровля', '190 м2 кровли', 'утепление и окна', 'plan.png', `
  <polygon points="285,610 535,260 785,610" fill="#f7fafc" stroke="#252a2f" stroke-width="8"/>
  <path d="M330 545L535 300L740 545" stroke="#176b56" stroke-width="18" fill="none"/>
  <rect x="462" y="400" width="145" height="82" fill="#dff6ff" stroke="#252a2f" stroke-width="5" transform="rotate(-24 535 441)"/>
  <rect x="905" y="295" width="330" height="285" fill="#fff" stroke="#252a2f" stroke-width="7"/>
  <rect x="945" y="335" width="250" height="48" fill="#eef5f0" stroke="#176b56" stroke-width="4"/>
  <rect x="945" y="403" width="250" height="48" fill="#fbf2df" stroke="#c7782e" stroke-width="4"/>
  <rect x="945" y="471" width="250" height="48" fill="#eaf4f7" stroke="#6b7280" stroke-width="4"/>
  <text x="1070" y="620" font-family="Arial, sans-serif" font-size="24" font-weight="800" fill="#1c2530" text-anchor="middle">утепленный пирог</text>
`, 'Схема кровли: утепление, пароизоляция, мансардные окна и подшива');

addScheme('roof-03', 'Мягкая кровля 145 м2', '145 м2 кровли', 'примыкания', 'plan.png', `
  <rect x="280" y="320" width="540" height="255" fill="#eef2f5" stroke="#252a2f" stroke-width="8"/>
  <line x1="280" y1="448" x2="820" y2="448" stroke="#176b56" stroke-width="6"/>
  <path d="M340 380H760M340 430H760M340 480H760M340 530H760" stroke="#9b273d" stroke-width="5" opacity=".8"/>
  <circle cx="660" cy="448" r="46" fill="#fff" stroke="#252a2f" stroke-width="6"/>
  <rect x="930" y="310" width="310" height="280" fill="#fff" stroke="#252a2f" stroke-width="7"/>
  <rect x="970" y="350" width="230" height="44" fill="#9b273d" opacity=".78"/>
  <rect x="970" y="414" width="230" height="44" fill="#f4f4f0" stroke="#6b7280" stroke-width="4"/>
  <rect x="970" y="478" width="230" height="44" fill="#eaf4f7" stroke="#6b7280" stroke-width="4"/>
  <text x="1085" y="635" font-family="Arial, sans-serif" font-size="24" font-weight="800" fill="#1c2530" text-anchor="middle">узел примыкания</text>
`, 'Схема мягкой кровли: основание, ковер, примыкания и водоотвод');

const renderPngSync = (outDir, fileName, svgContent) => {
  fs.mkdirSync(tmpRoot, { recursive: true });
  fs.mkdirSync(outDir, { recursive: true });
  const tmpSvg = path.join(tmpRoot, `${path.basename(outDir)}-${fileName}.svg`);
  const outPng = path.join(outDir, fileName);
  fs.writeFileSync(tmpSvg, svgContent);

  const result = spawnSync(chromeBin, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    `--user-data-dir=${path.join(tmpRoot, 'chrome-profile')}`,
    `--screenshot=${outPng}`,
    `--window-size=${W},${H}`,
    pathToFileURL(tmpSvg).href,
  ], { encoding: 'utf8', timeout: 45000 });

  if (result.status !== 0) {
    throw new Error([
      `Failed to render ${outPng}`,
      result.stderr,
      result.stdout,
    ].filter(Boolean).join('\n'));
  }
};

class CdpClient {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.eventWaiters = new Map();

    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) {
          reject(new Error(`${msg.error.message}${msg.error.data ? `: ${msg.error.data}` : ''}`));
        } else {
          resolve(msg.result || {});
        }
        return;
      }
      if (msg.method && this.eventWaiters.has(msg.method)) {
        const waiters = this.eventWaiters.get(msg.method);
        this.eventWaiters.delete(msg.method);
        waiters.forEach((resolve) => resolve(msg.params || {}));
      }
    });
  }

  send(method, params = {}) {
    const id = this.nextId;
    this.nextId += 1;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, 30000);
      this.pending.set(id, {
        resolve: (result) => {
          clearTimeout(timer);
          resolve(result);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
    });
  }

  waitEvent(method) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const waiters = this.eventWaiters.get(method) || [];
        this.eventWaiters.set(method, waiters.filter((item) => item !== wrappedResolve));
        reject(new Error(`CDP event timeout: ${method}`));
      }, 30000);
      const wrappedResolve = (params) => {
        clearTimeout(timer);
        resolve(params);
      };
      const waiters = this.eventWaiters.get(method) || [];
      waiters.push(wrappedResolve);
      this.eventWaiters.set(method, waiters);
    });
  }

  close() {
    this.ws.close();
  }
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const launchChromeRenderer = async () => {
  fs.mkdirSync(tmpRoot, { recursive: true });
  const profileDir = path.join(tmpRoot, `chrome-profile-${process.pid}`);
  fs.rmSync(profileDir, { recursive: true, force: true });

  const chrome = spawn(chromeBin, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    '--hide-scrollbars',
    '--disable-background-networking',
    '--disable-default-apps',
    '--disable-extensions',
    '--disable-sync',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });

  const browserWs = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Chrome DevTools endpoint timeout')), 30000);
    chrome.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    chrome.on('exit', (code) => {
      if (code !== null) {
        clearTimeout(timer);
        reject(new Error(`Chrome exited before DevTools endpoint was ready: ${code}`));
      }
    });
    chrome.stderr.on('data', (chunk) => {
      const match = String(chunk).match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
  });

  const host = new URL(browserWs).host;
  const targetResponse = await fetch(`http://${host}/json/new?${encodeURIComponent('about:blank')}`, { method: 'PUT' });
  if (!targetResponse.ok) {
    throw new Error(`Failed to create Chrome target: ${targetResponse.status}`);
  }
  const target = await targetResponse.json();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  const client = new CdpClient(ws);
  await client.send('Page.enable');
  await client.send('Emulation.setDeviceMetricsOverride', {
    width: W,
    height: H,
    deviceScaleFactor: 1,
    mobile: false,
  });

  return {
    async render(tmpSvg, outPng) {
      const loaded = client.waitEvent('Page.loadEventFired');
      await client.send('Page.navigate', { url: pathToFileURL(tmpSvg).href });
      await loaded;
      await wait(80);
      const { data } = await client.send('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: false,
      });
      fs.writeFileSync(outPng, Buffer.from(data, 'base64'));
    },
    async close() {
      client.close();
      chrome.kill('SIGTERM');
      fs.rmSync(profileDir, { recursive: true, force: true });
    },
  };
};

const renderJobs = async (jobs) => {
  if (process.env.STROYKA_PLAN_RENDERER === 'cli') {
    jobs.forEach((job) => renderPngSync(job.outDir, job.fileName, job.svgContent));
    return;
  }

  fs.mkdirSync(tmpRoot, { recursive: true });
  const renderer = await launchChromeRenderer();
  try {
    for (const job of jobs) {
      fs.mkdirSync(job.outDir, { recursive: true });
      const tmpSvg = path.join(tmpRoot, `${path.basename(job.outDir)}-${job.fileName}.svg`);
      const outPng = path.join(job.outDir, job.fileName);
      fs.writeFileSync(tmpSvg, job.svgContent);
      await renderer.render(tmpSvg, outPng);
    }
  } finally {
    await renderer.close();
  }
};

module.exports = { definitions, drawFixture, autoFixtures, drawWindowOpenings, renderJobs };

if (require.main === module) {
const requested = new Set(process.argv.slice(2).map((item) => item.toLowerCase()));
const selected = requested.size
  ? definitions.filter((def) => requested.has(def.slug))
  : definitions;

if (!selected.length) {
  throw new Error(`No matching project slugs: ${[...requested].join(', ')}`);
}

const jobs = selected.map((def) => ({
  outDir: path.join(root, def.slug),
  fileName: def.file,
  svgContent: def.customSvg ? def.customSvg(def) : drawPlan(def),
}));

renderJobs(jobs).then(() => {
  console.log(`Generated ${selected.length} public project plan PNG files in ${root}`);
}).catch((error) => {
  console.error(error);
  process.exit(1);
});

}
