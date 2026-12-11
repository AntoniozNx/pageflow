// PDF.js & DOCX-Preview loader + high-DPI rendering, rotation, full-text search, table detection & outline helper
window.PdfHelper = (() => {
  let initialized = false;
  let assetPaths = null;
  const activeRenderTasks = new WeakMap();

  function toScriptUrl(filePath) {
    if (!filePath) return '';
    if (/^(https?:|blob:|data:|\.?\/)/i.test(filePath)) return filePath;
    return 'file:///' + filePath.replace(/\\/g, '/');
  }

  function loadScript(filePath) {
    return new Promise((resolve, reject) => {
      const normalized = toScriptUrl(filePath);
      const s = document.createElement('script');
      s.src = normalized;
      s.onload = () => resolve();
      s.onerror = err => reject(err);
      document.head.appendChild(s);
    });
  }

  async function ensureLoaded() {
    if (initialized && window.pdfjsLib) return;
    assetPaths = await window.docApi.getAssetPaths();
    if (!window.pdfjsLib) {
      await loadScript(assetPaths.pdfjsScript);
    }
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = toScriptUrl(assetPaths.pdfjsWorker);
    initialized = true;
  }

  async function ensureDocxPreviewLoaded() {
    if (!assetPaths) assetPaths = await window.docApi.getAssetPaths();
    if (!window.JSZip && assetPaths.jszipScript) {
      await loadScript(assetPaths.jszipScript);
    }
    if (!window.docx && assetPaths.docxPreviewScript) {
      await loadScript(assetPaths.docxPreviewScript);
    }
  }

  function base64ToUint8Array(base64) {
    const binary = atob(base64);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  }

  async function openPdfDocument(filePath) {
    await ensureLoaded();
    const b64 = await window.docApi.readFileBase64(filePath);
    const data = base64ToUint8Array(b64);
    const opts = { data };
    if (assetPaths?.pdfjsCmaps) {
      opts.cMapUrl = toScriptUrl(assetPaths.pdfjsCmaps);
      opts.cMapPacked = true;
    }
    const loadingTask = window.pdfjsLib.getDocument(opts);
    return loadingTask.promise;
  }

  async function renderPageToCanvas(pdfDoc, pageNum, canvas, scale = 1.2, extraRotation = 0, options = {}) {
    const prevTask = activeRenderTasks.get(canvas);
    if (prevTask) {
      try { prevTask.cancel(); } catch (_) {}
      activeRenderTasks.delete(canvas);
    }

    const page = await pdfDoc.getPage(pageNum);
    const totalRotation = ((page.rotate || 0) + (extraRotation || 0) + 360) % 360;
    const dpr = options.useDpr ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    const cssViewport = page.getViewport({ scale, rotation: totalRotation });
    const renderViewport = page.getViewport({ scale: scale * dpr, rotation: totalRotation });

    const cssWidth = Math.max(1, Math.floor(cssViewport.width));
    const cssHeight = Math.max(1, Math.floor(cssViewport.height));
    canvas.width = Math.max(1, Math.floor(renderViewport.width));
    canvas.height = Math.max(1, Math.floor(renderViewport.height));
    if (options.useDpr) {
      canvas.style.width = `${cssWidth}px`;
      canvas.style.height = `${cssHeight}px`;
    }

    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const renderTask = page.render({ canvasContext: ctx, viewport: renderViewport });
    activeRenderTasks.set(canvas, renderTask);
    try {
      await renderTask.promise;
    } catch (err) {
      if (err?.name === 'RenderingCancelledException') return null;
      throw err;
    } finally {
      if (activeRenderTasks.get(canvas) === renderTask) {
        activeRenderTasks.delete(canvas);
      }
    }

    const baseVp = page.getViewport({ scale: 1, rotation: totalRotation });
    return { widthPt: baseVp.width, heightPt: baseVp.height, cssWidth, cssHeight, dpr, viewport: cssViewport };
  }

  async function extractStructuredLines(page) {
    const tc = await page.getTextContent();
    if (!tc || !tc.items || tc.items.length === 0) return [];

    const rows = [];
    for (const item of tc.items) {
      const str = (item.str || '').trim();
      if (!str) continue;
      const y = Math.round(item.transform[5]);
      const x = item.transform[4];
      let row = rows.find(r => Math.abs(r.y - y) <= 4);
      if (!row) {
        row = { y, parts: [] };
        rows.push(row);
      }
      row.parts.push({ x, str });
    }

    rows.sort((a, b) => b.y - a.y);
    return rows
      .map(r => {
        r.parts.sort((a, b) => a.x - b.x);
        return r.parts.map(p => p.str).join(' ').replace(/\s+/g, ' ').trim();
      })
      .filter(Boolean);
  }

  // Extract tabular rows (multi-column aligned cells) from PDF pages for CSV export
  async function extractPdfTableRows(filePath) {
    const pdfDoc = await openPdfDocument(filePath);
    const allRows = [];

    for (let p = 1; p <= pdfDoc.numPages; p++) {
      const page = await pdfDoc.getPage(p);
      const tc = await page.getTextContent();
      if (!tc?.items?.length) continue;

      const yBuckets = [];
      for (const item of tc.items) {
        const str = (item.str || '').trim();
        if (!str) continue;
        const y = Math.round(item.transform[5]);
        const x = item.transform[4];
        const w = item.width || str.length * 5;
        let bucket = yBuckets.find(b => Math.abs(b.y - y) <= 4.5);
        if (!bucket) {
          bucket = { y, items: [] };
          yBuckets.push(bucket);
        }
        bucket.items.push({ x, endX: x + w, str });
      }

      yBuckets.sort((a, b) => b.y - a.y);
      if (yBuckets.length > 0 && pdfDoc.numPages > 1) {
        allRows.push([`--- Pagina ${p} ---`]);
      }

      for (const b of yBuckets) {
        b.items.sort((a, c) => a.x - c.x);
        const cells = [];
        let currCell = b.items[0].str;
        let lastEndX = b.items[0].endX;

        for (let i = 1; i < b.items.length; i++) {
          const it = b.items[i];
          // Gap > 14pt indicates a separate column cell
          if (it.x - lastEndX > 14) {
            cells.push(currCell.trim());
            currCell = it.str;
          } else {
            currCell += ' ' + it.str;
          }
          lastEndX = Math.max(lastEndX, it.endX);
        }
        cells.push(currCell.trim());
        if (cells.some(Boolean)) {
          allRows.push(cells);
        }
      }
    }

    return allRows;
  }

  async function searchPdfText(pdfDoc, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q || !pdfDoc) return [];

    const results = [];
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      const page = await pdfDoc.getPage(p);
      const lines = await extractStructuredLines(page);
      const full = lines.join(' ');
      const lower = full.toLowerCase();
      let idx = lower.indexOf(q);
      if (idx !== -1) {
        let count = 0;
        let pos = idx;
        while (pos !== -1) {
          count++;
          pos = lower.indexOf(q, pos + q.length);
        }
        const start = Math.max(0, idx - 40);
        const end = Math.min(full.length, idx + q.length + 60);
        results.push({
          pageNum: p,
          count,
          snippet: (start > 0 ? '…' : '') + full.slice(start, end) + (end < full.length ? '…' : '')
        });
      }
    }
    return results;
  }

  async function extractAllPdfText(pdfDoc) {
    if (!pdfDoc) return { pagesText: [], plainText: '', words: 0, readingMinutes: 1 };
    const pagesText = [];
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      const page = await pdfDoc.getPage(p);
      const lines = await extractStructuredLines(page);
      pagesText.push({ pageNum: p, lines });
    }
    const plainText = pagesText
      .map(pt => `--- Pagina ${pt.pageNum} ---\n${pt.lines.join('\n')}`)
      .join('\n\n');
    const cleanWords = pagesText.map(pt => pt.lines.join(' ')).join(' ').trim();
    const words = cleanWords ? cleanWords.split(/\s+/).filter(Boolean).length : 0;
    const readingMinutes = Math.max(1, Math.ceil(words / 200));
    return { pagesText, plainText, words, readingMinutes };
  }

  async function extractOutlineChapters(pdfDoc) {
    const outline = await pdfDoc.getOutline();
    if (!outline || outline.length === 0) return [];

    const totalPages = pdfDoc.numPages;
    const rawEntries = [];

    async function resolveEntry(item) {
      let dest = item.dest;
      if (typeof dest === 'string') {
        dest = await pdfDoc.getDestination(dest);
      }
      if (Array.isArray(dest) && dest[0]) {
        try {
          const pageIndex = await pdfDoc.getPageIndex(dest[0]);
          rawEntries.push({
            title: (item.title || '').trim() || 'Capitol',
            startPage: pageIndex + 1
          });
        } catch (_) {}
      }
    }

    const sourceItems = outline.length === 1 && outline[0].items?.length > 1
      ? outline[0].items
      : outline;

    for (const it of sourceItems) {
      await resolveEntry(it);
    }

    if (rawEntries.length === 0) return [];

    rawEntries.sort((a, b) => a.startPage - b.startPage);
    const deduped = [];
    for (const e of rawEntries) {
      if (deduped.length > 0 && deduped[deduped.length - 1].startPage === e.startPage) {
        continue;
      }
      deduped.push(e);
    }

    return deduped.map((entry, idx) => {
      const nextStart = deduped[idx + 1]?.startPage;
      const endPage = nextStart ? Math.max(entry.startPage, nextStart - 1) : totalPages;
      return {
        title: entry.title,
        startPage: entry.startPage,
        endPage
      };
    });
  }

  function parsePageSelection(rangeStr, totalPages) {
    const clean = String(rangeStr || '').trim();
    if (!clean) {
      return Array.from({ length: totalPages }, (_, i) => i + 1);
    }
    const out = [];
    const parts = clean.split(/[,;]+/).map(s => s.trim()).filter(Boolean);
    for (const seg of parts) {
      const m = seg.match(/^(\d+)\s*-\s*(\d+)$/);
      if (m) {
        const a = Math.max(1, Math.min(totalPages, parseInt(m[1], 10)));
        const b = Math.max(1, Math.min(totalPages, parseInt(m[2], 10)));
        const step = a <= b ? 1 : -1;
        for (let p = a; step > 0 ? p <= b : p >= b; p += step) out.push(p);
      } else if (/^\d+$/.test(seg)) {
        const p = parseInt(seg, 10);
        if (p >= 1 && p <= totalPages) out.push(p);
      }
    }
    return out.length > 0 ? out : Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  async function renderPdfForConversion(pdfPath, { scale = 1.85, imageMime = 'image/jpeg', quality = 0.9, needImages = true, pageRange = '' } = {}, onProgress = () => {}) {
    const pdfDoc = await openPdfDocument(pdfPath);
    const targetPages = parsePageSelection(pageRange, pdfDoc.numPages);
    const total = targetPages.length;
    const pages = [];
    const canvas = document.createElement('canvas');

    for (let idx = 0; idx < total; idx++) {
      const p = targetPages[idx];
      const page = await pdfDoc.getPage(p);
      const baseVp = page.getViewport({ scale: 1 });
      const lines = await extractStructuredLines(page);

      // Force image rendering if page appears scanned (<18 chars) so Auto-OCR can read it!
      const pageLooksScanned = lines.join('').trim().length < 18;
      let dataUrl = '';
      if (needImages || pageLooksScanned) {
        const vp = page.getViewport({ scale: pageLooksScanned ? Math.max(scale, 2.0) : scale });
        canvas.width = Math.floor(vp.width);
        canvas.height = Math.floor(vp.height);
        const ctx = canvas.getContext('2d', { alpha: false });
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;
        dataUrl = canvas.toDataURL(imageMime, quality);
      }

      pages.push({
        pageNumber: p,
        widthPt: baseVp.width,
        heightPt: baseVp.height,
        lines,
        dataUrl
      });

      onProgress({
        percent: Math.round(((idx + 1) / total) * 60),
        stage: `Procesare pagina ${p} (${idx + 1}/${total})...`
      });
    }

    return pages;
  }

  async function renderPdfForCompression(pdfPath, dpi = 140, jpegQuality = 0.66, onProgress = () => {}) {
    const pdfDoc = await openPdfDocument(pdfPath);
    const total = pdfDoc.numPages;
    const scale = dpi / 72;
    const canvas = document.createElement('canvas');
    const out = [];

    for (let p = 1; p <= total; p++) {
      const page = await pdfDoc.getPage(p);
      const baseVp = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale });
      canvas.width = Math.max(1, Math.floor(vp.width));
      canvas.height = Math.max(1, Math.floor(vp.height));
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;

      out.push({
        widthPt: baseVp.width,
        heightPt: baseVp.height,
        dataUrl: canvas.toDataURL('image/jpeg', jpegQuality)
      });

      onProgress({
        percent: Math.round((p / total) * 70),
        stage: `Optimizare pagina ${p}/${total} (${dpi} DPI)...`
      });
    }
    return out;
  }

  async function renderDocxNative(filePath, containerEl) {
    await ensureDocxPreviewLoaded();
    const b64 = await window.docApi.readFileBase64(filePath);
    const bytes = base64ToUint8Array(b64);
    containerEl.innerHTML = '';
    await window.docx.renderAsync(bytes.buffer, containerEl, null, {
      inWrapper: false,
      ignoreWidth: false
    });
  }

  return {
    openPdfDocument,
    renderPageToCanvas,
    extractStructuredLines,
    extractPdfTableRows,
    extractOutlineChapters,
    searchPdfText,
    extractAllPdfText,
    renderPdfForConversion,
    renderPdfForCompression,
    renderDocxNative
  };
})();
