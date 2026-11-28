import fs from 'node:fs/promises';
import path from 'node:path';
import { findForbiddenEmojisOrSymbols } from '../src/lib/emojiCheck.js';

const ROOT_DIR = process.cwd();

const HEX_ALLOWLIST_FILES = new Set([
  'src/design/tokens.css',
  'src/design/native-tokens.css',
  'src/index.css',
  'src/utils/themeTokens.js',
  'src/data/themePresets.js',
  'src/data/mockData.js',
  'src/config/domainConfig.js',
  'src/hooks/useTheme.js',
  'src/hooks/useAiConfig.js',
  'src/services/cinemaApi.js',
  'src/utils/editorialCardGenerator.js',
  'src/utils/qrCodeSvg.js',
  'src/graphics/posterGenerator.js',
  'src/graphics/dominantColor.js',
  'src/graphics/SpineRenderer.jsx',
]);

async function walkSrc(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const out = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await walkSrc(full)));
    } else if (/\.(js|jsx|css)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const files = await walkSrc(path.join(ROOT_DIR, 'src'));
const errors = [];
const warnings = [];

const secretRegex = /service_role|sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}/;
const aiGradientRegex =
  /(?:from-(?:purple|violet|fuchsia|pink)-\d+.*to-(?:pink|rose|blue|cyan|indigo)-\d+|bg-clip-text\s+text-transparent)/;
const loremRegex = /\blorem\s+ipsum\b/i;

for (const file of files) {
  const rel = path.relative(ROOT_DIR, file).replace(/\\/g, '/');
  const content = await fs.readFile(file, 'utf8');
  const lines = content.split('\n');

  const violations = findForbiddenEmojisOrSymbols(content);
  if (violations.length > 0) {
    errors.push(
      `${rel}: contém caractere emoji ou símbolo de texto proibido (R1: ${violations.map((v) => v.char).join(', ')})`
    );
  }

  if (secretRegex.test(content)) {
    errors.push(`${rel}: contém padrão de chave secreta proibida`);
  }

  if (/dangerouslySetInnerHTML/.test(content)) {
    errors.push(`${rel}: uso de dangerouslySetInnerHTML proibido`);
  }

  if (/\bconsole\.log\s*\(/.test(content)) {
    errors.push(`${rel}: contém console.log residual`);
  }

  if (aiGradientRegex.test(content)) {
    errors.push(`${rel}: contém gradiente típico genérico ou bg-clip-text proibido`);
  }

  if (loremRegex.test(content)) {
    errors.push(`${rel}: contém texto Lorem ipsum`);
  }

  // Checa box-shadow colorido saturado com blur > 20px em CSS
  if (rel.endsWith('.css')) {
    lines.forEach((line, idx) => {
      const shadowMatch = line.match(
        /box-shadow[^;]*?(rgba?\([^)]+\)|#[0-9A-Fa-f]{3,8}|var\(--accent[^)]*\))[^;]*?(\d+)px/
      );
      if (shadowMatch) {
        const blur = Number(shadowMatch[2]);
        if (blur > 20 && !/0,\s*0,\s*0|30,\s*27,\s*46/.test(shadowMatch[1])) {
          errors.push(`${rel}:${idx + 1}: box-shadow colorido com blur ${blur}px (> 20px)`);
        }
      }
    });
  }

  // Regras exclusivas da camada nativa (Fase 3A — somente src/components/native/)
  if (rel.startsWith('src/components/native/')) {
    // 1. Sem input numerico cru (use NativeStepper)
    if (/<input\b[^>]*\btype\s*=\s*["'{`]*number\b/i.test(content)) {
      errors.push(
        `${rel}: uso de <input type="number"> cru proibido em src/components/native/ (use NativeStepper)`
      );
    }

    // 2. Sem gradiente decorativo
    if (
      /(?:bg-gradient-to-|bg-linear-to-|linear-gradient\s*\(|radial-gradient\s*\(|conic-gradient\s*\()/i.test(
        content
      )
    ) {
      errors.push(`${rel}: gradiente decorativo proibido em src/components/native/`);
    }

    // 3. Translucidez (backdrop-filter/backdrop-blur) permitida somente em barra de abas e cabecalhos fixos
    const isChromeFile =
      rel.endsWith('/NativeLargeTitleHeader.jsx') || rel.endsWith('/NativeTabBar.jsx');
    if (!isChromeFile && /\bbackdrop-(?:blur|filter)\b/.test(content)) {
      errors.push(
        `${rel}: translucidez (backdrop-blur/backdrop-filter) permitida somente em NativeLargeTitleHeader e NativeTabBar`
      );
    }

    // 4. Alvos de toque >= 44px em controles interativos
    if (rel.endsWith('.jsx')) {
      const interactiveTagRegex =
        /<(?:button|a)\b[^>]*>|<[a-zA-Z0-9]+\b[^>]*\brole\s*=\s*["'](?:button|tab|menuitem|switch)["'][^>]*>/g;
      const interactiveTags = content.match(interactiveTagRegex) || [];
      if (interactiveTags.length > 0) {
        const hasTouchTargetGuarantee =
          /min-h-\[(?:4[4-9]|[5-9]\d|\d{3,})px\]|min-h-11|min-h-12|\bh-11\b|\bh-12\b|native-touch-target|--native-touch-min/.test(
            content
          );
        if (!hasTouchTargetGuarantee) {
          errors.push(
            `${rel}: controles interativos em src/components/native/ devem garantir alvo >= 44px`
          );
        }

        interactiveTags.forEach((tag) => {
          const undersizedHeight =
            /\bmin-h-\[(?:[1-3]?\d|4[0-3])px\]|\bh-\[(?:[1-3]?\d|4[0-3])px\]/.test(tag) ||
            (/\bh-(?:[5-9]|10)\b/.test(tag) &&
              !/min-h-\[(?:4[4-9]|[5-9]\d)px\]|native-touch-target/.test(tag));
          if (undersizedHeight) {
            errors.push(
              `${rel}: alvo interativo menor que 44px detectado em src/components/native/`
            );
          }
        });
      }
    }
  }

  // Checa excesso de cores hex soltas fora dos arquivos de tokens/gráficos
  if (!HEX_ALLOWLIST_FILES.has(rel)) {
    const hexMatches = content.match(/#[0-9A-Fa-f]{3,6}\b/g) || [];
    if (hexMatches.length > 8) {
      warnings.push(`${rel}: ${hexMatches.length} cores hex inline (prefira tokens)`);
    }
  }
}

if (warnings.length > 0) {
  console.warn('Avisos de design (não bloqueantes):');
  warnings.forEach((w) => console.warn(` - ${w}`));
}

if (errors.length > 0) {
  console.error('FALHAS DE VALIDAÇÃO DE DESIGN:');
  errors.forEach((e) => console.error(` - ${e}`));
  process.exit(1);
}

console.log(`Design validator aprovado em ${files.length} arquivos de src/.`);
