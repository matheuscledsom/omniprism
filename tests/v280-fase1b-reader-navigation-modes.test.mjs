import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import JSZip from 'jszip';

import {
  computeScrubPreview,
  computeScrollTopAfterPrepend,
  CONTINUOUS_EDGE_THRESHOLD_PX,
  createJumpReturnPoint,
  createScreenWakeLockController,
  formatReaderProgressStatus,
  formatReturnChipLabel,
  isMeaningfulJump,
  resolveActiveContinuousChapter,
  resolveEffectivePageAnimation,
  resolveNextContinuousLoad,
  resolveReaderKeyboardAction,
} from '../src/lib/readerNavigation.js';
import {
  buildReaderThemeTokens,
  DEFAULT_READER_PREFS,
  loadReaderPreferences,
  READER_PAGE_ANIMATIONS,
  READER_TEXT_ALIGNS,
  saveReaderPreferences,
} from '../src/lib/readerThemeTokens.js';
import {
  buildContinuousChapterSectionMarkup,
  buildSandboxedChapterSrcDoc,
  openEpubDocument,
} from '../src/services/epubEngine.js';
import { openFoliateEpubDocument } from '../src/services/epubFoliateEngine.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

async function createMultiChapterEpubBytes() {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
  );
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>Cronica Continua</dc:title>
    <dc:creator>OmniPrism</dc:creator>
    <dc:language>pt</dc:language>
  </metadata>
  <manifest>
    <item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/>
    <item id="c3" href="c3.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="c1"/>
    <itemref idref="c2"/>
    <itemref idref="c3"/>
  </spine>
</package>`
  );
  zip.file(
    'OEBPS/c1.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Prologo</title></head><body><h1>Prologo</h1><p>${'Primeiro capitulo da rolagem continua real. '.repeat(20)}</p></body></html>`
  );
  zip.file(
    'OEBPS/c2.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>A Travessia</title></head><body><h1>A Travessia</h1><p>${'Segundo capitulo com destaque preservado no texto. '.repeat(24)}</p></body></html>`
  );
  zip.file(
    'OEBPS/c3.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?><html xmlns="http://www.w3.org/1999/xhtml"><head><title>Epilogo</title></head><body><h1>Epilogo</h1><p>${'Terceiro capitulo carregado ao aproximar do fim. '.repeat(18)}</p></body></html>`
  );
  return zip.generateAsync({ type: 'uint8array' });
}

describe('OMNIPRISM v2.8.0 — Fase 1B: Modos, Rolagem Contínua Real, Navegação, Wake Lock e Teclado', () => {
  it('1. Rolagem contínua real decide carregamento incremental (anterior/próximo) e compensa scroll no prepend sem perder posição', () => {
    // Próximo ao fim do capítulo 1 -> carrega capítulo 2
    const loadNext = resolveNextContinuousLoad({
      loadedIndices: [1],
      totalChapters: 5,
      scrollTop: 1500,
      scrollHeight: 2300,
      clientHeight: 700,
      thresholdPx: CONTINUOUS_EDGE_THRESHOLD_PX,
    });
    assert.deepEqual(loadNext, { direction: 'next', chapterIndex: 2 });

    // Capítulo curto (cabe inteiro na tela) -> carrega próximo imediatamente
    const shortChapter = resolveNextContinuousLoad({
      loadedIndices: [0],
      totalChapters: 3,
      scrollTop: 0,
      scrollHeight: 320,
      clientHeight: 700,
    });
    assert.deepEqual(shortChapter, { direction: 'next', chapterIndex: 1 });

    // Próximo ao topo do capítulo 2 -> carrega capítulo 1 (prepend)
    const loadPrev = resolveNextContinuousLoad({
      loadedIndices: [2, 3],
      totalChapters: 5,
      scrollTop: 180,
      scrollHeight: 4200,
      clientHeight: 700,
    });
    assert.deepEqual(loadPrev, { direction: 'prev', chapterIndex: 1 });

    // Meio da leitura -> nada a carregar
    const mid = resolveNextContinuousLoad({
      loadedIndices: [1, 2],
      totalChapters: 5,
      scrollTop: 1400,
      scrollHeight: 4200,
      clientHeight: 700,
    });
    assert.deepEqual(mid, { direction: null, chapterIndex: null });

    // Já nos extremos do livro -> nunca ultrapassa limites
    const atBounds = resolveNextContinuousLoad({
      loadedIndices: [0, 1],
      totalChapters: 2,
      scrollTop: 0,
      scrollHeight: 1200,
      clientHeight: 700,
    });
    assert.deepEqual(atBounds, { direction: null, chapterIndex: null });

    // Prepend compensa exatamente a altura adicionada acima
    const nextTop = computeScrollTopAfterPrepend({
      previousScrollTop: 210,
      previousScrollHeight: 2400,
      nextScrollHeight: 4250,
    });
    assert.equal(nextTop, 2060);

    // Rastreia capítulo ativo e offset textual ao atravessar capítulos
    const sections = [
      { chapterIndex: 0, top: 0, height: 1200, charLength: 2000 },
      { chapterIndex: 1, top: 1240, height: 1600, charLength: 3200 },
      { chapterIndex: 2, top: 2880, height: 1400, charLength: 2800 },
    ];
    const atCh0 = resolveActiveContinuousChapter({ sections, scrollTop: 300, viewportHeight: 600 });
    assert.equal(atCh0.chapterIndex, 0);
    assert.ok(atCh0.charOffset > 0 && atCh0.charOffset < 2000);

    const atCh1 = resolveActiveContinuousChapter({ sections, scrollTop: 1600, viewportHeight: 600 });
    assert.equal(atCh1.chapterIndex, 1);
    assert.ok(atCh1.charOffset > 0 && atCh1.charOffset < 3200);

    const atCh2 = resolveActiveContinuousChapter({ sections, scrollTop: 3100, viewportHeight: 600 });
    assert.equal(atCh2.chapterIndex, 2);
    assert.ok(atCh2.charOffset > 0 && atCh2.charOffset <= 2800);
  });

  it('2. Markup de rolagem contínua, alinhamento e hifenização funcionam nos motores OmniPrism e foliate-js', async () => {
    const epubBytes = await createMultiChapterEpubBytes();
    const omniDoc = await openEpubDocument(epubBytes);
    const foliateDoc = await openFoliateEpubDocument(epubBytes);

    try {
      const tokens = buildReaderThemeTokens({ theme: 'oled' });
      const highlights = [{ id: 'hl-1', text: 'destaque preservado', style: 'sage' }];

      for (const doc of [omniDoc, foliateDoc]) {
        const ch2 = await doc.loadChapter(1);
        const sectionMarkup = buildContinuousChapterSectionMarkup({
          chapterIndex: 1,
          title: ch2.title,
          sanitizedHtml: ch2.sanitizedHtml,
          charLength: ch2.charLength,
          themeTokens: tokens,
          highlights,
        });
        assert.match(sectionMarkup, /<section class="omniprism-chapter" data-chapter-index="1"/);
        assert.match(sectionMarkup, /data-hl-id="hl-1"/);

        const srcDoc = buildSandboxedChapterSrcDoc({
          sanitizedHtml: ch2.sanitizedHtml,
          themeTokens: tokens,
          textAlign: 'justify',
          hyphenation: false,
          readingMode: 'scroll',
          chapterIndex: 1,
          chapterTitle: ch2.title,
          chapterCharLength: ch2.charLength,
          highlights,
        });
        assert.match(srcDoc, /\.omniprism-chapter \+ \.omniprism-chapter/);
        assert.match(srcDoc, /data-chapter-index="1"/);
        assert.match(srcDoc, /text-align:\s*justify;/);
        assert.match(srcDoc, /hyphens:\s*none;/);
        assert.match(srcDoc, /background:\s*#000000/i);
        assert.match(srcDoc, /default-src 'none'/);
      }
    } finally {
      omniDoc.destroy();
      foliateDoc.destroy();
    }
  });

  it('3. Scrubber com prévia (capítulo/página/%) e chip "Voltar onde estava" detectam saltos relevantes', () => {
    const epubPreview = computeScrubPreview({
      pct: 55,
      format: 'epub',
      chapterCharLengths: [1000, 2000, 2000], // total 5000 -> 55% = 2750 -> ch 1 offset 1750
      getChapterTitle: (idx) => ['Prólogo', 'A Travessia', 'Epílogo'][idx],
      totalPages: 100,
    });
    assert.equal(epubPreview.targetChapterIndex, 1);
    assert.equal(epubPreview.targetCharOffset, 1750);
    assert.equal(epubPreview.chapterTitle, 'A Travessia');
    assert.equal(epubPreview.estimatedPage, 55);
    assert.equal(epubPreview.progressPct, 55);

    const pdfPreview = computeScrubPreview({
      pct: 50,
      format: 'pdf',
      fixedTotalPages: 21,
      totalPages: 21,
      toc: [
        { id: 't1', label: 'Introdução', pageIndex: 0 },
        { id: 't2', label: 'Parte II', pageIndex: 8 },
        { id: 't3', label: 'Anexos', pageIndex: 18 },
      ],
    });
    assert.equal(pdfPreview.targetPageIndex, 10);
    assert.equal(pdfPreview.estimatedPage, 11);
    assert.equal(pdfPreview.chapterTitle, 'Parte II');

    const origin = createJumpReturnPoint({
      format: 'epub',
      chapterIndex: 1,
      charOffset: 900,
      currentPage: 42,
      progressPct: 34,
      chapterTitle: 'A Travessia',
      reason: 'toc',
    });
    assert.equal(isMeaningfulJump(origin, { format: 'epub', chapterIndex: 2, charOffset: 0, progressPct: 60 }), true);
    assert.equal(isMeaningfulJump(origin, { format: 'epub', chapterIndex: 1, charOffset: 1500, progressPct: 36 }), true);
    assert.equal(isMeaningfulJump(origin, { format: 'epub', chapterIndex: 1, charOffset: 950, progressPct: 34.2 }), false);

    assert.equal(formatReturnChipLabel(origin, 'swipe'), 'Voltar onde estava · Pág. 42');
    assert.equal(formatReturnChipLabel(origin, 'scroll'), 'Voltar onde estava · 34%');
  });

  it('4. Barra de progresso formata paginado vs contínuo e animação de virada respeita prefers-reduced-motion', () => {
    assert.equal(
      formatReaderProgressStatus({
        readingMode: 'swipe',
        format: 'epub',
        currentPage: 42,
        totalPages: 200,
        remainingPages: 158,
        progressPct: 21.4,
        chapterTitle: 'Capítulo 4',
      }),
      'Pág. 42 de 200 · Faltam 158 págs · 21%'
    );

    assert.equal(
      formatReaderProgressStatus({
        readingMode: 'scroll',
        format: 'epub',
        currentPage: 42,
        totalPages: 200,
        remainingPages: 158,
        progressPct: 21.4,
        chapterTitle: 'Capítulo 4',
      }),
      '21% · Capítulo 4'
    );

    // PDF mantém páginas mesmo se readingMode estiver em scroll
    assert.equal(
      formatReaderProgressStatus({
        readingMode: 'scroll',
        format: 'pdf',
        currentPage: 5,
        totalPages: 20,
        remainingPages: 15,
        progressPct: 25,
        chapterTitle: 'Página 5',
      }),
      'Pág. 5 de 20 · Faltam 15 págs · 25%'
    );

    // Animação respeita prefers-reduced-motion
    assert.equal(resolveEffectivePageAnimation('slide', false), 'slide');
    assert.equal(resolveEffectivePageAnimation('fade', false), 'fade');
    assert.equal(resolveEffectivePageAnimation('none', false), 'none');
    assert.equal(resolveEffectivePageAnimation('slide', true), 'none');
    assert.equal(resolveEffectivePageAnimation('fade', true), 'none');
  });

  it('5. Atalhos de teclado no desktop cobrem setas, Espaço, PageUp/PageDown, Home/End, Ctrl+F e Esc sem conflito com inputs', () => {
    assert.equal(resolveReaderKeyboardAction({ key: 'ArrowRight' }), 'next-page');
    assert.equal(resolveReaderKeyboardAction({ key: 'ArrowLeft' }), 'prev-page');
    assert.equal(resolveReaderKeyboardAction({ key: 'PageDown' }), 'next-page');
    assert.equal(resolveReaderKeyboardAction({ key: 'PageUp' }), 'prev-page');
    assert.equal(resolveReaderKeyboardAction({ key: ' ' }), 'next-page');
    assert.equal(resolveReaderKeyboardAction({ key: ' ', shiftKey: true }), 'prev-page');
    assert.equal(resolveReaderKeyboardAction({ key: 'Home' }), 'go-start');
    assert.equal(resolveReaderKeyboardAction({ key: 'End' }), 'go-end');
    assert.equal(resolveReaderKeyboardAction({ key: 'f', ctrlKey: true }), 'open-search');
    assert.equal(resolveReaderKeyboardAction({ key: 'f', metaKey: true, allowSearch: false }), 'none');

    // RTL Mangá inverte setas horizontais
    assert.equal(resolveReaderKeyboardAction({ key: 'ArrowRight', rtl: true }), 'prev-page');
    assert.equal(resolveReaderKeyboardAction({ key: 'ArrowLeft', rtl: true }), 'next-page');

    // Rolagem contínua usa scroll suave em Espaço / PageUp / PageDown / setas verticais
    assert.equal(resolveReaderKeyboardAction({ key: ' ', readingMode: 'scroll' }), 'scroll-page-down');
    assert.equal(resolveReaderKeyboardAction({ key: ' ', shiftKey: true, readingMode: 'scroll' }), 'scroll-page-up');
    assert.equal(resolveReaderKeyboardAction({ key: 'ArrowDown', readingMode: 'scroll' }), 'scroll-line-down');
    assert.equal(resolveReaderKeyboardAction({ key: 'ArrowUp', readingMode: 'scroll' }), 'scroll-line-up');

    // Esc fecha seleção -> folha -> leitor; input focado bloqueia atalhos exceto Esc
    assert.equal(resolveReaderKeyboardAction({ key: 'Escape', hasSelection: true }), 'close-selection');
    assert.equal(resolveReaderKeyboardAction({ key: 'Escape', activeSheet: 'toc' }), 'close-sheet');
    assert.equal(resolveReaderKeyboardAction({ key: 'Escape' }), 'close-reader');
    assert.equal(resolveReaderKeyboardAction({ key: ' ', isInputFocused: true }), 'none');
    assert.equal(resolveReaderKeyboardAction({ key: 'Escape', isInputFocused: true }), 'close-sheet');
  });

  it('6. Screen Wake Lock adquire, re-adquire ao voltar à aba e faz fallback silencioso quando indisponível ou negado', async () => {
    let requestCalls = 0;
    let releaseCalls = 0;
    const listeners = new Map();
    const fakeDoc = { visibilityState: 'visible' };
    const fakeApi = {
      async request(type) {
        assert.equal(type, 'screen');
        requestCalls += 1;
        const sentinel = {
          released: false,
          addEventListener(evt, fn) {
            listeners.set(evt, fn);
          },
          async release() {
            this.released = true;
            releaseCalls += 1;
            listeners.get('release')?.();
          },
        };
        return sentinel;
      },
    };

    const ctrl = createScreenWakeLockController({ wakeLockApi: fakeApi, documentRef: fakeDoc });
    assert.equal(ctrl.isSupported, true);
    const acq = await ctrl.acquire();
    assert.equal(acq.ok, true);
    assert.equal(ctrl.isActive(), true);
    assert.equal(requestCalls, 1);

    // Simula navegador liberando sentinel ao ocultar aba e re-adquirindo ao retornar
    listeners.get('release')?.();
    assert.equal(ctrl.isActive(), false);
    fakeDoc.visibilityState = 'visible';
    await ctrl.handleVisibilityChange();
    assert.equal(ctrl.isActive(), true);
    assert.equal(requestCalls, 2);

    await ctrl.release();
    assert.equal(ctrl.isActive(), false);
    assert.equal(releaseCalls, 1);

    // Fallback silencioso sem suporte
    const unsupported = createScreenWakeLockController({ wakeLockApi: null, documentRef: fakeDoc });
    assert.equal(unsupported.isSupported, false);
    const resUnsupported = await unsupported.acquire();
    assert.equal(resUnsupported.ok, false);
    assert.equal(resUnsupported.supported, false);

    // Fallback silencioso em erro de permissão
    const denied = createScreenWakeLockController({
      wakeLockApi: {
        async request() {
          throw new Error('NotAllowedError');
        },
      },
      documentRef: fakeDoc,
    });
    const resDenied = await denied.acquire();
    assert.equal(resDenied.ok, false);
    assert.equal(denied.isActive(), false);
  });

  it('7. Persistência aditiva de preferências 1B e integração completa em EinkReaderModal.jsx (sem opcionais fora do escopo)', () => {
    assert.equal(DEFAULT_READER_PREFS.pageAnimation, 'slide');
    assert.equal(DEFAULT_READER_PREFS.textAlign, 'left');
    assert.equal(DEFAULT_READER_PREFS.hyphenation, true);
    assert.equal(DEFAULT_READER_PREFS.keepScreenAwake, true);
    assert.equal(READER_PAGE_ANIMATIONS.length, 3);
    assert.equal(READER_TEXT_ALIGNS.length, 2);

    const storage = createMemoryStorage();
    const saved = saveReaderPreferences(
      {
        ...DEFAULT_READER_PREFS,
        pageAnimation: 'fade',
        textAlign: 'justify',
        hyphenation: false,
        keepScreenAwake: false,
      },
      storage
    );
    assert.equal(saved.pageAnimation, 'fade');
    assert.equal(saved.textAlign, 'justify');
    assert.equal(saved.hyphenation, false);
    assert.equal(saved.keepScreenAwake, false);

    const loaded = loadReaderPreferences(storage);
    assert.equal(loaded.pageAnimation, 'fade');
    assert.equal(loaded.textAlign, 'justify');
    assert.equal(loaded.hyphenation, false);
    assert.equal(loaded.keepScreenAwake, false);

    // Valores inválidos caem para o padrão seguro
    saveReaderPreferences({ ...DEFAULT_READER_PREFS, pageAnimation: 'invalido', textAlign: 'center' }, storage);
    const fallback = loadReaderPreferences(storage);
    assert.equal(fallback.pageAnimation, 'slide');
    assert.equal(fallback.textAlign, 'left');

    const modalSrc = fs.readFileSync(
      path.resolve('src/components/EinkReaderModal.jsx'),
      'utf8'
    );
    assert.match(modalSrc, /buildContinuousChapterSectionMarkup/);
    assert.match(modalSrc, /computeScrollTopAfterPrepend/);
    assert.match(modalSrc, /resolveNextContinuousLoad/);
    assert.match(modalSrc, /resolveActiveContinuousChapter/);
    assert.match(modalSrc, /reader-thin-progress-bar/);
    assert.match(modalSrc, /reader-scrubber-preview/);
    assert.match(modalSrc, /reader-return-jump-chip/);
    assert.match(modalSrc, /reader-toc-active-item/);
    assert.match(modalSrc, /reader-page-animation-control/);
    assert.match(modalSrc, /reader-wakelock-control/);
    assert.match(modalSrc, /reader-text-align-control/);
    assert.match(modalSrc, /reader-hyphenation-control/);
    assert.match(modalSrc, /createScreenWakeLockController/);
    assert.match(modalSrc, /resolveReaderKeyboardAction/);
    assert.match(modalSrc, /resolveEffectivePageAnimation/);

    // Opcionais da Fase 1B NÃO devem estar implementados sem aprovação
    assert.equal(modalSrc.includes('speechSynthesis'), false);
    assert.equal(modalSrc.includes('orientation.lock'), false);
  });
});
