import { buildPdfFromJpegPages, dataUrlToUint8Array } from './pdf-generator.js';

const PAGE_WIDTH = 1240;
const PAGE_HEIGHT = 1754;
const MARGIN_X = 64;
const CONTENT_W = PAGE_WIDTH - MARGIN_X * 2;

function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function wrapLines(ctx, text, maxWidth) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

function createCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#FAF8F2';
  ctx.fillRect(0, 0, width, height);
  return { canvas, ctx };
}

function drawHeader(ctx, exportData, pageNum = 1) {
  const yStart = 52;
  const headerH = pageNum === 1 ? 210 : 94;

  // Header card
  roundRectPath(ctx, MARGIN_X, yStart, CONTENT_W, headerH, 24);
  ctx.fillStyle = '#344C43';
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 34px "Segoe UI", Arial, sans-serif';
  ctx.fillText(exportData.title || 'Calendario SamiTime', MARGIN_X + 32, yStart + 54);

  ctx.fillStyle = '#E6EFE6';
  ctx.font = '600 22px "Segoe UI", Arial, sans-serif';
  ctx.fillText(
    `${exportData.periodLabel}${pageNum > 1 ? ` · Página ${pageNum}` : ''}`,
    MARGIN_X + 32,
    yStart + 86
  );

  if (pageNum === 1) {
    // Privacy badge
    const badgeText = exportData.privacyNotice;
    ctx.font = 'bold 18px "Segoe UI", Arial, sans-serif';
    const badgeW = Math.min(CONTENT_W - 64, ctx.measureText(badgeText).width + 32);
    roundRectPath(ctx, MARGIN_X + 32, yStart + 104, badgeW, 36, 18);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(badgeText, MARGIN_X + 48, yStart + 128);

    // Summary row
    const s = exportData.stats || {};
    const summaryText = `Confirmadas: ${s.confirmedVisits || 0}   ·   Propuestas: ${s.proposedVisits || 0}   ·   Colegio/Retiros: ${s.schoolEvents || 0}   ·   Fútbol: ${s.soccerEvents || 0}`;
    ctx.fillStyle = '#F2EEE3';
    ctx.font = '600 18px "Segoe UI", Arial, sans-serif';
    ctx.fillText(summaryText, MARGIN_X + 32, yStart + 178);
  }

  let nextY = yStart + headerH + 22;

  if (pageNum === 1) {
    // Visual legend strip
    const pills = [
      { label: 'Visita confirmada', bg: '#344C43', text: '#FFFFFF', border: '#273A33' },
      { label: 'Visita propuesta', bg: '#FDE5CE', text: '#8B4513', border: '#E5A46C' },
      { label: 'Colegio / Retiro', bg: '#EFE9DA', text: '#4B4535', border: '#D4CBB4' },
      { label: 'Entrenamiento', bg: '#D3E4F8', text: '#1F4368', border: '#A6C6EC' },
      { label: 'Partido', bg: '#236B43', text: '#FFFFFF', border: '#1B5434' },
    ];
    if (exportData.includesPrivateShifts) {
      pills.push({ label: 'Turno laboral', bg: '#EAE4D5', text: '#244335', border: '#B8CEB8' });
    }

    let px = MARGIN_X;
    ctx.font = 'bold 16px "Segoe UI", Arial, sans-serif';
    for (const pill of pills) {
      const pw = ctx.measureText(pill.label).width + 26;
      if (px + pw > PAGE_WIDTH - MARGIN_X) break;
      roundRectPath(ctx, px, nextY, pw, 32, 16);
      ctx.fillStyle = pill.bg;
      ctx.fill();
      ctx.strokeStyle = pill.border;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = pill.text;
      ctx.fillText(pill.label, px + 13, nextY + 21);
      px += pw + 10;
    }
    nextY += 52;
  }

  return nextY;
}

function measureDayCard(ctx, day) {
  const paddingTop = 20;
  const headerH = 38;
  let eventsH = 0;

  if (!day.events || day.events.length === 0) {
    eventsH = 44;
  } else {
    for (const ev of day.events) {
      ctx.font = '600 18px "Segoe UI", Arial, sans-serif';
      let detailLinesCount = 0;
      for (const line of ev.details || []) {
        detailLinesCount += wrapLines(ctx, line, CONTENT_W - 84).length;
      }
      eventsH += 62 + detailLinesCount * 24 + 12;
    }
  }

  return paddingTop + headerH + eventsH + 16;
}

function drawDayCard(ctx, day, startY) {
  const cardH = measureDayCard(ctx, day);
  roundRectPath(ctx, MARGIN_X, startY, CONTENT_W, cardH, 20);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = 'rgba(52, 76, 67, 0.16)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Day header
  ctx.fillStyle = '#344C43';
  ctx.font = 'bold 22px "Segoe UI", Arial, sans-serif';
  ctx.fillText(day.dayLong || day.dayShort, MARGIN_X + 24, startY + 38);

  const countText = `${day.events.length} evento${day.events.length === 1 ? '' : 's'}`;
  ctx.font = '600 17px "Segoe UI", Arial, sans-serif';
  ctx.fillStyle = '#657D73';
  const countW = ctx.measureText(countText).width;
  ctx.fillText(countText, MARGIN_X + CONTENT_W - 24 - countW, startY + 36);

  let curY = startY + 56;

  if (!day.events || day.events.length === 0) {
    ctx.fillStyle = '#657D73';
    ctx.font = '500 18px "Segoe UI", Arial, sans-serif';
    ctx.fillText('Sin eventos familiares registrados en este día.', MARGIN_X + 24, curY + 22);
    return startY + cardH + 16;
  }

  for (const ev of day.events) {
    const st = ev.style || { bg: '#E7ECE8', text: '#344C43', border: '#B8CEB8' };
    ctx.font = '600 18px "Segoe UI", Arial, sans-serif';
    const wrappedDetails = [];
    for (const line of ev.details || []) {
      wrappedDetails.push(...wrapLines(ctx, line, CONTENT_W - 84));
    }

    const rowH = 54 + wrappedDetails.length * 24;
    roundRectPath(ctx, MARGIN_X + 20, curY, CONTENT_W - 40, rowH, 14);
    ctx.fillStyle = st.bg;
    ctx.fill();
    ctx.strokeStyle = st.border;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Badge pill
    ctx.font = 'bold 15px "Segoe UI", Arial, sans-serif';
    const badgeW = ctx.measureText(ev.badge).width + 20;
    roundRectPath(ctx, MARGIN_X + 34, curY + 12, badgeW, 26, 13);
    ctx.fillStyle = st.text === '#FFFFFF' ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.75)';
    ctx.fill();
    ctx.fillStyle = st.text;
    ctx.fillText(ev.badge, MARGIN_X + 44, curY + 30);

    // Event title + time
    ctx.font = 'bold 20px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = st.text;
    const titleX = MARGIN_X + 46 + badgeW;
    ctx.fillText(ev.title, titleX, curY + 32);

    ctx.font = 'bold 18px "Segoe UI", Arial, sans-serif';
    const timeW = ctx.measureText(ev.timeText || '').width;
    ctx.fillText(ev.timeText || '', MARGIN_X + CONTENT_W - 36 - timeW, curY + 32);

    // Coordination details
    let lineY = curY + 58;
    ctx.font = '600 17px "Segoe UI", Arial, sans-serif';
    for (const line of wrappedDetails) {
      ctx.fillText(line, MARGIN_X + 36, lineY);
      lineY += 24;
    }

    curY += rowH + 12;
  }

  return startY + cardH + 16;
}

function drawFooter(ctx, yPos) {
  ctx.fillStyle = '#657D73';
  ctx.font = '500 15px "Segoe UI", Arial, sans-serif';
  ctx.fillText(
    'Generado con SamiTime · Coordinación familiar · Los documentos compartidos no exponen turnos privados.',
    MARGIN_X,
    yPos
  );
}

function getDisplayDays(exportData) {
  const days = exportData.days || [];
  if (days.length <= 7) return days;
  const nonEmpty = days.filter((d) => d.events.length > 0);
  return nonEmpty;
}

function drawEmptyNotice(ctx, yPos) {
  roundRectPath(ctx, MARGIN_X, yPos, CONTENT_W, 110, 20);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = 'rgba(52, 76, 67, 0.16)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#344C43';
  ctx.font = 'bold 22px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Sin visitas ni actividades familiares en este período', MARGIN_X + 28, yPos + 46);
  ctx.fillStyle = '#657D73';
  ctx.font = '500 18px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Cuando existan propuestas, visitas confirmadas, colegio o fútbol aparecerán aquí.', MARGIN_X + 28, yPos + 80);
  return yPos + 130;
}

/**
 * Renderiza el calendario exportado a una imagen PNG (Archivo File + Blob + DataURL).
 */
export async function renderCalendarToPng(exportData) {
  const displayDays = getDisplayDays(exportData);
  const measureCtx = createCanvas(PAGE_WIDTH, 200).ctx;

  let totalHeight = 330;
  if (displayDays.length === 0) {
    totalHeight += 150;
  } else {
    for (const day of displayDays) {
      totalHeight += measureDayCard(measureCtx, day) + 16;
    }
  }
  totalHeight = Math.max(760, Math.min(totalHeight + 70, 9600));

  const { canvas, ctx } = createCanvas(PAGE_WIDTH, totalHeight);
  let curY = drawHeader(ctx, exportData, 1);

  if (displayDays.length === 0) {
    curY = drawEmptyNotice(ctx, curY);
  } else {
    for (const day of displayDays) {
      if (curY + measureDayCard(ctx, day) + 60 > totalHeight) break;
      curY = drawDayCard(ctx, day, curY);
    }
  }

  drawFooter(ctx, totalHeight - 28);

  const blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
  const fileName = `samitime-calendario-${exportData.startDate}-a-${exportData.endDate}.png`;
  const file = new File([blob], fileName, { type: 'image/png' });
  const dataUrl = canvas.toDataURL('image/png');

  return { blob, file, fileName, dataUrl, width: PAGE_WIDTH, height: totalHeight };
}

/**
 * Renderiza el calendario exportado en un documento PDF multipágina A4 válido.
 */
export async function renderCalendarToPdf(exportData) {
  const displayDays = getDisplayDays(exportData);
  const pages = [];

  let pageNum = 1;
  let current = createCanvas(PAGE_WIDTH, PAGE_HEIGHT);
  let curY = drawHeader(current.ctx, exportData, pageNum);

  if (displayDays.length === 0) {
    curY = drawEmptyNotice(current.ctx, curY);
  } else {
    for (const day of displayDays) {
      const cardH = measureDayCard(current.ctx, day);
      if (curY + cardH > PAGE_HEIGHT - 70 && curY > 340) {
        drawFooter(current.ctx, PAGE_HEIGHT - 28);
        pages.push({
          width: PAGE_WIDTH,
          height: PAGE_HEIGHT,
          jpegBytes: dataUrlToUint8Array(current.canvas.toDataURL('image/jpeg', 0.92)),
        });
        pageNum += 1;
        current = createCanvas(PAGE_WIDTH, PAGE_HEIGHT);
        curY = drawHeader(current.ctx, exportData, pageNum);
      }
      curY = drawDayCard(current.ctx, day, curY);
    }
  }

  drawFooter(current.ctx, PAGE_HEIGHT - 28);
  pages.push({
    width: PAGE_WIDTH,
    height: PAGE_HEIGHT,
    jpegBytes: dataUrlToUint8Array(current.canvas.toDataURL('image/jpeg', 0.92)),
  });

  const pdfBytes = buildPdfFromJpegPages(pages, { title: exportData.title });
  const blob = new Blob([pdfBytes], { type: 'application/pdf' });
  const fileName = `samitime-calendario-${exportData.startDate}-a-${exportData.endDate}.pdf`;
  const file = new File([blob], fileName, { type: 'application/pdf' });

  return { blob, file, fileName, pageCount: pages.length, byteLength: pdfBytes.length };
}

export function triggerFileDownload(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.rel = 'noopener';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Comparte un archivo mediante Web Share API si el dispositivo/navegador lo permite.
 * Si no es posible compartir archivos directamente, descarga el archivo y devuelve fallback.
 */
export async function shareExportedFileOrFallback({
  file,
  blob,
  fileName,
  title = 'Calendario SamiTime',
  text = '',
  navigatorObj = typeof navigator !== 'undefined' ? navigator : null,
}) {
  if (navigatorObj && typeof navigatorObj.share === 'function') {
    const canShareFiles =
      typeof navigatorObj.canShare === 'function' ? navigatorObj.canShare({ files: [file] }) : false;

    if (canShareFiles) {
      try {
        await navigatorObj.share({ title, text, files: [file] });
        return { shared: true, method: 'native_file' };
      } catch (err) {
        if (err?.name === 'AbortError') {
          return { shared: false, cancelled: true, method: 'native_file' };
        }
      }
    }
  }

  triggerFileDownload(blob, fileName);
  return {
    shared: false,
    downloaded: true,
    method: 'download_fallback',
    whatsappUrl: text ? `https://wa.me/?text=${encodeURIComponent(text)}` : '',
  };
}
