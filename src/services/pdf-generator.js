/**
 * Generador PDF 1.4 puro en JavaScript (sin dependencias externas, compatible con CSP 'self').
 * Empaqueta páginas JPEG (DCTDecode) a tamaño A4 estándar (595.28 x 841.89 pt).
 */

const textEncoder = new TextEncoder();

function encodeAscii(str) {
  return textEncoder.encode(str);
}

function concatUint8Arrays(chunks) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

export function dataUrlToUint8Array(dataUrl) {
  const commaIdx = String(dataUrl || '').indexOf(',');
  if (commaIdx < 0) {
    throw new Error('Data URL inválido para exportación.');
  }
  const b64 = dataUrl.slice(commaIdx + 1);
  const binStr = atob(b64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i += 1) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return bytes;
}

function escapePdfText(text) {
  return String(text || '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

/**
 * Construye un archivo PDF válido a partir de páginas `{ width, height, jpegBytes }`.
 */
export function buildPdfFromJpegPages(pages = [], { title = 'Calendario SamiTime' } = {}) {
  if (!Array.isArray(pages) || pages.length === 0) {
    throw new Error('No hay páginas para generar el PDF.');
  }

  const PAGE_W = 595.28;
  const PAGE_H = 841.89;

  // Object numbering:
  // 1: Catalog
  // 2: Pages
  // 3: Info
  // For each page i (0..N-1):
  //   pageObj = 4 + i * 3
  //   imgObj  = 5 + i * 3
  //   cntObj  = 6 + i * 3
  const objects = [];
  const pageKids = [];

  for (let i = 0; i < pages.length; i += 1) {
    const pageObjId = 4 + i * 3;
    const imgObjId = 5 + i * 3;
    const cntObjId = 6 + i * 3;
    pageKids.push(`${pageObjId} 0 R`);

    const p = pages[i];
    if (!(p.jpegBytes instanceof Uint8Array) || p.jpegBytes.length < 4) {
      throw new Error(`Página ${i + 1} sin imagen JPEG válida.`);
    }

    const contentStr = `q\n${PAGE_W.toFixed(2)} 0 0 ${PAGE_H.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;

    objects.push({
      id: pageObjId,
      chunks: [
        encodeAscii(
          `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W.toFixed(2)} ${PAGE_H.toFixed(
            2
          )}] /Resources << /XObject << /Im0 ${imgObjId} 0 R >> >> /Contents ${cntObjId} 0 R >>\nendobj\n`
        ),
      ],
    });

    objects.push({
      id: imgObjId,
      chunks: [
        encodeAscii(
          `${imgObjId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${Math.round(
            p.width
          )} /Height ${Math.round(
            p.height
          )} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpegBytes.length} >>\nstream\n`
        ),
        p.jpegBytes,
        encodeAscii('\nendstream\nendobj\n'),
      ],
    });

    objects.push({
      id: cntObjId,
      chunks: [
        encodeAscii(`${cntObjId} 0 obj\n<< /Length ${contentStr.length} >>\nstream\n${contentStr}endstream\nendobj\n`),
      ],
    });
  }

  const catalogObj = {
    id: 1,
    chunks: [encodeAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n')],
  };
  const pagesObj = {
    id: 2,
    chunks: [
      encodeAscii(`2 0 obj\n<< /Type /Pages /Kids [${pageKids.join(' ')}] /Count ${pages.length} >>\nendobj\n`),
    ],
  };
  const infoObj = {
    id: 3,
    chunks: [
      encodeAscii(
        `3 0 obj\n<< /Title (${escapePdfText(title)}) /Producer (SamiTime PWA) >>\nendobj\n`
      ),
    ],
  };

  const allObjects = [catalogObj, pagesObj, infoObj, ...objects].sort((a, b) => a.id - b.id);

  const fileChunks = [encodeAscii('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n')];
  let byteOffset = fileChunks[0].length;
  const offsets = new Map();

  for (const obj of allObjects) {
    offsets.set(obj.id, byteOffset);
    for (const chunk of obj.chunks) {
      fileChunks.push(chunk);
      byteOffset += chunk.length;
    }
  }

  const xrefOffset = byteOffset;
  const totalCount = allObjects.length + 1;
  const xrefLines = [`xref\n0 ${totalCount}\n0000000000 65535 f \n`];
  for (let id = 1; id < totalCount; id += 1) {
    const off = offsets.get(id) || 0;
    xrefLines.push(`${String(off).padStart(10, '0')} 00000 n \n`);
  }
  xrefLines.push(
    `trailer\n<< /Size ${totalCount} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  );

  fileChunks.push(encodeAscii(xrefLines.join('')));
  return concatUint8Arrays(fileChunks);
}
