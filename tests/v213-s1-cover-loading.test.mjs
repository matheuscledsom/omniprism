import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  handleImageProxyRequest,
  isAllowedProxyTargetUrl,
} from '../functions/api/image-proxy.js';
import {
  buildSameOriginImageProxyUrl,
  isAllowedCoverImageUrl,
} from '../src/lib/coverProxyAllowlist.js';
import { resolveWorkShareCoverImage } from '../src/lib/workShareCard.js';
import {
  resolveGlassBackgroundSource,
  resolveGlassCoverImage,
} from '../src/services/shareCardGlassRenderer.js';

function makeFakePngBlob() {
  return new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4])], {
    type: 'image/png',
  });
}

function makeFakeImageResponse(blob = makeFakePngBlob(), contentType = 'image/png') {
  return new Response(blob, {
    status: 200,
    headers: { 'Content-Type': contentType },
  });
}

describe('OmniPrism v2.13.0 — Etapa S1: Carregamento real de capas (Filmes/Games) e Proxy anti-SSRF', () => {
  it('1. allowlist aprova CDNs oficiais (TMDB, RAWG, IGDB, AniList, OpenLibrary, CoverArtArchive) e bloqueia SSRF/terceiros', () => {
    const allowed = [
      'https://image.tmdb.org/t/p/w500/interstellar.jpg',
      'https://media.rawg.io/media/games/618/618c2031a07bbff6b4f611f10b6bcdbc.jpg',
      'https://images.igdb.com/igdb/image/upload/t_cover_big/co1r7f.jpg',
      'https://s4.anilist.co/file/anilistcdn/media/anime/cover/large/bx1.jpg',
      'https://covers.openlibrary.org/b/id/12345-L.jpg',
      'https://coverartarchive.org/release/abc/front.jpg',
      'https://ia800100.us.archive.org/1/items/cover.jpg',
      'https://is1-ssl.mzstatic.com/image/thumb/Music/cover.jpg',
    ];
    for (const u of allowed) {
      assert.equal(isAllowedCoverImageUrl(u), true, `Deve permitir ${u}`);
      assert.equal(isAllowedProxyTargetUrl(u), true, `Proxy deve permitir ${u}`);
      assert.ok(buildSameOriginImageProxyUrl(u).startsWith('/api/image-proxy?url='));
    }

    const blocked = [
      'http://image.tmdb.org/t/p/w500/insecure.jpg',
      'https://evil.example.com/poster.jpg',
      'https://127.0.0.1/secret.png',
      'https://169.254.169.254/latest/meta-data/',
      'https://localhost/admin.png',
      'https://image.tmdb.org:8443/t/p/w500/port.jpg',
      'https://user:pass@image.tmdb.org/t/p/w500/creds.jpg',
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
    ];
    for (const u of blocked) {
      assert.equal(isAllowedCoverImageUrl(u), false, `Deve bloquear ${u}`);
      assert.equal(isAllowedProxyTargetUrl(u), false, `Proxy deve bloquear ${u}`);
      assert.equal(buildSameOriginImageProxyUrl(u), '');
    }
  });

  it('2. Filme (TMDB) carrega capa real via CORS direto sem taint e grava no cache local', async () => {
    const tmdbUrl = 'https://image.tmdb.org/t/p/w500/gEU2QniE6E77NI6lCU6MxlNBvIx.jpg';
    const cached = [];
    const fetchedUrls = [];
    const fakeBlob = makeFakePngBlob();

    const res = await resolveGlassCoverImage(
      { id: 'mov-1', domain: 'cinema', title: 'Interestelar', coverUrl: tmdbUrl },
      {
        getManualCover: async () => null,
        getCachedThumb: async () => null,
        online: true,
        cacheBlob: (u, b) => cached.push({ url: u, size: b.size }),
        fetchImpl: async (url) => {
          fetchedUrls.push(String(url));
          return makeFakeImageResponse(fakeBlob);
        },
        decodeSource: async (input) => {
          assert.ok(input instanceof Blob, 'Deve decodificar Blob local (zero taint)');
          return { width: 500, height: 750 };
        },
      }
    );

    assert.equal(res.source, 'network_cors_blob');
    assert.ok(res.image && res.image.width === 500 && res.image.height === 750);
    assert.deepEqual(fetchedUrls, [tmdbUrl]);
    assert.equal(cached.length, 1);
    assert.equal(cached[0].url, tmdbUrl);
  });

  it('3. Game (RAWG e IGDB) sem CORS faz fallback automatico para /api/image-proxy e resolve sem monograma', async () => {
    const rawgUrl = 'https://media.rawg.io/media/games/456/456dea5e1c7e3cd07060c14e96612001.jpg';
    const igdbUrl = 'https://images.igdb.com/igdb/image/upload/t_cover_big/co2lbd.jpg';
    const fakeBlob = makeFakePngBlob();

    for (const [id, gameUrl] of [
      ['game-rawg', rawgUrl],
      ['game-igdb', igdbUrl],
    ]) {
      const calls = [];
      const cached = [];
      const fetchMock = async (url) => {
        const s = String(url);
        calls.push(s);
        if (s.startsWith('https://')) {
          throw new TypeError('CORS blocked');
        }
        if (s.startsWith('/api/image-proxy?url=')) {
          return makeFakeImageResponse(fakeBlob);
        }
        return new Response(null, { status: 404 });
      };

      // Glass renderer
      const glassRes = await resolveGlassCoverImage(
        { id, domain: 'games', title: 'Metal Gear Solid 3', coverUrl: gameUrl },
        {
          getManualCover: async () => null,
          getCachedThumb: async () => null,
          online: true,
          cacheBlob: (u, b) => cached.push({ url: u, size: b.size }),
          fetchImpl: fetchMock,
          decodeSource: async (input) => {
            assert.ok(input instanceof Blob);
            return { width: 600, height: 800 };
          },
        }
      );

      assert.equal(glassRes.source, 'same_origin_proxy');
      assert.equal(glassRes.image?.width, 600);
      assert.equal(calls.length, 2);
      assert.equal(calls[0], gameUrl);
      assert.ok(calls[1].startsWith('/api/image-proxy?url='));
      assert.equal(cached.length, 1);

      // workShareCard.js (Share Studio multiobra)
      const cardRes = await resolveWorkShareCoverImage(
        { id, domain: 'games', title: 'Metal Gear Solid 3', coverUrl: gameUrl },
        {
          getManualCover: async () => null,
          getCachedThumb: async () => null,
          online: true,
          cacheBlob: () => {},
          fetchImpl: fetchMock,
          decodeSource: async (input) => {
            if (input instanceof Blob) return { width: 400, height: 533 };
            return null;
          },
        }
      );
      assert.equal(cardRes.source, 'same_origin_proxy');
      assert.equal(cardRes.image?.width, 400);
    }
  });

  it('4. backdrop TMDB tambem carrega via proxy seguro sem contaminar o fundo do cartao', async () => {
    const backdropUrl = 'https://image.tmdb.org/t/p/w1280/rAiYTfKGqDCRIIqo664sY9XZIvQ.jpg';
    const fakeBlob = makeFakePngBlob();
    const bgRes = await resolveGlassBackgroundSource({
      mode: 'backdrop',
      backdropUrl,
      domain: 'cinema',
      getCachedThumb: async () => null,
      online: true,
      cacheBlob: () => {},
      fetchImpl: async (url) => {
        if (String(url).startsWith('/api/image-proxy?url=')) {
          return makeFakeImageResponse(fakeBlob);
        }
        throw new TypeError('CORS blocked');
      },
      decodeSource: async (input) => {
        assert.ok(input instanceof Blob);
        return { width: 1280, height: 720 };
      },
    });
    assert.equal(bgRes.kind, 'backdrop');
    assert.equal(bgRes.image?.width, 1280);
  });

  it('5. offline sem cache cai no fallback tipografico sem chamar rede; offline com cache usa codice_image_cache_v1', async () => {
    const tmdbUrl = 'https://image.tmdb.org/t/p/w500/offline-test.jpg';
    let networkCalled = false;

    const offlineNoCache = await resolveGlassCoverImage(
      { id: 'off-1', domain: 'cinema', title: 'Offline Movie', coverUrl: tmdbUrl },
      {
        getManualCover: async () => null,
        getCachedThumb: async () => null,
        online: false,
        fetchImpl: async () => {
          networkCalled = true;
          return makeFakeImageResponse();
        },
      }
    );
    assert.equal(networkCalled, false);
    assert.equal(offlineNoCache.source, 'placeholder');
    assert.equal(offlineNoCache.image, null);

    const offlineWithCache = await resolveGlassCoverImage(
      { id: 'off-2', domain: 'cinema', title: 'Cached Movie', coverUrl: tmdbUrl },
      {
        getManualCover: async () => null,
        getCachedThumb: async () => 'data:image/webp;base64,AAAA',
        online: false,
        decodeSource: async () => ({ width: 420, height: 630 }),
      }
    );
    assert.equal(offlineWithCache.source, 'codice_image_cache_v1');
    assert.equal(offlineWithCache.image?.width, 420);
  });

  it('6. Pages Function /api/image-proxy valida mesma origem, allowlist, redirecionamentos, MIME e entrega imagem', async () => {
    const origin = 'https://omniprism.pages.dev';
    const makeReq = (target, { method = 'GET', reqOrigin = origin } = {}) =>
      new Request(
        `${origin}/api/image-proxy${target !== null ? `?url=${encodeURIComponent(target)}` : ''}`,
        {
          method,
          headers: reqOrigin ? { Origin: reqOrigin } : {},
        }
      );

    // 405 POST
    const res405 = await handleImageProxyRequest({
      request: makeReq('https://image.tmdb.org/t/p/w500/a.jpg', { method: 'POST' }),
    });
    assert.equal(res405.status, 405);

    // 403 cross-origin
    const resCrossOrigin = await handleImageProxyRequest({
      request: makeReq('https://image.tmdb.org/t/p/w500/a.jpg', {
        reqOrigin: 'https://attacker.example',
      }),
    });
    assert.equal(resCrossOrigin.status, 403);

    // 403 host proibido (SSRF)
    const resForbiddenHost = await handleImageProxyRequest({
      request: makeReq('https://evil.example.com/payload.jpg'),
    });
    assert.equal(resForbiddenHost.status, 403);

    // 403 redirecionamento para host fora da allowlist
    const resBadRedirect = await handleImageProxyRequest(
      { request: makeReq('https://image.tmdb.org/t/p/w500/redirect.jpg') },
      {
        fetchImpl: async () =>
          new Response(null, {
            status: 302,
            headers: { Location: 'https://169.254.169.254/latest/meta-data/' },
          }),
      }
    );
    assert.equal(resBadRedirect.status, 403);

    // 415 bloqueia SVG
    const resSvg = await handleImageProxyRequest(
      { request: makeReq('https://image.tmdb.org/t/p/w500/xss.svg') },
      {
        fetchImpl: async () =>
          new Response('<svg/>', {
            status: 200,
            headers: { 'Content-Type': 'image/svg+xml' },
          }),
      }
    );
    assert.equal(resSvg.status, 415);

    // 200 sucesso para TMDB / RAWG / IGDB
    const resOk = await handleImageProxyRequest(
      { request: makeReq('https://images.igdb.com/igdb/image/upload/t_cover_big/co2lbd.jpg') },
      {
        fetchImpl: async () => makeFakeImageResponse(makeFakePngBlob(), 'image/png'),
      }
    );
    assert.equal(resOk.status, 200);
    assert.equal(resOk.headers.get('content-type'), 'image/png');
    assert.equal(resOk.headers.get('cross-origin-resource-policy'), 'same-origin');
    const buf = await resOk.arrayBuffer();
    assert.ok(buf.byteLength > 0);
  });
});
