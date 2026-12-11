// PDF & Multi-Document Organizer: Multi-Format Merger + Visual Page Reorder/Rotate/Delete, Watermark, Page Numbering & Metadata
window.PdfOrganizer = (() => {
  let activeSubMode = 'merge'; // 'merge' | 'pages'
  let mergeQueue = [];

  // Visual Page Editor State
  let orgSourcePath = null;
  let orgWorkingPdfPath = null;
  let orgOriginalName = '';
  let orgPdfDoc = null;
  let pageItems = []; // [{ uid, sourcePage: 1..N | 'blank', rotationDelta: 0|90|180|270 }]
  let uidCounter = 1;

  function init() {
    // Mode tabs
    document.querySelectorAll('#orgModeSwitch .mode-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        window.DocSound?.playClick();
        activeSubMode = btn.dataset.omode;
        document.querySelectorAll('#orgModeSwitch .mode-pill').forEach(b => b.classList.toggle('active', b === btn));
        document.getElementById('orgMergePanel').style.display = activeSubMode === 'merge' ? 'flex' : 'none';
        document.getElementById('orgPagesPanel').style.display = activeSubMode === 'pages' ? 'flex' : 'none';
      });
    });

    bindMergeSubView();
    bindPagesEditorSubView();
  }

  // ==================== SUB-VIEW 1: MULTI-DOCUMENT MERGER ====================
  function bindMergeSubView() {
    const drop = document.getElementById('orgMergeDropzone');
    const pickMergeFiles = async () => {
      const files = await window.docApi.pickFiles({
        preset: 'organizer',
        multi: true,
        title: 'Selectează documentele și imaginile de unit într-un singur PDF'
      });
      addFilesToMerge(files);
    };

    document.getElementById('btnOrgAddMergeFiles').addEventListener('click', pickMergeFiles);
    drop.addEventListener('click', pickMergeFiles);
    setupDrop(drop, addFilesToMerge);

    document.getElementById('btnOrgClearMerge').addEventListener('click', () => {
      mergeQueue = [];
      renderMergeList();
    });

    document.getElementById('btnOrgMergeNow').addEventListener('click', () => executeMerge(false));
    document.getElementById('btnOrgMergeAsk').addEventListener('click', () => executeMerge(true));
  }

  function addFilesToMerge(files) {
    if (!files || !files.length) return;
    for (const f of files) {
      mergeQueue.push({
        id: `mrg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        path: f.path,
        name: f.name,
        ext: f.ext,
        size: f.size,
        pageRange: ''
      });
    }
    const titleInp = document.getElementById('inpOrgMergeTitle');
    if (!titleInp.value.trim() && mergeQueue.length > 0) {
      titleInp.value = `${mergeQueue[0].name.replace(/\.[^.]+$/, '')}_Unit`;
    }
    renderMergeList();
  }

  function renderMergeList() {
    const card = document.getElementById('orgMergeControlsCard');
    const list = document.getElementById('orgMergeList');
    card.style.display = mergeQueue.length > 0 ? 'flex' : 'none';
    document.getElementById('orgMergeSummary').textContent = `${mergeQueue.length} fișiere în ordinea unirii`;

    list.innerHTML = '';
    mergeQueue.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = 'file-card';
      const isDocWithPages = ['pdf', 'docx', 'pptx', 'doc', 'ppt'].includes(item.ext);

      row.innerHTML = `
        <div class="file-info-left">
          <span class="org-order-num">${idx + 1}</span>
          <span class="ext-badge ${item.ext}">${item.ext}</span>
          <div class="file-meta-col">
            <div class="file-name-row">${escapeHtml(item.name)}</div>
            <div class="file-sub-row">
              <span>${formatBytes(item.size)}</span>
              ${isDocWithPages ? `<span>•</span><span>Pagini de inclus:</span><input type="text" class="modern-input-sm org-range-inp" placeholder="Toate (sau ex: 1-5, 8)" value="${escapeAttr(item.pageRange)}" style="width:155px;padding:3px 8px;font-size:11.5px;" />` : ''}
            </div>
          </div>
        </div>
        <div class="file-actions-right">
          <button class="tool-btn act-up" title="Mută mai sus" ${idx === 0 ? 'disabled' : ''}>↑</button>
          <button class="tool-btn act-down" title="Mută mai jos" ${idx === mergeQueue.length - 1 ? 'disabled' : ''}>↓</button>
          ${isDocWithPages ? `<button class="btn btn-xs btn-secondary act-view" title="Previzualizează în Viewer">👁️</button>` : ''}
          <button class="win-btn act-del" title="Elimină din unire">✕</button>
        </div>
      `;

      const rangeInp = row.querySelector('.org-range-inp');
      if (rangeInp) {
        rangeInp.addEventListener('input', e => {
          item.pageRange = e.target.value;
        });
      }

      row.querySelector('.act-up')?.addEventListener('click', () => {
        if (idx > 0) {
          [mergeQueue[idx - 1], mergeQueue[idx]] = [mergeQueue[idx], mergeQueue[idx - 1]];
          renderMergeList();
        }
      });

      row.querySelector('.act-down')?.addEventListener('click', () => {
        if (idx < mergeQueue.length - 1) {
          [mergeQueue[idx + 1], mergeQueue[idx]] = [mergeQueue[idx], mergeQueue[idx + 1]];
          renderMergeList();
        }
      });

      row.querySelector('.act-view')?.addEventListener('click', () => {
        window.AppUI.switchTab('viewer');
        window.ViewerStudio.openDocumentFromPath(item.path);
      });

      row.querySelector('.act-del').addEventListener('click', () => {
        mergeQueue.splice(idx, 1);
        renderMergeList();
      });

      list.appendChild(row);
    });
  }

  async function executeMerge(forceAsk = false) {
    if (mergeQueue.length === 0) return;
    try {
      window.AppUI.setBusy(true, 'Unire documente într-un singur PDF...');
      const outputTitle = document.getElementById('inpOrgMergeTitle').value.trim() || 'Document_Unit';
      const res = await window.docApi.mergeDocumentsToPdf({
        items: mergeQueue.map(x => ({ path: x.path, pageRange: x.pageRange })),
        outputTitle,
        forceAsk
      });
      if (res.canceled) return;
      window.DocSound?.playSuccess();
      window.DocFX?.burstConfetti(document.getElementById('btnOrgMergeNow'));
      await window.AppUI.refreshSettingsAndHistory();
      window.AppUI.showToast(`PDF unificat creat cu succes (${res.pageCount} pagini totale)!`);
      window.docApi.showInFolder(res.outputPath);
    } catch (err) {
      window.AppUI.showToast(err.message || 'Eroare la unirea documentelor.', true);
    } finally {
      window.AppUI.setBusy(false);
    }
  }

  // ==================== SUB-VIEW 2: VISUAL PDF PAGE EDITOR, WATERMARK & METADATA ====================
  function bindPagesEditorSubView() {
    const drop = document.getElementById('orgPagesDropzone');
    const pickOrgDoc = async () => {
      const files = await window.docApi.pickFiles({
        preset: 'splitter',
        multi: false,
        title: 'Încarcă PDF, DOCX sau PPTX în Editorul de Pagini'
      });
      if (files && files[0]) await loadDocumentInPageEditor(files[0].path);
    };

    document.getElementById('btnOrgLoadPdf').addEventListener('click', pickOrgDoc);
    document.getElementById('btnOrgChangeDoc').addEventListener('click', pickOrgDoc);
    drop.addEventListener('click', pickOrgDoc);
    setupDrop(drop, files => {
      if (files[0]) loadDocumentInPageEditor(files[0].path);
    });

    document.getElementById('btnOrgRotateAllLeft').addEventListener('click', () => {
      pageItems.forEach(p => { p.rotationDelta = (p.rotationDelta - 90 + 360) % 360; });
      renderPageEditorGrid();
    });

    document.getElementById('btnOrgRotateAllRight').addEventListener('click', () => {
      pageItems.forEach(p => { p.rotationDelta = (p.rotationDelta + 90) % 360; });
      renderPageEditorGrid();
    });

    document.getElementById('btnOrgReverseOrder').addEventListener('click', () => {
      pageItems.reverse();
      renderPageEditorGrid();
    });

    document.getElementById('btnOrgAddBlankPage').addEventListener('click', () => {
      pageItems.push({ uid: uidCounter++, sourcePage: 'blank', rotationDelta: 0 });
      renderPageEditorGrid();
      window.AppUI.showToast('Pagină albă adăugată la final (o poți muta oriunde cu săgețile ◀ ▶).');
    });

    document.getElementById('btnOrgResetPages').addEventListener('click', () => {
      if (!orgPdfDoc) return;
      pageItems = Array.from({ length: orgPdfDoc.numPages }, (_, i) => ({
        uid: uidCounter++,
        sourcePage: i + 1,
        rotationDelta: 0
      }));
      renderPageEditorGrid();
    });

    const wmOpacity = document.getElementById('rngOrgWmOpacity');
    wmOpacity.addEventListener('input', e => {
      document.getElementById('lblOrgWmOpacity').textContent = `${Math.round(Number(e.target.value) * 100)}%`;
    });

    document.getElementById('btnOrgSaveNow').addEventListener('click', () => saveOrganizedPdf(false));
    document.getElementById('btnOrgSaveAsk').addEventListener('click', () => saveOrganizedPdf(true));
  }

  async function loadDocumentInPageEditor(filePath) {
    try {
      // Switch to organizer tab + pages sub-mode automatically if called externally
      activeSubMode = 'pages';
      document.querySelectorAll('#orgModeSwitch .mode-pill').forEach(b => {
        b.classList.toggle('active', b.dataset.omode === 'pages');
      });
      document.getElementById('orgMergePanel').style.display = 'none';
      document.getElementById('orgPagesPanel').style.display = 'flex';

      window.AppUI.setBusy(true, 'Încărcare pagini și metadate document...');
      const info = await window.docApi.inspectFile(filePath);
      if (!info) throw new Error('Fișierul nu există.');

      orgSourcePath = filePath;
      orgOriginalName = info.name;

      let workPdf = filePath;
      if (info.ext !== 'pdf') {
        const tmp = await window.docApi.officeToTempPdf(filePath);
        workPdf = tmp.tempPdfPath;
      }
      orgWorkingPdfPath = workPdf;

      orgPdfDoc = await window.PdfHelper.openPdfDocument(workPdf);
      const meta = await window.docApi.inspectPdfMetadata(workPdf);

      pageItems = Array.from({ length: orgPdfDoc.numPages }, (_, i) => ({
        uid: uidCounter++,
        sourcePage: i + 1,
        rotationDelta: 0
      }));

      document.getElementById('inpOrgMetaTitle').value = meta.title || info.name.replace(/\.[^.]+$/, '');
      document.getElementById('inpOrgMetaAuthor').value = meta.author || '';
      document.getElementById('inpOrgMetaSubject').value = meta.subject || '';
      document.getElementById('inpOrgMetaKeywords').value = meta.keywords || '';

      document.getElementById('orgDocInfoBadge').textContent =
        `${info.name} • ${meta.pageCount} pag. • ${meta.firstPageSize.widthMm || 210}×${meta.firstPageSize.heightMm || 297} mm`;

      document.getElementById('orgPagesDropzone').style.display = 'none';
      document.getElementById('orgPagesWorkspace').style.display = 'grid';

      renderPageEditorGrid();
    } catch (err) {
      window.AppUI.showToast(err.message || 'Eroare la deschiderea în Organizator.', true);
    } finally {
      window.AppUI.setBusy(false);
    }
  }

  function renderPageEditorGrid() {
    const grid = document.getElementById('orgThumbsGrid');
    grid.innerHTML = '';
    document.getElementById('orgActivePagesCount').textContent = `${pageItems.length} pagini active`;

    pageItems.forEach((item, idx) => {
      const card = document.createElement('div');
      card.className = 'pdf-thumb-card org-thumb-card';

      const srcLabel = item.sourcePage === 'blank' ? 'Pagină Albă' : `Orig. #${item.sourcePage}`;
      const rotBadge = item.rotationDelta ? ` • ${item.rotationDelta}°` : '';

      card.innerHTML = `
        <div class="org-card-top">
          <span class="org-new-idx">Pag. ${idx + 1}</span>
          <span class="org-orig-lbl">${srcLabel}${rotBadge}</span>
        </div>
        <div class="thumb-canvas-box">
          ${item.sourcePage === 'blank' ? '<span style="color:#64748b;font-size:12px;font-weight:600;">[ Pagină Albă ]</span>' : '<canvas></canvas>'}
        </div>
        <div class="org-card-actions">
          <button class="org-mini-btn act-left" title="Mută la stânga" ${idx === 0 ? 'disabled' : ''}>◀</button>
          <button class="org-mini-btn act-rot-l" title="Rotește -90°">↺</button>
          <button class="org-mini-btn act-rot-r" title="Rotește +90°">↻</button>
          <button class="org-mini-btn act-dup" title="Duplică pagina">⧉</button>
          <button class="org-mini-btn coral act-del" title="Șterge pagina" ${pageItems.length <= 1 ? 'disabled' : ''}>🗑️</button>
          <button class="org-mini-btn act-right" title="Mută la dreapta" ${idx === pageItems.length - 1 ? 'disabled' : ''}>▶</button>
        </div>
      `;

      if (item.sourcePage !== 'blank' && orgPdfDoc) {
        const c = card.querySelector('canvas');
        window.PdfHelper.renderPageToCanvas(orgPdfDoc, item.sourcePage, c, 0.34, item.rotationDelta).catch(() => {});
      }

      card.querySelector('.act-left').addEventListener('click', () => {
        if (idx > 0) {
          [pageItems[idx - 1], pageItems[idx]] = [pageItems[idx], pageItems[idx - 1]];
          renderPageEditorGrid();
        }
      });

      card.querySelector('.act-right').addEventListener('click', () => {
        if (idx < pageItems.length - 1) {
          [pageItems[idx + 1], pageItems[idx]] = [pageItems[idx], pageItems[idx + 1]];
          renderPageEditorGrid();
        }
      });

      card.querySelector('.act-rot-l').addEventListener('click', () => {
        item.rotationDelta = (item.rotationDelta - 90 + 360) % 360;
        renderPageEditorGrid();
      });

      card.querySelector('.act-rot-r').addEventListener('click', () => {
        item.rotationDelta = (item.rotationDelta + 90) % 360;
        renderPageEditorGrid();
      });

      card.querySelector('.act-dup').addEventListener('click', () => {
        pageItems.splice(idx + 1, 0, {
          uid: uidCounter++,
          sourcePage: item.sourcePage,
          rotationDelta: item.rotationDelta
        });
        renderPageEditorGrid();
      });

      card.querySelector('.act-del').addEventListener('click', () => {
        if (pageItems.length <= 1) return;
        pageItems.splice(idx, 1);
        renderPageEditorGrid();
      });

      grid.appendChild(card);
    });
  }

  async function saveOrganizedPdf(forceAsk = false) {
    if (!orgWorkingPdfPath || pageItems.length === 0) return;

    try {
      window.AppUI.setBusy(true, 'Generare PDF organizat...');
      const watermark = {
        enabled: document.getElementById('chkOrgWatermark').checked,
        text: document.getElementById('inpOrgWmText').value.trim(),
        position: document.getElementById('selOrgWmPos').value,
        opacity: parseFloat(document.getElementById('rngOrgWmOpacity').value) || 0.18,
        fontSize: 44,
        color: document.getElementById('inpOrgWmColor').value || '#64748b'
      };

      const pageNumbers = {
        enabled: document.getElementById('chkOrgPageNums').checked,
        format: document.getElementById('selOrgPageNumFmt').value,
        position: document.getElementById('selOrgPageNumPos').value,
        startAt: parseInt(document.getElementById('inpOrgPageNumStart').value, 10) || 1
      };

      const metadata = {
        title: document.getElementById('inpOrgMetaTitle').value.trim(),
        author: document.getElementById('inpOrgMetaAuthor').value.trim(),
        subject: document.getElementById('inpOrgMetaSubject').value.trim(),
        keywords: document.getElementById('inpOrgMetaKeywords').value.trim()
      };

      const res = await window.docApi.organizePdfPages({
        pdfPath: orgWorkingPdfPath,
        originalName: orgOriginalName,
        pageSpecs: pageItems.map(p => ({ sourcePage: p.sourcePage, rotationDelta: p.rotationDelta })),
        watermark,
        pageNumbers,
        metadata,
        forceAsk
      });

      if (res.canceled) return;
      window.DocSound?.playSuccess();
      await window.AppUI.refreshSettingsAndHistory();
      window.AppUI.showToast(`PDF organizat salvat cu succes (${res.pageCount} pagini)!`);
      window.docApi.showInFolder(res.outputPath);
    } catch (err) {
      window.AppUI.showToast(err.message || 'Eroare la salvarea PDF-ului organizat.', true);
    } finally {
      window.AppUI.setBusy(false);
    }
  }

  function setupDrop(el, cb) {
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
      cb(items);
    });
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
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function escapeAttr(s) {
    return String(s || '').replace(/"/g, '&quot;');
  }

  return {
    init,
    loadDocumentInPageEditor,
    addFilesToMerge
  };
})();
