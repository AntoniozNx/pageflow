// PDF & Office Power Tools UI: N-up Handout Print, Signature & Date Stamp, Margin Crop/A4 Resize, Grayscale Print, Table CSV Extractor & Batch Find/Replace
window.DocTools = (() => {
  let handoutFile = null;
  let signFile = null;
  let cropFile = null;
  let grayFile = null;
  let csvFile = null;
  let batchReplaceFiles = [];
  let sanitizeFiles = [];
  let toolsSigDataUrl = '';

  function init() {
    // Sub-tool selector cards
    document.querySelectorAll('.ptool-nav-card').forEach(card => {
      card.addEventListener('click', () => {
        window.DocSound?.playClick();
        const target = card.dataset.ptool;
        document.querySelectorAll('.ptool-nav-card').forEach(c => c.classList.toggle('active', c === card));
        document.querySelectorAll('.ptool-panel').forEach(p => {
          p.style.display = p.id === `ptool-${target}` ? 'flex' : 'none';
        });
      });
    });

    bindHandoutTool();
    bindSignatureTool();
    bindCropResizeTool();
    bindGrayscaleTool();
    bindTableCsvTool();
    bindBatchReplaceAndSanitizeTool();
  }

  // 1. Handout N-up Print Generator (2-in-1, 3-slides+notes, 4-in-1, 6-in-1)
  function bindHandoutTool() {
    document.getElementById('btnPickHandoutFile').addEventListener('click', async () => {
      const picked = await window.docApi.pickFiles({ preset: 'splitter', multi: false });
      if (picked && picked[0]) {
        handoutFile = picked[0];
        document.getElementById('lblHandoutFile').textContent = `${handoutFile.name} (${formatBytes(handoutFile.size)})`;
      }
    });

    document.getElementById('btnRunHandout').addEventListener('click', async () => {
      if (!handoutFile) {
        window.AppUI.showToast('Alege mai întâi un fișier PDF, PPTX sau DOCX!', true);
        return;
      }
      try {
        window.AppUI.setBusy(true, 'Construire pagini Handout pentru print...');
        const layout = document.getElementById('selHandoutLayout').value;
        const drawBorders = document.getElementById('chkHandoutBorders').checked;
        const res = await window.docApi.createHandoutNUp({
          inputPath: handoutFile.path,
          layout,
          drawBorders,
          forceAsk: false
        });
        if (!res.canceled) {
          window.DocSound?.playSuccess();
          await window.AppUI.refreshSettingsAndHistory();
          window.AppUI.showToast(`Handout PDF generat (${res.sheetCount} foi A4 gata de print)!`);
          window.docApi.showInFolder(res.outputPath);
        }
      } catch (err) {
        window.AppUI.showToast(err.message || 'Eroare la generarea Handout.', true);
      } finally {
        window.AppUI.setBusy(false);
      }
    });
  }

  // 2. Signature & Date Stamp on PDF / DOCX / PPTX
  function bindSignatureTool() {
    const pad = document.getElementById('toolsSigCanvas');
    const ctx = pad.getContext('2d');
    let drawing = false;
    let inkColor = '#1d4ed8';

    document.querySelectorAll('.tools-ink-pill').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tools-ink-pill').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        inkColor = btn.dataset.ink;
      });
    });

    pad.addEventListener('pointerdown', e => {
      drawing = true;
      pad.setPointerCapture(e.pointerId);
      const r = pad.getBoundingClientRect();
      ctx.strokeStyle = inkColor;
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
      toolsSigDataUrl = pad.toDataURL('image/png');
    });

    const stop = () => {
      if (drawing) {
        drawing = false;
        toolsSigDataUrl = pad.toDataURL('image/png');
      }
    };
    pad.addEventListener('pointerup', stop);
    pad.addEventListener('pointercancel', stop);

    document.getElementById('btnClearToolsSig').addEventListener('click', () => {
      ctx.clearRect(0, 0, pad.width, pad.height);
      toolsSigDataUrl = '';
    });

    document.getElementById('btnUploadToolsSigImg').addEventListener('click', async () => {
      const picked = await window.docApi.pickFiles({ preset: 'imagesOnly', multi: false });
      if (picked && picked[0]) {
        const b64 = await window.docApi.readFileBase64(picked[0].path);
        const mime = picked[0].ext === 'png' ? 'image/png' : 'image/jpeg';
        toolsSigDataUrl = `data:${mime};base64,${b64}`;
        const im = new Image();
        im.onload = () => {
          ctx.clearRect(0, 0, pad.width, pad.height);
          const scale = Math.min(pad.width / im.width, pad.height / im.height) * 0.85;
          const dw = im.width * scale;
          const dh = im.height * scale;
          ctx.drawImage(im, (pad.width - dw) / 2, (pad.height - dh) / 2, dw, dh);
        };
        im.src = toolsSigDataUrl;
      }
    });

    document.getElementById('btnPickSignDoc').addEventListener('click', async () => {
      const picked = await window.docApi.pickFiles({ preset: 'splitter', multi: false });
      if (picked && picked[0]) {
        signFile = picked[0];
        document.getElementById('lblSignDoc').textContent = signFile.name;
      }
    });

    document.getElementById('btnApplySignaturePdf').addEventListener('click', async () => {
      if (!signFile) {
        window.AppUI.showToast('Alege mai întâi documentul pe care vrei să îl semnezi!', true);
        return;
      }
      if (!toolsSigDataUrl) {
        window.AppUI.showToast('Desenează semnătura pe pânză sau încarcă o imagine a semnăturii!', true);
        return;
      }
      try {
        window.AppUI.setBusy(true, 'Aplicare semnătură pe document...');
        const placement = {
          targetPages: document.getElementById('selSignTargetPages').value,
          position: document.getElementById('selSignPosition').value,
          signerName: document.getElementById('inpSignerName').value.trim(),
          addDate: document.getElementById('chkSignAddDate').checked,
          widthPt: 155
        };
        const res = await window.docApi.signPdf({
          inputPath: signFile.path,
          signatureDataUrl: toolsSigDataUrl,
          placement,
          forceAsk: false
        });
        if (!res.canceled) {
          window.DocSound?.playSuccess();
          await window.AppUI.refreshSettingsAndHistory();
          window.AppUI.showToast('✍️ Documentul a fost semnat și salvat ca PDF!');
          window.docApi.showInFolder(res.outputPath);
        }
      } catch (err) {
        window.AppUI.showToast(err.message || 'Eroare la semnarea documentului.', true);
      } finally {
        window.AppUI.setBusy(false);
      }
    });
  }

  // 3. Margin Crop & A4 Standardization
  function bindCropResizeTool() {
    document.getElementById('btnPickCropDoc').addEventListener('click', async () => {
      const picked = await window.docApi.pickFiles({ preset: 'splitter', multi: false });
      if (picked && picked[0]) {
        cropFile = picked[0];
        document.getElementById('lblCropDoc').textContent = cropFile.name;
      }
    });

    document.getElementById('selCropMode').addEventListener('change', e => {
      document.getElementById('cropMarginsInputsRow').style.display = e.target.value === 'crop' ? 'grid' : 'none';
    });

    document.getElementById('btnRunCropResize').addEventListener('click', async () => {
      if (!cropFile) {
        window.AppUI.showToast('Alege un document PDF, DOCX sau PPTX!', true);
        return;
      }
      try {
        window.AppUI.setBusy(true, 'Ajustare dimensiune și margini pagini...');
        const mode = document.getElementById('selCropMode').value;
        const marginsMm = {
          top: parseFloat(document.getElementById('inpCropTop').value) || 0,
          bottom: parseFloat(document.getElementById('inpCropBottom').value) || 0,
          left: parseFloat(document.getElementById('inpCropLeft').value) || 0,
          right: parseFloat(document.getElementById('inpCropRight').value) || 0
        };
        const res = await window.docApi.cropOrResizePdf({
          inputPath: cropFile.path,
          mode,
          marginsMm,
          forceAsk: false
        });
        if (!res.canceled) {
          window.DocSound?.playSuccess();
          await window.AppUI.refreshSettingsAndHistory();
          window.AppUI.showToast(`PDF procesat cu succes (${res.pageCount} pagini)!`);
          window.docApi.showInFolder(res.outputPath);
        }
      } catch (err) {
        window.AppUI.showToast(err.message || 'Eroare la decupare/redimensionare.', true);
      } finally {
        window.AppUI.setBusy(false);
      }
    });
  }

  // 4. Grayscale B&W Print Converter
  function bindGrayscaleTool() {
    document.getElementById('btnPickGrayDoc').addEventListener('click', async () => {
      const picked = await window.docApi.pickFiles({ preset: 'splitter', multi: false });
      if (picked && picked[0]) {
        grayFile = picked[0];
        document.getElementById('lblGrayDoc').textContent = grayFile.name;
      }
    });

    document.getElementById('btnRunGrayscale').addEventListener('click', async () => {
      if (!grayFile) {
        window.AppUI.showToast('Alege mai întâi un document color!', true);
        return;
      }
      try {
        window.AppUI.setBusy(true, 'Conversie pagini în Alb-Negru (Grayscale)...');
        let pdfPath = grayFile.path;
        if (grayFile.ext !== 'pdf') {
          const tmp = await window.docApi.officeToTempPdf(grayFile.path);
          pdfPath = tmp.tempPdfPath;
        }
        const pages = await window.PdfHelper.renderPdfForCompression(
          pdfPath,
          175,
          0.86,
          prog => window.AppUI.setBusy(true, prog.stage)
        );
        const highContrast = document.getElementById('chkGrayHighContrast').checked;
        const res = await window.docApi.buildGrayscalePdf({
          originalName: grayFile.name,
          pages,
          highContrast,
          forceAsk: false
        });
        if (!res.canceled) {
          window.DocSound?.playSuccess();
          await window.AppUI.refreshSettingsAndHistory();
          window.AppUI.showToast('PDF Alb-Negru generat cu succes!');
          window.docApi.showInFolder(res.outputPath);
        }
      } catch (err) {
        window.AppUI.showToast(err.message || 'Eroare la conversia Alb-Negru.', true);
      } finally {
        window.AppUI.setBusy(false);
      }
    });
  }

  // 5. Table Extractor (PDF / DOCX -> Excel CSV)
  function bindTableCsvTool() {
    document.getElementById('btnPickCsvDoc').addEventListener('click', async () => {
      const picked = await window.docApi.pickFiles({ preset: 'splitter', multi: false });
      if (picked && picked[0]) {
        csvFile = picked[0];
        document.getElementById('lblCsvDoc').textContent = csvFile.name;
      }
    });

    document.getElementById('btnRunExtractCsv').addEventListener('click', async () => {
      if (!csvFile) {
        window.AppUI.showToast('Selectează un fișier PDF sau Word (.docx) cu tabele!', true);
        return;
      }
      try {
        window.AppUI.setBusy(true, 'Analizare coloane și extragere tabele în format Excel CSV...');
        let pdfTableRows = null;
        if (csvFile.ext === 'pdf') {
          pdfTableRows = await window.PdfHelper.extractPdfTableRows(csvFile.path);
        } else if (csvFile.ext !== 'docx') {
          const tmp = await window.docApi.officeToTempPdf(csvFile.path);
          pdfTableRows = await window.PdfHelper.extractPdfTableRows(tmp.tempPdfPath);
        }

        const res = await window.docApi.extractTablesCsv({
          inputPath: csvFile.path,
          pdfTableRows,
          forceAsk: false
        });
        if (!res.canceled) {
          window.DocSound?.playSuccess();
          await window.AppUI.refreshSettingsAndHistory();
          window.AppUI.showToast(`Tabel exportat în CSV (${res.rowCount} rânduri) — gata de deschis în Excel!`);
          window.docApi.showInFolder(res.outputPath);
        }
      } catch (err) {
        window.AppUI.showToast(err.message || 'Eroare la extragerea tabelului.', true);
      } finally {
        window.AppUI.setBusy(false);
      }
    });
  }

  // 6. Batch Find & Replace in DOCX/PPTX + Metadata Sanitizer
  function bindBatchReplaceAndSanitizeTool() {
    document.getElementById('btnPickBatchReplaceFiles').addEventListener('click', async () => {
      const picked = await window.docApi.pickFiles({ preset: 'ooxml', multi: true });
      if (picked && picked.length) {
        batchReplaceFiles = picked;
        document.getElementById('lblBatchReplaceFiles').textContent =
          `${picked.length} fișiere selectate (${picked.map(x => x.name).slice(0, 3).join(', ')}${picked.length > 3 ? '…' : ''})`;
      }
    });

    document.getElementById('btnRunBatchReplace').addEventListener('click', async () => {
      if (batchReplaceFiles.length === 0) {
        window.AppUI.showToast('Selectează cel puțin un fișier Word (.docx) sau PowerPoint (.pptx)!', true);
        return;
      }
      const findTxt = document.getElementById('inpBatchFind').value;
      const repTxt = document.getElementById('inpBatchReplace').value;
      const matchCase = document.getElementById('chkBatchMatchCase').checked;
      if (!findTxt) {
        window.AppUI.showToast('Introdu textul pe care vrei să îl cauți!', true);
        return;
      }

      try {
        window.AppUI.setBusy(true, 'Înlocuire text în lot în documentele Office...');
        const res = await window.docApi.batchFindReplace({
          filePaths: batchReplaceFiles.map(x => x.path),
          replacements: [{ find: findTxt, replace: repTxt, matchCase }],
          forceAsk: false
        });
        if (!res.canceled) {
          window.DocSound?.playSuccess();
          await window.AppUI.refreshSettingsAndHistory();
          window.AppUI.showToast(`Finalizat! ${res.totalHits} apariții înlocuite în ${res.results.length} fișier(e).`);
          window.docApi.openPath(res.outputDir);
        }
      } catch (err) {
        window.AppUI.showToast(err.message || 'Eroare la înlocuirea în lot.', true);
      } finally {
        window.AppUI.setBusy(false);
      }
    });

    document.getElementById('btnPickSanitizeFiles').addEventListener('click', async () => {
      const picked = await window.docApi.pickFiles({ preset: 'compressible', multi: true });
      if (picked && picked.length) {
        sanitizeFiles = picked;
        document.getElementById('lblSanitizeFiles').textContent = `${picked.length} document(e) pregătite`;
      }
    });

    document.getElementById('btnRunSanitize').addEventListener('click', async () => {
      if (sanitizeFiles.length === 0) {
        window.AppUI.showToast('Alege cel puțin un fișier PDF, DOCX sau PPTX!', true);
        return;
      }
      try {
        window.AppUI.setBusy(true, 'Curățare metadate ascunse și autor...');
        let lastOut = null;
        for (const f of sanitizeFiles) {
          const res = await window.docApi.sanitizeMetadata({ inputPath: f.path, forceAsk: false });
          if (!res.canceled) lastOut = res.outputPath;
        }
        if (lastOut) {
          window.DocSound?.playSuccess();
          await window.AppUI.refreshSettingsAndHistory();
          window.AppUI.showToast('🧹 Metadatele ascunse (autor, istoric, companie) au fost eliminate!');
          window.docApi.showInFolder(lastOut);
        }
      } catch (err) {
        window.AppUI.showToast(err.message || 'Eroare la curățarea metadatelor.', true);
      } finally {
        window.AppUI.setBusy(false);
      }
    });
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    return `${(bytes / Math.pow(1024, i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }

  return { init };
})();
