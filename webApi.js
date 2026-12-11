// PageFlow 3.0 — Complete 100% Client-Side Web Engine (runs in any browser: Chrome, Safari/MacBook, Edge, Firefox)
// Automatically activates when window.docApi is not provided by Electron preload.
(() => {
  if (window.docApi) return; // Running inside Electron desktop — use native IPC bridge

  const CDN = {
    pdfjs: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js',
    pdfjsWorker: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js',
    pdfjsCmaps: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/cmaps/',
    jszip: 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
    docxPreview: 'https://cdn.jsdelivr.net/npm/docx-preview@0.3.3/dist/docx-preview.min.js',
    pdfLib: 'https://cdn.jsdelivr.net/npm/pdf-lib@1.17.1/dist/pdf-lib.min.js',
    mammoth: 'https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js',
    marked: 'https://cdn.jsdelivr.net/npm/marked@15.0.0/marked.min.js',
    pptxgen: 'https://cdn.jsdelivr.net/npm/pptxgenjs@3.12.0/dist/pptxgen.bundle.js',
    tesseract: 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js'
  };

  const SETTINGS_KEY = 'pageflow_web_settings_v1';
  const fileRegistry = new Map(); // virtualPath -> { name, ext, size, file?, bytes?, mime? }
  const progressListeners = new Map(); // channel -> Set<fn>
  const loadedScripts = new Map();
  let fileIdSeq = 1;

  // Mark body as web-mode as soon as DOM is ready
  const applyWebModeClass = () => document.body?.classList.add('web-mode');
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applyWebModeClass);
  } else {
    applyWebModeClass();
  }

  function loadCdnScript(url) {
    if (loadedScripts.has(url)) return loadedScripts.get(url);
    const p = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = url;
      s.crossOrigin = 'anonymous';
      s.onload = () => resolve();
      s.onerror = () => reject(new Error(`Nu s-a putut încărca biblioteca: ${url}`));
      document.head.appendChild(s);
    });
    loadedScripts.set(url, p);
    return p;
  }

  async function ensurePdfLib() {
    if (!window.PDFLib) await loadCdnScript(CDN.pdfLib);
    return window.PDFLib;
  }

  async function ensureJSZip() {
    if (!window.JSZip) await loadCdnScript(CDN.jszip);
    return window.JSZip;
  }

  async function ensureMammoth() {
    if (!window.mammoth) await loadCdnScript(CDN.mammoth);
    return window.mammoth;
  }

  async function ensureMarked() {
    if (!window.marked) await loadCdnScript(CDN.marked);
    return window.marked;
  }

  async function ensurePptxGen() {
    if (!window.PptxGenJS) await loadCdnScript(CDN.pptxgen);
    return window.PptxGenJS;
  }

  async function ensureTesseract() {
    if (!window.Tesseract) await loadCdnScript(CDN.tesseract);
    return window.Tesseract;
  }

  function emitProgress(channel, data) {
    const set = progressListeners.get(channel);
    if (!set) return;
    for (const fn of set) {
      try { fn(data); } catch (_) {}
    }
  }

  function getExt(name) {
    const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
    return m ? m[1] : '';
  }

  function sanitizeName(name) {
    return String(name || 'document')
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160) || 'document';
  }

  function registerFileObj(file) {
    for (const [vpath, entry] of fileRegistry.entries()) {
      if (entry.file === file) return vpath;
    }
    const id = fileIdSeq++;
    const name = file.name || `document_${id}`;
    const ext = getExt(name);
    const vpath = `web://${id}/${name}`;
    fileRegistry.set(vpath, {
      path: vpath,
      name,
      ext,
      size: file.size || 0,
      file,
      bytes: null,
      mime: file.type || ''
    });
    return vpath;
  }

  function registerBytes(bytes, name, mime = 'application/octet-stream') {
    const id = fileIdSeq++;
    const cleanName = sanitizeName(name);
    const ext = getExt(cleanName);
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const vpath = `web://out_${id}/${cleanName}`;
    fileRegistry.set(vpath, {
      path: vpath,
      name: cleanName,
      ext,
      size: u8.byteLength,
      file: null,
      bytes: u8,
      mime
    });
    return { path: vpath, name: cleanName, ext, size: u8.byteLength };
  }

  async function getFileBytes(vpath) {
    const entry = fileRegistry.get(vpath);
    if (!entry) throw new Error('Fișierul nu a fost găsit în sesiunea curentă.');
    if (entry.bytes) return entry.bytes;
    if (entry.file) {
      const buf = await entry.file.arrayBuffer();
      entry.bytes = new Uint8Array(buf);
      entry.size = entry.bytes.byteLength;
      return entry.bytes;
    }
    throw new Error('Nu există date pentru acest fișier.');
  }

  function uint8ToBase64(u8) {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < u8.length; i += chunk) {
      binary += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function dataUrlToUint8(dataUrl) {
    const base64 = String(dataUrl || '').split(',')[1] || '';
    const bin = atob(base64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8;
  }

  function triggerDownload(bytesOrBlob, filename, mime = 'application/octet-stream') {
    const blob = bytesOrBlob instanceof Blob ? bytesOrBlob : new Blob([bytesOrBlob], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = sanitizeName(filename);
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    return blob;
  }

  function loadSettings() {
    const defaults = {
      saveMode: 'browser_download',
      theme: 'dark',
      soundEnabled: true,
      officeAvailable: { word: false, powerpoint: false },
      recentFiles: []
    };
    try {
      const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      return { ...defaults, ...raw };
    } catch (_) {
      return defaults;
    }
  }

  function saveSettings(partial) {
    const next = { ...loadSettings(), ...partial };
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    } catch (_) {}
    return next;
  }

  function addRecent(vpath, name, size, category, badge) {
    const st = loadSettings();
    const list = Array.isArray(st.recentFiles) ? st.recentFiles : [];
    list.unshift({ filePath: vpath, name, size, category, badge, createdAt: Date.now() });
    saveSettings({ recentFiles: list.slice(0, 30) });
  }

  function saveAndDownloadBytes(bytes, filename, mime, category, badge) {
    const reg = registerBytes(bytes, filename, mime);
    triggerDownload(bytes, reg.name, mime);
    addRecent(reg.path, reg.name, reg.size, category, badge);
    return { canceled: false, outputPath: reg.path, size: reg.size };
  }

  function parsePageRange(rangeStr, totalPages) {
    const clean = String(rangeStr || '').trim();
    if (!clean) return Array.from({ length: totalPages }, (_, i) => i + 1);
    const out = [];
    for (const seg of clean.split(/[,;]+/).map(s => s.trim()).filter(Boolean)) {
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

  function hexToRgb01(hex) {
    const clean = String(hex || '#64748b').replace('#', '');
    const n = parseInt(clean.length === 3 ? clean.split('').map(c => c + c).join('') : clean, 16) || 0;
    return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
  }

  function stripDiacriticsWinAnsi(str) {
    return String(str || '')
      .replace(/[ăâ]/g, 'a').replace(/[ĂÂ]/g, 'A')
      .replace(/[î]/g, 'i').replace(/[Î]/g, 'I')
      .replace(/[șş]/g, 's').replace(/[ȘŞ]/g, 'S')
      .replace(/[țţ]/g, 't').replace(/[ȚŢ]/g, 'T')
      .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');
  }

  function escapeXml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  // Pure-browser minimal valid .DOCX builder using JSZip (supports full UTF-8 Romanian diacritics!)
  async function buildSimpleDocxBytes(title, paragraphs) {
    const JSZip = await ensureJSZip();
    const zip = new JSZip();

    const bodyXml = paragraphs.map(p => {
      const txt = escapeXml(p.text || '');
      if (p.heading) {
        return `<w:p><w:pPr><w:spacing w:before="200" w:after="100"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="28"/><w:color w:val="0F172A"/></w:rPr><w:t xml:space="preserve">${txt}</w:t></w:r></w:p>`;
      }
      return `<w:p><w:pPr><w:spacing w:after="100"/></w:pPr><w:r><w:rPr><w:sz w:val="22"/></w:rPr><w:t xml:space="preserve">${txt}</w:t></w:r></w:p>`;
    }).join('');

    zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`);

    zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`);

    zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:pPr><w:spacing w:after="180"/></w:pPr><w:r><w:rPr><w:b/><w:sz w:val="34"/><w:color w:val="0284C7"/></w:rPr><w:t xml:space="preserve">${escapeXml(title)}</w:t></w:r></w:p>
    ${bodyXml}
    <w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134"/></w:sectPr>
  </w:body>
</w:document>`);

    return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
  }

  // Render text lines into a clean multi-page PDF via pdf-lib
  async function buildTextPdfBytes(title, text) {
    const { PDFDocument, StandardFonts, rgb } = await ensurePdfLib();
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
    const pageW = 595.28;
    const pageH = 841.89;
    const margin = 48;
    const maxW = pageW - margin * 2;
    const lineH = 15;

    let page = doc.addPage([pageW, pageH]);
    let y = pageH - margin;

    if (title) {
      page.drawText(stripDiacriticsWinAnsi(title), { x: margin, y, size: 15, font: fontBold, color: rgb(0.05, 0.2, 0.45) });
      y -= 26;
    }

    const rawLines = stripDiacriticsWinAnsi(text).split(/\r?\n/);
    for (const raw of rawLines) {
      const words = raw.split(/\s+/);
      let line = '';
      for (const w of words) {
        const test = line ? `${line} ${w}` : w;
        if (font.widthOfTextAtSize(test, 10.5) > maxW && line) {
          if (y < margin + 12) { page = doc.addPage([pageW, pageH]); y = pageH - margin; }
          page.drawText(line, { x: margin, y, size: 10.5, font, color: rgb(0.1, 0.12, 0.16) });
          y -= lineH;
          line = w;
        } else {
          line = test;
        }
      }
      if (y < margin + 12) { page = doc.addPage([pageW, pageH]); y = pageH - margin; }
      if (line) page.drawText(line, { x: margin, y, size: 10.5, font, color: rgb(0.1, 0.12, 0.16) });
      y -= lineH;
    }
    return doc.save();
  }

  async function parsePptxBytes(bytes) {
    const JSZip = await ensureJSZip();
    const zip = await JSZip.loadAsync(bytes);
    const slideFiles = Object.keys(zip.files)
      .filter(k => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
      .sort((a, b) => {
        const na = parseInt(a.match(/slide(\d+)/i)?.[1] || '0', 10);
        const nb = parseInt(b.match(/slide(\d+)/i)?.[1] || '0', 10);
        return na - nb;
      });

    const slides = [];
    for (let i = 0; i < slideFiles.length; i++) {
      const xml = await zip.file(slideFiles[i]).async('string');
      const texts = [...xml.matchAll(/<a:t[^>]*>([\s\S]*?)<\/a:t>/g)]
        .map(m => m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim())
        .filter(Boolean);
      const title = texts[0] || `Slide ${i + 1}`;
      const bullets = texts.slice(1);
      slides.push({ slideNum: i + 1, title, bullets, images: [], notes: '' });
    }
    return slides;
  }

  async function analyzeDocWeb(vpath) {
    const entry = fileRegistry.get(vpath);
    if (!entry) return null;
    const bytes = await getFileBytes(vpath);
    let plainText = '';
    let html = '';
    let slides = null;

    if (entry.ext === 'docx') {
      const mammoth = await ensureMammoth();
      const res = await mammoth.extractRawText({ arrayBuffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
      plainText = res.value || '';
    } else if (entry.ext === 'pptx') {
      slides = await parsePptxBytes(bytes);
      plainText = slides.map(s => `Slide ${s.slideNum}: ${s.title}\n${s.bullets.join('\n')}`).join('\n\n');
    } else if (entry.ext === 'md') {
      const marked = await ensureMarked();
      plainText = new TextDecoder().decode(bytes);
      html = marked.parse(plainText);
    } else if (entry.ext === 'html') {
      html = new TextDecoder().decode(bytes);
      const div = document.createElement('div');
      div.innerHTML = html;
      plainText = div.textContent || '';
    } else {
      plainText = new TextDecoder().decode(bytes);
      html = `<pre style="white-space:pre-wrap;">${escapeXml(plainText)}</pre>`;
    }

    const words = plainText.trim() ? plainText.trim().split(/\s+/).length : 0;
    return {
      plainText,
      html,
      slides,
      words,
      readingMinutes: Math.max(1, Math.ceil(words / 200))
    };
  }

  function getAcceptForPreset(preset) {
    switch (preset) {
      case 'viewer': return '.pdf,.docx,.pptx,.txt,.md,.html';
      case 'splitter': return '.pdf,.docx,.pptx';
      case 'organizer': return '.pdf,.png,.jpg,.jpeg,.webp';
      case 'ocr': return '.pdf,.png,.jpg,.jpeg,.webp,.bmp';
      case 'imagesOnly': return '.png,.jpg,.jpeg,.webp';
      case 'compressible': return '.pdf,.docx,.pptx';
      case 'officeOnly': return '.docx,.pptx';
      case 'tables': return '.pdf,.docx';
      default: return '.pdf,.docx,.pptx,.png,.jpg,.jpeg,.webp,.txt,.md,.html';
    }
  }

  function pickFilesWeb(opts = {}) {
    return new Promise(resolve => {
      const input = document.createElement('input');
      input.type = 'file';
      input.multiple = opts.multi !== false;
      input.accept = getAcceptForPreset(opts.preset);
      input.style.display = 'none';
      document.body.appendChild(input);

      let settled = false;
      const done = files => {
        if (settled) return;
        settled = true;
        input.remove();
        resolve(files);
      };

      input.addEventListener('change', () => {
        const list = Array.from(input.files || []).map(f => {
          const vpath = registerFileObj(f);
          const reg = fileRegistry.get(vpath);
          return { path: vpath, name: reg.name, ext: reg.ext, size: reg.size };
        });
        done(list);
      });

      window.addEventListener('focus', () => {
        setTimeout(() => {
          if (!settled && (!input.files || input.files.length === 0)) done([]);
        }, 400);
      }, { once: true });

      input.click();
    });
  }

  async function convertImageToPngOrJpegBytes(dataUrl, preferJpeg = false) {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = dataUrl; });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth || img.width;
    c.height = img.naturalHeight || img.height;
    const ctx = c.getContext('2d');
    if (preferJpeg) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
    }
    ctx.drawImage(img, 0, 0);
    const outUrl = c.toDataURL(preferJpeg ? 'image/jpeg' : 'image/png', 0.9);
    return { bytes: dataUrlToUint8(outUrl), width: c.width, height: c.height, isJpeg: preferJpeg };
  }

  async function runWebOcrOnDataUrl(dataUrl, lang = 'ro-RO', onProgress = () => {}) {
    const Tesseract = await ensureTesseract();
    const tessLang = String(lang || '').startsWith('ro') ? 'ron' : 'eng';
    const res = await Tesseract.recognize(dataUrl, tessLang, {
      logger: m => {
        if (m.status === 'recognizing text' && typeof m.progress === 'number') {
          onProgress(m.progress);
        }
      }
    });
    const text = (res?.data?.text || '').trim();
    const lines = text ? text.split(/\r?\n/).filter(Boolean) : [];
    const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
    return { text, lines, wordCount: words };
  }

  // ==================== EXPOSE window.docApi FOR WEB ====================
  window.docApi = {
    isWeb: true,

    getPathForFile: file => (file ? registerFileObj(file) : ''),

    minimizeWindow: async () => {},
    maximizeWindow: async () => {},
    closeWindow: async () => {},

    getSettings: async () => loadSettings(),
    updateSettings: async partial => saveSettings(partial),
    clearRecentFiles: async () => saveSettings({ recentFiles: [] }),
    pickFolder: async () => null,
    pickFiles: opts => pickFilesWeb(opts),

    inspectFile: async fp => {
      const entry = fileRegistry.get(fp);
      if (!entry) return null;
      return { path: entry.path, name: entry.name, ext: entry.ext, size: entry.size };
    },

    readFileBase64: async fp => {
      const u8 = await getFileBytes(fp);
      return uint8ToBase64(u8);
    },

    saveDataUrl: async ({ dataUrl, suggestedName, category }) => {
      const u8 = dataUrlToUint8(dataUrl);
      const mime = dataUrl.startsWith('data:image/jpeg') ? 'image/jpeg' : 'image/png';
      return saveAndDownloadBytes(u8, suggestedName || 'pagina.png', mime, category || 'export', 'PNG');
    },

    openPath: async fp => {
      const entry = fileRegistry.get(fp);
      if (!entry) return;
      const u8 = await getFileBytes(fp);
      const blob = new Blob([u8], { type: entry.mime || (entry.ext === 'pdf' ? 'application/pdf' : 'application/octet-stream') });
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank');
    },

    showInFolder: async () => {},
    openSaveFolder: async () => {
      window.AppUI?.showToast('În modul Web, fișierele se descarcă direct în folderul Downloads al dispozitivului tău.');
    },

    getAssetPaths: async () => ({
      pdfjsScript: CDN.pdfjs,
      pdfjsWorker: CDN.pdfjsWorker,
      pdfjsCmaps: CDN.pdfjsCmaps,
      jszipScript: CDN.jszip,
      docxPreviewScript: CDN.docxPreview
    }),

    officeToTempPdf: async fp => {
      const entry = fileRegistry.get(fp);
      if (!entry) throw new Error('Fișierul nu a fost găsit.');
      if (entry.ext === 'pdf') return { tempPdfPath: fp };
      const analysis = await analyzeDocWeb(fp);
      const pdfBytes = await buildTextPdfBytes(entry.name.replace(/\.[^.]+$/, ''), analysis?.plainText || 'Document gol.');
      const reg = registerBytes(pdfBytes, `${entry.name}.pdf`, 'application/pdf');
      return { tempPdfPath: reg.path };
    },

    runDirectConvert: async ({ inputPath, targetFormat }) => {
      const entry = fileRegistry.get(inputPath);
      if (!entry) throw new Error('Fișierul nu a fost găsit.');
      const base = entry.name.replace(/\.[^.]+$/, '');
      const analysis = await analyzeDocWeb(inputPath);
      const text = analysis?.plainText || '';

      if (targetFormat === 'txt') {
        const bytes = new TextEncoder().encode(text);
        return saveAndDownloadBytes(bytes, `${base}.txt`, 'text/plain;charset=utf-8', 'convert', 'TXT');
      }
      if (targetFormat === 'md') {
        const bytes = new TextEncoder().encode(`# ${base}\n\n${text}`);
        return saveAndDownloadBytes(bytes, `${base}.md`, 'text/markdown;charset=utf-8', 'convert', 'MD');
      }
      if (targetFormat === 'html') {
        const htmlDoc = `<!DOCTYPE html><html lang="ro"><head><meta charset="UTF-8"><title>${escapeXml(base)}</title></head><body style="font-family:Inter,sans-serif;max-width:800px;margin:40px auto;line-height:1.6;">${analysis?.html || `<pre>${escapeXml(text)}</pre>`}</body></html>`;
        return saveAndDownloadBytes(new TextEncoder().encode(htmlDoc), `${base}.html`, 'text/html;charset=utf-8', 'convert', 'HTML');
      }
      if (targetFormat === 'pdf') {
        const pdfBytes = await buildTextPdfBytes(base, text);
        return saveAndDownloadBytes(pdfBytes, `${base}.pdf`, 'application/pdf', 'convert', 'PDF');
      }
      if (targetFormat === 'docx') {
        const paras = text.split(/\r?\n/).filter(Boolean).map(t => ({ text: t }));
        const bytes = await buildSimpleDocxBytes(base, paras);
        return saveAndDownloadBytes(bytes, `${base}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'convert', 'DOCX');
      }
      if (targetFormat === 'pptx') {
        const PptxGenJS = await ensurePptxGen();
        const pptx = new PptxGenJS();
        const chunks = text.split(/\r?\n/).filter(Boolean);
        for (let i = 0; i < Math.max(1, chunks.length); i += 6) {
          const slide = pptx.addSlide();
          slide.addText(i === 0 ? base : `${base} (${Math.floor(i / 6) + 1})`, { x: 0.5, y: 0.4, w: 9, h: 0.6, fontSize: 22, bold: true, color: '0284C7' });
          const body = chunks.slice(i, i + 6).map(l => `• ${l}`).join('\n');
          slide.addText(body || ' ', { x: 0.5, y: 1.2, w: 9, h: 4, fontSize: 14, color: '1E293B' });
        }
        const ab = await pptx.write({ outputType: 'arraybuffer' });
        return saveAndDownloadBytes(new Uint8Array(ab), `${base}.pptx`, 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'convert', 'PPTX');
      }
      throw new Error(`Formatul ${targetFormat.toUpperCase()} nu este suportat pentru acest fișier în modul Web.`);
    },

    mergeImages: async ({ imagePaths, targetFormat }) => {
      const { PDFDocument } = await ensurePdfLib();
      const pdf = await PDFDocument.create();
      for (const ip of imagePaths) {
        const entry = fileRegistry.get(ip);
        if (!entry) continue;
        const raw = await getFileBytes(ip);
        const dataUrl = `data:${entry.mime || 'image/png'};base64,${uint8ToBase64(raw)}`;
        const conv = await convertImageToPngOrJpegBytes(dataUrl, true);
        const img = await pdf.embedJpg(conv.bytes);
        const page = pdf.addPage([conv.width, conv.height]);
        page.drawImage(img, { x: 0, y: 0, width: conv.width, height: conv.height });
      }
      const out = await pdf.save();
      return saveAndDownloadBytes(out, `Imagini_Unite.${targetFormat === 'pdf' ? 'pdf' : 'pdf'}`, 'application/pdf', 'convert', 'PDF');
    },

    convertFromPdfData: async ({ sourcePath, targetFormat, pages, options = {} }) => {
      const entry = fileRegistry.get(sourcePath);
      const base = (entry?.name || 'Document').replace(/\.[^.]+$/, '');

      if (targetFormat === 'txt' || targetFormat === 'md' || targetFormat === 'html') {
        const combined = pages.map(p => `--- Pagina ${p.pageNumber} ---\n${(p.lines || []).join('\n')}`).join('\n\n');
        if (targetFormat === 'txt') {
          return saveAndDownloadBytes(new TextEncoder().encode(combined), `${base}.txt`, 'text/plain;charset=utf-8', 'convert', 'TXT');
        }
        if (targetFormat === 'md') {
          return saveAndDownloadBytes(new TextEncoder().encode(`# ${base}\n\n${combined}`), `${base}.md`, 'text/markdown;charset=utf-8', 'convert', 'MD');
        }
        const htmlDoc = `<!DOCTYPE html><html lang="ro"><head><meta charset="UTF-8"><title>${escapeXml(base)}</title></head><body style="font-family:Inter,sans-serif;max-width:820px;margin:32px auto;line-height:1.6;"><pre style="white-space:pre-wrap;">${escapeXml(combined)}</pre></body></html>`;
        return saveAndDownloadBytes(new TextEncoder().encode(htmlDoc), `${base}.html`, 'text/html;charset=utf-8', 'convert', 'HTML');
      }

      if (targetFormat === 'docx') {
        const paras = [];
        for (const p of pages) {
          paras.push({ heading: true, text: `Pagina ${p.pageNumber}` });
          for (const line of (p.lines || [])) paras.push({ text: line });
        }
        const bytes = await buildSimpleDocxBytes(base, paras);
        return saveAndDownloadBytes(bytes, `${base}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'convert', 'DOCX');
      }

      if (targetFormat === 'pptx') {
        const PptxGenJS = await ensurePptxGen();
        const pptx = new PptxGenJS();
        for (const p of pages) {
          const slide = pptx.addSlide();
          if (p.dataUrl && options.pdfToPptxMode !== 'editable') {
            slide.addImage({ data: p.dataUrl, x: 0.2, y: 0.2, w: 9.6, h: 5.2, sizing: { type: 'contain', w: 9.6, h: 5.2 } });
          } else {
            slide.addText(`Pagina ${p.pageNumber}`, { x: 0.5, y: 0.35, w: 9, h: 0.5, fontSize: 20, bold: true, color: '0284C7' });
            slide.addText((p.lines || []).slice(0, 12).join('\n') || ' ', { x: 0.5, y: 1.0, w: 9, h: 4.3, fontSize: 13, color: '1E293B' });
          }
        }
        const ab = await pptx.write({ outputType: 'arraybuffer' });
        return saveAndDownloadBytes(new Uint8Array(ab), `${base}.pptx`, 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'convert', 'PPTX');
      }

      if (targetFormat === 'png' || targetFormat === 'jpg') {
        const JSZip = await ensureJSZip();
        const zip = new JSZip();
        for (const p of pages) {
          if (!p.dataUrl) continue;
          zip.file(`${base}_Pag_${String(p.pageNumber).padStart(3, '0')}.${targetFormat}`, dataUrlToUint8(p.dataUrl));
        }
        const zBytes = await zip.generateAsync({ type: 'uint8array' });
        return saveAndDownloadBytes(zBytes, `${base}_Pagini_${targetFormat.toUpperCase()}.zip`, 'application/zip', 'convert', 'ZIP');
      }

      if (targetFormat === 'searchable_pdf') {
        return window.docApi.saveSearchablePdf({ pages, suggestedBaseName: `${base}_Cautabil` });
      }

      throw new Error(`Conversia către ${targetFormat} nu este suportată.`);
    },

    extractEmbeddedMedia: async ({ inputPath }) => {
      const entry = fileRegistry.get(inputPath);
      if (!entry) throw new Error('Fișierul nu a fost găsit.');
      const JSZip = await ensureJSZip();
      const srcZip = await JSZip.loadAsync(await getFileBytes(inputPath));
      const outZip = new JSZip();
      let count = 0;
      for (const [k, f] of Object.entries(srcZip.files)) {
        if (!f.dir && /^(ppt|word)\/media\//i.test(k)) {
          outZip.file(k.split('/').pop(), await f.async('uint8array'));
          count++;
        }
      }
      if (count === 0) throw new Error('Nu s-au găsit imagini încorporate în acest document.');
      const zBytes = await outZip.generateAsync({ type: 'uint8array' });
      const base = entry.name.replace(/\.[^.]+$/, '');
      return saveAndDownloadBytes(zBytes, `${base}_Imagini_${count}.zip`, 'application/zip', 'convert', 'MEDIA ZIP');
    },

    // ==================== OCR (TESSERACT.JS IN BROWSER) ====================
    getOcrLanguages: async () => [
      { tag: 'ro-RO', name: 'Română (Browser OCR)' },
      { tag: 'en-US', name: 'Engleză (Browser OCR)' }
    ],

    recognizeBatchOcr: async ({ items, lang }) => {
      const out = [];
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        emitProgress('ocr:progress', {
          percent: Math.round((i / items.length) * 100),
          stage: `OCR Pagina ${i + 1}/${items.length}...`
        });
        const r = await runWebOcrOnDataUrl(it.dataUrl, lang, p => {
          emitProgress('ocr:progress', {
            percent: Math.round(((i + p) / items.length) * 100),
            stage: `Recunoaștere text Pagina ${i + 1}/${items.length} (${Math.round(p * 100)}%)...`
          });
        });
        out.push({ pageNumber: it.pageNumber, ...r });
      }
      emitProgress('ocr:progress', { percent: 100, stage: 'OCR finalizat!' });
      return out;
    },

    saveSearchablePdf: async ({ pages, suggestedBaseName }) => {
      const { PDFDocument, StandardFonts, rgb } = await ensurePdfLib();
      const pdf = await PDFDocument.create();
      const font = await pdf.embedFont(StandardFonts.Helvetica);
      for (const p of pages) {
        const w = p.widthPt || 595;
        const h = p.heightPt || 842;
        const page = pdf.addPage([w, h]);
        if (p.dataUrl) {
          const isPng = p.dataUrl.startsWith('data:image/png');
          const img = isPng ? await pdf.embedPng(dataUrlToUint8(p.dataUrl)) : await pdf.embedJpg(dataUrlToUint8(p.dataUrl));
          page.drawImage(img, { x: 0, y: 0, width: w, height: h });
        }
        const txt = stripDiacriticsWinAnsi(p.text || (p.lines || []).join('\n'));
        if (txt.trim()) {
          const lines = txt.split(/\r?\n/).slice(0, 65);
          let y = h - 24;
          for (const ln of lines) {
            if (y < 14) break;
            page.drawText(ln.slice(0, 120), { x: 18, y, size: 8, font, color: rgb(1, 1, 1), opacity: 0.01 });
            y -= 11;
          }
        }
      }
      const bytes = await pdf.save();
      return saveAndDownloadBytes(bytes, `${suggestedBaseName || 'Document_OCR'}.pdf`, 'application/pdf', 'ocr', 'PDF OCR');
    },

    exportOcrDocument: async ({ pages, targetFormat, suggestedBaseName }) => {
      const base = suggestedBaseName || 'Extras_OCR';
      const combined = pages.map(p => `--- Pagina ${p.pageNumber} ---\n${p.text || ''}`).join('\n\n');
      if (targetFormat === 'txt') {
        return saveAndDownloadBytes(new TextEncoder().encode(combined), `${base}.txt`, 'text/plain;charset=utf-8', 'ocr', 'TXT');
      }
      if (targetFormat === 'md') {
        return saveAndDownloadBytes(new TextEncoder().encode(`# ${base}\n\n${combined}`), `${base}.md`, 'text/markdown;charset=utf-8', 'ocr', 'MD');
      }
      if (targetFormat === 'docx') {
        const paras = [];
        for (const p of pages) {
          paras.push({ heading: true, text: `Pagina ${p.pageNumber}` });
          for (const line of String(p.text || '').split(/\r?\n/).filter(Boolean)) paras.push({ text: line });
        }
        const bytes = await buildSimpleDocxBytes(base, paras);
        return saveAndDownloadBytes(bytes, `${base}.docx`, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'ocr', 'DOCX');
      }
      if (targetFormat === 'pptx') {
        const PptxGenJS = await ensurePptxGen();
        const pptx = new PptxGenJS();
        for (const p of pages) {
          const slide = pptx.addSlide();
          slide.addText(`Pagina ${p.pageNumber}`, { x: 0.5, y: 0.35, w: 9, h: 0.5, fontSize: 20, bold: true, color: '0284C7' });
          slide.addText(String(p.text || '').slice(0, 900) || ' ', { x: 0.5, y: 1.0, w: 9, h: 4.3, fontSize: 13, color: '1E293B' });
        }
        const ab = await pptx.write({ outputType: 'arraybuffer' });
        return saveAndDownloadBytes(new Uint8Array(ab), `${base}.pptx`, 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'ocr', 'PPTX');
      }
      throw new Error('Format neacceptat.');
    },

    // ==================== COMPRESSION ====================
    compressPdf: async ({ inputPath, renderedPages }) => {
      const entry = fileRegistry.get(inputPath);
      const { PDFDocument } = await ensurePdfLib();
      const pdf = await PDFDocument.create();
      for (const rp of renderedPages) {
        const img = await pdf.embedJpg(dataUrlToUint8(rp.dataUrl));
        const page = pdf.addPage([rp.widthPt, rp.heightPt]);
        page.drawImage(img, { x: 0, y: 0, width: rp.widthPt, height: rp.heightPt });
      }
      const bytes = await pdf.save({ useObjectStreams: true });
      const base = (entry?.name || 'Document').replace(/\.[^.]+$/, '');
      const res = saveAndDownloadBytes(bytes, `${base}_Comprimat.pdf`, 'application/pdf', 'compress', 'PDF COMPRIMAT');
      return { ...res, originalSize: entry?.size || bytes.byteLength, newSize: bytes.byteLength };
    },

    compressOoxml: async ({ inputPath, level = 'balanced' }) => {
      const entry = fileRegistry.get(inputPath);
      if (!entry) throw new Error('Fișierul nu a fost găsit.');
      const JSZip = await ensureJSZip();
      const zip = await JSZip.loadAsync(await getFileBytes(inputPath));
      const q = level === 'extreme' ? 0.52 : level === 'light' ? 0.82 : 0.68;
      const maxDim = level === 'extreme' ? 1100 : level === 'light' ? 1920 : 1480;

      for (const [k, f] of Object.entries(zip.files)) {
        if (!f.dir && /\.(jpe?g|png)$/i.test(k) && /^(ppt|word)\/media\//i.test(k)) {
          try {
            const raw = await f.async('uint8array');
            const mime = k.toLowerCase().endsWith('.png') ? 'image/png' : 'image/jpeg';
            const img = new Image();
            await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = `data:${mime};base64,${uint8ToBase64(raw)}`; });
            const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
            const c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(img.width * scale));
            c.height = Math.max(1, Math.round(img.height * scale));
            const ctx = c.getContext('2d');
            if (mime === 'image/jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, c.width, c.height); }
            ctx.drawImage(img, 0, 0, c.width, c.height);
            const outBytes = dataUrlToUint8(c.toDataURL(mime, q));
            if (outBytes.byteLength < raw.byteLength) {
              zip.file(k, outBytes);
            }
          } catch (_) {}
        }
      }

      const outBytes = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE', compressionOptions: { level: 9 } });
      const base = entry.name.replace(/\.[^.]+$/, '');
      const res = saveAndDownloadBytes(outBytes, `${base}_Comprimat.${entry.ext}`, entry.mime || 'application/octet-stream', 'compress', `${entry.ext.toUpperCase()} COMPRIMAT`);
      return { ...res, originalSize: entry.size, newSize: outBytes.byteLength };
    },

    // ==================== SPLITTER & ORGANIZER ====================
    splitChapters: async ({ pdfPath, originalBookName, chapters }) => {
      const { PDFDocument } = await ensurePdfLib();
      const JSZip = await ensureJSZip();
      const srcDoc = await PDFDocument.load(await getFileBytes(pdfPath));
      const zip = new JSZip();

      for (let i = 0; i < chapters.length; i++) {
        const ch = chapters[i];
        const outDoc = await PDFDocument.create();
        const indices = [];
        for (let p = ch.startPage; p <= ch.endPage; p++) {
          if (p >= 1 && p <= srcDoc.getPageCount()) indices.push(p - 1);
        }
        const copied = await outDoc.copyPages(srcDoc, indices);
        copied.forEach(pg => outDoc.addPage(pg));
        const chBytes = await outDoc.save();
        const chName = `${String(i + 1).padStart(2, '0')}_${sanitizeName(ch.title || `Capitol_${i + 1}`)}.pdf`;
        zip.file(chName, chBytes);
      }

      const zBytes = await zip.generateAsync({ type: 'uint8array' });
      const res = saveAndDownloadBytes(zBytes, `${sanitizeName(originalBookName)}_Capitole.zip`, 'application/zip', 'split', 'CAPITOLE ZIP');
      return { ...res, count: chapters.length };
    },

    extractSelectedPages: async ({ pdfPath, originalBookName, pageNumbers }) => {
      const { PDFDocument } = await ensurePdfLib();
      const srcDoc = await PDFDocument.load(await getFileBytes(pdfPath));
      const outDoc = await PDFDocument.create();
      const indices = pageNumbers.map(p => p - 1).filter(i => i >= 0 && i < srcDoc.getPageCount());
      const copied = await outDoc.copyPages(srcDoc, indices);
      copied.forEach(pg => outDoc.addPage(pg));
      const bytes = await outDoc.save();
      return saveAndDownloadBytes(bytes, `${sanitizeName(originalBookName)}_Extras_${indices.length}pag.pdf`, 'application/pdf', 'split', 'EXTRAS PDF');
    },

    inspectPdfMetadata: async fp => {
      try {
        const { PDFDocument } = await ensurePdfLib();
        const doc = await PDFDocument.load(await getFileBytes(fp), { ignoreEncryption: true });
        return {
          title: doc.getTitle() || '',
          author: doc.getAuthor() || '',
          subject: doc.getSubject() || '',
          keywords: doc.getKeywords() || ''
        };
      } catch (_) {
        return { title: '', author: '', subject: '', keywords: '' };
      }
    },

    mergeDocumentsToPdf: async ({ items, outputTitle }) => {
      const { PDFDocument } = await ensurePdfLib();
      const outDoc = await PDFDocument.create();

      for (const it of items) {
        const entry = fileRegistry.get(it.path);
        if (!entry) continue;
        if (entry.ext === 'pdf') {
          const src = await PDFDocument.load(await getFileBytes(it.path));
          const pages = parsePageRange(it.pageRange, src.getPageCount());
          const copied = await outDoc.copyPages(src, pages.map(p => p - 1));
          copied.forEach(pg => outDoc.addPage(pg));
        } else if (['png', 'jpg', 'jpeg', 'webp'].includes(entry.ext)) {
          const raw = await getFileBytes(it.path);
          const dataUrl = `data:${entry.mime || 'image/png'};base64,${uint8ToBase64(raw)}`;
          const conv = await convertImageToPngOrJpegBytes(dataUrl, true);
          const img = await outDoc.embedJpg(conv.bytes);
          const page = outDoc.addPage([conv.width, conv.height]);
          page.drawImage(img, { x: 0, y: 0, width: conv.width, height: conv.height });
        } else {
          const tmp = await window.docApi.officeToTempPdf(it.path);
          const src = await PDFDocument.load(await getFileBytes(tmp.tempPdfPath));
          const pages = parsePageRange(it.pageRange, src.getPageCount());
          const copied = await outDoc.copyPages(src, pages.map(p => p - 1));
          copied.forEach(pg => outDoc.addPage(pg));
        }
      }

      const bytes = await outDoc.save();
      const res = saveAndDownloadBytes(bytes, `${sanitizeName(outputTitle || 'Document_Unit')}.pdf`, 'application/pdf', 'organize', 'PDF UNIT');
      return { ...res, pageCount: outDoc.getPageCount() };
    },

    organizePdfPages: async ({ pdfPath, originalName, pagePlan, watermark, pageNumbers, metadata }) => {
      const { PDFDocument, StandardFonts, degrees, rgb } = await ensurePdfLib();
      const srcDoc = await PDFDocument.load(await getFileBytes(pdfPath));
      const outDoc = await PDFDocument.create();
      const font = await outDoc.embedFont(StandardFonts.HelveticaBold);

      for (const item of pagePlan) {
        let page;
        if (item.sourcePage === 'blank') {
          page = outDoc.addPage([595.28, 841.89]);
        } else {
          const [copied] = await outDoc.copyPages(srcDoc, [item.sourcePage - 1]);
          page = outDoc.addPage(copied);
          if (item.rotationDelta) {
            const cur = page.getRotation().angle || 0;
            page.setRotation(degrees((cur + item.rotationDelta) % 360));
          }
        }
      }

      const allPages = outDoc.getPages();
      const total = allPages.length;

      allPages.forEach((page, idx) => {
        const { width, height } = page.getSize();
        if (watermark?.enabled && watermark.text) {
          const c = hexToRgb01(watermark.color);
          const txt = stripDiacriticsWinAnsi(watermark.text);
          const opacity = Math.max(0.05, Math.min(0.9, watermark.opacity || 0.18));
          if (watermark.position === 'header') {
            page.drawText(txt, { x: 32, y: height - 28, size: 12, font, color: rgb(c.r, c.g, c.b), opacity });
          } else if (watermark.position === 'footer') {
            page.drawText(txt, { x: 32, y: 18, size: 12, font, color: rgb(c.r, c.g, c.b), opacity });
          } else {
            page.drawText(txt, { x: width * 0.22, y: height * 0.45, size: 42, font, color: rgb(c.r, c.g, c.b), opacity, rotate: degrees(38) });
          }
        }
        if (pageNumbers?.enabled) {
          const n = (pageNumbers.startAt || 1) + idx;
          const label = stripDiacriticsWinAnsi((pageNumbers.format || '{n} / {total}').replace('{n}', n).replace('{total}', total));
          const tw = font.widthOfTextAtSize(label, 10);
          let x = (width - tw) / 2;
          let y = 18;
          if (pageNumbers.position === 'bottom-right') x = width - tw - 28;
          if (pageNumbers.position === 'top-right') { x = width - tw - 28; y = height - 24; }
          page.drawText(label, { x, y, size: 10, font, color: rgb(0.3, 0.35, 0.42) });
        }
      });

      if (metadata) {
        if (metadata.title) outDoc.setTitle(metadata.title);
        if (metadata.author) outDoc.setAuthor(metadata.author);
        if (metadata.subject) outDoc.setSubject(metadata.subject);
        if (metadata.keywords) outDoc.setKeywords(metadata.keywords.split(',').map(s => s.trim()).filter(Boolean));
      }

      const bytes = await outDoc.save();
      const base = (originalName || 'Document').replace(/\.[^.]+$/, '');
      return saveAndDownloadBytes(bytes, `${base}_Organizat.pdf`, 'application/pdf', 'organize', 'PDF ORGANIZAT');
    },

    // ==================== POWER TOOLS ====================
    createHandoutNUp: async ({ inputPath, layout = '3notes', drawBorders = true }) => {
      const { PDFDocument, rgb } = await ensurePdfLib();
      const tmp = await window.docApi.officeToTempPdf(inputPath);
      const srcDoc = await PDFDocument.load(await getFileBytes(tmp.tempPdfPath));
      const outDoc = await PDFDocument.create();
      const embedded = await outDoc.embedPdf(srcDoc, srcDoc.getPageIndices());

      const isLand = layout === '4up';
      const pageW = isLand ? 841.89 : 595.28;
      const pageH = isLand ? 595.28 : 841.89;
      const perSheet = layout === '2up' ? 2 : layout === '3notes' ? 3 : layout === '4up' ? 4 : 6;
      const cols = layout === '4up' || layout === '6up' ? 2 : 1;
      const rows = Math.ceil(perSheet / cols);
      const margin = 28;
      const gap = 14;

      let sheetCount = 0;
      for (let i = 0; i < embedded.length; i += perSheet) {
        sheetCount++;
        const sheet = outDoc.addPage([pageW, pageH]);
        const cellW = layout === '3notes'
          ? (pageW - margin * 2 - gap) * 0.56
          : (pageW - margin * 2 - gap * (cols - 1)) / cols;
        const cellH = (pageH - margin * 2 - gap * (rows - 1)) / rows;

        for (let k = 0; k < perSheet && i + k < embedded.length; k++) {
          const ep = embedded[i + k];
          const col = k % cols;
          const row = Math.floor(k / cols);
          const x = margin + col * (cellW + gap);
          const y = pageH - margin - (row + 1) * cellH - row * gap;

          const scale = Math.min(cellW / ep.width, cellH / ep.height);
          const dw = ep.width * scale;
          const dh = ep.height * scale;
          const dx = x + (cellW - dw) / 2;
          const dy = y + (cellH - dh) / 2;

          sheet.drawPage(ep, { x: dx, y: dy, width: dw, height: dh });
          if (drawBorders) {
            sheet.drawRectangle({ x: dx, y: dy, width: dw, height: dh, borderColor: rgb(0.75, 0.78, 0.84), borderWidth: 0.8 });
          }

          if (layout === '3notes') {
            const notesX = margin + cellW + gap + 8;
            const notesW = pageW - margin - notesX;
            for (let l = 1; l <= 6; l++) {
              const ly = y + cellH - l * (cellH / 7);
              sheet.drawLine({ start: { x: notesX, y: ly }, end: { x: notesX + notesW, y: ly }, thickness: 0.6, color: rgb(0.78, 0.82, 0.88) });
            }
          }
        }
      }

      const bytes = await outDoc.save();
      const base = (fileRegistry.get(inputPath)?.name || 'Handout').replace(/\.[^.]+$/, '');
      const res = saveAndDownloadBytes(bytes, `${base}_Handout_${layout}.pdf`, 'application/pdf', 'tools', 'HANDOUT PDF');
      return { ...res, sheetCount };
    },

    signPdf: async ({ inputPath, signatureDataUrl, placement = {} }) => {
      const { PDFDocument, StandardFonts, rgb } = await ensurePdfLib();
      const tmp = await window.docApi.officeToTempPdf(inputPath);
      const doc = await PDFDocument.load(await getFileBytes(tmp.tempPdfPath));
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const sigPng = await doc.embedPng(dataUrlToUint8(signatureDataUrl));
      const pages = doc.getPages();
      const targets = placement.targetPages === 'all'
        ? pages
        : placement.targetPages === 'first'
          ? [pages[0]]
          : [pages[pages.length - 1]];

      const sigW = placement.widthPt || 155;
      const sigH = sigW * (sigPng.height / Math.max(1, sigPng.width));
      const today = new Date().toLocaleDateString('ro-RO');

      for (const pg of targets) {
        if (!pg) continue;
        const { width, height } = pg.getSize();
        let x = width - sigW - 36;
        let y = 42;
        if (placement.position === 'bottom-left') x = 36;
        if (placement.position === 'bottom-center') x = (width - sigW) / 2;
        if (placement.position === 'top-right') y = height - sigH - 42;

        pg.drawImage(sigPng, { x, y, width: sigW, height: sigH });
        const caption = [placement.signerName, placement.addDate ? today : ''].filter(Boolean).join(' • ');
        if (caption) {
          pg.drawText(stripDiacriticsWinAnsi(caption), { x, y: Math.max(14, y - 13), size: 9, font, color: rgb(0.25, 0.3, 0.38) });
        }
      }

      const bytes = await doc.save();
      const base = (fileRegistry.get(inputPath)?.name || 'Document').replace(/\.[^.]+$/, '');
      return saveAndDownloadBytes(bytes, `${base}_Semnat.pdf`, 'application/pdf', 'tools', 'SEMNAT PDF');
    },

    cropOrResizePdf: async ({ inputPath, mode = 'crop', marginsMm = {} }) => {
      const { PDFDocument } = await ensurePdfLib();
      const tmp = await window.docApi.officeToTempPdf(inputPath);
      const srcDoc = await PDFDocument.load(await getFileBytes(tmp.tempPdfPath));

      if (mode === 'crop') {
        const mm2pt = 2.83465;
        const t = (marginsMm.top || 0) * mm2pt;
        const b = (marginsMm.bottom || 0) * mm2pt;
        const l = (marginsMm.left || 0) * mm2pt;
        const r = (marginsMm.right || 0) * mm2pt;
        for (const pg of srcDoc.getPages()) {
          const { width, height } = pg.getSize();
          const nw = Math.max(50, width - l - r);
          const nh = Math.max(50, height - t - b);
          pg.setCropBox(l, b, nw, nh);
          pg.setMediaBox(l, b, nw, nh);
        }
        const bytes = await srcDoc.save();
        const base = (fileRegistry.get(inputPath)?.name || 'Document').replace(/\.[^.]+$/, '');
        return saveAndDownloadBytes(bytes, `${base}_Crop.pdf`, 'application/pdf', 'tools', 'CROP PDF');
      }

      const outDoc = await PDFDocument.create();
      const embedded = await outDoc.embedPdf(srcDoc, srcDoc.getPageIndices());
      const a4W = mode === 'a4-landscape' ? 841.89 : 595.28;
      const a4H = mode === 'a4-landscape' ? 595.28 : 841.89;
      for (const ep of embedded) {
        const pg = outDoc.addPage([a4W, a4H]);
        const scale = Math.min((a4W - 24) / ep.width, (a4H - 24) / ep.height);
        const dw = ep.width * scale;
        const dh = ep.height * scale;
        pg.drawPage(ep, { x: (a4W - dw) / 2, y: (a4H - dh) / 2, width: dw, height: dh });
      }
      const bytes = await outDoc.save();
      const base = (fileRegistry.get(inputPath)?.name || 'Document').replace(/\.[^.]+$/, '');
      return saveAndDownloadBytes(bytes, `${base}_${mode.toUpperCase()}.pdf`, 'application/pdf', 'tools', 'A4 PDF');
    },

    buildGrayscalePdf: async ({ inputPath, renderedPages }) => {
      const { PDFDocument } = await ensurePdfLib();
      const pdf = await PDFDocument.create();
      for (const rp of renderedPages) {
        const img = await pdf.embedJpg(dataUrlToUint8(rp.dataUrl));
        const page = pdf.addPage([rp.widthPt, rp.heightPt]);
        page.drawImage(img, { x: 0, y: 0, width: rp.widthPt, height: rp.heightPt });
      }
      const bytes = await pdf.save();
      const base = (fileRegistry.get(inputPath)?.name || 'Document').replace(/\.[^.]+$/, '');
      return saveAndDownloadBytes(bytes, `${base}_AlbNegru.pdf`, 'application/pdf', 'tools', 'ALB-NEGRU');
    },

    sanitizeMetadata: async ({ filePaths }) => {
      let count = 0;
      for (const fp of filePaths) {
        const entry = fileRegistry.get(fp);
        if (!entry) continue;
        if (entry.ext === 'pdf') {
          const { PDFDocument } = await ensurePdfLib();
          const doc = await PDFDocument.load(await getFileBytes(fp));
          doc.setTitle(''); doc.setAuthor(''); doc.setSubject(''); doc.setKeywords([]); doc.setCreator(''); doc.setProducer('');
          const bytes = await doc.save();
          saveAndDownloadBytes(bytes, `${entry.name.replace(/\.[^.]+$/, '')}_Anonimizat.pdf`, 'application/pdf', 'tools', 'CURĂȚAT');
          count++;
        } else if (['docx', 'pptx'].includes(entry.ext)) {
          const JSZip = await ensureJSZip();
          const zip = await JSZip.loadAsync(await getFileBytes(fp));
          if (zip.file('docProps/core.xml')) zip.remove('docProps/core.xml');
          const bytes = await zip.generateAsync({ type: 'uint8array' });
          saveAndDownloadBytes(bytes, `${entry.name.replace(/\.[^.]+$/, '')}_Anonimizat.${entry.ext}`, 'application/octet-stream', 'tools', 'CURĂȚAT');
          count++;
        }
      }
      return { canceled: false, count };
    },

    extractTablesCsv: async ({ inputPath, pdfRows }) => {
      let rows = pdfRows || [];
      const entry = fileRegistry.get(inputPath);
      if (rows.length === 0 && entry?.ext === 'docx') {
        const mammoth = await ensureMammoth();
        const bytes = await getFileBytes(inputPath);
        const res = await mammoth.convertToHtml({ arrayBuffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
        const div = document.createElement('div');
        div.innerHTML = res.value;
        div.querySelectorAll('tr').forEach(tr => {
          const cells = Array.from(tr.querySelectorAll('th,td')).map(td => td.textContent.trim());
          if (cells.length) rows.push(cells);
        });
      }
      const csv = '\uFEFF' + rows.map(r => r.map(c => `"${String(c || '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
      const base = (entry?.name || 'Tabele').replace(/\.[^.]+$/, '');
      const res = saveAndDownloadBytes(new TextEncoder().encode(csv), `${base}_Tabele.csv`, 'text/csv;charset=utf-8', 'tools', 'CSV EXCEL');
      return { ...res, rowCount: rows.length };
    },

    batchFindReplace: async ({ filePaths, findText, replaceText, matchCase }) => {
      const JSZip = await ensureJSZip();
      const flags = matchCase ? 'g' : 'gi';
      const esc = findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(esc, flags);
      let totalReplacements = 0;

      for (const fp of filePaths) {
        const entry = fileRegistry.get(fp);
        if (!entry) continue;
        const zip = await JSZip.loadAsync(await getFileBytes(fp));
        for (const [k, f] of Object.entries(zip.files)) {
          if (!f.dir && /\.xml$/i.test(k) && /^(word|ppt)\//i.test(k)) {
            const xml = await f.async('string');
            let fileHits = 0;
            const next = xml.replace(re, () => { fileHits++; return replaceText; });
            if (fileHits > 0) {
              totalReplacements += fileHits;
              zip.file(k, next);
            }
          }
        }
        const bytes = await zip.generateAsync({ type: 'uint8array' });
        saveAndDownloadBytes(bytes, `${entry.name.replace(/\.[^.]+$/, '')}_Modificat.${entry.ext}`, 'application/octet-stream', 'tools', 'REPLACE');
      }
      return { canceled: false, totalReplacements };
    },

    // ==================== VIEWER & ANNOTATIONS ====================
    parsePptx: async fp => parsePptxBytes(await getFileBytes(fp)),
    analyzeDoc: async fp => analyzeDocWeb(fp),

    saveAnnotatedPdf: async ({ sourcePdfPath, originalDocName, overlays = [] }) => {
      const { PDFDocument, degrees } = await ensurePdfLib();
      const doc = await PDFDocument.load(await getFileBytes(sourcePdfPath));
      const pages = doc.getPages();

      for (const ov of overlays) {
        const page = pages[ov.pageNumber - 1];
        if (!page) continue;
        if (ov.extraRotation) {
          const cur = page.getRotation().angle || 0;
          page.setRotation(degrees((cur + ov.extraRotation) % 360));
        }
        if (ov.pngDataUrl) {
          const png = await doc.embedPng(dataUrlToUint8(ov.pngDataUrl));
          const { width, height } = page.getSize();
          page.drawImage(png, { x: 0, y: 0, width, height });
        }
      }

      const bytes = await doc.save();
      const base = (originalDocName || 'Document').replace(/\.[^.]+$/, '');
      return saveAndDownloadBytes(bytes, `${base}_Adnotat.pdf`, 'application/pdf', 'annotate', 'PDF ADNOTAT');
    },

    onProgress: (channel, callback) => {
      if (!progressListeners.has(channel)) progressListeners.set(channel, new Set());
      progressListeners.get(channel).add(callback);
      return () => progressListeners.get(channel)?.delete(callback);
    }
  };
})();
