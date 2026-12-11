// Multi-Tab PDF / DOCX / PPTX / MD / TXT Viewer, Ctrl+Scroll Smooth Zoom, 2-Page Spread, Slide Presenter, Signature, Redaction & Area OCR Studio
window.ViewerStudio = (() => {
  let openTabs = [];
  let activeTabId = null;

  let currentTool = 'pan'; // 'pan' | 'pen' | 'highlighter' | 'line' | 'arrow' | 'rect' | 'ellipse' | 'redact' | 'text' | 'stamp' | 'signature' | 'ocr_snip' | 'eraser'
  let currentColor = '#ef4444';
  let strokeWidth = 3;
  let currentStamp = '✓ Aprobat';
  let savedSignatureDataUrl = '';
  let laserActive = false;
  let readerFontSize = 15;

  let pageContainers = {};
  let activePageObserver = null;
  let activeThumbObserver = null;

  // Smooth Ctrl+Scroll & Tab Isolation state
  let wheelZoomTimer = null;
  let wheelBaseZoom = null;
  let zoomAnchor = null;
  let isSwitchingTab = false;
  let isRendering = false;

  function getActiveTab() {
    return openTabs.find(t => t.id === activeTabId) || null;
  }

  function init() {
    document.getElementById('btnViewerOpenDoc').addEventListener('click', pickAndOpenDoc);
    document.getElementById('btnViewerNewTab').addEventListener('click', pickAndOpenDoc);

    const emptyDrop = document.getElementById('viewerEmptyDropzone');
    const viewerStage = document.getElementById('viewerScrollStage');
    emptyDrop.addEventListener('click', pickAndOpenDoc);

    [emptyDrop, viewerStage].forEach(el => {
      el.addEventListener('dragover', e => {
        e.preventDefault();
        emptyDrop.classList.add('drag-over');
      });
      el.addEventListener('dragleave', () => emptyDrop.classList.remove('drag-over'));
      el.addEventListener('drop', async e => {
        e.preventDefault();
        emptyDrop.classList.remove('drag-over');
        for (const f of e.dataTransfer.files) {
          const fp = window.docApi.getPathForFile(f);
          if (fp) await openDocumentFromPath(fp);
        }
      });
    });

    document.getElementById('btnToggleViewerSidebar').addEventListener('click', () => {
      document.getElementById('viewerThumbsSidebar').classList.toggle('collapsed');
    });

    document.getElementById('btnToggleAnnotBar')?.addEventListener('click', () => {
      const subbar = document.getElementById('viewerAnnotSubbar');
      const btn = document.getElementById('btnToggleAnnotBar');
      if (!subbar) return;
      const opening = window.getComputedStyle(subbar).display === 'none';
      subbar.style.display = opening ? 'flex' : 'none';
      btn?.classList.toggle('active', opening);
    });

    // View Modes: canvas | slides | native
    document.querySelectorAll('#viewerModeSwitch .mode-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        window.DocSound?.playClick();
        switchViewMode(btn.dataset.vmode);
      });
    });

    // 2-Page Book Spread Toggle
    document.getElementById('btnViewerTwoPage')?.addEventListener('click', () => {
      const tab = getActiveTab();
      if (!tab) return;
      tab.twoPageSpread = !tab.twoPageSpread;
      document.getElementById('btnViewerTwoPage').classList.toggle('active', tab.twoPageSpread);
      document.getElementById('viewerPagesStack').classList.toggle('two-page-grid', tab.twoPageSpread);
      window.AppUI.showToast(tab.twoPageSpread ? '📖 Mod 2 Pagini Alăturate (Carte) activat.' : '📄 Mod 1 Pagină pe Rând activat.');
    });

    // Drawing & Studio Tools
    document.querySelectorAll('.draw-tool').forEach(btn => {
      btn.addEventListener('click', () => {
        const tool = btn.dataset.tool;
        if (tool === 'signature' && !savedSignatureDataUrl) {
          openSignaturePadModal(true);
          return;
        }
        selectTool(tool);
      });
    });

    document.getElementById('viewerStampSelect').addEventListener('change', e => {
      currentStamp = e.target.value;
      selectTool('stamp');
    });

    // Color swatches
    document.querySelectorAll('.swatch').forEach(sw => {
      sw.addEventListener('click', () => {
        document.querySelectorAll('.swatch').forEach(s => s.classList.remove('active'));
        sw.classList.add('active');
        currentColor = sw.dataset.color;
        document.getElementById('viewerCustomColor').value = currentColor;
      });
    });

    document.getElementById('viewerCustomColor').addEventListener('input', e => {
      document.querySelectorAll('.swatch').forEach(s => s.classList.remove('active'));
      currentColor = e.target.value;
    });

    document.getElementById('viewerStrokeWidth').addEventListener('input', e => {
      strokeWidth = parseInt(e.target.value, 10) || 3;
      document.getElementById('viewerStrokeLabel').textContent = `${strokeWidth}px`;
    });

    // Undo / Redo / Clear
    document.getElementById('btnViewerUndo').addEventListener('click', undoActivePage);
    document.getElementById('btnViewerRedo').addEventListener('click', redoActivePage);
    document.getElementById('btnViewerClearPage').addEventListener('click', clearActivePage);

    // Search & Info Bar
    document.getElementById('btnViewerToggleSearch').addEventListener('click', () => toggleSearchBar());
    document.getElementById('btnViewerSearchClose').addEventListener('click', () => {
      document.getElementById('viewerSearchBar').style.display = 'none';
    });
    document.getElementById('inpViewerSearch').addEventListener('keydown', e => {
      if (e.key === 'Enter') executeSearch(e.shiftKey ? -1 : 1);
      if (e.key === 'Escape') document.getElementById('viewerSearchBar').style.display = 'none';
    });
    document.getElementById('btnViewerSearchNext').addEventListener('click', () => executeSearch(1));
    document.getElementById('btnViewerSearchPrev').addEventListener('click', () => executeSearch(-1));

    // Quick Page OCR Button in Toolbar
    document.getElementById('btnViewerOcrPage')?.addEventListener('click', ocrCurrentVisiblePage);

    // Bookmark & Print
    document.getElementById('btnViewerBookmark')?.addEventListener('click', toggleBookmarkCurrentPage);
    document.getElementById('btnViewerPrint')?.addEventListener('click', () => window.print());

    document.getElementById('btnSendViewerDocToDual').addEventListener('click', () => {
      const tab = getActiveTab();
      if (!tab) return;
      window.AppUI.switchTab('compare');
      window.DualViewer.openDocumentSmart(tab.filePath);
    });

    document.getElementById('btnSendViewerDocToOrg').addEventListener('click', () => {
      const tab = getActiveTab();
      if (!tab) return;
      window.AppUI.switchTab('organizer');
      window.PdfOrganizer.loadDocumentInPageEditor(tab.filePath);
    });

    // Eye-comfort visual filter
    document.getElementById('selViewerFilter').addEventListener('change', e => {
      const tab = getActiveTab();
      if (tab) tab.filter = e.target.value;
      applyStageFilter(e.target.value);
    });

    // Page Navigation & Rotation
    document.getElementById('btnViewerPrevPage').addEventListener('click', () => stepPage(-1));
    document.getElementById('btnViewerNextPage').addEventListener('click', () => stepPage(1));
    document.getElementById('inpViewerPageJump').addEventListener('change', e => {
      const tab = getActiveTab();
      if (!tab || !tab.pdfDoc) return;
      const target = Math.max(1, Math.min(tab.pdfDoc.numPages, parseInt(e.target.value, 10) || 1));
      jumpToPage(target);
    });
    document.getElementById('btnViewerRotateLeft').addEventListener('click', () => rotateDocument(-90));
    document.getElementById('btnViewerRotateRight').addEventListener('click', () => rotateDocument(90));

    // Zoom & Fit Width / Fit Page
    document.getElementById('btnZoomIn').addEventListener('click', () => changeZoom(0.18));
    document.getElementById('btnZoomOut').addEventListener('click', () => changeZoom(-0.18));
    document.getElementById('btnZoomFitWidth').addEventListener('click', fitToStageWidth);
    document.getElementById('btnZoomFitPage')?.addEventListener('click', fitToStagePage);

    // Export PNG & Annotated PDF
    document.getElementById('btnExportCurrentPagePng').addEventListener('click', exportCurrentPageAsPng);
    document.getElementById('btnSaveAnnotatedNow').addEventListener('click', () => saveAnnotated(false));
    document.getElementById('btnSaveAnnotatedAsk').addEventListener('click', () => saveAnnotated(true));

    // Slide Player Presenter Controls
    document.getElementById('btnSlidePrev').addEventListener('click', () => stepSlide(-1));
    document.getElementById('btnSlideNext').addEventListener('click', () => stepSlide(1));
    document.getElementById('btnSlideToggleNotes').addEventListener('click', () => {
      const pnl = document.getElementById('slideNotesPanel');
      pnl.style.display = pnl.style.display === 'none' ? 'block' : 'none';
    });
    document.getElementById('btnSlideLaserToggle').addEventListener('click', toggleLaserPointer);
    document.getElementById('btnSlideFullscreen').addEventListener('click', toggleSlideFullscreen);

    const slideWrap = document.getElementById('slideCanvasFrame');
    const laserDot = document.getElementById('slideLaserDot');
    slideWrap.addEventListener('pointermove', e => {
      if (!laserActive) return;
      const r = slideWrap.getBoundingClientRect();
      laserDot.style.left = `${e.clientX - r.left}px`;
      laserDot.style.top = `${e.clientY - r.top}px`;
    });
    slideWrap.addEventListener('pointerenter', () => {
      if (laserActive) laserDot.style.display = 'block';
    });
    slideWrap.addEventListener('pointerleave', () => {
      laserDot.style.display = 'none';
    });

    // ==================== SMOOTH CTRL + SCROLL FOCAL ZOOM & GRAB-TO-PAN ====================
    bindCtrlScrollAndDragPan(viewerStage);

    // Bind Signature Modal & Area OCR Modal
    bindSignatureModal();
    bindOcrSnipModal();

    // Scroll listener to keep active page indicator synced (strictly isolated per tab!)
    viewerStage.addEventListener('scroll', () => {
      if (isSwitchingTab || isRendering || wheelBaseZoom !== null) return;
      const tab = getActiveTab();
      if (!tab) return;
      tab.scrollTop = viewerStage.scrollTop;
      tab.scrollLeft = viewerStage.scrollLeft;
      if (tab.viewMode === 'canvas' && tab.pdfDoc) {
        const p = getVisiblePageNumber();
        tab.currentPage = p;
        document.getElementById('inpViewerPageJump').value = String(p);
        document.querySelectorAll('#viewerThumbsSidebar .v-thumb-item').forEach(el => {
          el.classList.toggle('active', parseInt(el.dataset.page, 10) === p);
        });
      }
    });

    // Keyboard shortcuts when Viewer tab is active
    window.addEventListener('keydown', e => {
      const viewerActive = document.getElementById('view-viewer').classList.contains('active');
      if (!viewerActive) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        toggleSearchBar(true);
        return;
      }

      if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        changeZoom(0.15);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '-') {
        e.preventDefault();
        changeZoom(-0.15);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '0') {
        e.preventDefault();
        const tab = getActiveTab();
        if (tab) {
          tab.zoomScale = 1.0;
          changeZoom(0);
        }
        return;
      }

      if (e.key === 'F5') {
        e.preventDefault();
        const tab = getActiveTab();
        if (tab) {
          if (tab.viewMode !== 'slides') switchViewMode('slides');
          toggleSlideFullscreen();
        }
        return;
      }

      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;

      const tab = getActiveTab();
      if (tab && tab.viewMode === 'slides') {
        if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') {
          e.preventDefault();
          stepSlide(1);
          return;
        }
        if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
          e.preventDefault();
          stepSlide(-1);
          return;
        }
      }

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        undoActivePage();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redoActivePage();
      } else {
        const keyMap = {
          v: 'pan',
          p: 'pen',
          h: 'highlighter',
          l: 'line',
          a: 'arrow',
          r: 'rect',
          c: 'ellipse',
          x: 'redact',
          t: 'text',
          s: 'stamp',
          o: 'ocr_snip',
          e: 'eraser'
        };
        if (keyMap[e.key.toLowerCase()]) {
          selectTool(keyMap[e.key.toLowerCase()]);
        }
      }
    });
  }

  // ==================== EXACT PAGE-ANCHORED ZOOM HELPERS ====================
  function captureZoomAnchor(viewerStage, clientX = null, clientY = null) {
    const stageRect = viewerStage.getBoundingClientRect();
    const targetX = clientX !== null ? clientX : stageRect.left + stageRect.width / 2;
    const targetY = clientY !== null ? clientY : stageRect.top + stageRect.height / 2;
    const pointerX = targetX - stageRect.left;
    const pointerY = targetY - stageRect.top;

    let bestPage = 1;
    let bestDist = Infinity;
    let bestRect = null;

    for (const [pStr, meta] of Object.entries(pageContainers)) {
      const r = meta.container.getBoundingClientRect();
      if (targetY >= r.top && targetY <= r.bottom && targetX >= r.left && targetX <= r.right) {
        bestPage = parseInt(pStr, 10);
        bestRect = r;
        break;
      }
      const cy = Math.max(r.top, Math.min(targetY, r.bottom));
      const cx = Math.max(r.left, Math.min(targetX, r.right));
      const dist = Math.hypot(targetX - cx, targetY - cy);
      if (dist < bestDist) {
        bestDist = dist;
        bestPage = parseInt(pStr, 10);
        bestRect = r;
      }
    }

    if (!bestRect || bestRect.height <= 0 || bestRect.width <= 0) {
      return { pageNum: bestPage, relX: 0.5, relY: 0, pointerX, pointerY };
    }

    return {
      pageNum: bestPage,
      relX: Math.max(-0.25, Math.min(1.25, (targetX - bestRect.left) / bestRect.width)),
      relY: Math.max(-0.25, Math.min(1.25, (targetY - bestRect.top) / bestRect.height)),
      pointerX,
      pointerY
    };
  }

  function restoreZoomAnchor(viewerStage, anchor) {
    if (!anchor) return;
    const meta = pageContainers[anchor.pageNum];
    if (!meta || !meta.container) return;

    const c = meta.container;
    const targetTop = c.offsetTop + anchor.relY * c.offsetHeight - anchor.pointerY;
    const targetLeft = c.offsetLeft + anchor.relX * c.offsetWidth - anchor.pointerX;

    viewerStage.scrollTop = Math.max(0, targetTop);
    viewerStage.scrollLeft = Math.max(0, targetLeft);

    const tab = getActiveTab();
    if (tab) {
      tab.scrollTop = viewerStage.scrollTop;
      tab.scrollLeft = viewerStage.scrollLeft;
      tab.currentPage = anchor.pageNum;
      document.getElementById('inpViewerPageJump').value = String(anchor.pageNum);
      document.querySelectorAll('#viewerThumbsSidebar .v-thumb-item').forEach(el => {
        el.classList.toggle('active', parseInt(el.dataset.page, 10) === anchor.pageNum);
      });
    }
  }

  // ==================== CTRL + SCROLL ZOOM & HAND GRAB PANNING ====================
  function bindCtrlScrollAndDragPan(viewerStage) {
    viewerStage.addEventListener('wheel', e => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();

      const tab = getActiveTab();
      if (!tab) return;

      // Mode 3: Native Reader font zoom
      if (tab.viewMode === 'native') {
        const delta = e.deltaY < 0 ? 1 : -1;
        readerFontSize = Math.max(11, Math.min(28, readerFontSize + delta));
        const bodyEl = document.getElementById('readerPaperBody');
        if (bodyEl) bodyEl.style.fontSize = `${readerFontSize}px`;
        document.getElementById('viewerZoomLabel').textContent = `${Math.round((readerFontSize / 15) * 100)}%`;
        return;
      }

      if (!tab.pdfDoc) return;

      const prevZoom = tab.zoomScale;
      // Smooth proportional zoom: works identically for Windows mouse wheel and MacBook trackpad pinch!
      const clampedDelta = Math.max(-120, Math.min(120, e.deltaY));
      const factor = Math.exp(-clampedDelta * 0.0022);
      const nextZoom = Math.max(0.35, Math.min(3.5, Math.round(prevZoom * factor * 1000) / 1000));
      if (Math.abs(nextZoom - prevZoom) < 0.002) return;

      tab.zoomScale = nextZoom;
      document.getElementById('viewerZoomLabel').textContent = `${Math.round(tab.zoomScale * 100)}%`;

      // Mode 2: Slide Player live scale + crisp re-render
      if (tab.viewMode === 'slides') {
        if (wheelBaseZoom === null) wheelBaseZoom = prevZoom;
        const ratio = tab.zoomScale / wheelBaseZoom;
        const c = document.getElementById('slidePlayerCanvas');
        c.style.transform = `scale(${ratio.toFixed(3)})`;
        clearTimeout(wheelZoomTimer);
        wheelZoomTimer = setTimeout(async () => {
          c.style.transform = '';
          wheelBaseZoom = null;
          await drawActiveSlideInPlayer();
        }, 140);
        return;
      }

      // Mode 1: Continuous PDF Canvas — exact page-anchored focal zoom (NEVER jumps to other pages!)
      const stack = document.getElementById('viewerPagesStack');
      if (wheelBaseZoom === null) {
        wheelBaseZoom = prevZoom;
        zoomAnchor = captureZoomAnchor(viewerStage, e.clientX, e.clientY);
      }

      const cssScale = tab.zoomScale / wheelBaseZoom;
      const originX = viewerStage.scrollLeft + zoomAnchor.pointerX;
      const originY = viewerStage.scrollTop + zoomAnchor.pointerY;
      stack.style.transformOrigin = `${originX}px ${originY}px`;
      stack.style.transform = `scale(${cssScale.toFixed(4)})`;

      const targetTabId = tab.id;
      clearTimeout(wheelZoomTimer);
      wheelZoomTimer = setTimeout(async () => {
        const active = getActiveTab();
        const savedAnchor = zoomAnchor;
        stack.style.transform = '';
        stack.style.transformOrigin = '';
        wheelBaseZoom = null;
        zoomAnchor = null;

        if (!active || active.id !== targetTabId || active.viewMode !== 'canvas') return;
        isRendering = true;
        try {
          await renderCanvasMode(active);
          restoreZoomAnchor(viewerStage, savedAnchor);
        } finally {
          requestAnimationFrame(() => { isRendering = false; });
        }
      }, 150);
    }, { passive: false });

    // Grab-and-drag panning when currentTool === 'pan' or middle-mouse button is pressed
    let isPanning = false;
    let panStartX = 0;
    let panStartY = 0;
    let panScrollLeft = 0;
    let panScrollTop = 0;

    viewerStage.addEventListener('mousedown', e => {
      const tab = getActiveTab();
      if (!tab) return;
      const allowPan = e.button === 1 || (e.button === 0 && currentTool === 'pan' && tab.viewMode === 'canvas');
      if (!allowPan) return;
      if (['INPUT', 'SELECT', 'BUTTON', 'TEXTAREA'].includes(e.target?.tagName)) return;

      isPanning = true;
      panStartX = e.clientX;
      panStartY = e.clientY;
      panScrollLeft = viewerStage.scrollLeft;
      panScrollTop = viewerStage.scrollTop;
      viewerStage.style.cursor = 'grabbing';
      e.preventDefault();
    });

    window.addEventListener('mousemove', e => {
      if (!isPanning) return;
      viewerStage.scrollLeft = panScrollLeft - (e.clientX - panStartX);
      viewerStage.scrollTop = panScrollTop - (e.clientY - panStartY);
    });

    window.addEventListener('mouseup', () => {
      if (!isPanning) return;
      isPanning = false;
      viewerStage.style.cursor = '';
    });
  }

  // ==================== SIGNATURE PAD MODAL ====================
  function bindSignatureModal() {
    const modal = document.getElementById('signaturePadModal');
    const pad = document.getElementById('viewerSigCanvas');
    if (!modal || !pad) return;

    const ctx = pad.getContext('2d');
    let drawing = false;
    let sigColor = '#1d4ed8';

    document.querySelectorAll('.sig-ink-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.sig-ink-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        sigColor = btn.dataset.ink;
      });
    });

    pad.addEventListener('pointerdown', e => {
      drawing = true;
      pad.setPointerCapture(e.pointerId);
      const r = pad.getBoundingClientRect();
      ctx.strokeStyle = sigColor;
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo((e.clientX - r.left) * (pad.width / r.width), (e.clientY - r.top) * (pad.height / r.height));
    });

    pad.addEventListener('pointermove', e => {
      if (!drawing) return;
      const r = pad.getBoundingClientRect();
      ctx.lineTo((e.clientX - r.left) * (pad.width / r.width), (e.clientY - r.top) * (pad.height / r.height));
      ctx.stroke();
    });

    const stopSig = () => { drawing = false; };
    pad.addEventListener('pointerup', stopSig);
    pad.addEventListener('pointercancel', stopSig);

    document.getElementById('btnClearSigPad').addEventListener('click', () => {
      ctx.clearRect(0, 0, pad.width, pad.height);
    });

    document.getElementById('btnCloseSigModal').addEventListener('click', () => {
      modal.style.display = 'none';
    });

    document.getElementById('btnSaveSigPad').addEventListener('click', () => {
      savedSignatureDataUrl = pad.toDataURL('image/png');
      modal.style.display = 'none';
      selectTool('signature');
      window.AppUI.showToast('✍️ Semnătura a fost salvată! Apasă oriunde pe pagină pentru a o aplica.');
    });
  }

  function openSignaturePadModal(activateAfter = true) {
    const modal = document.getElementById('signaturePadModal');
    if (modal) modal.style.display = 'flex';
  }

  // ==================== OCR SNIP / PAGE OCR MODAL ====================
  function bindOcrSnipModal() {
    const modal = document.getElementById('ocrSnipModal');
    if (!modal) return;

    document.getElementById('btnCloseOcrSnipModal').addEventListener('click', () => {
      modal.style.display = 'none';
    });

    document.getElementById('btnCopyOcrSnipText').addEventListener('click', async () => {
      const txt = document.getElementById('txtOcrSnipResult').value;
      if (txt) {
        await navigator.clipboard.writeText(txt);
        window.AppUI.showToast('📋 Textul recunoscut prin OCR a fost copiat în Clipboard!');
      }
    });

    document.getElementById('btnExportOcrSnipDocx').addEventListener('click', async () => {
      const txt = document.getElementById('txtOcrSnipResult').value.trim();
      if (!txt) return;
      const tab = getActiveTab();
      const res = await window.docApi.exportOcrDocument({
        pages: [{ pageNumber: 1, text: txt }],
        targetFormat: 'docx',
        suggestedBaseName: tab ? `${tab.name.replace(/\.[^.]+$/, '')}_Extras_OCR` : 'Extras_OCR',
        forceAsk: false
      });
      if (!res.canceled) {
        await window.AppUI.refreshSettingsAndHistory();
        window.AppUI.showToast('Salvat ca document Word (.docx)!');
        window.docApi.showInFolder(res.outputPath);
      }
    });
  }

  async function ocrCurrentVisiblePage() {
    const tab = getActiveTab();
    if (!tab || !tab.pdfDoc) {
      window.AppUI.showToast('Deschide mai întâi un document pentru OCR.', true);
      return;
    }

    try {
      const pNum = tab.viewMode === 'slides' ? (tab.slideIndex || 1) : getVisiblePageNumber();
      window.AppUI.setBusy(true, `Recunoaștere text OCR pe pagina ${pNum}...`);

      const off = document.createElement('canvas');
      await window.PdfHelper.renderPageToCanvas(tab.pdfDoc, pNum, off, 2.1, tab.rotation);
      const dataUrl = off.toDataURL('image/png');

      const results = await window.docApi.recognizeBatchOcr({
        items: [{ pageNumber: pNum, dataUrl }],
        lang: 'ro-RO',
        enhanceScan: true
      });

      const recognized = results?.[0]?.text || '';
      document.getElementById('ocrSnipTitle').textContent = `🔍 Text extras prin OCR — Pagina ${pNum}`;
      document.getElementById('txtOcrSnipResult').value = recognized || '(Niciun text detectat pe această pagină)';
      document.getElementById('ocrSnipModal').style.display = 'flex';
      window.DocSound?.playSuccess();
    } catch (err) {
      window.AppUI.showToast(err.message || 'Eroare la rularea OCR pe pagină.', true);
    } finally {
      window.AppUI.setBusy(false);
    }
  }

  async function runRegionSnipOcr(pageNum, startNorm, endNorm) {
    const tab = getActiveTab();
    const meta = pageContainers[pageNum];
    if (!tab || !meta) return;

    const minX = Math.min(startNorm.x, endNorm.x);
    const minY = Math.min(startNorm.y, endNorm.y);
    const normW = Math.abs(endNorm.x - startNorm.x);
    const normH = Math.abs(endNorm.y - startNorm.y);
    if (normW < 0.02 || normH < 0.015) return;

    try {
      window.AppUI.setBusy(true, 'Extragere text OCR din zona selectată...');
      // Render crisp 2.4x source page so even small footnotes recognize cleanly
      const hiCanvas = document.createElement('canvas');
      await window.PdfHelper.renderPageToCanvas(tab.pdfDoc, pageNum, hiCanvas, 2.4, tab.rotation);

      const sx = Math.floor(minX * hiCanvas.width);
      const sy = Math.floor(minY * hiCanvas.height);
      const sw = Math.max(20, Math.floor(normW * hiCanvas.width));
      const sh = Math.max(20, Math.floor(normH * hiCanvas.height));

      const cropCanvas = document.createElement('canvas');
      cropCanvas.width = sw;
      cropCanvas.height = sh;
      cropCanvas.getContext('2d').drawImage(hiCanvas, sx, sy, sw, sh, 0, 0, sw, sh);

      const results = await window.docApi.recognizeBatchOcr({
        items: [{ pageNumber: pageNum, dataUrl: cropCanvas.toDataURL('image/png') }],
        lang: 'ro-RO',
        enhanceScan: true
      });

      const recognized = results?.[0]?.text || '';
      document.getElementById('ocrSnipTitle').textContent = `🎯 Text extras din zona decupată (Pagina ${pageNum})`;
      document.getElementById('txtOcrSnipResult').value = recognized || '(Niciun text detectat în zona selectată)';
      document.getElementById('ocrSnipModal').style.display = 'flex';
      window.DocSound?.playSuccess();
    } catch (err) {
      window.AppUI.showToast(err.message || 'Eroare la OCR pe zonă.', true);
    } finally {
      window.AppUI.setBusy(false);
    }
  }

  function toggleBookmarkCurrentPage() {
    const tab = getActiveTab();
    if (!tab || !tab.pdfDoc) return;
    if (!tab.bookmarks) tab.bookmarks = new Set();
    const p = tab.viewMode === 'slides' ? (tab.slideIndex || 1) : getVisiblePageNumber();
    if (tab.bookmarks.has(p)) {
      tab.bookmarks.delete(p);
      window.AppUI.showToast(`Semnul de carte de la pagina ${p} a fost eliminat.`);
    } else {
      tab.bookmarks.add(p);
      window.AppUI.showToast(`🔖 Pagina ${p} a fost marcată cu semn de carte!`);
    }
    syncAnnotDots();
  }

  function selectTool(tool) {
    currentTool = tool;
    document.querySelectorAll('.draw-tool').forEach(b => {
      b.classList.toggle('active', b.dataset.tool === tool);
    });
    if (tool === 'highlighter' && currentColor === '#0f172a') {
      currentColor = '#eab308';
    }
    updateCanvasCursors();
  }

  function updateCanvasCursors() {
    const viewerStage = document.getElementById('viewerScrollStage');
    if (viewerStage) viewerStage.style.cursor = currentTool === 'pan' ? 'grab' : '';
    const cursor =
      currentTool === 'pan' ? 'grab' :
      currentTool === 'eraser' ? 'cell' :
      currentTool === 'text' || currentTool === 'stamp' || currentTool === 'signature' ? 'copy' : 'crosshair';
    document.querySelectorAll('.viewer-draw-canvas').forEach(c => {
      c.style.cursor = cursor;
      c.style.pointerEvents = currentTool === 'pan' ? 'none' : 'auto';
      // Redact & Signature need normal blend mode instead of multiply so black/opaque colors render 100% solid!
      c.style.mixBlendMode = 'normal';
    });
  }

  async function pickAndOpenDoc() {
    const picked = await window.docApi.pickFiles({
      preset: 'viewer',
      multi: true,
      title: 'Deschide documente în Viewer Studio (PDF, DOCX, PPTX, MD, TXT)'
    });
    if (picked && picked.length > 0) {
      for (const item of picked) {
        await openDocumentFromPath(item.path);
      }
    }
  }

  async function openDocumentFromPath(filePath) {
    const existing = openTabs.find(t => t.filePath.toLowerCase() === filePath.toLowerCase());
    if (existing) {
      await activateTab(existing.id);
      return;
    }

    try {
      window.AppUI.setBusy(true, 'Deschidere document în Viewer Studio...');
      const info = await window.docApi.inspectFile(filePath);
      if (!info) throw new Error('Fișierul nu există.');

      let pdfToLoad = filePath;
      let docAnalysis = null;

      if (info.ext !== 'pdf') {
        docAnalysis = await window.docApi.analyzeDoc(filePath);
        const res = await window.docApi.officeToTempPdf(filePath);
        pdfToLoad = res.tempPdfPath;
      }

      const pdfDoc = await window.PdfHelper.openPdfDocument(pdfToLoad);

      const initialMode = ['pptx', 'ppt'].includes(info.ext)
        ? 'slides'
        : ['txt', 'md', 'html'].includes(info.ext)
          ? 'native'
          : 'canvas';

      const tab = {
        id: `vtab_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        filePath,
        pdfPath: pdfToLoad,
        name: info.name,
        ext: info.ext,
        size: info.size,
        pdfDoc,
        docAnalysis,
        pdfTextStats: null,
        zoomScale: 1.2,
        rotation: 0,
        twoPageSpread: false,
        filter: 'normal',
        viewMode: initialMode,
        slideIndex: 1,
        currentPage: 1,
        scrollTop: 0,
        scrollLeft: 0,
        annotations: {},
        redoStacks: {},
        bookmarks: new Set(),
        dirty: false,
        searchQuery: '',
        searchMatches: [],
        searchIdx: -1
      };

      openTabs.push(tab);
      await activateTab(tab.id);
    } catch (err) {
      window.AppUI.showToast(err.message || 'Nu s-a putut deschide documentul.', true);
    } finally {
      window.AppUI.setBusy(false);
    }
  }

  function renderTabsBar() {
    const bar = document.getElementById('viewerTabsBar');
    const list = document.getElementById('viewerTabsList');
    bar.style.display = openTabs.length > 0 ? 'flex' : 'none';
    list.innerHTML = '';

    openTabs.forEach(tab => {
      const pill = document.createElement('div');
      pill.className = 'vtab-pill' + (tab.id === activeTabId ? ' active' : '');
      pill.innerHTML = `
        <span class="ext-badge ${tab.ext}" style="padding:2px 5px;min-width:auto;font-size:9.5px;">${tab.ext}</span>
        <span class="vtab-title" title="${escapeAttr(tab.filePath)}">${escapeHtml(tab.name)}${tab.dirty ? ' •' : ''}</span>
        <button class="vtab-close" title="Închide tab-ul">✕</button>
      `;

      pill.addEventListener('click', e => {
        if (e.target.classList.contains('vtab-close')) return;
        activateTab(tab.id);
      });

      pill.querySelector('.vtab-close').addEventListener('click', e => {
        e.stopPropagation();
        closeTab(tab.id);
      });

      list.appendChild(pill);
    });
  }

  async function closeTab(tabId) {
    const idx = openTabs.findIndex(t => t.id === tabId);
    if (idx === -1) return;
    const [removed] = openTabs.splice(idx, 1);
    try { removed?.pdfDoc?.destroy?.(); } catch (_) {}

    if (openTabs.length === 0) {
      activeTabId = null;
      renderTabsBar();
      document.getElementById('viewerEmptyDropzone').style.display = 'flex';
      document.getElementById('viewerBody').style.display = 'none';
      document.getElementById('viewerSearchBar').style.display = 'none';
      document.getElementById('viewerPageTotalLbl').textContent = '/ 0';
      return;
    }

    if (activeTabId === tabId) {
      const next = openTabs[Math.min(idx, openTabs.length - 1)];
      await activateTab(next.id);
    } else {
      renderTabsBar();
    }
  }

  async function activateTab(tabId) {
    const stageRoot = document.getElementById('viewerScrollStage');
    const stack = document.getElementById('viewerPagesStack');

    // Save outgoing tab's exact independent scroll & page state before switching!
    const prevTab = getActiveTab();
    if (prevTab && prevTab.id !== tabId && stageRoot) {
      prevTab.scrollTop = stageRoot.scrollTop;
      prevTab.scrollLeft = stageRoot.scrollLeft;
      if (prevTab.viewMode === 'canvas' && prevTab.pdfDoc) {
        prevTab.currentPage = getVisiblePageNumber();
      }
    }

    // Cancel any in-flight zoom gesture so it never leaks into the next tab
    clearTimeout(wheelZoomTimer);
    wheelBaseZoom = null;
    zoomAnchor = null;
    if (stack) {
      stack.style.transform = '';
      stack.style.transformOrigin = '';
    }

    isSwitchingTab = true;
    activeTabId = tabId;
    const tab = getActiveTab();
    if (!tab) {
      isSwitchingTab = false;
      return;
    }

    try {
      renderTabsBar();
      document.getElementById('viewerEmptyDropzone').style.display = 'none';
      document.getElementById('viewerBody').style.display = 'flex';

      document.getElementById('selViewerFilter').value = tab.filter || 'normal';
      applyStageFilter(tab.filter || 'normal');
      document.getElementById('btnViewerTwoPage')?.classList.toggle('active', !!tab.twoPageSpread);
      stack.classList.toggle('two-page-grid', !!tab.twoPageSpread);

      const total = tab.pdfDoc ? tab.pdfDoc.numPages : 0;
      const activePage = tab.viewMode === 'slides' ? (tab.slideIndex || 1) : (tab.currentPage || 1);
      document.getElementById('viewerPageTotalLbl').textContent = `/ ${total}`;
      document.getElementById('inpViewerPageJump').max = String(Math.max(1, total));
      document.getElementById('inpViewerPageJump').value = String(activePage);

      updateStatsBanner(tab);
      await switchViewMode(tab.viewMode, true);
    } finally {
      requestAnimationFrame(() => { isSwitchingTab = false; });
    }
  }

  async function updateStatsBanner(tab) {
    const statsEl = document.getElementById('viewerStatsBadge');
    if (!tab) return;

    const totalPages = tab.pdfDoc ? tab.pdfDoc.numPages : 0;
    if (tab.docAnalysis) {
      const a = tab.docAnalysis;
      const unit = ['pptx', 'ppt'].includes(tab.ext) ? 'slide-uri' : 'pag.';
      statsEl.textContent = `${totalPages} ${unit} • ${(a.words || 0).toLocaleString('ro-RO')} cuvinte • ~${a.readingMinutes || 1} min lectură • ${formatBytes(tab.size)}`;
      return;
    }

    statsEl.textContent = `${totalPages} pagini • ${formatBytes(tab.size)}`;
    if (!tab.pdfTextStats && tab.pdfDoc && tab.pdfDoc.numPages <= 180) {
      window.PdfHelper.extractAllPdfText(tab.pdfDoc).then(res => {
        tab.pdfTextStats = res;
        if (getActiveTab()?.id === tab.id) {
          const scannedNote = res.words < 10 ? ' • PDF Scanat (apasă 🔍 OCR!)' : ` • ${res.words.toLocaleString('ro-RO')} cuvinte • ~${res.readingMinutes} min lectură`;
          statsEl.textContent = `${totalPages} pagini${scannedNote} • ${formatBytes(tab.size)}`;
        }
      }).catch(() => {});
    }
  }

  async function switchViewMode(mode, forceRebuild = false) {
    const tab = getActiveTab();
    if (!tab) return;
    if (!forceRebuild && tab.viewMode === mode) return;

    tab.viewMode = mode;
    document.querySelectorAll('#viewerModeSwitch .mode-pill').forEach(b => {
      b.classList.toggle('active', b.dataset.vmode === mode);
    });

    const stack = document.getElementById('viewerPagesStack');
    const slideStage = document.getElementById('viewerSlideDeckStage');
    const nativeBox = document.getElementById('viewerNativeContainer');
    const palette = document.getElementById('drawingPalette');

    stack.style.display = mode === 'canvas' ? (tab.twoPageSpread ? 'grid' : 'flex') : 'none';
    slideStage.style.display = mode === 'slides' ? 'flex' : 'none';
    nativeBox.style.display = mode === 'native' ? 'flex' : 'none';

    palette.style.opacity = mode === 'canvas' ? '1' : '0.38';
    palette.style.pointerEvents = mode === 'canvas' ? 'auto' : 'none';

    if (mode === 'canvas') {
      isRendering = true;
      try {
        await renderCanvasMode(tab);
        const stageRoot = document.getElementById('viewerScrollStage');
        stageRoot.scrollTop = tab.scrollTop || 0;
        stageRoot.scrollLeft = tab.scrollLeft || 0;
        const p = tab.currentPage || 1;
        document.getElementById('inpViewerPageJump').value = String(p);
        document.querySelectorAll('#viewerThumbsSidebar .v-thumb-item').forEach(el => {
          el.classList.toggle('active', parseInt(el.dataset.page, 10) === p);
        });
      } finally {
        requestAnimationFrame(() => { isRendering = false; });
      }
    } else if (mode === 'slides') {
      await renderSlidePlayerMode(tab);
    } else if (mode === 'native') {
      await renderNativeReaderMode(tab);
    }
  }

  // ==================== MODE 1: CONTINUOUS HD CANVAS + ANNOTATIONS ====================
  async function renderCanvasMode(tab) {
    if (!tab?.pdfDoc) return;
    document.getElementById('viewerZoomLabel').textContent = `${Math.round(tab.zoomScale * 100)}%`;

    const stack = document.getElementById('viewerPagesStack');
    const sidebar = document.getElementById('viewerThumbsSidebar');
    stack.style.display = tab.twoPageSpread ? 'grid' : 'flex';
    stack.classList.toggle('two-page-grid', !!tab.twoPageSpread);
    stack.innerHTML = '';
    sidebar.innerHTML = '';
    pageContainers = {};

    if (activePageObserver) activePageObserver.disconnect();
    if (activeThumbObserver) activeThumbObserver.disconnect();

    const total = tab.pdfDoc.numPages;
    const stageRoot = document.getElementById('viewerScrollStage');

    activePageObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const pNum = parseInt(entry.target.dataset.page, 10);
          const meta = pageContainers[pNum];
          if (meta && !meta.rendered) {
            meta.rendered = true;
            window.PdfHelper.renderPageToCanvas(tab.pdfDoc, pNum, meta.pdfCanvas, tab.zoomScale, tab.rotation, { useDpr: true }).then(info => {
              if (!info || getActiveTab()?.id !== tab.id) return;
              meta.cssWidth = info.cssWidth;
              meta.cssHeight = info.cssHeight;
              meta.dpr = info.dpr || 1;
              meta.container.style.width = `${info.cssWidth}px`;
              meta.container.style.height = `${info.cssHeight}px`;
              redrawOverlay(pNum);
            }).catch(() => {});
          }
        }
      }
    }, { root: stageRoot, rootMargin: '600px' });

    activeThumbObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting && !entry.target.dataset.rendered) {
          entry.target.dataset.rendered = '1';
          const pNum = parseInt(entry.target.dataset.page, 10);
          const c = entry.target.querySelector('canvas');
          window.PdfHelper.renderPageToCanvas(tab.pdfDoc, pNum, c, 0.25, tab.rotation).catch(() => {});
        }
      }
    }, { root: sidebar, rootMargin: '260px' });

    const firstPage = await tab.pdfDoc.getPage(1);
    const effRot = ((firstPage.rotate || 0) + tab.rotation + 360) % 360;
    const defaultVp = firstPage.getViewport({ scale: tab.zoomScale, rotation: effRot });
    const matchPages = new Set((tab.searchMatches || []).map(m => m.pageNum));

    for (let p = 1; p <= total; p++) {
      const container = document.createElement('div');
      container.className = 'viewer-page-container';
      container.dataset.page = String(p);
      container.style.width = `${Math.floor(defaultVp.width)}px`;
      container.style.height = `${Math.floor(defaultVp.height)}px`;

      const pdfCanvas = document.createElement('canvas');
      pdfCanvas.className = 'viewer-pdf-canvas';
      pdfCanvas.width = Math.floor(defaultVp.width);
      pdfCanvas.height = Math.floor(defaultVp.height);

      const drawCanvas = document.createElement('canvas');
      drawCanvas.className = 'viewer-draw-canvas';
      drawCanvas.width = Math.floor(defaultVp.width);
      drawCanvas.height = Math.floor(defaultVp.height);

      container.appendChild(pdfCanvas);
      container.appendChild(drawCanvas);
      stack.appendChild(container);

      pageContainers[p] = { container, pdfCanvas, drawCanvas, rendered: false };
      attachDrawingEvents(p, drawCanvas, container);
      activePageObserver.observe(container);

      const tItem = document.createElement('div');
      tItem.className = 'v-thumb-item' + (p === 1 ? ' active' : '') + (matchPages.has(p) ? ' search-hit' : '');
      tItem.id = `v-thumb-${p}`;
      tItem.dataset.page = String(p);
      tItem.innerHTML = `
        <div class="v-annot-dot" id="v-dot-${p}" style="display:none;"></div>
        <div class="v-bmk-tag" id="v-bmk-${p}" style="display:none;">🔖</div>
        <canvas></canvas>
        <div class="v-thumb-label">Pagina ${p}</div>
      `;
      tItem.addEventListener('click', () => jumpToPage(p));
      sidebar.appendChild(tItem);
      activeThumbObserver.observe(tItem);
    }

    updateCanvasCursors();
    syncAnnotDots();
  }

  // ==================== MODE 2: SLIDE DECK PLAYER & PRESENTER ====================
  async function renderSlidePlayerMode(tab) {
    if (!tab?.pdfDoc) return;
    const sidebar = document.getElementById('viewerThumbsSidebar');
    sidebar.innerHTML = '';
    if (activeThumbObserver) activeThumbObserver.disconnect();

    const total = tab.pdfDoc.numPages;
    tab.slideIndex = Math.max(1, Math.min(total, tab.slideIndex || 1));

    activeThumbObserver = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting && !entry.target.dataset.rendered) {
          entry.target.dataset.rendered = '1';
          const pNum = parseInt(entry.target.dataset.page, 10);
          const c = entry.target.querySelector('canvas');
          window.PdfHelper.renderPageToCanvas(tab.pdfDoc, pNum, c, 0.26, tab.rotation).catch(() => {});
        }
      }
    }, { root: sidebar, rootMargin: '250px' });

    for (let s = 1; s <= total; s++) {
      const slideMeta = tab.docAnalysis?.slides?.[s - 1];
      const tItem = document.createElement('div');
      tItem.className = 'v-thumb-item' + (s === tab.slideIndex ? ' active' : '');
      tItem.dataset.page = String(s);
      tItem.innerHTML = `
        <canvas></canvas>
        <div class="v-thumb-label">${slideMeta ? `${s}. ${escapeHtml(slideMeta.title.slice(0, 22))}` : `Slide ${s}`}</div>
      `;
      tItem.addEventListener('click', () => {
        tab.slideIndex = s;
        drawActiveSlideInPlayer();
      });
      sidebar.appendChild(tItem);
      activeThumbObserver.observe(tItem);
    }

    await drawActiveSlideInPlayer();
  }

  async function drawActiveSlideInPlayer() {
    const tab = getActiveTab();
    if (!tab || !tab.pdfDoc) return;
    const total = tab.pdfDoc.numPages;
    const sNum = Math.max(1, Math.min(total, tab.slideIndex || 1));

    document.getElementById('slideCounterLabel').textContent = `Slide ${sNum} din ${total}`;
    document.getElementById('inpViewerPageJump').value = String(sNum);

    document.querySelectorAll('#viewerThumbsSidebar .v-thumb-item').forEach(el => {
      const match = parseInt(el.dataset.page, 10) === sNum;
      el.classList.toggle('active', match);
      if (match) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });

    const canvas = document.getElementById('slidePlayerCanvas');
    const renderScale = Math.max(1.4, tab.zoomScale * 1.35);
    await window.PdfHelper.renderPageToCanvas(tab.pdfDoc, sNum, canvas, renderScale, tab.rotation);

    const notesBody = document.getElementById('slideNotesBody');
    const pptSlide = tab.docAnalysis?.slides?.[sNum - 1];
    if (pptSlide) {
      const notesTxt = pptSlide.notes || (pptSlide.bullets.length ? pptSlide.bullets.map(b => `• ${b}`).join('\n') : 'Nicio notă pe acest slide.');
      notesBody.innerHTML = `<strong>${escapeHtml(pptSlide.title)}</strong><p style="margin-top:6px;white-space:pre-wrap;">${escapeHtml(notesTxt)}</p>`;
    } else {
      const page = await tab.pdfDoc.getPage(sNum);
      const lines = await window.PdfHelper.extractStructuredLines(page);
      notesBody.innerHTML = `<strong>Conținut Text Pagina ${sNum}</strong><p style="margin-top:6px;white-space:pre-wrap;">${escapeHtml(lines.join('\n') || 'Pagină scanată / vizuală (folosește butonul 🔍 OCR pentru a extrage textul).')}</p>`;
    }
  }

  function stepSlide(delta) {
    const tab = getActiveTab();
    if (!tab || !tab.pdfDoc) return;
    const next = Math.max(1, Math.min(tab.pdfDoc.numPages, (tab.slideIndex || 1) + delta));
    if (next !== tab.slideIndex) {
      tab.slideIndex = next;
      window.DocSound?.playClick();
      drawActiveSlideInPlayer();
    }
  }

  function toggleLaserPointer() {
    laserActive = !laserActive;
    const btn = document.getElementById('btnSlideLaserToggle');
    const frame = document.getElementById('slideCanvasFrame');
    btn.classList.toggle('active', laserActive);
    frame.style.cursor = laserActive ? 'none' : 'default';
    if (!laserActive) document.getElementById('slideLaserDot').style.display = 'none';
  }

  function toggleSlideFullscreen() {
    const stage = document.getElementById('viewerSlideDeckStage');
    if (!document.fullscreenElement) {
      stage.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  // ==================== MODE 3: NATIVE DOCX / OUTLINE / CLEAN READER VIEW ====================
  async function renderNativeReaderMode(tab) {
    const nativeBox = document.getElementById('viewerNativeContainer');
    const sidebar = document.getElementById('viewerThumbsSidebar');
    if (activeThumbObserver) activeThumbObserver.disconnect();

    nativeBox.innerHTML = `
      <div class="reader-top-controls">
        <span class="pulse-badge">Mod Lectură & Structură (${tab.ext.toUpperCase()}) • Zoom cu Ctrl+Scroll</span>
        <div style="display:flex;gap:6px;align-items:center;">
          <button class="btn btn-xs btn-secondary" id="btnReaderFontDec">A−</button>
          <button class="btn btn-xs btn-secondary" id="btnReaderFontInc">A+</button>
          <button class="btn btn-xs btn-primary" id="btnReaderCopyAll">📋 Copiază Tot Textul</button>
        </div>
      </div>
      <div class="reader-paper-body" id="readerPaperBody" style="font-size:${readerFontSize}px;">
        <p style="color:#64748b;">Încărcare conținut nativ...</p>
      </div>
    `;

    const bodyEl = document.getElementById('readerPaperBody');
    document.getElementById('btnReaderFontDec').addEventListener('click', () => {
      readerFontSize = Math.max(11, readerFontSize - 1);
      bodyEl.style.fontSize = `${readerFontSize}px`;
    });
    document.getElementById('btnReaderFontInc').addEventListener('click', () => {
      readerFontSize = Math.min(28, readerFontSize + 1);
      bodyEl.style.fontSize = `${readerFontSize}px`;
    });
    document.getElementById('btnReaderCopyAll').addEventListener('click', async () => {
      let txt = tab.docAnalysis?.plainText || tab.pdfTextStats?.plainText || '';
      if (!txt && tab.pdfDoc) {
        const res = await window.PdfHelper.extractAllPdfText(tab.pdfDoc);
        tab.pdfTextStats = res;
        txt = res.plainText;
      }
      if (txt) {
        await navigator.clipboard.writeText(txt);
        window.AppUI.showToast('Tot textul documentului a fost copiat în Clipboard!');
      }
    });

    sidebar.innerHTML = '<div class="outline-sidebar-hdr">📑 CUPRINS & STRUCTURĂ</div>';

    try {
      if (tab.ext === 'docx') {
        await window.PdfHelper.renderDocxNative(tab.filePath, bodyEl);
        const headingEls = bodyEl.querySelectorAll('h1, h2, h3, h4');
        if (headingEls.length > 0) {
          headingEls.forEach(hEl => {
            const title = hEl.textContent.trim();
            if (!title) return;
            const item = document.createElement('button');
            item.className = 'outline-nav-btn';
            item.textContent = title;
            item.addEventListener('click', () => hEl.scrollIntoView({ behavior: 'smooth', block: 'start' }));
            sidebar.appendChild(item);
          });
        }
      } else if (['pptx', 'ppt'].includes(tab.ext)) {
        const slides = tab.docAnalysis?.slides || await window.docApi.parsePptx(tab.filePath);
        bodyEl.innerHTML = slides.map(s => `
          <div class="native-pptx-slide" id="native-slide-${s.slideNum}">
            <h3>Slide ${s.slideNum}: ${escapeHtml(s.title)}</h3>
            <ul>${s.bullets.map(b => `<li>${escapeHtml(b)}</li>`).join('')}</ul>
            ${s.images.map(src => `<img src="${src}" />`).join('')}
            ${s.notes ? `<p style="margin-top:10px;font-style:italic;color:#475569;border-left:3px solid #06b6d4;padding-left:10px;">Note: ${escapeHtml(s.notes)}</p>` : ''}
          </div>
        `).join('');

        slides.forEach(s => {
          const item = document.createElement('button');
          item.className = 'outline-nav-btn';
          item.textContent = `${s.slideNum}. ${s.title}`;
          item.addEventListener('click', () => {
            document.getElementById(`native-slide-${s.slideNum}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          });
          sidebar.appendChild(item);
        });
      } else if (['md', 'txt', 'html'].includes(tab.ext) && tab.docAnalysis?.html) {
        bodyEl.innerHTML = `<div class="clean-reader-prose">${tab.docAnalysis.html}</div>`;
        bodyEl.querySelectorAll('h1, h2, h3').forEach(hEl => {
          const item = document.createElement('button');
          item.className = 'outline-nav-btn';
          item.textContent = hEl.textContent.trim();
          item.addEventListener('click', () => hEl.scrollIntoView({ behavior: 'smooth', block: 'start' }));
          sidebar.appendChild(item);
        });
      } else if (tab.pdfDoc) {
        if (!tab.pdfTextStats) {
          tab.pdfTextStats = await window.PdfHelper.extractAllPdfText(tab.pdfDoc);
        }
        bodyEl.innerHTML = tab.pdfTextStats.pagesText.map(pt => `
          <section class="native-pptx-slide" id="reader-pdf-p-${pt.pageNum}">
            <h3>Pagina ${pt.pageNum}</h3>
            <p style="white-space:pre-wrap;line-height:1.7;color:#1e293b;">${escapeHtml(pt.lines.join('\n') || '(Pagină scanată — apasă butonul 🔍 OCR pentru recunoașterea textului din imagine)')}</p>
          </section>
        `).join('');

        const outline = await window.PdfHelper.extractOutlineChapters(tab.pdfDoc);
        const navItems = outline.length > 0
          ? outline.map(o => ({ label: `${o.title} (p.${o.startPage})`, page: o.startPage }))
          : tab.pdfTextStats.pagesText.map(pt => ({ label: `Pagina ${pt.pageNum}`, page: pt.pageNum }));

        navItems.forEach(n => {
          const item = document.createElement('button');
          item.className = 'outline-nav-btn';
          item.textContent = n.label;
          item.addEventListener('click', () => {
            document.getElementById(`reader-pdf-p-${n.page}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          });
          sidebar.appendChild(item);
        });
      }
    } catch (e) {
      bodyEl.innerHTML = `<p style="color:#ef4444;">Eroare la redarea modului lectură: ${escapeHtml(e.message)}</p>`;
    }
  }

  // ==================== DRAWING, SIGNATURE, REDACTION & AREA OCR ====================
  function attachDrawingEvents(pageNum, canvas, container) {
    let isDrawing = false;
    let activeStroke = null;

    function getNormPos(e) {
      const rect = canvas.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
        y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height))
      };
    }

    canvas.addEventListener('pointerdown', e => {
      if (currentTool === 'pan' || e.button === 1) return;
      const tab = getActiveTab();
      if (!tab) return;

      const pos = getNormPos(e);

      if (currentTool === 'text') {
        spawnFloatingTextInput(pageNum, pos, container);
        return;
      }

      if (currentTool === 'stamp') {
        if (!tab.annotations[pageNum]) tab.annotations[pageNum] = [];
        tab.annotations[pageNum].push({
          type: 'stamp',
          color: currentColor,
          pos,
          stampText: currentStamp
        });
        tab.redoStacks[pageNum] = [];
        tab.dirty = true;
        renderTabsBar();
        redrawOverlay(pageNum);
        syncAnnotDots();
        window.DocSound?.playClick();
        return;
      }

      if (currentTool === 'signature') {
        if (!savedSignatureDataUrl) {
          openSignaturePadModal(true);
          return;
        }
        if (!tab.annotations[pageNum]) tab.annotations[pageNum] = [];
        tab.annotations[pageNum].push({
          type: 'signature',
          pos,
          normW: 0.24,
          normH: 0.085,
          dataUrl: savedSignatureDataUrl
        });
        tab.redoStacks[pageNum] = [];
        tab.dirty = true;
        renderTabsBar();
        redrawOverlay(pageNum);
        syncAnnotDots();
        window.DocSound?.playSuccess();
        return;
      }

      canvas.setPointerCapture(e.pointerId);
      isDrawing = true;

      if (currentTool === 'eraser') {
        eraseAtPoint(pageNum, pos);
        return;
      }

      if (currentTool === 'ocr_snip') {
        activeStroke = {
          type: 'ocr_snip',
          color: '#06b6d4',
          size: 2,
          start: pos,
          end: pos
        };
        return;
      }

      if (currentTool === 'pen' || currentTool === 'highlighter') {
        activeStroke = {
          type: currentTool,
          color: currentColor,
          size: currentTool === 'highlighter' ? Math.max(14, strokeWidth * 4.5) : strokeWidth,
          alpha: currentTool === 'highlighter' ? 0.34 : 1,
          points: [pos]
        };
      } else if (currentTool === 'redact') {
        activeStroke = {
          type: 'redact',
          color: '#000000',
          alpha: 1,
          start: pos,
          end: pos
        };
      } else {
        activeStroke = {
          type: currentTool,
          color: currentColor,
          size: strokeWidth,
          alpha: 1,
          start: pos,
          end: pos
        };
      }
    });

    canvas.addEventListener('pointermove', e => {
      if (!isDrawing) return;
      const pos = getNormPos(e);

      if (currentTool === 'eraser') {
        eraseAtPoint(pageNum, pos);
        return;
      }

      if (!activeStroke) return;
      if (activeStroke.points) {
        activeStroke.points.push(pos);
      } else {
        activeStroke.end = pos;
      }
      redrawOverlay(pageNum, activeStroke);
    });

    function finishStroke() {
      if (!isDrawing) return;
      isDrawing = false;
      const tab = getActiveTab();
      if (activeStroke && tab) {
        if (activeStroke.type === 'ocr_snip') {
          const s = activeStroke.start;
          const ePos = activeStroke.end;
          activeStroke = null;
          redrawOverlay(pageNum);
          runRegionSnipOcr(pageNum, s, ePos);
          return;
        }

        if (!tab.annotations[pageNum]) tab.annotations[pageNum] = [];
        tab.annotations[pageNum].push(activeStroke);
        tab.redoStacks[pageNum] = [];
        tab.dirty = true;
        activeStroke = null;
        renderTabsBar();
        redrawOverlay(pageNum);
        syncAnnotDots();
      }
    }

    canvas.addEventListener('pointerup', finishStroke);
    canvas.addEventListener('pointercancel', finishStroke);
  }

  function spawnFloatingTextInput(pageNum, normPos, container) {
    const existing = container.querySelector('.floating-text-editor');
    if (existing) existing.remove();

    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'floating-text-editor';
    inp.placeholder = 'Scrie notița și apasă Enter...';
    inp.style.left = `${normPos.x * 100}%`;
    inp.style.top = `${normPos.y * 100}%`;
    inp.style.borderColor = currentColor;

    container.appendChild(inp);
    setTimeout(() => inp.focus(), 10);

    let committed = false;
    function commit() {
      if (committed) return;
      committed = true;
      const val = inp.value.trim();
      inp.remove();
      const tab = getActiveTab();
      if (val && tab) {
        if (!tab.annotations[pageNum]) tab.annotations[pageNum] = [];
        tab.annotations[pageNum].push({
          type: 'text',
          color: currentColor,
          size: Math.max(13, strokeWidth * 3 + 8),
          pos: normPos,
          text: val
        });
        tab.redoStacks[pageNum] = [];
        tab.dirty = true;
        renderTabsBar();
        redrawOverlay(pageNum);
        syncAnnotDots();
      }
    }

    inp.addEventListener('keydown', e => {
      if (e.key === 'Enter') commit();
      if (e.key === 'Escape') { committed = true; inp.remove(); }
    });
    inp.addEventListener('blur', commit);
  }

  function eraseAtPoint(pageNum, pos) {
    const tab = getActiveTab();
    const list = tab?.annotations[pageNum];
    if (!list || list.length === 0) return;

    const threshold = 0.03;
    const hitIdx = list.findIndex(item => {
      if (item.points) {
        return item.points.some(pt => Math.hypot(pt.x - pos.x, pt.y - pos.y) < threshold);
      }
      if (item.start && item.end) {
        const minX = Math.min(item.start.x, item.end.x) - threshold;
        const maxX = Math.max(item.start.x, item.end.x) + threshold;
        const minY = Math.min(item.start.y, item.end.y) - threshold;
        const maxY = Math.max(item.start.y, item.end.y) + threshold;
        return pos.x >= minX && pos.x <= maxX && pos.y >= minY && pos.y <= maxY;
      }
      if (item.pos) {
        return Math.hypot(item.pos.x - pos.x, item.pos.y - pos.y) < threshold * 3.0;
      }
      return false;
    });

    if (hitIdx !== -1) {
      const removed = list.splice(hitIdx, 1)[0];
      if (!tab.redoStacks[pageNum]) tab.redoStacks[pageNum] = [];
      tab.redoStacks[pageNum].push(removed);
      redrawOverlay(pageNum);
      syncAnnotDots();
    }
  }

  // Cache Image elements for signature dataUrls so redraws are instant & synchronous!
  const sigImgCache = new Map();
  function getCachedSigImage(dataUrl, onReady) {
    if (sigImgCache.has(dataUrl)) {
      const im = sigImgCache.get(dataUrl);
      if (im.complete) return im;
    }
    const img = new Image();
    img.onload = () => { if (onReady) onReady(); };
    img.src = dataUrl;
    sigImgCache.set(dataUrl, img);
    return img.complete ? img : null;
  }

  async function renderStrokeListOnContextAsync(ctx, width, height, list, scaleFactor = 1) {
    // Preload any signature images before export rendering
    for (const s of list) {
      if (s.type === 'signature' && s.dataUrl) {
        await new Promise(resolve => {
          const im = getCachedSigImage(s.dataUrl, resolve);
          if (im) resolve();
        });
      }
    }
    renderStrokeListOnContext(ctx, width, height, list, scaleFactor);
  }

  function renderStrokeListOnContext(ctx, width, height, list, scaleFactor = 1, pageNumForAsync = null) {
    ctx.clearRect(0, 0, width, height);

    for (const s of list) {
      ctx.save();
      ctx.globalAlpha = s.alpha ?? 1;
      if (s.type === 'highlighter') {
        ctx.globalCompositeOperation = 'multiply';
      }
      ctx.strokeStyle = s.color || '#ef4444';
      ctx.fillStyle = s.color || '#ef4444';
      ctx.lineWidth = (s.size || 3) * scaleFactor;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      if ((s.type === 'pen' || s.type === 'highlighter') && s.points?.length) {
        ctx.beginPath();
        const p0 = s.points[0];
        ctx.moveTo(p0.x * width, p0.y * height);
        for (let i = 1; i < s.points.length; i++) {
          const prev = s.points[i - 1];
          const curr = s.points[i];
          const midX = ((prev.x + curr.x) / 2) * width;
          const midY = ((prev.y + curr.y) / 2) * height;
          ctx.quadraticCurveTo(prev.x * width, prev.y * height, midX, midY);
        }
        const last = s.points[s.points.length - 1];
        ctx.lineTo(last.x * width, last.y * height);
        ctx.stroke();
      } else if (s.type === 'line' && s.start && s.end) {
        ctx.beginPath();
        ctx.moveTo(s.start.x * width, s.start.y * height);
        ctx.lineTo(s.end.x * width, s.end.y * height);
        ctx.stroke();
      } else if (s.type === 'rect' && s.start && s.end) {
        const x = Math.min(s.start.x, s.end.x) * width;
        const y = Math.min(s.start.y, s.end.y) * height;
        const w = Math.abs(s.end.x - s.start.x) * width;
        const h = Math.abs(s.end.y - s.start.y) * height;
        ctx.strokeRect(x, y, w, h);
      } else if (s.type === 'redact' && s.start && s.end) {
        const x = Math.min(s.start.x, s.end.x) * width;
        const y = Math.min(s.start.y, s.end.y) * height;
        const w = Math.abs(s.end.x - s.start.x) * width;
        const h = Math.abs(s.end.y - s.start.y) * height;
        ctx.fillStyle = '#090d16';
        ctx.fillRect(x, y, w, h);
      } else if (s.type === 'ocr_snip' && s.start && s.end) {
        const x = Math.min(s.start.x, s.end.x) * width;
        const y = Math.min(s.start.y, s.end.y) * height;
        const w = Math.abs(s.end.x - s.start.x) * width;
        const h = Math.abs(s.end.y - s.start.y) * height;
        ctx.fillStyle = 'rgba(6, 182, 212, 0.16)';
        ctx.fillRect(x, y, w, h);
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = '#06b6d4';
        ctx.lineWidth = 2;
        ctx.strokeRect(x, y, w, h);
      } else if (s.type === 'ellipse' && s.start && s.end) {
        const cx = ((s.start.x + s.end.x) / 2) * width;
        const cy = ((s.start.y + s.end.y) / 2) * height;
        const rx = (Math.abs(s.end.x - s.start.x) / 2) * width;
        const ry = (Math.abs(s.end.y - s.start.y) / 2) * height;
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
        ctx.stroke();
      } else if (s.type === 'arrow' && s.start && s.end) {
        const x1 = s.start.x * width;
        const y1 = s.start.y * height;
        const x2 = s.end.x * width;
        const y2 = s.end.y * height;
        const headLen = Math.max(12, ctx.lineWidth * 3.5);
        const angle = Math.atan2(y2 - y1, x2 - x1);

        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(x2, y2);
        ctx.lineTo(x2 - headLen * Math.cos(angle - Math.PI / 6), y2 - headLen * Math.sin(angle - Math.PI / 6));
        ctx.lineTo(x2 - headLen * Math.cos(angle + Math.PI / 6), y2 - headLen * Math.sin(angle + Math.PI / 6));
        ctx.closePath();
        ctx.fill();
      } else if (s.type === 'text' && s.pos && s.text) {
        const fontPx = Math.round((s.size || 15) * scaleFactor);
        ctx.font = `700 ${fontPx}px "Segoe UI", sans-serif`;
        const tx = s.pos.x * width;
        const ty = s.pos.y * height + fontPx;
        const metrics = ctx.measureText(s.text);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
        ctx.fillRect(tx - 5, ty - fontPx, metrics.width + 10, fontPx + 6);
        ctx.strokeStyle = s.color;
        ctx.lineWidth = Math.max(1, 1.5 * scaleFactor);
        ctx.strokeRect(tx - 5, ty - fontPx, metrics.width + 10, fontPx + 6);
        ctx.fillStyle = s.color;
        ctx.fillText(s.text, tx, ty);
      } else if (s.type === 'stamp' && s.pos && s.stampText) {
        const fontPx = Math.round(14 * scaleFactor);
        ctx.font = `800 ${fontPx}px "Segoe UI", sans-serif`;
        const tx = s.pos.x * width;
        const ty = s.pos.y * height;
        const padX = 9 * scaleFactor;
        const padY = 5 * scaleFactor;
        const tw = ctx.measureText(s.stampText).width;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
        ctx.fillRect(tx - padX, ty - fontPx, tw + padX * 2, fontPx + padY * 2);
        ctx.lineWidth = 2.2 * scaleFactor;
        ctx.strokeStyle = s.color;
        ctx.strokeRect(tx - padX, ty - fontPx, tw + padX * 2, fontPx + padY * 2);
        ctx.fillStyle = s.color;
        ctx.fillText(s.stampText, tx, ty + padY * 0.35);
      } else if (s.type === 'signature' && s.pos && s.dataUrl) {
        const im = getCachedSigImage(s.dataUrl, () => {
          if (pageNumForAsync) redrawOverlay(pageNumForAsync);
        });
        if (im) {
          const sw = (s.normW || 0.24) * width;
          const sh = (s.normH || 0.085) * height;
          ctx.drawImage(im, s.pos.x * width - sw / 2, s.pos.y * height - sh / 2, sw, sh);
        }
      }

      ctx.restore();
    }
  }

  function redrawOverlay(pageNum, previewStroke = null) {
    const tab = getActiveTab();
    const meta = pageContainers[pageNum];
    if (!tab || !meta) return;
    const { pdfCanvas, drawCanvas, container } = meta;
    const dpr = meta.dpr || 1;
    const cssW = meta.cssWidth || pdfCanvas.width;
    const cssH = meta.cssHeight || pdfCanvas.height;
    if (drawCanvas.width !== pdfCanvas.width || drawCanvas.height !== pdfCanvas.height) {
      drawCanvas.width = pdfCanvas.width;
      drawCanvas.height = pdfCanvas.height;
      drawCanvas.style.width = `${cssW}px`;
      drawCanvas.style.height = `${cssH}px`;
      container.style.width = `${cssW}px`;
      container.style.height = `${cssH}px`;
    }
    const ctx = drawCanvas.getContext('2d');
    const items = [...(tab.annotations[pageNum] || [])];
    if (previewStroke) items.push(previewStroke);
    renderStrokeListOnContext(ctx, drawCanvas.width, drawCanvas.height, items, tab.zoomScale * dpr, pageNum);
  }

  function getVisiblePageNumber() {
    const stage = document.getElementById('viewerScrollStage');
    const stageRect = stage.getBoundingClientRect();
    let bestPage = 1;
    let bestOverlap = -1;
    for (const [pStr, meta] of Object.entries(pageContainers)) {
      const r = meta.container.getBoundingClientRect();
      const overlap = Math.min(r.bottom, stageRect.bottom) - Math.max(r.top, stageRect.top);
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        bestPage = parseInt(pStr, 10);
      }
    }
    return bestPage;
  }

  function jumpToPage(pageNum) {
    const tab = getActiveTab();
    if (!tab || !tab.pdfDoc) return;
    const clamped = Math.max(1, Math.min(tab.pdfDoc.numPages, pageNum));
    document.getElementById('inpViewerPageJump').value = String(clamped);

    if (tab.viewMode === 'slides') {
      tab.slideIndex = clamped;
      drawActiveSlideInPlayer();
      return;
    }
    if (tab.viewMode === 'native') {
      document.getElementById(`reader-pdf-p-${clamped}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      document.getElementById(`native-slide-${clamped}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }

    const meta = pageContainers[clamped];
    if (meta) {
      meta.container.scrollIntoView({ behavior: 'smooth', block: 'start' });
      document.querySelectorAll('.v-thumb-item').forEach(el => {
        el.classList.toggle('active', parseInt(el.dataset.page, 10) === clamped);
      });
    }
  }

  function stepPage(delta) {
    const tab = getActiveTab();
    if (!tab || !tab.pdfDoc) return;
    const curr = tab.viewMode === 'slides' ? (tab.slideIndex || 1) : getVisiblePageNumber();
    jumpToPage(curr + delta);
  }

  async function rotateDocument(deltaDeg) {
    const tab = getActiveTab();
    if (!tab || !tab.pdfDoc) return;
    const stage = document.getElementById('viewerScrollStage');
    const anchor = tab.viewMode === 'canvas' ? captureZoomAnchor(stage) : null;
    tab.rotation = ((tab.rotation || 0) + deltaDeg + 360) % 360;
    if (tab.viewMode === 'canvas') {
      isRendering = true;
      try {
        await renderCanvasMode(tab);
        restoreZoomAnchor(stage, anchor);
      } finally {
        requestAnimationFrame(() => { isRendering = false; });
      }
    } else if (tab.viewMode === 'slides') {
      await drawActiveSlideInPlayer();
    }
  }

  async function fitToStageWidth() {
    const tab = getActiveTab();
    if (!tab || !tab.pdfDoc) return;
    const stage = document.getElementById('viewerScrollStage');
    const anchor = tab.viewMode === 'canvas' ? captureZoomAnchor(stage) : null;
    const p1 = await tab.pdfDoc.getPage(1);
    const effRot = ((p1.rotate || 0) + tab.rotation + 360) % 360;
    const baseVp = p1.getViewport({ scale: 1, rotation: effRot });
    const cols = tab.twoPageSpread ? 2 : 1;
    const availW = Math.max(320, (stage.clientWidth - 80) / cols);
    tab.zoomScale = Math.max(0.4, Math.min(3.0, Math.round((availW / baseVp.width) * 100) / 100));
    if (tab.viewMode === 'canvas') {
      isRendering = true;
      try {
        await renderCanvasMode(tab);
        restoreZoomAnchor(stage, anchor);
      } finally {
        requestAnimationFrame(() => { isRendering = false; });
      }
    } else if (tab.viewMode === 'slides') {
      await drawActiveSlideInPlayer();
    }
  }

  async function fitToStagePage() {
    const tab = getActiveTab();
    if (!tab || !tab.pdfDoc) return;
    const stage = document.getElementById('viewerScrollStage');
    const anchor = tab.viewMode === 'canvas' ? captureZoomAnchor(stage) : null;
    const p1 = await tab.pdfDoc.getPage(1);
    const effRot = ((p1.rotate || 0) + tab.rotation + 360) % 360;
    const baseVp = p1.getViewport({ scale: 1, rotation: effRot });
    const availH = Math.max(300, stage.clientHeight - 48);
    tab.zoomScale = Math.max(0.35, Math.min(3.0, Math.round((availH / baseVp.height) * 100) / 100));
    if (tab.viewMode === 'canvas') {
      isRendering = true;
      try {
        await renderCanvasMode(tab);
        restoreZoomAnchor(stage, anchor);
      } finally {
        requestAnimationFrame(() => { isRendering = false; });
      }
    } else if (tab.viewMode === 'slides') {
      await drawActiveSlideInPlayer();
    }
  }

  function applyStageFilter(filterName) {
    const stage = document.getElementById('viewerScrollStage');
    stage.classList.remove('filter-sepia', 'filter-night', 'filter-contrast');
    if (filterName && filterName !== 'normal') {
      stage.classList.add(`filter-${filterName}`);
    }
  }

  function toggleSearchBar(forceOpen = false) {
    const bar = document.getElementById('viewerSearchBar');
    const show = forceOpen ? true : bar.style.display === 'none';
    bar.style.display = show ? 'flex' : 'none';
    if (show) {
      const inp = document.getElementById('inpViewerSearch');
      inp.focus();
      inp.select();
    }
  }

  async function executeSearch(direction = 1) {
    const tab = getActiveTab();
    if (!tab || !tab.pdfDoc) return;
    const q = document.getElementById('inpViewerSearch').value.trim();
    const countLbl = document.getElementById('viewerSearchCount');
    if (!q) {
      countLbl.textContent = '0 rezultate';
      return;
    }

    if (tab.searchQuery !== q) {
      countLbl.textContent = 'Se caută...';
      tab.searchQuery = q;
      tab.searchMatches = await window.PdfHelper.searchPdfText(tab.pdfDoc, q);
      tab.searchIdx = -1;

      const matchPages = new Set(tab.searchMatches.map(m => m.pageNum));
      document.querySelectorAll('#viewerThumbsSidebar .v-thumb-item').forEach(el => {
        el.classList.toggle('search-hit', matchPages.has(parseInt(el.dataset.page, 10)));
      });
    }

    if (tab.searchMatches.length === 0) {
      countLbl.textContent = 'Niciun rezultat';
      const isLikelyScanned = tab.pdfTextStats && tab.pdfTextStats.words < 12;
      window.AppUI.showToast(
        isLikelyScanned
          ? 'Acest PDF este scanat (imagini)! Transformă-l în PDF Căutabil în modulul „OCR & Scanări” ca să poți căuta în el.'
          : `Nu s-a găsit „${q}” în document.`,
        true
      );
      return;
    }

    tab.searchIdx = (tab.searchIdx + direction + tab.searchMatches.length) % tab.searchMatches.length;
    const hit = tab.searchMatches[tab.searchIdx];
    const totalOccurrences = tab.searchMatches.reduce((a, b) => a + b.count, 0);
    countLbl.textContent = `Pag. ${hit.pageNum} (${tab.searchIdx + 1}/${tab.searchMatches.length} pag., ${totalOccurrences} apariții)`;
    jumpToPage(hit.pageNum);
  }

  function undoActivePage() {
    const tab = getActiveTab();
    if (!tab) return;
    const p = getVisiblePageNumber();
    if (tab.annotations[p]?.length) {
      const popped = tab.annotations[p].pop();
      if (!tab.redoStacks[p]) tab.redoStacks[p] = [];
      tab.redoStacks[p].push(popped);
      redrawOverlay(p);
      syncAnnotDots();
    }
  }

  function redoActivePage() {
    const tab = getActiveTab();
    if (!tab) return;
    const p = getVisiblePageNumber();
    if (tab.redoStacks[p]?.length) {
      const restored = tab.redoStacks[p].pop();
      if (!tab.annotations[p]) tab.annotations[p] = [];
      tab.annotations[p].push(restored);
      redrawOverlay(p);
      syncAnnotDots();
    }
  }

  function clearActivePage() {
    const tab = getActiveTab();
    if (!tab) return;
    const p = getVisiblePageNumber();
    if (tab.annotations[p]?.length) {
      tab.redoStacks[p] = [...tab.annotations[p]];
      tab.annotations[p] = [];
      redrawOverlay(p);
      syncAnnotDots();
      window.AppUI.showToast(`Adnotările de pe pagina ${p} au fost șterse.`);
    }
  }

  function syncAnnotDots() {
    const tab = getActiveTab();
    if (!tab || !tab.pdfDoc) return;
    for (let p = 1; p <= tab.pdfDoc.numPages; p++) {
      const dot = document.getElementById(`v-dot-${p}`);
      if (dot) {
        dot.style.display = tab.annotations[p] && tab.annotations[p].length > 0 ? 'block' : 'none';
      }
      const bmk = document.getElementById(`v-bmk-${p}`);
      if (bmk) {
        bmk.style.display = tab.bookmarks?.has(p) ? 'block' : 'none';
      }
    }
  }

  async function changeZoom(delta) {
    const tab = getActiveTab();
    if (!tab || !tab.pdfDoc) return;
    const stage = document.getElementById('viewerScrollStage');
    const anchor = tab.viewMode === 'canvas' ? captureZoomAnchor(stage) : null;
    tab.zoomScale = Math.max(0.35, Math.min(3.5, Math.round((tab.zoomScale + delta) * 100) / 100));
    document.getElementById('viewerZoomLabel').textContent = `${Math.round(tab.zoomScale * 100)}%`;
    if (tab.viewMode === 'canvas') {
      isRendering = true;
      try {
        await renderCanvasMode(tab);
        restoreZoomAnchor(stage, anchor);
      } finally {
        requestAnimationFrame(() => { isRendering = false; });
      }
    } else if (tab.viewMode === 'slides') {
      await drawActiveSlideInPlayer();
    }
  }

  async function exportCurrentPageAsPng() {
    const tab = getActiveTab();
    if (!tab || !tab.pdfDoc) return;
    try {
      const pNum = tab.viewMode === 'slides' ? (tab.slideIndex || 1) : getVisiblePageNumber();
      window.AppUI.setBusy(true, `Exportare pagina ${pNum} ca imagine PNG HD...`);

      const off = document.createElement('canvas');
      await window.PdfHelper.renderPageToCanvas(tab.pdfDoc, pNum, off, 2.2, tab.rotation);

      const strokes = tab.annotations[pNum];
      if (strokes && strokes.length > 0) {
        const overlay = document.createElement('canvas');
        overlay.width = off.width;
        overlay.height = off.height;
        await renderStrokeListOnContextAsync(overlay.getContext('2d'), overlay.width, overlay.height, strokes, 2.2);
        off.getContext('2d').drawImage(overlay, 0, 0);
      }

      const base = tab.name.replace(/\.[^.]+$/, '');
      const res = await window.docApi.saveDataUrl({
        dataUrl: off.toDataURL('image/png'),
        suggestedName: `${base}_Pagina_${pNum}.png`,
        category: 'annotate',
        forceAsk: false
      });

      if (!res.canceled) {
        window.DocSound?.playSuccess();
        await window.AppUI.refreshSettingsAndHistory();
        window.AppUI.showToast(`Pagina ${pNum} a fost salvată ca imagine PNG HD!`);
        window.docApi.showInFolder(res.outputPath);
      }
    } catch (err) {
      window.AppUI.showToast(err.message || 'Eroare la exportul PNG.', true);
    } finally {
      window.AppUI.setBusy(false);
    }
  }

  async function saveAnnotated(forceAsk = false) {
    const tab = getActiveTab();
    if (!tab || !tab.pdfDoc) {
      window.AppUI.showToast('Deschide mai întâi un document pentru a-l salva.', true);
      return;
    }

    try {
      window.AppUI.setBusy(true, 'Salvare PDF cu adnotări, semnături și rotații...');
      const overlays = [];
      const exportScale = 2.0;

      for (let pNum = 1; pNum <= tab.pdfDoc.numPages; pNum++) {
        const list = tab.annotations[pNum];
        const hasStrokes = list && list.length > 0;
        if (!hasStrokes && !tab.rotation) continue;

        let pngDataUrl = null;
        if (hasStrokes) {
          const page = await tab.pdfDoc.getPage(pNum);
          const effRot = ((page.rotate || 0) + (tab.rotation || 0) + 360) % 360;
          const vp = page.getViewport({ scale: exportScale, rotation: effRot });
          const off = document.createElement('canvas');
          off.width = Math.floor(vp.width);
          off.height = Math.floor(vp.height);
          const ctx = off.getContext('2d');
          await renderStrokeListOnContextAsync(ctx, off.width, off.height, list, exportScale);
          pngDataUrl = off.toDataURL('image/png');
        }

        overlays.push({
          pageNumber: pNum,
          pngDataUrl,
          extraRotation: tab.rotation || 0
        });
      }

      const res = await window.docApi.saveAnnotatedPdf({
        sourcePdfPath: tab.pdfPath,
        originalDocName: tab.name,
        overlays,
        forceAsk
      });

      if (res.canceled) return;
      tab.dirty = false;
      renderTabsBar();
      window.DocSound?.playSuccess();
      await window.AppUI.refreshSettingsAndHistory();
      window.AppUI.showToast('PDF-ul cu adnotări a fost salvat cu succes!');
      window.docApi.showInFolder(res.outputPath);
    } catch (err) {
      window.AppUI.showToast(err.message || 'Eroare la salvarea adnotărilor.', true);
    } finally {
      window.AppUI.setBusy(false);
    }
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function escapeAttr(s) {
    return String(s || '').replace(/"/g, '&quot;');
  }

  return {
    init,
    openDocumentFromPath,
    openSignaturePadModal
  };
})();
