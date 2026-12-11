// Interactive Book & Document Chapter Splitter with Live PDF Preview, Scissor Cuts & ZIP Export
window.SplitterModule = (() => {
  let sourceFilePath = null;
  let currentPdfPath = null;
  let originalBookName = '';
  let pdfDoc = null;
  let totalPages = 0;
  let chapters = [];
  let selectedPages = new Set();
  let thumbObserver = null;
  let renderedThumbs = new Set();
  let modalCurrentPage = 1;

  function init() {
    const emptyDrop = document.getElementById('splitEmptyDropzone');
    const btnLoad = document.getElementById('btnLoadSplitBook');
    const btnReset = document.getElementById('btnResetSplitBook');

    btnLoad.addEventListener('click', pickAndLoadBook);
    emptyDrop.addEventListener('click', pickAndLoadBook);
    btnReset.addEventListener('click', pickAndLoadBook);

    setupDropzone(emptyDrop, files => {
      if (files.length > 0) loadBookFromPath(files[0].path);
    });

    document.getElementById('btnSplitOpenInViewer')?.addEventListener('click', () => {
      if (!sourceFilePath) return;
      window.AppUI.switchTab('viewer');
      window.ViewerStudio.openDocumentFromPath(sourceFilePath);
    });

    document.getElementById('btnAutoOutlineChapters').addEventListener('click', autoDetectFromOutline);
    document.getElementById('btnSplitEveryN').addEventListener('click', splitEveryNPages);
    document.getElementById('btnAddChapterManual').addEventListener('click', addManualChapter);
    document.getElementById('btnApplyQuickRanges').addEventListener('click', applyQuickRangesText);
    document.getElementById('btnClearChapters').addEventListener('click', resetSingleChapter);

    document.getElementById('btnSplitJumpGo').addEventListener('click', () => {
      const p = parseInt(document.getElementById('inpSplitJumpPage').value, 10);
      scrollToPageThumb(p);
    });

    document.getElementById('btnExportChaptersNow').addEventListener('click', () => exportAllChapters(false));
    document.getElementById('btnExportChaptersAsk').addEventListener('click', () => exportAllChapters(true));
    document.getElementById('btnExtractSelectedPages').addEventListener('click', () => extractSelected(false));

    // Modal controls
    document.getElementById('btnClosePageModal').addEventListener('click', closePreviewModal);
    document.getElementById('pagePreviewModal').addEventListener('click', e => {
      if (e.target.id === 'pagePreviewModal') closePreviewModal();
    });
    document.getElementById('btnModalPrevPage').addEventListener('click', () => {
      if (modalCurrentPage > 1) openPreviewModal(modalCurrentPage - 1);
    });
    document.getElementById('btnModalNextPage').addEventListener('click', () => {
      if (modalCurrentPage < totalPages) openPreviewModal(modalCurrentPage + 1);
    });
    document.getElementById('btnModalSplitHere').addEventListener('click', () => {
      if (modalCurrentPage > 1) {
        toggleCutBeforePage(modalCurrentPage);
        window.AppUI.showToast(`Capitol nou început la pagina ${modalCurrentPage}!`);
      }
    });

    // Ctrl + Scroll Zoom inside Page Preview Modal
    let modalScale = 1.75;
    let modalWheelTimer = null;
    const modalWrap = document.querySelector('#pagePreviewModal .modal-canvas-wrap');
    modalWrap?.addEventListener('wheel', e => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (!pdfDoc) return;
      const clamped = Math.max(-120, Math.min(120, e.deltaY));
      modalScale = Math.max(0.65, Math.min(3.6, Math.round(modalScale * Math.exp(-clamped * 0.0022) * 100) / 100));
      clearTimeout(modalWheelTimer);
      modalWheelTimer = setTimeout(() => {
        const canvas = document.getElementById('modalPreviewCanvas');
        window.PdfHelper.renderPageToCanvas(pdfDoc, modalCurrentPage, canvas, modalScale, 0, { useDpr: true }).catch(() => {});
      }, 120);
    }, { passive: false });
  }

  function setupDropzone(el, onFiles) {
    el.addEventListener('dragover', e => {
      e.preventDefault();
      el.classList.add('drag-over');
    });
    el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
    el.addEventListener('drop', async e => {
      e.preventDefault();
      el.classList.remove('drag-over');
      const items = [];
      for (const f of e.dataTransfer.files) {
        const fp = window.docApi.getPathForFile(f);
        if (fp) {
          const info = await window.docApi.inspectFile(fp);
          if (info) items.push(info);
        }
      }
      onFiles(items);
    });
  }

  async function pickAndLoadBook() {
    const picked = await window.docApi.pickFiles({
      preset: 'splitter',
      multi: false,
      title: 'Alege documentul sau cartea pentru împărțire pe capitole'
    });
    if (picked && picked.length > 0) {
      await loadBookFromPath(picked[0].path);
    }
  }

  async function loadBookFromPath(filePath) {
    try {
      window.AppUI.setBusy(true, 'Încărcare document & generare preview...');
      const info = await window.docApi.inspectFile(filePath);
      if (!info) throw new Error('Fișierul nu a putut fi citit.');

      sourceFilePath = filePath;
      originalBookName = info.name.replace(/\.[^.]+$/, '');
      let workPdf = filePath;

      if (['docx', 'pptx', 'doc', 'ppt'].includes(info.ext)) {
        window.AppUI.showToast('Conversie rapidă în format PDF pentru previzualizare pe pagini...');
        const res = await window.docApi.officeToTempPdf(filePath);
        workPdf = res.tempPdfPath;
      } else if (info.ext !== 'pdf') {
        throw new Error('Splitter-ul acceptă fișiere PDF, DOCX sau PPTX.');
      }

      currentPdfPath = workPdf;
      pdfDoc = await window.PdfHelper.openPdfDocument(workPdf);
      totalPages = pdfDoc.numPages;
      selectedPages.clear();
      renderedThumbs.clear();

      document.getElementById('splitEmptyDropzone').style.display = 'none';
      document.getElementById('splitterWorkspace').style.display = 'grid';
      document.getElementById('splitBookName').textContent = info.name;
      document.getElementById('splitBookPageCount').textContent = `${totalPages} pagini totale`;
      document.getElementById('inpSplitJumpPage').max = totalPages;

      chapters = [{ title: 'Capitolul 1', startPage: 1, endPage: totalPages }];
      buildThumbnailsGrid();
      renderChaptersUI();
      updateSelectedBar();

      const outline = await window.PdfHelper.extractOutlineChapters(pdfDoc);
      if (outline.length > 1) {
        window.AppUI.showToast(`Cuprins digital detectat (${outline.length} capitole)! Apasă „Detectează Automat” pentru import instant.`);
      }
    } catch (err) {
      window.AppUI.showToast(err.message || 'Eroare la încărcarea documentului.', true);
    } finally {
      window.AppUI.setBusy(false);
    }
  }

  function buildThumbnailsGrid() {
    const grid = document.getElementById('splitThumbsGrid');
    grid.innerHTML = '';

    if (thumbObserver) thumbObserver.disconnect();
    thumbObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const pageNum = parseInt(entry.target.dataset.page, 10);
          if (!renderedThumbs.has(pageNum)) {
            renderedThumbs.add(pageNum);
            const canvas = entry.target.querySelector('canvas');
            window.PdfHelper.renderPageToCanvas(pdfDoc, pageNum, canvas, 0.36).catch(() => {});
          }
        }
      }
    }, { root: grid, rootMargin: '280px' });

    const frag = document.createDocumentFragment();
    for (let p = 1; p <= totalPages; p++) {
      const wrap = document.createElement('div');
      wrap.className = 'thumb-item-wrap';
      wrap.id = `split-thumb-wrap-${p}`;

      const card = document.createElement('div');
      card.className = 'pdf-thumb-card';
      card.dataset.page = String(p);

      card.innerHTML = `
        <div class="chapter-flag" id="ch-flag-${p}" style="display:none;"></div>
        <div class="thumb-canvas-box" title="Dublu-click pentru mărire">
          <canvas></canvas>
        </div>
        <div class="thumb-footer">
          <label style="display:flex;align-items:center;gap:4px;cursor:pointer;">
            <input type="checkbox" class="page-sel-chk" data-page="${p}" />
            <span>Pag. ${p}</span>
          </label>
          <button class="thumb-zoom-btn" data-zoom="${p}" title="Mărește pagina ${p}">🔍</button>
        </div>
      `;

      card.querySelector('.thumb-canvas-box').addEventListener('dblclick', () => openPreviewModal(p));
      card.querySelector('.thumb-zoom-btn').addEventListener('click', () => openPreviewModal(p));
      card.querySelector('.page-sel-chk').addEventListener('change', e => {
        if (e.target.checked) {
          selectedPages.add(p);
          card.classList.add('page-selected');
        } else {
          selectedPages.delete(p);
          card.classList.remove('page-selected');
        }
        updateSelectedBar();
      });

      wrap.appendChild(card);

      if (p < totalPages) {
        const cutBtn = document.createElement('button');
        cutBtn.className = 'scissor-split-btn';
        cutBtn.id = `scissor-after-${p}`;
        cutBtn.title = `Împarte capitolul între pag. ${p} și ${p + 1}`;
        cutBtn.textContent = '✂️';
        cutBtn.addEventListener('click', e => {
          e.stopPropagation();
          toggleCutBeforePage(p + 1);
        });
        wrap.appendChild(cutBtn);
      }

      frag.appendChild(wrap);
      thumbObserver.observe(card);
    }

    grid.appendChild(frag);
    syncThumbMarkers();
  }

  function toggleCutBeforePage(splitPage) {
    if (splitPage <= 1 || splitPage > totalPages) return;
    window.DocSound?.playClick();

    const existingIdx = chapters.findIndex(c => c.startPage === splitPage);
    if (existingIdx > 0) {
      chapters[existingIdx - 1].endPage = chapters[existingIdx].endPage;
      chapters.splice(existingIdx, 1);
      renumberDefaultChapterTitles();
      renderChaptersUI();
      syncThumbMarkers();
      return;
    }

    const containerIdx = chapters.findIndex(c => c.startPage < splitPage && c.endPage >= splitPage);
    if (containerIdx !== -1) {
      const target = chapters[containerIdx];
      const oldEnd = target.endPage;
      target.endPage = splitPage - 1;
      chapters.splice(containerIdx + 1, 0, {
        title: `Capitolul ${chapters.length + 1}`,
        startPage: splitPage,
        endPage: oldEnd
      });
      renumberDefaultChapterTitles();
      renderChaptersUI();
      syncThumbMarkers();
    }
  }

  function renumberDefaultChapterTitles() {
    chapters.forEach((c, idx) => {
      if (/^Capitolul\s+\d+$/i.test(c.title)) {
        c.title = `Capitolul ${idx + 1}`;
      }
    });
  }

  function syncThumbMarkers() {
    for (let p = 1; p <= totalPages; p++) {
      const card = document.querySelector(`#split-thumb-wrap-${p} .pdf-thumb-card`);
      const flag = document.getElementById(`ch-flag-${p}`);
      const cutAfter = document.getElementById(`scissor-after-${p}`);
      if (!card || !flag) continue;

      const chIdx = chapters.findIndex(c => c.startPage === p);
      if (chIdx !== -1) {
        card.classList.add('chapter-start');
        flag.style.display = 'block';
        flag.textContent = `${chIdx + 1}. ${chapters[chIdx].title}`;
      } else {
        card.classList.remove('chapter-start');
        flag.style.display = 'none';
      }

      if (cutAfter) {
        const nextIsStart = chapters.some(c => c.startPage === p + 1);
        cutAfter.classList.toggle('active-cut', nextIsStart);
      }
    }
  }

  function renderChaptersUI() {
    const list = document.getElementById('chaptersListContainer');
    document.getElementById('chaptersCountLabel').textContent = String(chapters.length);
    list.innerHTML = '';

    chapters.forEach((ch, idx) => {
      const row = document.createElement('div');
      row.className = 'chapter-row-card';
      const pageCount = Math.max(1, ch.endPage - ch.startPage + 1);

      row.innerHTML = `
        <div class="ch-top-line">
          <strong style="font-size:12px;color:var(--accent-cyan);">${idx + 1}.</strong>
          <input type="text" class="ch-title-inp" value="${escapeAttr(ch.title)}" placeholder="Nume capitol..." />
          <button class="win-btn ch-jump-btn" title="Vezi în grilă" style="width:24px;height:24px;">👁️</button>
          ${chapters.length > 1 ? `<button class="win-btn ch-del-btn" title="Șterge capitol" style="width:24px;height:24px;">✕</button>` : ''}
        </div>
        <div class="ch-range-line">
          <div class="ch-page-inputs">
            <span>Pag.</span>
            <input type="number" class="mini-num-input ch-start" min="1" max="${totalPages}" value="${ch.startPage}" />
            <span>→</span>
            <input type="number" class="mini-num-input ch-end" min="1" max="${totalPages}" value="${ch.endPage}" />
          </div>
          <span>${pageCount} pag.</span>
        </div>
      `;

      row.querySelector('.ch-title-inp').addEventListener('input', e => {
        ch.title = e.target.value;
        syncThumbMarkers();
      });

      row.querySelector('.ch-start').addEventListener('change', e => {
        ch.startPage = clamp(parseInt(e.target.value, 10) || 1, 1, totalPages);
        if (ch.endPage < ch.startPage) ch.endPage = ch.startPage;
        renderChaptersUI();
        syncThumbMarkers();
      });

      row.querySelector('.ch-end').addEventListener('change', e => {
        ch.endPage = clamp(parseInt(e.target.value, 10) || ch.startPage, ch.startPage, totalPages);
        renderChaptersUI();
        syncThumbMarkers();
      });

      row.querySelector('.ch-jump-btn').addEventListener('click', () => scrollToPageThumb(ch.startPage));

      const delBtn = row.querySelector('.ch-del-btn');
      if (delBtn) {
        delBtn.addEventListener('click', () => {
          chapters.splice(idx, 1);
          renderChaptersUI();
          syncThumbMarkers();
        });
      }

      list.appendChild(row);
    });
  }

  async function autoDetectFromOutline() {
    if (!pdfDoc) return;
    const detected = await window.PdfHelper.extractOutlineChapters(pdfDoc);
    if (!detected || detected.length === 0) {
      window.AppUI.showToast('Acest PDF nu conține un Cuprins digital intern — folosește foarfeca ✂️ între pagini sau împărțirea la N pagini!', true);
      return;
    }
    chapters = detected;
    renderChaptersUI();
    syncThumbMarkers();
    window.AppUI.showToast(`S-au importat automat ${chapters.length} capitole din Cuprins!`);
  }

  function splitEveryNPages() {
    if (!totalPages) return;
    const step = Math.max(1, parseInt(document.getElementById('inpSplitEveryN').value, 10) || 20);
    const list = [];
    let part = 1;
    for (let s = 1; s <= totalPages; s += step) {
      list.push({
        title: `Partea ${part}`,
        startPage: s,
        endPage: Math.min(totalPages, s + step - 1)
      });
      part++;
    }
    chapters = list;
    renderChaptersUI();
    syncThumbMarkers();
    window.AppUI.showToast(`Împărțit automat în ${chapters.length} părți a câte ~${step} pagini.`);
  }

  function addManualChapter() {
    if (!totalPages) return;
    const lastEnd = chapters[chapters.length - 1]?.endPage || 1;
    const nextStart = Math.min(totalPages, lastEnd + 1);
    chapters.push({
      title: `Capitolul ${chapters.length + 1}`,
      startPage: nextStart,
      endPage: totalPages
    });
    renderChaptersUI();
    syncThumbMarkers();
  }

  function applyQuickRangesText() {
    const raw = document.getElementById('inpQuickRanges').value.trim();
    if (!raw || !totalPages) return;
    const parts = raw.split(/[,;]+/).map(s => s.trim()).filter(Boolean);
    const parsed = [];
    parts.forEach((segment, i) => {
      const m = segment.match(/^(\d+)\s*-\s*(\d+)\s*(.*)$/);
      if (m) {
        const s = clamp(parseInt(m[1], 10), 1, totalPages);
        const e = clamp(parseInt(m[2], 10), s, totalPages);
        const title = m[3].trim() || `Capitolul ${i + 1}`;
        parsed.push({ title, startPage: s, endPage: e });
      }
    });
    if (parsed.length === 0) {
      window.AppUI.showToast('Format exemplu: 1-20 Introducere, 21-50 Capitolul 2', true);
      return;
    }
    chapters = parsed;
    renderChaptersUI();
    syncThumbMarkers();
    window.AppUI.showToast(`${parsed.length} capitole configurate rapid!`);
  }

  function resetSingleChapter() {
    if (!totalPages) return;
    chapters = [{ title: 'Capitolul 1', startPage: 1, endPage: totalPages }];
    renderChaptersUI();
    syncThumbMarkers();
  }

  function updateSelectedBar() {
    const bar = document.getElementById('selectedPagesBar');
    const txt = document.getElementById('selectedPagesCountText');
    if (selectedPages.size > 0) {
      bar.style.display = 'flex';
      txt.textContent = `${selectedPages.size} pagini selectate`;
    } else {
      bar.style.display = 'none';
    }
  }

  function scrollToPageThumb(p) {
    const target = document.getElementById(`split-thumb-wrap-${clamp(p || 1, 1, totalPages)}`);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  async function openPreviewModal(pageNum) {
    if (!pdfDoc) return;
    modalCurrentPage = clamp(pageNum, 1, totalPages);
    document.getElementById('pagePreviewModal').style.display = 'flex';
    document.getElementById('modalPageTitle').textContent = `Previzualizare Clară — Pagina ${modalCurrentPage} din ${totalPages}`;
    const canvas = document.getElementById('modalPreviewCanvas');
    await window.PdfHelper.renderPageToCanvas(pdfDoc, modalCurrentPage, canvas, 1.75);
  }

  function closePreviewModal() {
    document.getElementById('pagePreviewModal').style.display = 'none';
  }

  async function exportAllChapters(forceAsk = false) {
    if (!currentPdfPath || chapters.length === 0) return;
    try {
      window.AppUI.setBusy(true, 'Împărțire capitole PDF...');
      const exportAsZip = !!document.getElementById('chkSplitExportZip')?.checked;
      const res = await window.docApi.splitChapters({
        pdfPath: currentPdfPath,
        bookTitle: originalBookName,
        chapters,
        exportAsZip,
        forceAsk
      });
      if (res.canceled) return;
      window.DocSound?.playSuccess();
      await window.AppUI.refreshSettingsAndHistory();
      window.AppUI.showToast(
        res.isZip
          ? `Succes! ${res.files.length} capitole arhivate în .ZIP!`
          : `Succes! ${res.files.length} capitole salvate în folder!`
      );
      if (res.isZip) window.docApi.showInFolder(res.outputPath);
      else window.docApi.openPath(res.outputDir);
    } catch (err) {
      window.AppUI.showToast(err.message || 'Eroare la împărțirea pe capitole.', true);
    } finally {
      window.AppUI.setBusy(false);
    }
  }

  async function extractSelected(forceAsk = false) {
    if (!currentPdfPath || selectedPages.size === 0) return;
    try {
      window.AppUI.setBusy(true, 'Extragere pagini selectate...');
      const sorted = Array.from(selectedPages).sort((a, b) => a - b);
      const res = await window.docApi.extractSelectedPages({
        pdfPath: currentPdfPath,
        bookTitle: originalBookName,
        pageNumbers: sorted,
        forceAsk
      });
      if (res.canceled) return;
      window.DocSound?.playSuccess();
      await window.AppUI.refreshSettingsAndHistory();
      window.AppUI.showToast(`Extras PDF creat (${res.pageCount} pagini)!`);
      window.docApi.showInFolder(res.outputPath);
    } catch (err) {
      window.AppUI.showToast(err.message || 'Eroare la extragere.', true);
    } finally {
      window.AppUI.setBusy(false);
    }
  }

  function clamp(v, min, max) {
    return Math.max(min, Math.min(max, v));
  }

  function escapeAttr(s) {
    return String(s || '').replace(/"/g, '&quot;');
  }

  return {
    init,
    loadBookFromPath
  };
})();
