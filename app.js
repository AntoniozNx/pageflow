// Main Renderer Application Controller: Ambient Geometry, Universal Converter (with Auto-OCR), Compressor, Command Palette (Ctrl+K) & Save System
window.AppUI = (() => {
  let appSettings = {};
  let convertQueue = [];
  let convertTargetFmt = 'pdf';
  let compressQueue = [];
  let compressLevel = 'balanced';

  const QUICK_COMMANDS = [
    { icon: '👁️', title: 'Deschide Document în Viewer Studio (Multi-Tab)', sub: 'PDF, DOCX, PPTX, MD, TXT • Zoom cu Ctrl+Scroll', action: () => document.getElementById('btnQuickOpenViewer').click() },
    { icon: '🔍', title: 'OCR & Scanări Pro — PDF Scanat / Imagini → Text & PDF Căutabil', sub: 'Recunoaștere text în română & engleză + Paste Captură (Ctrl+V)', action: () => switchTab('ocr') },
    { icon: '📖', title: 'Dual Viewer — 2 Documente în Paralel', sub: 'Citește 2 fișiere față în față cu Sync Scroll & Diff Text', action: () => switchTab('compare') },
    { icon: '🔄', title: 'Convertor Universal (PDF ↔ PPTX ↔ DOCX)', sub: 'Conversie individuală sau în lot cu Auto-OCR', action: () => switchTab('convert') },
    { icon: '🧩', title: 'Unește Documente într-un Singur PDF (Merger)', sub: 'Combină PDF + Word + PowerPoint + Imagini', action: () => switchTab('organizer') },
    { icon: '🗂️', title: 'Editor Pagini PDF, Rotire, Watermark & Numerotare', sub: 'Reordonează, șterge pagini și editează metadate', action: () => { switchTab('organizer'); document.querySelector('#orgModeSwitch [data-omode="pages"]')?.click(); } },
    { icon: '📑', title: 'Handout Print: 2, 3+Notițe, 4 sau 6 Slide-uri pe Foaie A4', sub: 'Ideal pentru printarea cursurilor și prezentărilor PPTX/PDF', action: () => { switchTab('tools'); document.querySelector('.ptool-nav-card[data-ptool="handout"]')?.click(); } },
    { icon: '✍️', title: 'Semnează Olograf un PDF / DOCX / PPTX', sub: 'Desenează semnătura și aplică ștampila cu dată', action: () => { switchTab('tools'); document.querySelector('.ptool-nav-card[data-ptool="sign"]')?.click(); } },
    { icon: '📐', title: 'Decupează Margini Albe (Crop) sau Standardizează la A4', sub: 'Elimină marginile mari ale paginilor PDF', action: () => { switchTab('tools'); document.querySelector('.ptool-nav-card[data-ptool="crop"]')?.click(); } },
    { icon: '📊', title: 'Extrage Tabele din PDF / Word în Excel (.CSV)', sub: 'Detectează coloanele și exportă CSV cu diacritice', action: () => { switchTab('tools'); document.querySelector('.ptool-nav-card[data-ptool="csv"]')?.click(); } },
    { icon: '🔍', title: 'Caută & Înlocuiește în Lot în fișiere Word / PowerPoint', sub: 'Modifică rapid termeni în zeci de fișiere .DOCX și .PPTX', action: () => { switchTab('tools'); document.querySelector('.ptool-nav-card[data-ptool="replace"]')?.click(); } },
    { icon: '✂️', title: 'Splitter Capitole Cărți & Documente Mari', sub: 'Auto-detectare Cuprins, foarfecă live și export .ZIP', action: () => switchTab('split') },
    { icon: '⚡', title: 'Compresor Smart PPTX • DOCX • PDF', sub: 'Reduce dimensiunea fișierelor cu 50%–80%', action: () => switchTab('compress') },
    { icon: '📂', title: 'Deschide Folderul cu Salvări în Windows Explorer', sub: 'Vezi toate documentele salvate', action: () => window.docApi.openSaveFolder() },
    { icon: '☀️', title: 'Comută Tema Întunecată / Luminoasă', sub: 'Schimbă aspectul vizual al aplicației', action: () => document.getElementById('btnToggleTheme').click() }
  ];

  async function init() {
    bindWindowAndThemeControls();
    bindNavigation();
    bindSaveSystem();
    bindConverterTab();
    bindCompressorTab();
    bindProgressStreams();
    bindCommandPaletteAndShortcuts();

    window.SplitterModule.init();
    window.ViewerStudio.init();
    window.DualViewer.init();
    window.PdfOrganizer.init();
    await window.OcrStudio.init();
    window.DocTools.init();

    await refreshSettingsAndHistory();
    rotateStudioTips();
  }

  function rotateStudioTips() {
    const tips = [
      'Zoom exact pe zona cursorului cu Ctrl + Scroll (Windows) sau Pinch (MacBook), fără să sară la alte pagini!',
      'În Comparare Paralelă, fiecare document se derulează complet independent. Poți activa Sync doar când dorești.',
      'Apasă Ctrl + K (sau ⌘ + K pe Mac) oriunde pentru a căuta rapid orice unealtă.',
      'Poți uni PDF-uri, Word, PowerPoint și imagini sau poți împărți documente mari pe capitole cu un click!',
      'Ai un PDF scanat? Folosește modulul OCR pentru a extrage textul editabil sau a genera un PDF căutabil.'
    ];
    let idx = 0;
    setInterval(() => {
      idx = (idx + 1) % tips.length;
      const el = document.getElementById('studioTipText');
      if (el) el.textContent = tips[idx];
    }, 8500);
  }

  // ==================== COMMAND PALETTE (CTRL + K) & GLOBAL SHORTCUTS ====================
  function bindCommandPaletteAndShortcuts() {
    const modal = document.getElementById('cmdPaletteModal');
    const inp = document.getElementById('inpCmdPalette');

    const openPalette = () => {
      modal.style.display = 'flex';
      inp.value = '';
      renderCmdPaletteResults('');
      setTimeout(() => inp.focus(), 15);
    };

    const closePalette = () => {
      modal.style.display = 'none';
    };

    document.getElementById('btnOpenCmdPalette')?.addEventListener('click', openPalette);
    modal.addEventListener('click', e => {
      if (e.target === modal) closePalette();
    });

    inp.addEventListener('input', () => renderCmdPaletteResults(inp.value));
    inp.addEventListener('keydown', e => {
      if (e.key === 'Escape') closePalette();
      if (e.key === 'Enter') {
        const first = document.querySelector('#cmdPaletteList .cmd-item');
        if (first) first.click();
      }
    });

    window.addEventListener('keydown', async e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (modal.style.display === 'flex') closePalette();
        else openPalette();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        const picked = await window.docApi.pickFiles({ preset: 'viewer', multi: true });
        if (picked && picked.length) {
          switchTab('viewer');
          for (const f of picked) await window.ViewerStudio.openDocumentFromPath(f.path);
        }
      }
    });
  }

  function renderCmdPaletteResults(query) {
    const list = document.getElementById('cmdPaletteList');
    const q = String(query || '').trim().toLowerCase();
    list.innerHTML = '';

    const dynamicRecent = (appSettings.recentFiles || []).slice(0, 8).map(f => ({
      icon: '📄',
      title: `Recent: ${f.name}`,
      sub: `${f.badge || f.category} — Deschide în Viewer Studio`,
      action: () => {
        if (/\.(pdf|docx|pptx|doc|ppt|txt|md|html)$/i.test(f.filePath)) {
          switchTab('viewer');
          window.ViewerStudio.openDocumentFromPath(f.filePath);
        } else {
          window.docApi.openPath(f.filePath);
        }
      }
    }));

    const combined = [...QUICK_COMMANDS, ...dynamicRecent].filter(item =>
      !q || `${item.title} ${item.sub}`.toLowerCase().includes(q)
    );

    if (combined.length === 0) {
      list.innerHTML = '<p style="padding:18px;text-align:center;color:var(--text-muted);font-size:12.5px;">Nicio comandă găsită.</p>';
      return;
    }

    for (const cmd of combined) {
      const el = document.createElement('button');
      el.className = 'cmd-item';
      el.innerHTML = `
        <span class="cmd-icon">${cmd.icon}</span>
        <div class="cmd-texts">
          <strong>${escapeHtml(cmd.title)}</strong>
          <span>${escapeHtml(cmd.sub)}</span>
        </div>
      `;
      el.addEventListener('click', () => {
        document.getElementById('cmdPaletteModal').style.display = 'none';
        cmd.action();
      });
      list.appendChild(el);
    }
  }

  // ==================== WINDOW, NAVIGATION & SAVE MANAGEMENT ====================
  function bindWindowAndThemeControls() {
    document.getElementById('btnToggleSidebar')?.addEventListener('click', () => {
      document.getElementById('appSidebar')?.classList.toggle('collapsed');
    });

    document.getElementById('winMin')?.addEventListener('click', () => window.docApi.minimizeWindow());
    document.getElementById('winMax')?.addEventListener('click', () => window.docApi.maximizeWindow());
    document.getElementById('winClose')?.addEventListener('click', () => window.docApi.closeWindow());

    document.getElementById('btnQuickOpenViewer')?.addEventListener('click', async () => {
      const picked = await window.docApi.pickFiles({ preset: 'viewer', multi: true });
      if (picked && picked.length) {
        switchTab('viewer');
        for (const f of picked) {
          await window.ViewerStudio.openDocumentFromPath(f.path);
        }
      }
    });

    document.getElementById('btnToggleTheme').addEventListener('click', async () => {
      window.DocSound?.playClick();
      const curr = document.documentElement.getAttribute('data-theme') || 'dark';
      const next = curr === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      await window.docApi.updateSettings({ theme: next });
    });

    document.getElementById('btnToggleSound')?.addEventListener('click', async () => {
      const next = !window.DocSound.isEnabled();
      window.DocSound.setEnabled(next);
      updateSoundButton(next);
      await window.docApi.updateSettings({ soundEnabled: next });
      if (next) window.DocSound.playClick();
      showToast(next ? '🔊 Sunete discrete de interfață activate.' : '🔇 Sunete oprite.');
    });
  }

  function updateSoundButton(enabled) {
    const btn = document.getElementById('btnToggleSound');
    if (!btn) return;
    btn.textContent = enabled ? '🔊' : '🔇';
    btn.title = enabled ? 'Sunete discrete active (apasă pentru Mute)' : 'Sunete oprite (apasă pentru activare)';
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    document.getElementById('btnToggleTheme').textContent = theme === 'dark' ? '☀️' : '🌙';
  }

  function bindNavigation() {
    document.querySelectorAll('.nav-item').forEach(btn => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
    });
  }

  function switchTab(tabId) {
    window.DocSound?.playClick();
    document.querySelectorAll('.nav-item').forEach(b => b.classList.toggle('active', b.dataset.tab === tabId));
    document.querySelectorAll('.tab-view').forEach(v => v.classList.toggle('active', v.id === `view-${tabId}`));
  }

  function bindSaveSystem() {
    const saveSelect = document.getElementById('globalSaveModeSelect');
    const btnCustom = document.getElementById('btnPickCustomFolder');

    saveSelect.addEventListener('change', async e => {
      const mode = e.target.value;
      if (mode === 'custom_folder') {
        const chosen = await window.docApi.pickFolder();
        if (chosen) {
          await window.docApi.updateSettings({ saveMode: 'custom_folder', customFolder: chosen });
          showToast(`Folder personalizat setat: ${chosen}`);
        } else {
          saveSelect.value = appSettings.saveMode || 'app_folder';
          return;
        }
      } else {
        await window.docApi.updateSettings({ saveMode: mode });
        showToast(
          mode === 'app_folder'
            ? 'Salvare automată în folderul aplicației (Salvari/)'
            : 'Vei fi întrebat unde vrei să salvezi la fiecare fișier!'
        );
      }
      await refreshSettingsAndHistory();
    });

    btnCustom.addEventListener('click', async () => {
      const chosen = await window.docApi.pickFolder();
      if (chosen) {
        await window.docApi.updateSettings({ saveMode: 'custom_folder', customFolder: chosen });
        await refreshSettingsAndHistory();
        showToast(`Folder salvări actualizat: ${chosen}`);
      }
    });

    document.getElementById('btnOpenSavesRoot').addEventListener('click', () => {
      window.docApi.openSaveFolder();
    });

    const drawer = document.getElementById('historyDrawer');
    const backdrop = document.getElementById('historyBackdrop');
    const closeDrawer = () => {
      drawer.classList.remove('open');
      backdrop.style.display = 'none';
    };

    document.getElementById('btnToggleHistory').addEventListener('click', () => {
      drawer.classList.add('open');
      backdrop.style.display = 'block';
    });
    document.getElementById('btnCloseHistory').addEventListener('click', closeDrawer);
    backdrop.addEventListener('click', closeDrawer);
    document.getElementById('btnDrawerOpenFolder').addEventListener('click', () => {
      window.docApi.openSaveFolder();
    });
    document.getElementById('btnClearRecentHistory')?.addEventListener('click', async () => {
      await window.docApi.clearRecentFiles();
      await refreshSettingsAndHistory();
      showToast('Istoricul salvărilor recente a fost golit.');
    });
  }

  async function refreshSettingsAndHistory() {
    appSettings = await window.docApi.getSettings();
    applyTheme(appSettings.theme || 'dark');
    window.DocSound?.setEnabled(appSettings.soundEnabled !== false);
    updateSoundButton(appSettings.soundEnabled !== false);

    const saveSelect = document.getElementById('globalSaveModeSelect');
    saveSelect.value = appSettings.saveMode || 'app_folder';
    document.getElementById('btnPickCustomFolder').style.display =
      appSettings.saveMode === 'custom_folder' ? 'inline-flex' : 'none';

    const officeBadge = document.getElementById('officeBadge');
    if (appSettings.officeAvailable?.word || appSettings.officeAvailable?.powerpoint) {
      officeBadge.textContent = 'Office HD + OCR';
    } else {
      officeBadge.textContent = 'Native + OCR';
    }

    const recent = appSettings.recentFiles || [];
    document.getElementById('historyCountBadge').textContent = String(recent.length);

    const container = document.getElementById('recentFilesContainer');
    if (recent.length === 0) {
      container.innerHTML = '<p style="font-size:12.5px;color:var(--text-muted);text-align:center;margin-top:24px;">Niciun document procesat recent.</p>';
      return;
    }

    container.innerHTML = '';
    const closeDrawer = () => {
      document.getElementById('historyDrawer').classList.remove('open');
      document.getElementById('historyBackdrop').style.display = 'none';
    };

    for (const item of recent) {
      const card = document.createElement('div');
      card.className = 'recent-item';
      const canView = /\.(pdf|docx|pptx|doc|ppt|txt|md|html)$/i.test(item.filePath);
      const canSplitOrOrg = /\.(pdf|docx|pptx)$/i.test(item.filePath);
      const canOcr = /\.(pdf|png|jpg|jpeg|webp)$/i.test(item.filePath);

      card.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span class="pulse-badge">${escapeHtml(item.badge || item.category)}</span>
          <span style="font-size:11px;color:var(--text-muted);">${item.size ? formatBytes(item.size) : ''}</span>
        </div>
        <div class="recent-item-title">${escapeHtml(item.name)}</div>
        <div class="recent-item-actions">
          <button class="btn btn-xs btn-primary act-open">Deschide</button>
          <button class="btn btn-xs btn-secondary act-folder">Folder</button>
          ${canView ? `<button class="btn btn-xs btn-secondary act-viewer">👁️ Viewer</button>` : ''}
          ${canView ? `<button class="btn btn-xs btn-secondary act-dual">📖 Dual</button>` : ''}
          ${canOcr ? `<button class="btn btn-xs btn-secondary act-ocr">🔍 OCR</button>` : ''}
          ${canSplitOrOrg ? `<button class="btn btn-xs btn-secondary act-org">🧩 Pagini</button>` : ''}
        </div>
      `;

      card.querySelector('.act-open').addEventListener('click', () => window.docApi.openPath(item.filePath));
      card.querySelector('.act-folder').addEventListener('click', () => window.docApi.showInFolder(item.filePath));
      if (canView) {
        card.querySelector('.act-viewer').addEventListener('click', () => {
          closeDrawer();
          switchTab('viewer');
          window.ViewerStudio.openDocumentFromPath(item.filePath);
        });
        card.querySelector('.act-dual').addEventListener('click', () => {
          closeDrawer();
          switchTab('compare');
          window.DualViewer.openDocumentSmart(item.filePath);
        });
      }
      if (canOcr) {
        card.querySelector('.act-ocr').addEventListener('click', () => {
          closeDrawer();
          switchTab('ocr');
          window.OcrStudio.openPathInOcr(item.filePath);
        });
      }
      if (canSplitOrOrg) {
        card.querySelector('.act-org').addEventListener('click', () => {
          closeDrawer();
          switchTab('organizer');
          window.PdfOrganizer.loadDocumentInPageEditor(item.filePath);
        });
      }
      container.appendChild(card);
    }
  }

  // ==================== TAB 1: UNIVERSAL CONVERTER (WITH AUTO-OCR) ====================
  function bindConverterTab() {
    const drop = document.getElementById('convertDropzone');
    document.getElementById('btnAddConvertFiles').addEventListener('click', async () => {
      const files = await window.docApi.pickFiles({ preset: 'allDocs', multi: true });
      addFilesToConvertQueue(files);
    });
    drop.addEventListener('click', async () => {
      const files = await window.docApi.pickFiles({ preset: 'allDocs', multi: true });
      addFilesToConvertQueue(files);
    });

    setupFileDrop(drop, addFilesToConvertQueue);

    document.getElementById('btnClearConvertQueue').addEventListener('click', () => {
      convertQueue = [];
      renderConvertQueue();
    });

    document.querySelectorAll('.combo-chip').forEach(chip => {
      chip.addEventListener('click', async () => {
        setConvertTarget(chip.dataset.target);
        if (convertQueue.length === 0) {
          const files = await window.docApi.pickFiles({ preset: 'allDocs', multi: true });
          addFilesToConvertQueue(files);
        }
      });
    });

    document.querySelectorAll('#convertTargetPills .fmt-pill').forEach(pill => {
      pill.addEventListener('click', () => setConvertTarget(pill.dataset.fmt));
    });

    document.getElementById('btnStartConvert').addEventListener('click', () => executeConversions(false));
    document.getElementById('btnConvertAskWhere').addEventListener('click', () => executeConversions(true));
  }

  function setConvertTarget(fmt) {
    convertTargetFmt = fmt;
    document.querySelectorAll('#convertTargetPills .fmt-pill').forEach(p => {
      p.classList.toggle('active', p.dataset.fmt === fmt);
    });
    updateConvertContextualOptions();
    renderConvertQueue();
  }

  function addFilesToConvertQueue(files) {
    if (!files || !files.length) return;
    for (const f of files) {
      if (!convertQueue.some(x => x.path === f.path)) {
        convertQueue.push({
          ...f,
          jobId: `conv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          status: 'pending',
          percent: 0,
          stage: 'Pregătit pentru conversie',
          outputPath: null
        });
      }
    }
    if (convertQueue.length > 0 && convertQueue.every(f => f.ext === convertTargetFmt)) {
      setConvertTarget(convertTargetFmt === 'pdf' ? 'docx' : 'pdf');
    } else {
      updateConvertContextualOptions();
      renderConvertQueue();
    }
  }

  function updateConvertContextualOptions() {
    const hasPdf = convertQueue.some(f => f.ext === 'pdf');
    const hasImages = convertQueue.some(f => ['png', 'jpg', 'jpeg', 'webp', 'bmp'].includes(f.ext));
    const hasDocxOrText = convertQueue.some(f => ['docx', 'doc', 'rtf', 'txt', 'md', 'html'].includes(f.ext));
    const allImages = convertQueue.length > 1 && convertQueue.every(f => ['png', 'jpg', 'jpeg', 'webp'].includes(f.ext));
    const isMediaExtract = convertTargetFmt === 'media';
    const isSearchablePdf = convertTargetFmt === 'searchable_pdf';
    const isRasterPages = ['png', 'jpg'].includes(convertTargetFmt);

    document.getElementById('optPdfToPptx').style.display = hasPdf && convertTargetFmt === 'pptx' ? 'block' : 'none';
    document.getElementById('optDocxToPptxTheme').style.display = hasDocxOrText && convertTargetFmt === 'pptx' ? 'block' : 'none';
    document.getElementById('optPdfToDocx').style.display = hasPdf && convertTargetFmt === 'docx' ? 'block' : 'none';
    document.getElementById('optImageExportZip').style.display = (isRasterPages || isMediaExtract) ? 'block' : 'none';
    document.getElementById('optMergeImages').style.display = allImages && ['pdf', 'pptx', 'docx'].includes(convertTargetFmt) ? 'block' : 'none';
    document.getElementById('optPageRangeFilter').style.display = (hasPdf || isRasterPages || isSearchablePdf) && !isMediaExtract ? 'block' : 'none';
    document.getElementById('optRenderDpi').style.display = (isRasterPages || (hasPdf && convertTargetFmt === 'pptx') || isSearchablePdf) ? 'block' : 'none';
    document.getElementById('optAutoOcrToggle').style.display =
      ((hasPdf || hasImages) && ['docx', 'pptx', 'txt', 'md', 'html', 'searchable_pdf'].includes(convertTargetFmt)) ? 'block' : 'none';
  }

  function getFormatDisplayLabel(fmt) {
    if (fmt === 'media') return 'IMAGINI ORIGINALE';
    if (fmt === 'searchable_pdf') return 'PDF CĂUTABIL (OCR)';
    return fmt.toUpperCase();
  }

  function renderConvertQueue() {
    const card = document.getElementById('convertControlsCard');
    const list = document.getElementById('convertQueueList');
    card.style.display = convertQueue.length > 0 ? 'flex' : 'none';

    const fmtLabel = getFormatDisplayLabel(convertTargetFmt);
    document.getElementById('convertQueueSummary').textContent =
      `${convertQueue.length} fișier(e) → ${fmtLabel}`;

    list.innerHTML = '';
    convertQueue.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = `file-card ${item.status}`;
      row.id = `card-${item.jobId}`;

      const canPreviewSource = /\.(pdf|docx|pptx|doc|ppt|txt|md|html)$/i.test(item.path);
      const canOpenViewer = item.outputPath && /\.(pdf|docx|pptx|txt|md|html)$/i.test(item.outputPath);

      row.innerHTML = `
        <div class="file-info-left">
          <span class="ext-badge ${item.ext}">${item.ext}</span>
          <div class="file-meta-col">
            <div class="file-name-row">${escapeHtml(item.name)}</div>
            <div class="file-sub-row">
              <span>${formatBytes(item.size)}</span>
              <span>•</span>
              <span class="stage-txt">${escapeHtml(item.stage)}</span>
            </div>
            ${item.status === 'running' ? `<div class="progress-track"><div class="progress-fill" style="width:${item.percent}%"></div></div>` : ''}
          </div>
        </div>
        <div class="file-actions-right">
          ${item.outputPath ? `
            <span class="saved-pill">✓ ${fmtLabel}</span>
            <button class="btn btn-xs btn-primary act-open">Deschide</button>
            <button class="btn btn-xs btn-secondary act-folder">Folder</button>
            ${canOpenViewer ? `<button class="btn btn-xs btn-secondary act-view">👁️ Viewer</button>` : ''}
          ` : `
            ${canPreviewSource ? `<button class="btn btn-xs btn-ghost act-preview-src" title="Deschide sursa în Viewer">👁️</button>` : ''}
            <span style="font-size:12px;font-weight:700;color:var(--accent-cyan);">→ ${fmtLabel}</span>
            <button class="win-btn act-remove" title="Elimină">✕</button>
          `}
        </div>
      `;

      row.querySelector('.act-preview-src')?.addEventListener('click', () => {
        switchTab('viewer');
        window.ViewerStudio.openDocumentFromPath(item.path);
      });

      const rem = row.querySelector('.act-remove');
      if (rem) {
        rem.addEventListener('click', () => {
          convertQueue.splice(idx, 1);
          updateConvertContextualOptions();
          renderConvertQueue();
        });
      }
      if (item.outputPath) {
        row.querySelector('.act-open').addEventListener('click', () => window.docApi.openPath(item.outputPath));
        row.querySelector('.act-folder').addEventListener('click', () => window.docApi.showInFolder(item.outputPath));
        if (canOpenViewer) {
          row.querySelector('.act-view').addEventListener('click', () => {
            switchTab('viewer');
            window.ViewerStudio.openDocumentFromPath(item.outputPath);
          });
        }
      }
      list.appendChild(row);
    });
  }

  async function executeConversions(forceAsk = false) {
    if (convertQueue.length === 0) return;

    const scaleVal = parseFloat(document.getElementById('selConvertDpi').value) || 1.85;
    const pageRange = document.getElementById('inpConvertPageRange').value.trim();
    const exportAsZip = document.getElementById('chkExportImagesZip').checked;
    const autoOcr = document.getElementById('chkConvertAutoOcr')?.checked !== false;

    const options = {
      pdfToPptxMode: document.getElementById('selPdfToPptxMode').value,
      pptxTheme: document.getElementById('selPptxTheme').value,
      pdfToDocxMode: document.getElementById('selPdfToDocxMode').value,
      exportAsZip,
      pageRange,
      autoOcr,
      ocrLang: 'ro-RO'
    };

    const allImages = convertQueue.length > 1 && convertQueue.every(f => ['png', 'jpg', 'jpeg', 'webp'].includes(f.ext));
    const mergeSingle = allImages && ['pdf', 'pptx', 'docx'].includes(convertTargetFmt) && document.getElementById('chkMergeImagesSingle').checked;

    setBusy(true, 'Conversie documente în desfășurare...');
    try {
      if (mergeSingle) {
        const res = await window.docApi.mergeImages({
          imagePaths: convertQueue.map(x => x.path),
          targetFormat: convertTargetFmt,
          bundleName: `${convertQueue[0].name.replace(/\.[^.]+$/, '')}_Album`,
          forceAsk
        });
        if (!res.canceled) {
          convertQueue.forEach(item => {
            item.status = 'done';
            item.percent = 100;
            item.stage = 'Unit într-un singur document!';
            item.outputPath = res.outputPath;
          });
          window.DocSound?.playSuccess();
          renderConvertQueue();
          await refreshSettingsAndHistory();
          showToast('Toate imaginile au fost unite într-un singur document!');
        }
        return;
      }

      for (const item of convertQueue) {
        if (item.status === 'done') continue;
        item.status = 'running';
        item.percent = 8;
        item.stage = 'Inițializare procesare...';
        renderConvertQueue();

        try {
          if (convertTargetFmt === 'media') {
            if (['pptx', 'docx'].includes(item.ext)) {
              item.stage = 'Extragere imagini originale încorporate...';
              renderConvertQueue();
              const res = await window.docApi.extractEmbeddedMedia({
                inputPath: item.path,
                asZip: exportAsZip,
                forceAsk
              });
              if (res.canceled) {
                item.status = 'pending';
                item.stage = 'Anulat';
              } else {
                item.status = 'done';
                item.percent = 100;
                item.outputPath = res.outputPath;
                item.stage = `${res.count} imagini originale extrase!`;
              }
              renderConvertQueue();
              continue;
            } else if (item.ext === 'pdf') {
              const pages = await window.PdfHelper.renderPdfForConversion(
                item.path,
                { scale: 2.0, imageMime: 'image/png', quality: 0.95, needImages: true, pageRange },
                prog => {
                  item.percent = prog.percent;
                  item.stage = prog.stage;
                  updateItemCardProgress(item);
                }
              );
              const res = await window.docApi.convertFromPdfData({
                jobId: item.jobId,
                originalInputPath: item.path,
                pdfPath: item.path,
                targetFormat: 'png',
                pages,
                options,
                forceAsk
              });
              if (res.canceled) {
                item.status = 'pending';
                item.stage = 'Anulat';
              } else {
                item.status = 'done';
                item.percent = 100;
                item.outputPath = res.outputPath;
                item.stage = `${pages.length} pagini exportate ca PNG!`;
              }
              renderConvertQueue();
              continue;
            }
          }

          const isPdfSource = item.ext === 'pdf';
          const isImageInput = ['png', 'jpg', 'jpeg', 'webp', 'bmp'].includes(item.ext);
          const isImageTargetFromDoc = ['png', 'jpg'].includes(convertTargetFmt) && !isImageInput;
          const isDocToSearchablePdf = convertTargetFmt === 'searchable_pdf' && !isImageInput;

          if (isPdfSource || isImageTargetFromDoc || isDocToSearchablePdf) {
            let pdfPathToRender = item.path;
            if (!isPdfSource) {
              item.stage = 'Pregătire pagini de înaltă rezoluție...';
              renderConvertQueue();
              const tmp = await window.docApi.officeToTempPdf(item.path);
              pdfPathToRender = tmp.tempPdfPath;
            }

            const needImages =
              ['pptx', 'png', 'jpg', 'html', 'searchable_pdf'].includes(convertTargetFmt) ||
              (convertTargetFmt === 'docx' && options.pdfToDocxMode === 'visual');

            const mime = convertTargetFmt === 'png' ? 'image/png' : 'image/jpeg';
            const effScale = convertTargetFmt === 'searchable_pdf' ? Math.max(scaleVal, 2.1) : scaleVal;

            const pages = await window.PdfHelper.renderPdfForConversion(
              pdfPathToRender,
              { scale: effScale, imageMime: mime, quality: 0.92, needImages, pageRange },
              prog => {
                item.percent = prog.percent;
                item.stage = prog.stage;
                updateItemCardProgress(item);
              }
            );

            const res = await window.docApi.convertFromPdfData({
              jobId: item.jobId,
              originalInputPath: item.path,
              pdfPath: pdfPathToRender,
              targetFormat: convertTargetFmt,
              pages,
              options,
              forceAsk
            });

            if (res.canceled) {
              item.status = 'pending';
              item.stage = 'Anulat';
            } else {
              item.status = 'done';
              item.percent = 100;
              item.outputPath = res.outputPath;
              item.stage = 'Salvat cu succes!';
            }
          } else {
            const res = await window.docApi.runDirectConvert({
              jobId: item.jobId,
              inputPath: item.path,
              targetFormat: convertTargetFmt,
              options,
              forceAsk
            });
            if (res.canceled) {
              item.status = 'pending';
              item.stage = 'Anulat';
            } else {
              item.status = 'done';
              item.percent = 100;
              item.outputPath = res.outputPath;
              item.stage = 'Salvat cu succes!';
            }
          }
        } catch (fileErr) {
          item.status = 'error';
          item.stage = `Eroare: ${fileErr.message}`;
        }
        renderConvertQueue();
      }

      window.DocSound?.playSuccess();
      window.DocFX?.burstConfetti(document.getElementById('btnStartConvert'));
      await refreshSettingsAndHistory();
      showToast('Procesarea fișierelor s-a încheiat!');
    } finally {
      setBusy(false);
    }
  }

  // ==================== SMART COMPRESSOR ====================
  function bindCompressorTab() {
    document.querySelectorAll('.level-card').forEach(card => {
      card.addEventListener('click', () => {
        document.querySelectorAll('.level-card').forEach(c => c.classList.remove('active'));
        card.classList.add('active');
        compressLevel = card.dataset.level;
      });
    });

    const drop = document.getElementById('compressDropzone');
    const pickCompress = async () => {
      const files = await window.docApi.pickFiles({ preset: 'compressible', multi: true });
      addFilesToCompressQueue(files);
    };

    document.getElementById('btnAddCompressFiles').addEventListener('click', pickCompress);
    drop.addEventListener('click', pickCompress);
    setupFileDrop(drop, files => {
      const valid = files.filter(f => ['pptx', 'docx', 'pdf'].includes(f.ext));
      if (valid.length < files.length) {
        showToast('Compresorul acceptă fișiere PPTX, DOCX și PDF.', true);
      }
      addFilesToCompressQueue(valid);
    });

    document.getElementById('btnClearCompressQueue').addEventListener('click', () => {
      compressQueue = [];
      renderCompressQueue();
    });

    document.getElementById('btnStartCompress').addEventListener('click', () => executeCompression(false));
    document.getElementById('btnCompressAskWhere').addEventListener('click', () => executeCompression(true));
  }

  function addFilesToCompressQueue(files) {
    if (!files || !files.length) return;
    for (const f of files) {
      if (!compressQueue.some(x => x.path === f.path)) {
        compressQueue.push({
          ...f,
          jobId: `cmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          status: 'pending',
          percent: 0,
          stage: 'Pregătit pentru compresie',
          compressedSize: null,
          savedPercent: null,
          outputPath: null
        });
      }
    }
    renderCompressQueue();
  }

  function renderCompressQueue() {
    const actionCard = document.getElementById('compressActionCard');
    const list = document.getElementById('compressQueueList');
    actionCard.style.display = compressQueue.length > 0 ? 'flex' : 'none';

    const totalSaved = compressQueue.reduce((acc, x) => acc + (x.savedBytes || 0), 0);
    document.getElementById('totalSavingsBanner').textContent =
      totalSaved > 0
        ? `🎉 Spațiu total economisit: ${formatBytes(totalSaved)}`
        : `${compressQueue.length} document(e) pregătite pentru optimizare`;

    list.innerHTML = '';
    compressQueue.forEach((item, idx) => {
      const row = document.createElement('div');
      row.className = `file-card ${item.status}`;
      row.id = `card-${item.jobId}`;

      const sizeInfo = item.compressedSize !== null
        ? `<strong>${formatBytes(item.size)} → ${formatBytes(item.compressedSize)}</strong>`
        : formatBytes(item.size);

      row.innerHTML = `
        <div class="file-info-left">
          <span class="ext-badge ${item.ext}">${item.ext}</span>
          <div class="file-meta-col">
            <div class="file-name-row">${escapeHtml(item.name)}</div>
            <div class="file-sub-row">
              <span>${sizeInfo}</span>
              <span>•</span>
              <span class="stage-txt">${escapeHtml(item.stage)}</span>
            </div>
            ${item.status === 'running' ? `<div class="progress-track"><div class="progress-fill" style="width:${item.percent}%"></div></div>` : ''}
          </div>
        </div>
        <div class="file-actions-right">
          ${item.outputPath ? `
            <span class="saved-pill">-${item.savedPercent}%</span>
            <button class="btn btn-xs btn-primary act-open">Deschide</button>
            <button class="btn btn-xs btn-secondary act-view">👁️ Viewer</button>
            <button class="btn btn-xs btn-secondary act-folder">Folder</button>
          ` : `
            <button class="win-btn act-remove" title="Elimină">✕</button>
          `}
        </div>
      `;

      const rem = row.querySelector('.act-remove');
      if (rem) {
        rem.addEventListener('click', () => {
          compressQueue.splice(idx, 1);
          renderCompressQueue();
        });
      }
      if (item.outputPath) {
        row.querySelector('.act-open').addEventListener('click', () => window.docApi.openPath(item.outputPath));
        row.querySelector('.act-folder').addEventListener('click', () => window.docApi.showInFolder(item.outputPath));
        row.querySelector('.act-view').addEventListener('click', () => {
          switchTab('viewer');
          window.ViewerStudio.openDocumentFromPath(item.outputPath);
        });
      }
      list.appendChild(row);
    });
  }

  async function executeCompression(forceAsk = false) {
    if (compressQueue.length === 0) return;
    setBusy(true, 'Optimizare și comprimare documente...');

    const dpiMap = { light: { dpi: 190, q: 0.82 }, balanced: { dpi: 140, q: 0.66 }, extreme: { dpi: 100, q: 0.48 } };
    const cfg = dpiMap[compressLevel] || dpiMap.balanced;

    try {
      for (const item of compressQueue) {
        if (item.status === 'done') continue;
        item.status = 'running';
        item.percent = 5;
        item.stage = 'Analizare fișier...';
        renderCompressQueue();

        try {
          let res;
          if (item.ext === 'pdf') {
            const pageJpegs = await window.PdfHelper.renderPdfForCompression(
              item.path,
              cfg.dpi,
              cfg.q,
              prog => {
                item.percent = prog.percent;
                item.stage = prog.stage;
                updateItemCardProgress(item);
              }
            );
            res = await window.docApi.compressPdf({
              jobId: item.jobId,
              inputPath: item.path,
              pageJpegs,
              forceAsk
            });
          } else {
            res = await window.docApi.compressOoxml({
              jobId: item.jobId,
              inputPath: item.path,
              level: compressLevel,
              forceAsk
            });
          }

          if (res.canceled) {
            item.status = 'pending';
            item.stage = 'Anulat';
          } else {
            item.status = 'done';
            item.percent = 100;
            item.outputPath = res.outputPath;
            item.compressedSize = res.compressedSize;
            item.savedBytes = res.savedBytes;
            item.savedPercent = res.savedPercent;
            const mediaNote = res.totalMediaCount ? ` (${res.optimizedMediaCount}/${res.totalMediaCount} imagini optimizate)` : '';
            item.stage = res.savedBytes > 0
              ? `Economisit ${formatBytes(res.savedBytes)} (${res.savedPercent}%)${mediaNote}`
              : 'Deja optimizat la maximum!';
          }
        } catch (err) {
          item.status = 'error';
          item.stage = `Eroare: ${err.message}`;
        }
        renderCompressQueue();
      }
      window.DocSound?.playSuccess();
      await refreshSettingsAndHistory();
      showToast('Compresia documentelor a fost finalizată!');
    } finally {
      setBusy(false);
    }
  }

  function bindProgressStreams() {
    window.docApi.onProgress('job:progress', data => {
      const item = convertQueue.find(x => x.jobId === data.jobId);
      if (item) {
        item.percent = data.percent;
        item.stage = data.stage;
        updateItemCardProgress(item);
      }
    });

    window.docApi.onProgress('compress:progress', data => {
      const item = compressQueue.find(x => x.jobId === data.jobId);
      if (item) {
        item.percent = data.percent;
        item.stage = data.stage;
        updateItemCardProgress(item);
      }
    });

    window.docApi.onProgress('organize:progress', data => {
      if (data.stage) setBusy(true, data.stage);
    });
  }

  function updateItemCardProgress(item) {
    const card = document.getElementById(`card-${item.jobId}`);
    if (!card) return;
    const bar = card.querySelector('.progress-fill');
    const txt = card.querySelector('.stage-txt');
    if (bar) bar.style.width = `${item.percent}%`;
    if (txt) txt.textContent = item.stage;
  }

  function setupFileDrop(el, callback) {
    el.addEventListener('dragover', e => {
      e.preventDefault();
      el.classList.add('drag-over');
    });
    el.addEventListener('dragleave', () => el.classList.remove('drag-over'));
    el.addEventListener('drop', async e => {
      e.preventDefault();
      el.classList.remove('drag-over');
      const inspected = [];
      for (const f of e.dataTransfer.files) {
        const fp = window.docApi.getPathForFile(f);
        if (fp) {
          const info = await window.docApi.inspectFile(fp);
          if (info) inspected.push(info);
        }
      }
      callback(inspected);
    });
  }

  function setBusy(busy, statusText = 'Procesare...') {
    const mon = document.getElementById('statusPulsePill');
    const lbl = document.getElementById('statusPulseText');
    if (!mon || !lbl) return;
    if (busy) {
      mon.classList.add('busy');
      lbl.textContent = statusText;
    } else {
      mon.classList.remove('busy');
      lbl.textContent = 'Pregătit';
    }
  }

  function showToast(message, isError = false) {
    const box = document.getElementById('toastContainer');
    const t = document.createElement('div');
    t.className = 'toast' + (isError ? ' error' : '');
    t.textContent = message;
    box.appendChild(t);
    setTimeout(() => {
      t.style.opacity = '0';
      t.style.transition = 'opacity 0.3s';
      setTimeout(() => t.remove(), 320);
    }, 4200);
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

  document.addEventListener('DOMContentLoaded', init);

  return {
    setBusy,
    showToast,
    refreshSettingsAndHistory,
    switchTab
  };
})();
