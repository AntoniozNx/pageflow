// Dedicated OCR & Scanned PDF / Image Recognition Studio (Searchable PDF, Editable DOCX, PPTX, TXT, MD & Clipboard Screenshot OCR)
window.OcrStudio = (() => {
  let sourceName = 'Document_Scanat';
  let loadedItems = []; // [{ pageNumber, dataUrl, filePath?, widthPt, heightPt, widthPx?, heightPx?, text: '', lines: [], wordCount: 0, done: false }]
  let activePageIdx = 0;
  let textViewMode = 'single'; // 'single' | 'all'

  async function init() {
    await populateLanguages();

    const drop = document.getElementById('ocrDropzone');
    const pickFiles = async () => {
      const picked = await window.docApi.pickFiles({
        preset: 'ocr',
        multi: true,
        title: 'Alege un PDF scanat sau imagini pentru recunoaștere OCR'
      });
      if (picked && picked.length > 0) {
        await loadFilesForOcr(picked);
      }
    };

    document.getElementById('btnOcrPickFiles').addEventListener('click', pickFiles);
    document.getElementById('btnOcrReset').addEventListener('click', () => {
      loadedItems = [];
      activePageIdx = 0;
      document.getElementById('ocrWorkspace').style.display = 'none';
      document.getElementById('ocrDropzone').style.display = 'flex';
    });
    drop.addEventListener('click', pickFiles);

    drop.addEventListener('dragover', e => {
      e.preventDefault();
      drop.classList.add('drag-over');
    });
    drop.addEventListener('dragleave', () => drop.classList.remove('drag-over'));
    drop.addEventListener('drop', async e => {
      e.preventDefault();
      drop.classList.remove('drag-over');
      const inspected = [];
      for (const f of e.dataTransfer.files) {
        const fp = window.docApi.getPathForFile(f);
        if (fp) {
          const info = await window.docApi.inspectFile(fp);
          if (info) inspected.push(info);
        }
      }
      if (inspected.length > 0) await loadFilesForOcr(inspected);
    });

    document.getElementById('btnOcrPasteClipboard').addEventListener('click', pasteScreenshotFromClipboard);

    // Support Ctrl+V anywhere when OCR tab is active!
    window.addEventListener('paste', async e => {
      const ocrActive = document.getElementById('view-ocr')?.classList.contains('active');
      if (!ocrActive) return;
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;

      const items = e.clipboardData?.items || [];
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            const dataUrl = await blobToDataUrl(blob);
            await loadClipboardDataUrl(dataUrl);
            break;
          }
        }
      }
    });

    document.getElementById('btnStartOcr').addEventListener('click', runOcrRecognition);

    document.querySelectorAll('#ocrTextModeSwitch .mode-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        // Save current textarea edits before switching
        saveCurrentEditorBackToState();
        textViewMode = btn.dataset.otmode;
        document.querySelectorAll('#ocrTextModeSwitch .mode-pill').forEach(b => b.classList.toggle('active', b === btn));
        refreshEditorText();
      });
    });

    document.getElementById('txtOcrEditor').addEventListener('input', () => {
      saveCurrentEditorBackToState();
      updateOcrWordStats();
    });

    // Export Actions
    document.getElementById('btnOcrCopyText').addEventListener('click', async () => {
      saveCurrentEditorBackToState();
      const allTxt = loadedItems.map(p => p.text || '').filter(Boolean).join('\n\n');
      if (!allTxt) {
        window.AppUI.showToast('Rulează mai întâi recunoașterea OCR!', true);
        return;
      }
      await navigator.clipboard.writeText(allTxt);
      window.AppUI.showToast('📋 Tot textul recunoscut a fost copiat în Clipboard!');
    });

    document.getElementById('btnOcrSaveSearchablePdf').addEventListener('click', () => saveAsSearchablePdf(false));
    document.getElementById('btnOcrExportDocx').addEventListener('click', () => exportOcrAs('docx'));
    document.getElementById('btnOcrExportPptx').addEventListener('click', () => exportOcrAs('pptx'));
    document.getElementById('btnOcrExportMd').addEventListener('click', () => exportOcrAs('md'));
    document.getElementById('btnOcrExportTxt').addEventListener('click', () => exportOcrAs('txt'));

    // Live OCR progress stream
    window.docApi.onProgress('ocr:progress', prog => {
      const bar = document.getElementById('ocrProgressBar');
      const lbl = document.getElementById('ocrProgressText');
      if (bar) bar.style.width = `${prog.percent || 0}%`;
      if (lbl && prog.stage) lbl.textContent = prog.stage;
    });
  }

  async function populateLanguages() {
    const sel = document.getElementById('selOcrLang');
    if (!sel) return;
    try {
      const langs = await window.docApi.getOcrLanguages();
      if (Array.isArray(langs) && langs.length > 0) {
        sel.innerHTML = '';
        // Prefer ro-RO default if installed
        const sorted = [...langs].sort((a, b) => (a.tag.startsWith('ro') ? -1 : b.tag.startsWith('ro') ? 1 : 0));
        for (const l of sorted) {
          const opt = document.createElement('option');
          opt.value = l.tag;
          opt.textContent = `🌐 ${l.name} (${l.tag})`;
          sel.appendChild(opt);
        }
        const autoOpt = document.createElement('option');
        autoOpt.value = 'auto';
        autoOpt.textContent = '✨ Auto (Limba Sistemului)';
        sel.appendChild(autoOpt);
      }
    } catch (_) {}
  }

  function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = reject;
      r.readAsDataURL(blob);
    });
  }

  async function pasteScreenshotFromClipboard() {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find(t => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          const dataUrl = await blobToDataUrl(blob);
          await loadClipboardDataUrl(dataUrl);
          return;
        }
      }
      window.AppUI.showToast('Nu există nicio imagine/captură în Clipboard (folosește Win+Shift+S mai întâi)!', true);
    } catch (err) {
      window.AppUI.showToast('Apasă Ctrl+V direct în pagină după ce faci o captură de ecran.', true);
    }
  }

  async function loadClipboardDataUrl(dataUrl) {
    sourceName = `Captura_Ecran_${new Date().toISOString().slice(11, 19).replace(/:/g, '-')}`;
    loadedItems = [{
      pageNumber: 1,
      dataUrl,
      widthPt: 595,
      heightPt: 842,
      text: '',
      lines: [],
      wordCount: 0,
      done: false
    }];
    activePageIdx = 0;
    showWorkspaceUI();
    await runOcrRecognition();
  }

  async function loadFilesForOcr(files) {
    try {
      window.AppUI.setBusy(true, 'Pregătire pagini la rezoluție înaltă pentru OCR...');
      loadedItems = [];
      activePageIdx = 0;
      sourceName = files[0].name.replace(/\.[^.]+$/, '');

      const pageRange = document.getElementById('inpOcrPageRange').value.trim();

      if (files.length === 1 && files[0].ext === 'pdf') {
        const rendered = await window.PdfHelper.renderPdfForConversion(
          files[0].path,
          { scale: 2.15, imageMime: 'image/jpeg', quality: 0.92, needImages: true, pageRange },
          prog => window.AppUI.setBusy(true, prog.stage)
        );
        loadedItems = rendered.map(pg => ({
          pageNumber: pg.pageNumber,
          dataUrl: pg.dataUrl,
          widthPt: pg.widthPt,
          heightPt: pg.heightPt,
          existingDigitalWords: (pg.lines || []).join(' ').trim().split(/\s+/).filter(Boolean).length,
          text: (pg.lines || []).join('\n'),
          lines: [],
          wordCount: 0,
          done: false
        }));
      } else {
        // Multiple images or mix
        let pIdx = 1;
        for (const f of files) {
          if (f.ext === 'pdf') {
            const rendered = await window.PdfHelper.renderPdfForConversion(
              f.path,
              { scale: 2.1, imageMime: 'image/jpeg', quality: 0.92, needImages: true, pageRange }
            );
            for (const pg of rendered) {
              loadedItems.push({
                pageNumber: pIdx++,
                dataUrl: pg.dataUrl,
                widthPt: pg.widthPt,
                heightPt: pg.heightPt,
                text: '',
                lines: [],
                wordCount: 0,
                done: false
              });
            }
          } else if (['png', 'jpg', 'jpeg', 'webp', 'bmp'].includes(f.ext)) {
            const b64 = await window.docApi.readFileBase64(f.path);
            const mime = f.ext === 'png' ? 'image/png' : f.ext === 'webp' ? 'image/webp' : 'image/jpeg';
            loadedItems.push({
              pageNumber: pIdx++,
              filePath: f.path,
              dataUrl: `data:${mime};base64,${b64}`,
              widthPt: 595,
              heightPt: 842,
              text: '',
              lines: [],
              wordCount: 0,
              done: false
            });
          }
        }
      }

      if (loadedItems.length === 0) {
        throw new Error('Niciun PDF sau imagine validă nu a putut fi încărcată.');
      }

      showWorkspaceUI();
      window.AppUI.showToast(`${loadedItems.length} pagini încărcate! Apasă „Pornește Recunoașterea OCR”.`);
    } catch (err) {
      window.AppUI.showToast(err.message || 'Eroare la încărcarea fișierelor pentru OCR.', true);
    } finally {
      window.AppUI.setBusy(false);
    }
  }

  function showWorkspaceUI() {
    document.getElementById('ocrDropzone').style.display = 'none';
    document.getElementById('ocrWorkspace').style.display = 'grid';
    document.getElementById('ocrDocTitleBadge').textContent = `${sourceName} (${loadedItems.length} pag.)`;
    renderOcrThumbs();
    selectActivePage(0);
    updateOcrWordStats();
  }

  function renderOcrThumbs() {
    const list = document.getElementById('ocrThumbsList');
    list.innerHTML = '';

    loadedItems.forEach((item, idx) => {
      const card = document.createElement('div');
      card.className = 'ocr-thumb-row' + (idx === activePageIdx ? ' active' : '');
      const statusTxt = item.done
        ? `✓ ${item.wordCount} cuv.`
        : item.existingDigitalWords > 5
          ? `Digital (${item.existingDigitalWords} cuv.)`
          : 'Scanat (Neprocesat)';

      card.innerHTML = `
        <img src="${item.dataUrl}" alt="Pag ${item.pageNumber}" />
        <div class="ocr-thumb-meta">
          <strong>Pagina ${item.pageNumber}</strong>
          <span class="${item.done ? 'emerald-lbl' : ''}">${statusTxt}</span>
        </div>
      `;
      card.addEventListener('click', () => {
        saveCurrentEditorBackToState();
        selectActivePage(idx);
      });
      list.appendChild(card);
    });
  }

  function selectActivePage(idx) {
    activePageIdx = Math.max(0, Math.min(loadedItems.length - 1, idx));
    const item = loadedItems[activePageIdx];
    if (!item) return;

    document.querySelectorAll('.ocr-thumb-row').forEach((el, i) => {
      el.classList.toggle('active', i === activePageIdx);
    });

    document.getElementById('ocrActivePreviewImg').src = item.dataUrl;
    document.getElementById('ocrActivePageLabel').textContent = `Previzualizare Pagina ${item.pageNumber} din ${loadedItems.length}`;
    refreshEditorText();
  }

  function saveCurrentEditorBackToState() {
    if (loadedItems.length === 0) return;
    const editor = document.getElementById('txtOcrEditor');
    if (textViewMode === 'single') {
      const curr = loadedItems[activePageIdx];
      if (curr) {
        curr.text = editor.value;
        curr.wordCount = curr.text.trim() ? curr.text.trim().split(/\s+/).length : 0;
      }
    }
  }

  function refreshEditorText() {
    const editor = document.getElementById('txtOcrEditor');
    if (loadedItems.length === 0) {
      editor.value = '';
      return;
    }
    if (textViewMode === 'single') {
      editor.readOnly = false;
      editor.value = loadedItems[activePageIdx]?.text || '';
    } else {
      editor.readOnly = false;
      editor.value = loadedItems
        .map(p => `=== Pagina ${p.pageNumber} ===\n${p.text || '(fără text)'}`)
        .join('\n\n');
    }
  }

  function updateOcrWordStats() {
    const totalWords = loadedItems.reduce((acc, p) => {
      const w = (p.text || '').trim() ? (p.text || '').trim().split(/\s+/).length : 0;
      return acc + w;
    }, 0);
    const donePages = loadedItems.filter(p => p.done).length;
    document.getElementById('ocrWordStatsBadge').textContent =
      `${donePages}/${loadedItems.length} pagini OCR • ${totalWords.toLocaleString('ro-RO')} cuvinte totale`;
  }

  async function runOcrRecognition() {
    if (loadedItems.length === 0) {
      window.AppUI.showToast('Încarcă mai întâi un PDF scanat sau o imagine!', true);
      return;
    }

    const lang = document.getElementById('selOcrLang').value || 'ro-RO';
    const enhanceScan = document.getElementById('chkOcrEnhance').checked;
    const progPanel = document.getElementById('ocrProgressPanel');
    progPanel.style.display = 'block';
    document.getElementById('ocrProgressBar').style.width = '6%';
    document.getElementById('ocrProgressText').textContent = 'Inițializare motor nativ OCR...';

    try {
      window.AppUI.setBusy(true, `Rulare OCR (${loadedItems.length} pagini)...`);
      const batchInput = loadedItems.map(p => ({
        pageNumber: p.pageNumber,
        dataUrl: p.dataUrl,
        filePath: p.filePath,
        widthPt: p.widthPt,
        heightPt: p.heightPt
      }));

      const results = await window.docApi.recognizeBatchOcr({
        items: batchInput,
        lang,
        enhanceScan
      });

      const byPage = new Map((results || []).map(r => [r.pageNumber, r]));
      for (const item of loadedItems) {
        const hit = byPage.get(item.pageNumber);
        if (hit) {
          item.text = hit.text || '';
          item.lines = hit.lines || [];
          item.widthPx = hit.widthPx;
          item.heightPx = hit.heightPx;
          item.wordCount = hit.wordCount || 0;
          item.done = true;
        }
      }

      renderOcrThumbs();
      refreshEditorText();
      updateOcrWordStats();
      window.DocSound?.playSuccess();
      window.DocFX?.burstConfetti(document.getElementById('btnStartOcr'));
      window.AppUI.showToast(`OCR finalizat! Textul a fost extras din toate cele ${loadedItems.length} pagini.`);
    } catch (err) {
      window.AppUI.showToast(err.message || 'Eroare la procesarea OCR.', true);
    } finally {
      setTimeout(() => { progPanel.style.display = 'none'; }, 1200);
      window.AppUI.setBusy(false);
    }
  }

  async function saveAsSearchablePdf(forceAsk = false) {
    if (loadedItems.length === 0) return;
    saveCurrentEditorBackToState();

    // Auto-run OCR first if user hasn't clicked Start OCR yet!
    if (!loadedItems.some(p => p.done)) {
      await runOcrRecognition();
    }

    try {
      window.AppUI.setBusy(true, 'Generare PDF Căutabil cu strat de text selectabil...');
      const res = await window.docApi.saveSearchablePdf({
        pages: loadedItems,
        suggestedBaseName: sourceName,
        forceAsk
      });
      if (res.canceled) return;
      window.DocSound?.playSuccess();
      await window.AppUI.refreshSettingsAndHistory();
      window.AppUI.showToast('PDF Căutabil (cu text selectabil peste imagine) salvat cu succes!');
      window.docApi.showInFolder(res.outputPath);
    } catch (err) {
      window.AppUI.showToast(err.message || 'Eroare la salvarea PDF-ului căutabil.', true);
    } finally {
      window.AppUI.setBusy(false);
    }
  }

  async function exportOcrAs(fmt) {
    if (loadedItems.length === 0) return;
    saveCurrentEditorBackToState();

    if (!loadedItems.some(p => p.done || (p.text && p.text.trim().length > 0))) {
      await runOcrRecognition();
    }

    try {
      window.AppUI.setBusy(true, `Exportare text OCR în format .${fmt.toUpperCase()}...`);
      const res = await window.docApi.exportOcrDocument({
        pages: loadedItems.map(p => ({
          pageNumber: p.pageNumber,
          text: p.text,
          dataUrl: fmt === 'pptx' ? p.dataUrl : undefined
        })),
        targetFormat: fmt,
        suggestedBaseName: sourceName,
        forceAsk: false
      });
      if (res.canceled) return;
      window.DocSound?.playSuccess();
      await window.AppUI.refreshSettingsAndHistory();
      window.AppUI.showToast(`Document .${fmt.toUpperCase()} generat din OCR cu succes!`);
      window.docApi.showInFolder(res.outputPath);
    } catch (err) {
      window.AppUI.showToast(err.message || 'Eroare la exportul OCR.', true);
    } finally {
      window.AppUI.setBusy(false);
    }
  }

  async function openPathInOcr(filePath) {
    const info = await window.docApi.inspectFile(filePath);
    if (info) await loadFilesForOcr([info]);
  }

  return {
    init,
    openPathInOcr
  };
})();
