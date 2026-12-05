import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import JSZip from 'jszip';

import {
  computeAlignedScrollLeft,
  computeCharOffsetFromPageIndex,
  computeColumnBounds,
  computeColumnLayout,
  computeColumnPageCount,
  computePageIndexFromCharOffset,
  MIN_READER_COLUMN_WIDTH,
  resolveAnchorPageOnResize,
  resolveMarginPxForViewport,
} from '../src/lib/readerLayout.js';
import {
  createReaderGestureMachine,
  DOUBLE_TAP_WINDOW_MS,
  GESTURE_MODE_SWIPE_ONLY,
  GESTURE_MODE_TAP_SWIPE,
  LONG_PRESS_MS,
  normalizeGestureMode,
  resolveTapZone,
} from '../src/lib/readerGestures.js';
import {
  buildReaderThemeTokens,
  DEFAULT_READER_PREFS,
  loadReaderPreferences,
  READER_GESTURE_MODES,
  READER_MARGIN_PRESETS,
  saveReaderPreferences,
} from '../src/lib/readerThemeTokens.js';
import {
  buildSandboxedChapterSrcDoc,
  computeColumnLayout as computeColumnLayoutFromEngine,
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

async function createSampleEpubBytes() {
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
    <dc:title>Ensaio de Paginacao</dc:title>
    <dc:creator>OmniPrism</dc:creator>
    <dc:language>pt</dc:language>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`
  );
  zip.file(
    'OEBPS/ch1.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Capitulo Um</title></head>
<body><h1>Capitulo Um</h1><p>${'Texto continuo de teste para colunas sem vazamento lateral. '.repeat(45)}</p></body></html>`
  );
  zip.file(
    'OEBPS/ch2.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Capitulo Dois</title></head>
<body><h1>Capitulo Dois</h1><p>${'Segundo capitulo para validar ancora de rotacao e CFI. '.repeat(35)}</p></body></html>`
  );
  return zip.generateAsync({ type: 'uint8array' });
}

describe('OMNIPRISM v2.8.0 — Fase 1A: Leitor EPUB (Layout de Colunas, Rotação e Gestos)', () => {
  it('1. computeColumnLayout garante columnGap === 2 * paddingX, pageStride === viewportWidth e ZERO vazamento na borda direita', () => {
    assert.strictEqual(computeColumnLayoutFromEngine, computeColumnLayout);

    const viewports = [320, 360, 390, 412, 430, 667, 768, 780, 844, 932, 1024];
    for (const vw of viewports) {
      for (const preset of READER_MARGIN_PRESETS) {
        const padX = resolveMarginPxForViewport(vw, preset.id);
        const layout = computeColumnLayout({ viewportWidth: vw, paddingX: padX });

        assert.equal(layout.viewportWidth, vw);
        assert.equal(layout.paddingX, padX);
        assert.equal(layout.columnGap, 2 * layout.paddingX, `gap deve ser 2*paddingX em ${vw}px`);
        assert.equal(layout.columnWidth, vw - 2 * layout.paddingX);
        assert.equal(layout.columnWidth + layout.columnGap, layout.pageStride);
        assert.equal(layout.pageStride, vw, `pageStride deve igualar viewportWidth em ${vw}px`);

        // Verifica que em qualquer página k, a página k+1 começa estritamente além da borda direita do viewport k
        for (let k = 0; k < 6; k += 1) {
          const cur = computeColumnBounds(layout, k);
          const next = computeColumnBounds(layout, k + 1);
          const viewportStart = k * layout.pageStride;
          const viewportEnd = (k + 1) * layout.pageStride;

          assert.equal(cur.left, viewportStart + layout.paddingX);
          assert.equal(cur.right, viewportEnd - layout.paddingX);
          assert.ok(cur.left >= viewportStart);
          assert.ok(cur.right <= viewportEnd);
          assert.equal(next.left, viewportEnd + layout.paddingX);
          assert.ok(
            next.left > viewportEnd,
            `Nenhuma letra da página ${k + 1} pode invadir a borda direita de ${k}`
          );
        }
      }
    }

    // Clamp seguro em viewports extremamente estreitos
    const narrow = computeColumnLayout({ viewportWidth: 120, paddingX: 60 });
    assert.ok(narrow.columnWidth >= MIN_READER_COLUMN_WIDTH);
    assert.equal(narrow.columnGap, 2 * narrow.paddingX);
    assert.equal(narrow.pageStride, narrow.viewportWidth);
  });

  it('2. computeColumnPageCount e computeAlignedScrollLeft eliminam páginas fantasma e buraco preto à esquerda', () => {
    const stride = 390;
    const padX = 24;

    // Chromium/WebKit retorna N*stride - padX; Firefox retorna N*stride
    for (let n = 1; n <= 12; n += 1) {
      assert.equal(
        computeColumnPageCount({ scrollWidth: n * stride - padX, pageStride: stride }),
        n
      );
      assert.equal(
        computeColumnPageCount({ scrollWidth: n * stride, pageStride: stride }),
        n
      );
    }

    // Tolerância subpixel de 2px não cria página 2 em branco
    assert.equal(computeColumnPageCount({ scrollWidth: stride + 1, pageStride: stride }), 1);
    assert.equal(computeColumnPageCount({ scrollWidth: stride + 2, pageStride: stride }), 1);
    assert.equal(computeColumnPageCount({ scrollWidth: stride + 5, pageStride: stride }), 2);

    // Alinhamento exato e largura do trilho (evita clamping da última página)
    const lastPage = computeAlignedScrollLeft({ pageIndex: 4, pageCount: 5, pageStride: 390 });
    assert.deepEqual(lastPage, {
      pageIndex: 4,
      pageCount: 5,
      scrollLeft: 1560,
      trackWidth: 1950,
    });

    // Índice fora do intervalo é contido com segurança
    const clampedHigh = computeAlignedScrollLeft({ pageIndex: 99, pageCount: 5, pageStride: 390 });
    assert.equal(clampedHigh.pageIndex, 4);
    assert.equal(clampedHigh.scrollLeft, 1560);
    const clampedLow = computeAlignedScrollLeft({ pageIndex: -3, pageCount: 5, pageStride: 390 });
    assert.equal(clampedLow.pageIndex, 0);
    assert.equal(clampedLow.scrollLeft, 0);
  });

  it('3. Rotação portrait <-> landscape preserva posição de leitura por offset textual/DOM sem deslocamento preto', () => {
    const chapterCharLength = 10000;
    const charOffset = 4200;

    // Retrato (390px, 10 páginas): página 4
    const portraitBefore = resolveAnchorPageOnResize({
      charOffset,
      chapterCharLength,
      newPageCount: 10,
      pageStride: 390,
    });
    assert.equal(portraitBefore.pageIndex, 4);
    assert.equal(portraitBefore.scrollLeft, 4 * 390);
    assert.equal(portraitBefore.scrollLeft % 390, 0);

    // Gira para paisagem (844px, 5 páginas): realinha por offset proporcional
    const landscape = resolveAnchorPageOnResize({
      charOffset,
      chapterCharLength,
      newPageCount: 5,
      pageStride: 844,
    });
    assert.equal(landscape.pageIndex, 2);
    assert.equal(landscape.scrollLeft, 2 * 844);
    assert.equal(landscape.trackWidth, 5 * 844);
    assert.equal(landscape.scrollLeft % 844, 0);

    // Gira para paisagem com âncora DOM real (`domAnchorX`) tem prioridade
    const landscapeDom = resolveAnchorPageOnResize({
      charOffset,
      chapterCharLength,
      newPageCount: 5,
      pageStride: 844,
      domAnchorX: 2560, // cai dentro da coluna 3 (3 * 844 = 2532)
    });
    assert.equal(landscapeDom.pageIndex, 3);
    assert.equal(landscapeDom.scrollLeft, 3 * 844);

    // Retorna para retrato (390px, 10 páginas): volta à página 4 exata
    const portraitBack = resolveAnchorPageOnResize({
      charOffset,
      chapterCharLength,
      newPageCount: 10,
      pageStride: 390,
    });
    assert.equal(portraitBack.pageIndex, 4);
    assert.equal(portraitBack.scrollLeft, 4 * 390);

    // Conversão bidirecional auxiliar consistente
    const approxOffset = computeCharOffsetFromPageIndex({
      pageIndex: 4,
      pageCount: 10,
      chapterCharLength,
    });
    assert.equal(approxOffset, 4000);
    assert.equal(
      computePageIndexFromCharOffset({
        charOffset: approxOffset,
        chapterCharLength,
        pageCount: 10,
      }),
      4
    );
  });

  it('4. buildSandboxedChapterSrcDoc gera estrutura anti-vazamento válida para OmniPrism e foliate-js', async () => {
    const epubBytes = await createSampleEpubBytes();
    const omniDoc = await openEpubDocument(epubBytes);
    const foliateDoc = await openFoliateEpubDocument(epubBytes);

    try {
      const omniCh = await omniDoc.loadChapter(0);
      const foliateCh = await foliateDoc.loadChapter(0);
      assert.ok(omniCh.plainText.includes('Capitulo Um'));
      assert.ok(foliateCh.plainText.includes('Capitulo Um'));

      // CFI preservado no motor foliate-js
      const cfi = await foliateDoc.buildCfi(1, 320);
      assert.ok(cfi && cfi.startsWith('epubcfi('));
      const resolved = await foliateDoc.resolveCfi(cfi);
      assert.equal(resolved.chapterIndex, 1);
      assert.equal(resolved.charOffset, 320);

      // Ambos os motores compartilham buildSandboxedChapterSrcDoc
      const tokens = buildReaderThemeTokens({ theme: 'oled' });
      for (const ch of [omniCh, foliateCh]) {
        const srcDoc = buildSandboxedChapterSrcDoc({
          sanitizedHtml: ch.sanitizedHtml,
          themeTokens: tokens,
          fontCssStack: 'Georgia, serif',
          fontSize: 18,
          lineHeight: 1.65,
          marginPx: 24,
          readingMode: 'swipe',
          viewportWidth: 390,
          viewportHeight: 720,
        });

        assert.match(srcDoc, /--reader-vp-w:\s*390px/);
        assert.match(srcDoc, /--reader-pad-x:\s*24px/);
        assert.match(srcDoc, /--reader-col-w:\s*342px/);
        assert.match(srcDoc, /--reader-col-gap:\s*48px/);
        assert.match(srcDoc, /#omniprism-reader-viewport\s*\{[\s\S]*width:\s*100%[\s\S]*box-sizing:\s*border-box[\s\S]*overflow:\s*hidden/);
        assert.match(srcDoc, /id="omniprism-reader-viewport"/);
        assert.match(srcDoc, /id="omniprism-reader-track"/);
        assert.match(srcDoc, /id="omniprism-reader-flow"/);
        assert.match(srcDoc, /max-width:\s*100%/);
        assert.match(srcDoc, /white-space:\s*pre-wrap/);
        assert.match(srcDoc, /break-inside:\s*avoid/);
        assert.match(srcDoc, /background:\s*#000000/i);
        assert.match(srcDoc, /default-src 'none'/);
      }
    } finally {
      omniDoc.destroy();
      foliateDoc.destroy();
    }
  });

  it('5. resolveTapZone respeita faixas 30%/40%/30%, bordas superior/inferior, modo Somente Swipe, scroll contínuo e RTL', () => {
    const W = 400;
    const H = 800;

    // Toque + Swipe (paginado padrão)
    assert.equal(resolveTapZone({ x: 40, y: 400, width: W, height: H, mode: 'tap-swipe' }), 'prev');
    assert.equal(resolveTapZone({ x: 119, y: 400, width: W, height: H, mode: 'tap-swipe' }), 'prev');
    assert.equal(resolveTapZone({ x: 200, y: 400, width: W, height: H, mode: 'tap-swipe' }), 'hud');
    assert.equal(resolveTapZone({ x: 281, y: 400, width: W, height: H, mode: 'tap-swipe' }), 'next');
    assert.equal(resolveTapZone({ x: 390, y: 400, width: W, height: H, mode: 'tap-swipe' }), 'next');

    // Bordas superior (prev) e inferior (next) dentro da faixa central
    assert.equal(resolveTapZone({ x: 200, y: 40, width: W, height: H, mode: 'tap-swipe' }), 'prev');
    assert.equal(resolveTapZone({ x: 200, y: 760, width: W, height: H, mode: 'tap-swipe' }), 'next');

    // RTL (Mangá) inverte prev <-> next
    assert.equal(resolveTapZone({ x: 40, y: 400, width: W, height: H, mode: 'tap-swipe', rtl: true }), 'next');
    assert.equal(resolveTapZone({ x: 360, y: 400, width: W, height: H, mode: 'tap-swipe', rtl: true }), 'prev');
    assert.equal(resolveTapZone({ x: 200, y: 40, width: W, height: H, mode: 'tap-swipe', rtl: true }), 'next');
    assert.equal(resolveTapZone({ x: 200, y: 760, width: W, height: H, mode: 'tap-swipe', rtl: true }), 'prev');

    // Somente Swipe: apenas centro alterna HUD, laterais e bordas nunca viram página
    assert.equal(resolveTapZone({ x: 40, y: 400, width: W, height: H, mode: 'swipe-only' }), 'none');
    assert.equal(resolveTapZone({ x: 360, y: 400, width: W, height: H, mode: 'swipe-only' }), 'none');
    assert.equal(resolveTapZone({ x: 200, y: 40, width: W, height: H, mode: 'swipe-only' }), 'hud');
    assert.equal(resolveTapZone({ x: 200, y: 400, width: W, height: H, mode: 'swipe-only' }), 'hud');

    // Rolagem contínua: toques laterais não conflitam; centro alterna HUD
    assert.equal(resolveTapZone({ x: 40, y: 400, width: W, height: H, readingMode: 'scroll' }), 'none');
    assert.equal(resolveTapZone({ x: 360, y: 400, width: W, height: H, readingMode: 'scroll' }), 'none');
    assert.equal(resolveTapZone({ x: 200, y: 400, width: W, height: H, readingMode: 'scroll' }), 'hud');

    assert.equal(normalizeGestureMode('swipe-only'), GESTURE_MODE_SWIPE_ONLY);
    assert.equal(normalizeGestureMode('invalido'), GESTURE_MODE_TAP_SWIPE);
  });

  it('6. createReaderGestureMachine distingue tap, double-tap (marcador), long-press/seleção (sem virar página) e swipe', () => {
    const machine = createReaderGestureMachine({
      mode: 'tap-swipe',
      readingMode: 'swipe',
      viewportWidth: 400,
      viewportHeight: 800,
    });

    // a) 1 toque limpo na faixa direita -> pendente -> flush vira página
    machine.onPointerDown({ x: 350, y: 400, time: 1000 });
    const tap1 = machine.onPointerUp({ x: 352, y: 401, time: 1080 });
    assert.equal(tap1.type, 'tap-pending');
    assert.equal(tap1.action, 'next');
    assert.equal(tap1.delayMs, DOUBLE_TAP_WINDOW_MS);
    const flushed = machine.flushPendingTap();
    assert.equal(flushed.type, 'tap');
    assert.equal(flushed.action, 'next');
    assert.equal(flushed.shouldTurnPage, true);

    // b) 2 toques rápidos no texto -> cancela tap pendente e alterna marcador (sem virar página)
    machine.onPointerDown({ x: 350, y: 400, time: 2000 });
    const dt1 = machine.onPointerUp({ x: 350, y: 400, time: 2060 });
    assert.equal(dt1.type, 'tap-pending');
    machine.onPointerDown({ x: 354, y: 403, time: 2150 });
    const dt2 = machine.onPointerUp({ x: 354, y: 403, time: 2210 });
    assert.equal(dt2.type, 'double-tap');
    assert.equal(dt2.action, 'bookmark');
    assert.equal(dt2.shouldTurnPage, false);
    assert.equal(dt2.cancelPendingTapTimer, true);
    assert.equal(machine.flushPendingTap().type, 'ignore');

    // c) Long-press no texto -> NUNCA dispara virada de página
    machine.onPointerDown({ x: 350, y: 400, time: 3000 });
    const lp = machine.onLongPressTimer({ time: 3000 + LONG_PRESS_MS, hasSelection: false });
    assert.equal(lp.type, 'long-press');
    assert.equal(lp.shouldTurnPage, false);
    const lpUp = machine.onPointerUp({ x: 350, y: 400, time: 3600 });
    assert.equal(lpUp.type, 'long-press');
    assert.equal(lpUp.shouldTurnPage, false);

    // d) Seleção de texto ativa -> nunca dispara swipe nem virada de página
    machine.onPointerDown({ x: 360, y: 400, time: 4000, hasSelection: false });
    const selMove = machine.onPointerMove({ x: 260, y: 400, hasSelection: true });
    assert.equal(selMove.type, 'selection-active');
    assert.equal(selMove.dragOffsetX, 0);
    const selUp = machine.onPointerUp({ x: 260, y: 400, time: 4180, hasSelection: true });
    assert.equal(selUp.type, 'selection');
    assert.equal(selUp.shouldTurnPage, false);

    // e) Swipe horizontal em modo paginado -> vira página
    machine.onPointerDown({ x: 300, y: 400, time: 5000 });
    const drag = machine.onPointerMove({ x: 200, y: 404 });
    assert.equal(drag.type, 'drag');
    assert.equal(drag.dragOffsetX, -100);
    const swipeNext = machine.onPointerUp({ x: 190, y: 404, time: 5220 });
    assert.equal(swipeNext.type, 'swipe');
    assert.equal(swipeNext.action, 'next');
    assert.equal(swipeNext.shouldTurnPage, true);

    // f) Flick rápido curto -> vira página anterior
    machine.onPointerDown({ x: 120, y: 400, time: 6000 });
    machine.onPointerMove({ x: 155, y: 402 });
    const flickPrev = machine.onPointerUp({ x: 156, y: 402, time: 6110 });
    assert.equal(flickPrev.type, 'swipe');
    assert.equal(flickPrev.action, 'prev');
    assert.equal(flickPrev.shouldTurnPage, true);

    // g) Rolagem vertical não dispara virada de página
    machine.onPointerDown({ x: 200, y: 500, time: 7000 });
    const vMove = machine.onPointerMove({ x: 205, y: 380 });
    assert.equal(vMove.type, 'scroll');
    assert.equal(vMove.dragOffsetX, 0);
    const vEnd = machine.onPointerUp({ x: 205, y: 380, time: 7180 });
    assert.equal(vEnd.type, 'scroll-end');
    assert.equal(vEnd.shouldTurnPage, false);

    // h) Alvo interativo (link/botão) é ignorado
    const ign = machine.onPointerDown({ x: 350, y: 400, time: 8000, isInteractiveTarget: true });
    assert.equal(ign.type, 'ignore');

    // i) Em rolagem contínua, swipe horizontal não conflita com rolagem
    machine.updateConfig({ readingMode: 'scroll' });
    machine.onPointerDown({ x: 300, y: 400, time: 9000 });
    const scMove = machine.onPointerMove({ x: 150, y: 400 });
    assert.equal(scMove.dragOffsetX, 0);
    const scUp = machine.onPointerUp({ x: 150, y: 400, time: 9150 });
    assert.equal(scUp.shouldTurnPage, false);

    // j) Cancelamento de ponteiro limpa estado
    machine.updateConfig({ readingMode: 'swipe', mode: 'swipe-only' });
    machine.onPointerDown({ x: 300, y: 400, time: 10000 });
    const cancelRes = machine.onPointerCancel();
    assert.equal(cancelRes.type, 'cancel');
    assert.equal(cancelRes.shouldTurnPage, false);
  });

  it('7. Persistência de gestureMode e integração real em EinkReaderModal.jsx', () => {
    assert.equal(DEFAULT_READER_PREFS.gestureMode, 'tap-swipe');
    assert.equal(READER_GESTURE_MODES.length, 2);

    const storage = createMemoryStorage();
    const saved = saveReaderPreferences({ ...DEFAULT_READER_PREFS, gestureMode: 'swipe-only' }, storage);
    assert.equal(saved.gestureMode, 'swipe-only');
    assert.equal(loadReaderPreferences(storage).gestureMode, 'swipe-only');

    saveReaderPreferences({ ...DEFAULT_READER_PREFS, gestureMode: 'desconhecido' }, storage);
    assert.equal(loadReaderPreferences(storage).gestureMode, 'tap-swipe');

    const modalSrc = fs.readFileSync(
      path.resolve('src/components/EinkReaderModal.jsx'),
      'utf8'
    );
    assert.match(modalSrc, /ResizeObserver/);
    assert.match(modalSrc, /orientationchange/);
    assert.match(modalSrc, /visualViewport/);
    assert.match(modalSrc, /computeColumnLayout/);
    assert.match(modalSrc, /computeAlignedScrollLeft/);
    assert.match(modalSrc, /resolveAnchorPageOnResize/);
    assert.match(modalSrc, /createReaderGestureMachine/);
    assert.match(modalSrc, /viewport\.scrollLeft\s*=\s*anchored\.scrollLeft/);
    assert.match(modalSrc, /doc\.fonts\?\.ready/);
    assert.match(modalSrc, /reader-bookmark-feedback/);
    assert.match(modalSrc, /reader-gesture-mode-control/);
    assert.match(modalSrc, /READER_GESTURE_MODES/);
  });
});
