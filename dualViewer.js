// Dual-Screen Side-by-Side Document Viewer (PDF, DOCX, PPTX, TXT, MD, HTML) with Sync Scroll & Text Diff
window.DualViewer = (() => {
  const panes = {
    left: createEmptyPaneState('left'),
    right: createEmptyPaneState('right')
  };

  // Independent scrolling by default so scrolling one PDF NEVER moves the other unless the user opts in!
  let syncScroll = false;
  let isSyncing = false;
  let globalFilter = 'normal';

  function createEmptyPaneState(side) {
    return {
      side,
      filePath: null,
      pdfPath: null,
      name: '',
      ext: '',
      pdfDoc: null,
      totalPages: 0,
      zoom: 1.05,
      rotation: 0,
      mode: 'pages', // 'pages' | 'native'
      plainText: '',
      docAnalysis: null,
      observer: null
    };
  }

  function init() {
    bindPaneControls('left');
    bindPaneControls('right');
    bindMasterControls();
    bindResizer();
  }

  function bindMasterControls() {
    const syncChk = document.getElementById('chkDualSyncScroll');
    syncChk.addEventListener('change', e => {
      syncScroll = e.target.checked;
      window.AppUI.showToast(syncScroll ? '🔗 Scroll sincronizat activat între cele 2 documente.' : 'Scroll independent pe fiecare panou.');
    });

    document.getElementById('selDualFilter').addEventListener('change', e => {
      globalFilter = e.target.value;
      applyFilterToStages();
    });

    document.getElementById('btnDualSwapPanes').addEventListener('click', async () => {
      const leftPath = panes.left.filePath;
      const rightPath = panes.right.filePath;
      if (!leftPath && !rightPath) return;
      window.DocSound?.playClick();
      if (rightPath) await openInPane('left', rightPath);
      else resetPane('left');
      if (leftPath) await openInPane('right', leftPath);
      else resetPane('right');
    });

    document.getElementById('btnDualCompareText').addEventListener('click', runTextComparisonModal);
    document.getElementById('btnCloseDiffModal').addEventListener('click', () => {
      document.getElementById('textDiffModal').style.display = 'none';
    });
    document.getElementById('textDiffModal').addEventListener('click', e => {
      if (e.target.id === 'textDiffModal') document.getElementById('textDiffModal').style.display = 'none';
    });
    document.getElementById('chkDiffOnlyChanges').addEventListener('change', renderDiffRows);
  }

  function bindPaneControls(side) {
    const cap = side === 'left' ? 'Left' : 'Right';
    const dropEl = document.getElementById(`dualDrop${cap}`);
    const stageEl = document.getElementById(`dualStage${cap}`);

    const pickForPane = async () => {
      const files = await window.docApi.pickFiles({
        preset: 'viewer',
        multi: false,
        title: `Deschide document în panoul din ${side === 'left' ? 'Stânga' : 'Dreapta'}`
      });
      if (files && files[0]) {
        await openInPane(side, files[0].path);
      }
    };

    document.getElementById(`btnDualOpen${cap}`).addEventListener('click', pickForPane);
    dropEl.addEventListener('click', pickForPane);

    // Drag & Drop on both dropzone and active stage
    [dropEl, stageEl].forEach(el => {
      el.addEventListener('dragover', e => {
        e.preventDefault();
        dropEl.classList.add('drag-over');
      });
      el.addEventListener('dragleave', () => dropEl.classList.remove('drag-over'));
      el.addEventListener('drop', async e => {
        e.preventDefault();
        dropEl.classList.remove('drag-over');
        const f = e.dataTransfer.files?.[0];
        if (f) {
          const fp = window.docApi.getPathForFile(f);
          if (fp) await openInPane(side, fp);
        }
      });
    });

    document.getElementById(`btnDualZoomIn${cap}`).addEventListener('click', () => changePaneZoom(side, 0.15));
    document.getElementById(`btnDualZoomOut${cap}`).addEventListener('click', () => changePaneZoom(side, -0.15));
    document.getElementById(`btnDualRotate${cap}`).addEventListener('click', () => rotatePane(side));
    document.getElementById(`btnDualMode${cap}`).addEventListener('click', () => togglePaneMode(side));
    document.getElementById(`btnDualClose${cap}`).addEventListener('click', () => resetPane(side));

    // Smooth page-anchored Ctrl + Scroll / MacBook Pinch zoom inside each Dual Viewer pane
    let wheelDebounce = null;
    let baseZoom = null;
    let paneAnchor = null;
    stageEl.addEventListener('wheel', e => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const st = panes[side];
      if (!st.filePath) return;

      const prevZoom = st.zoom;
      const clampedDelta = Math.max(-120, Math.min(120, e.deltaY));
      const factor = Math.exp(-clampedDelta * 0.0022);
      const nextZoom = Math.max(0.45, Math.min(2.8, Math.round(prevZoom * factor * 1000) / 1000));
      if (Math.abs(nextZoom - prevZoom) < 0.002) return;

      if (baseZoom === null) {
        baseZoom = prevZoom;
        paneAnchor = capturePaneAnchor(stageEl, e.clientX, e.clientY);
      }
      st.zoom = nextZoom;
      document.getElementById(`dualZoomLbl${cap}`).textContent = `${Math.round(st.zoom * 100)}%`;

      const ratio = st.zoom / Math.max(0.2, baseZoom);
      stageEl.querySelectorAll('.dual-page-wrap').forEach(w => {
        w.style.transformOrigin = 'top center';
        w.style.transform = `scale(${ratio.toFixed(3)})`;
      });

      clearTimeout(wheelDebounce);
      wheelDebounce = setTimeout(async () => {
        const savedAnchor = paneAnchor;
        baseZoom = null;
        paneAnchor = null;
        await renderPaneContent(side);
        restorePaneAnchor(stageEl, savedAnchor);
        updatePaneCurrentPageLabel(side);
      }, 150);
    }, { passive: false });

    stageEl.addEventListener('scroll', () => {
      updatePaneCurrentPageLabel(side);
      if (!syncScroll || isSyncing) return;
      const otherSide = side === 'left' ? 'right' : 'left';
      const otherCap = otherSide === 'left' ? 'Left' : 'Right';
      const otherStage = document.getElementById(`dualStage${otherCap}`);
      if (!panes[otherSide].filePath) return;

      const maxScroll = stageEl.scrollHeight - stageEl.clientHeight;
      const otherMax = otherStage.scrollHeight - otherStage.clientHeight;
      if (maxScroll > 0 && otherMax > 0) {
        isSyncing = true;
        const ratio = stageEl.scrollTop / maxScroll;
        otherStage.scrollTop = ratio * otherMax;
        requestAnimationFrame(() => { isSyncing = false; });
      }
    });
  }

  function bindResizer() {
    const resizer = document.getElementById('dualResizer');
    const container = document.getElementById('dualSplitContainer');
    const leftPaneEl = document.getElementById('dualPaneLeft');
    let dragging = false;

    resizer.addEventListener('pointerdown', e => {
      dragging = true;
      resizer.setPointerCapture(e.pointerId);
      document.body.style.cursor = 'col-resize';
    });

    resizer.addEventListener('pointermove', e => {
      if (!dragging) return;
      const rect = container.getBoundingClientRect();
      const pct = Math.max(25, Math.min(75, ((e.clientX - rect.left) / rect.width) * 100));
      leftPaneEl.style.flex = `0 0 ${pct}%`;
    });

    const stop = () => {
      if (!dragging) return;
      dragging = false;
      document.body.style.cursor = '';
    };
    resizer.addEventListener('pointerup', stop);
    resizer.addEventListener('pointercancel', stop);
  }

  function capturePaneAnchor(stageEl, clientX = null, clientY = null) {
    const stageRect = stageEl.getBoundingClientRect();
    const targetY = clientY !== null ? clientY : stageRect.top + stageRect.height / 2;
    const pointerY = targetY - stageRect.top;
    let bestPage = 1;
    let bestDist = Infinity;
    let bestRect = null;

    stageEl.querySelectorAll('.dual-page-wrap').forEach(el => {
      const r = el.getBoundingClientRect();
      if (targetY >= r.top && targetY <= r.bottom) {
        bestPage = parseInt(el.dataset.page, 10);
        bestRect = r;
        bestDist = 0;
      } else if (bestDist > 0) {
        const dist = Math.min(Math.abs(targetY - r.top), Math.abs(targetY - r.bottom));
        if (dist < bestDist) {
          bestDist = dist;
          bestPage = parseInt(el.dataset.page, 10);
          bestRect = r;
        }
      }
    });

    if (!bestRect || bestRect.height <= 0) return { pageNum: bestPage, relY: 0, pointerY };
    return {
      pageNum: bestPage,
      relY: Math.max(-0.2, Math.min(1.2, (targetY - bestRect.top) / bestRect.height)),
      pointerY
    };
  }

  function restorePaneAnchor(stageEl, anchor) {
    if (!anchor) return;
    const card = stageEl.querySelector(`.dual-page-wrap[data-page="${anchor.pageNum}"]`);
    if (!card) return;
    stageEl.scrollTop = Math.max(0, card.offsetTop + anchor.relY * card.offsetHeight - anchor.pointerY);
  }

  function resetPane(side) {
    const cap = side === 'left' ? 'Left' : 'Right';
    if (panes[side].observer) panes[side].observer.disconnect();
    try { panes[side].pdfDoc?.destroy?.(); } catch (_) {}
    panes[side] = createEmptyPaneState(side);

    document.getElementById(`dualTitle${cap}`).textContent = side === 'left' ? 'Document A (Stânga)' : 'Document B (Dreapta)';
    document.getElementById(`dualPageBadge${cap}`).textContent = '—';
    document.getElementById(`dualZoomLbl${cap}`).textContent = '105%';
    document.getElementById(`dualDrop${cap}`).style.display = 'flex';
    const stage = document.getElementById(`dualStage${cap}`);
    stage.style.display = 'none';
    stage.innerHTML = '';
  }

  async function openInPane(side, filePath) {
    const cap = side === 'left' ? 'Left' : 'Right';
    try {
      window.AppUI.setBusy(true, `Încărcare în panoul ${side === 'left' ? 'Stânga' : 'Dreapta'}...`);
      const info = await window.docApi.inspectFile(filePath);
      if (!info) throw new Error('Fișierul nu a fost găsit.');

      const st = panes[side];
      if (st.observer) st.observer.disconnect();
      st.filePath = filePath;
      st.name = info.name;
      st.ext = info.ext;
      st.rotation = 0;
      st.mode = 'pages';
      st.plainText = '';
      st.docAnalysis = null;

      if (info.ext !== 'pdf') {
        st.docAnalysis = await window.docApi.analyzeDoc(filePath);
        st.plainText = st.docAnalysis?.plainText || '';
        const tmp = await window.docApi.officeToTempPdf(filePath);
        st.pdfPath = tmp.tempPdfPath;
      } else {
        st.pdfPath = filePath;
      }

      st.pdfDoc = await window.PdfHelper.openPdfDocument(st.pdfPath);
      st.totalPages = st.pdfDoc.numPages;

      document.getElementById(`dualTitle${cap}`).textContent = info.name;
      document.getElementById(`dualDrop${cap}`).style.display = 'none';
      const stage = document.getElementById(`dualStage${cap}`);
      stage.style.display = 'flex';

      await renderPaneContent(side);
      applyFilterToStages();
    } catch (err) {
      window.AppUI.showToast(err.message || 'Eroare la deschiderea documentului în Dual Viewer.', true);
    } finally {
      window.AppUI.setBusy(false);
    }
  }

  async function renderPaneContent(side) {
    const st = panes[side];
    if (!st.filePath) return;
    const cap = side === 'left' ? 'Left' : 'Right';
    const stage = document.getElementById(`dualStage${cap}`);
    const modeBtn = document.getElementById(`btnDualMode${cap}`);
    document.getElementById(`dualZoomLbl${cap}`).textContent = `${Math.round(st.zoom * 100)}%`;

    if (st.observer) st.observer.disconnect();
    stage.innerHTML = '';

    if (st.mode === 'native') {
      modeBtn.textContent = '📄 Pagini HD';
      const box = document.createElement('div');
      box.className = 'viewer-native-container dual-native-box';
      stage.appendChild(box);

      if (st.ext === 'docx') {
        await window.PdfHelper.renderDocxNative(st.filePath, box);
      } else if (st.ext === 'pptx' && st.docAnalysis?.slides) {
        box.innerHTML = st.docAnalysis.slides.map(s => `
          <div class="native-pptx-slide">
            <h3>Slide ${s.slideNum}: ${escapeHtml(s.title)}</h3>
            <ul>${s.bullets.map(b => `<li>${escapeHtml(b)}</li>`).join('')}</ul>
            ${s.images.map(src => `<img src="${src}" />`).join('')}
            ${s.notes ? `<p style="margin-top:8px;font-style:italic;color:#475569;">Note: ${escapeHtml(s.notes)}</p>` : ''}
          </div>
        `).join('');
      } else {
        if (!st.plainText && st.pdfDoc) {
          const extracted = await window.PdfHelper.extractAllPdfText(st.pdfDoc);
          st.plainText = extracted.plainText;
        }
        box.innerHTML = `<pre style="white-space:pre-wrap;font-family:'Segoe UI',sans-serif;font-size:13.5px;line-height:1.65;color:#1e293b;background:transparent;padding:0;">${escapeHtml(st.plainText || 'Niciun text detectat.')}</pre>`;
      }
      document.getElementById(`dualPageBadge${cap}`).textContent = 'Mod Text';
      return;
    }

    modeBtn.textContent = '📝 Mod Text';
    if (!st.pdfDoc) return;

    const p1 = await st.pdfDoc.getPage(1);
    const rot = ((p1.rotate || 0) + st.rotation + 360) % 360;
    const defaultVp = p1.getViewport({ scale: st.zoom, rotation: rot });

    st.observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting && !entry.target.dataset.rendered) {
          entry.target.dataset.rendered = '1';
          const pNum = parseInt(entry.target.dataset.page, 10);
          const canvas = entry.target.querySelector('canvas');
          window.PdfHelper.renderPageToCanvas(st.pdfDoc, pNum, canvas, st.zoom, st.rotation, { useDpr: true }).then(info => {
            if (info) {
              entry.target.style.minWidth = `${info.cssWidth}px`;
              entry.target.style.minHeight = `${info.cssHeight}px`;
            }
          }).catch(() => {});
        }
      }
    }, { root: stage, rootMargin: '400px' });

    for (let p = 1; p <= st.totalPages; p++) {
      const card = document.createElement('div');
      card.className = 'dual-page-wrap';
      card.dataset.page = String(p);
      card.style.minWidth = `${Math.floor(defaultVp.width)}px`;
      card.style.minHeight = `${Math.floor(defaultVp.height)}px`;

      const c = document.createElement('canvas');
      c.width = Math.floor(defaultVp.width);
      c.height = Math.floor(defaultVp.height);
      card.appendChild(c);
      stage.appendChild(card);
      st.observer.observe(card);
    }

    updatePaneCurrentPageLabel(side);
  }

  function updatePaneCurrentPageLabel(side) {
    const st = panes[side];
    if (!st.pdfDoc || st.mode !== 'pages') return;
    const cap = side === 'left' ? 'Left' : 'Right';
    const stage = document.getElementById(`dualStage${cap}`);
    const stageRect = stage.getBoundingClientRect();
    let bestPage = 1;
    let bestOverlap = -1;
    stage.querySelectorAll('.dual-page-wrap').forEach(el => {
      const r = el.getBoundingClientRect();
      const overlap = Math.min(r.bottom, stageRect.bottom) - Math.max(r.top, stageRect.top);
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        bestPage = parseInt(el.dataset.page, 10);
      }
    });
    document.getElementById(`dualPageBadge${cap}`).textContent = `Pag ${bestPage} / ${st.totalPages}`;
  }

  async function changePaneZoom(side, delta) {
    const st = panes[side];
    if (!st.filePath) return;
    const cap = side === 'left' ? 'Left' : 'Right';
    const stageEl = document.getElementById(`dualStage${cap}`);
    const anchor = capturePaneAnchor(stageEl);
    st.zoom = Math.max(0.45, Math.min(2.8, Math.round((st.zoom + delta) * 100) / 100));
    await renderPaneContent(side);
    restorePaneAnchor(stageEl, anchor);
    updatePaneCurrentPageLabel(side);
  }

  async function rotatePane(side) {
    const st = panes[side];
    if (!st.filePath) return;
    st.rotation = (st.rotation + 90) % 360;
    st.mode = 'pages';
    await renderPaneContent(side);
  }

  async function togglePaneMode(side) {
    const st = panes[side];
    if (!st.filePath) return;
    st.mode = st.mode === 'pages' ? 'native' : 'pages';
    await renderPaneContent(side);
  }

  function applyFilterToStages() {
    ['dualStageLeft', 'dualStageRight'].forEach(id => {
      const el = document.getElementById(id);
      el.classList.remove('filter-sepia', 'filter-night', 'filter-contrast');
      if (globalFilter !== 'normal') {
        el.classList.add(`filter-${globalFilter}`);
      }
    });
  }

  // ==================== TEXT DIFF COMPARISON ====================
  let cachedDiffRows = [];

  async function ensurePanePlainText(side) {
    const st = panes[side];
    if (!st.filePath) return '';
    if (st.plainText) return st.plainText;
    if (st.pdfDoc) {
      const res = await window.PdfHelper.extractAllPdfText(st.pdfDoc);
      st.plainText = res.plainText;
      return st.plainText;
    }
    return '';
  }

  async function runTextComparisonModal() {
    if (!panes.left.filePath || !panes.right.filePath) {
      window.AppUI.showToast('Deschide câte un document în ambele panouri (Stânga și Dreapta) pentru a le compara!', true);
      return;
    }

    try {
      window.AppUI.setBusy(true, 'Extragere și comparare conținut text...');
      const textA = await ensurePanePlainText('left');
      const textB = await ensurePanePlainText('right');

      const linesA = textA.split(/\r?\n/).map(s => s.trim()).filter(s => s && !/^---\s*Pagina\s+\d+\s*---$/.test(s));
      const linesB = textB.split(/\r?\n/).map(s => s.trim()).filter(s => s && !/^---\s*Pagina\s+\d+\s*---$/.test(s));

      cachedDiffRows = computeLineDiff(linesA.slice(0, 1200), linesB.slice(0, 1200));

      const sameCount = cachedDiffRows.filter(r => r.type === 'same').length;
      const addedCount = cachedDiffRows.filter(r => r.type === 'add').length;
      const removedCount = cachedDiffRows.filter(r => r.type === 'del').length;
      const denom = Math.max(1, sameCount + Math.max(addedCount, removedCount));
      const similarity = Math.round((sameCount / denom) * 100);

      document.getElementById('diffSummaryStats').innerHTML = `
        <span class="saved-pill">Similitudine: ${similarity}%</span>
        <span class="diff-stat add">+${addedCount} rânduri adăugate în Dreapta</span>
        <span class="diff-stat del">−${removedCount} rânduri eliminate din Stânga</span>
        <span class="diff-stat same">${sameCount} identice</span>
      `;

      renderDiffRows();
      document.getElementById('textDiffModal').style.display = 'flex';
    } catch (err) {
      window.AppUI.showToast(err.message || 'Eroare la compararea textului.', true);
    } finally {
      window.AppUI.setBusy(false);
    }
  }

  function computeLineDiff(a, b) {
    // Fast windowed LCS / greedy lookahead line diff suitable for 1000+ document lines
    const rows = [];
    let i = 0;
    let j = 0;
    const lookahead = 12;

    while (i < a.length && j < b.length) {
      if (a[i] === b[j]) {
        rows.push({ type: 'same', text: a[i] });
        i++;
        j++;
        continue;
      }

      let foundInB = -1;
      let foundInA = -1;
      for (let k = 1; k <= lookahead; k++) {
        if (foundInB === -1 && j + k < b.length && a[i] === b[j + k]) foundInB = j + k;
        if (foundInA === -1 && i + k < a.length && a[i + k] === b[j]) foundInA = i + k;
      }

      if (foundInB !== -1 && (foundInA === -1 || foundInB - j <= foundInA - i)) {
        while (j < foundInB) {
          rows.push({ type: 'add', text: b[j++] });
        }
      } else if (foundInA !== -1) {
        while (i < foundInA) {
          rows.push({ type: 'del', text: a[i++] });
        }
      } else {
        rows.push({ type: 'del', text: a[i++] });
        rows.push({ type: 'add', text: b[j++] });
      }
    }

    while (i < a.length) rows.push({ type: 'del', text: a[i++] });
    while (j < b.length) rows.push({ type: 'add', text: b[j++] });
    return rows;
  }

  function renderDiffRows() {
    const onlyChanges = document.getElementById('chkDiffOnlyChanges').checked;
    const container = document.getElementById('diffResultsContainer');
    const filtered = onlyChanges ? cachedDiffRows.filter(r => r.type !== 'same') : cachedDiffRows;

    if (filtered.length === 0) {
      container.innerHTML = '<p style="padding:24px;text-align:center;color:var(--accent-emerald);font-weight:700;">✓ Conținutul text al celor două documente este 100% identic!</p>';
      return;
    }

    container.innerHTML = filtered.map(r => {
      const prefix = r.type === 'add' ? '+' : r.type === 'del' ? '−' : ' ';
      return `<div class="diff-line ${r.type}"><span class="diff-sign">${prefix}</span><span>${escapeHtml(r.text)}</span></div>`;
    }).join('');
  }

  // Open a document smartly into the next free pane (or Left if both full)
  async function openDocumentSmart(filePath) {
    if (!panes.left.filePath) {
      await openInPane('left', filePath);
    } else if (!panes.right.filePath) {
      await openInPane('right', filePath);
    } else {
      await openInPane('right', filePath);
    }
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  return {
    init,
    openInPane,
    openDocumentSmart
  };
})();
