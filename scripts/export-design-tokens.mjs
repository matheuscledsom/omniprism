import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const NATIVE_TOKENS_CSS_PATH = path.join(ROOT_DIR, 'src/design/native-tokens.css');
export const DESIGN_TOKENS_JSON_PATH = path.join(ROOT_DIR, 'docs/design-tokens.json');

function extractVarsFromBlock(blockText) {
  const vars = {};
  const regex = /(--native-[a-z0-9-]+)\s*:\s*([^;]+);/g;
  let match;
  while ((match = regex.exec(blockText)) !== null) {
    const name = match[1].trim();
    const value = match[2].replace(/\s+/g, ' ').trim();
    vars[name] = value;
  }
  return vars;
}

export function extractDesignTokensFromCss(cssText) {
  // Captura o bloco principal :root { ... } (antes dos overrides de media/light)
  const rootBlockMatch = cssText.match(/:root\s*\{([\s\S]*?)\n\s*\}/);
  const rootVars = extractVarsFromBlock(rootBlockMatch ? rootBlockMatch[1] : cssText);

  // Captura overrides do modo claro (white/sepia)
  const lightBlockMatch = cssText.match(
    /:root\[data-theme-style="white"\],\s*:root\[data-theme-style="sepia"\]\s*\{([\s\S]*?)\n\s*\}/
  );
  const lightVars = extractVarsFromBlock(lightBlockMatch ? lightBlockMatch[1] : '');

  const spacing = {};
  const radii = {};
  const motion = { durations: {}, easings: {} };
  const typography = {
    fontFamilies: {},
    scale: {},
  };
  const semanticColors = {
    surfaces: [],
    text: [],
    separators: [],
    accent: [],
    states: [],
    worlds: {
      dark: {},
      lightAndSepia: {},
    },
  };

  for (const [token, value] of Object.entries(rootVars)) {
    if (token.startsWith('--native-space-')) {
      spacing[token.replace('--native-space-', '')] = value;
    } else if (token.startsWith('--native-radius-')) {
      radii[token.replace('--native-radius-', '')] = value;
    } else if (token.startsWith('--native-dur-')) {
      motion.durations[token.replace('--native-dur-', '')] = value;
    } else if (token.startsWith('--native-ease-')) {
      motion.easings[token.replace('--native-ease-', '')] = value;
    } else if (token.startsWith('--native-font-')) {
      typography.fontFamilies[token.replace('--native-font-', '')] = value;
    } else if (token.startsWith('--native-type-')) {
      const rest = token.replace('--native-type-', '');
      const propMatch = rest.match(/^(.+)-(size|leading|weight|tracking)$/);
      if (propMatch) {
        const [, role, prop] = propMatch;
        if (!typography.scale[role]) typography.scale[role] = {};
        typography.scale[role][prop] = value;
      }
    } else if (token.startsWith('--native-surface-')) {
      semanticColors.surfaces.push(token);
    } else if (token.startsWith('--native-text-')) {
      semanticColors.text.push(token);
    } else if (token.startsWith('--native-separator') || token === '--native-focus-ring') {
      semanticColors.separators.push(token);
    } else if (token.startsWith('--native-accent')) {
      semanticColors.accent.push(token);
    } else if (
      token.startsWith('--native-danger') ||
      token.startsWith('--native-success') ||
      token.startsWith('--native-warning')
    ) {
      semanticColors.states.push(token);
    } else if (token.startsWith('--native-domain-')) {
      semanticColors.worlds.dark[token] = value;
    }
  }

  for (const [token, value] of Object.entries(lightVars)) {
    if (token.startsWith('--native-domain-')) {
      semanticColors.worlds.lightAndSepia[token] = value;
    }
  }

  return {
    name: 'OmniPrism Native Design Tokens',
    targetEcosystem: 'Omni OS',
    source: 'src/design/native-tokens.css',
    dividers: {
      hairline: rootVars['--native-divider-hairline'] || '0.5px',
      defaultWidth: rootVars['--native-divider-width'] || '1px',
    },
    touchTargetMin: rootVars['--native-touch-min'] || '44px',
    spacing,
    radii,
    typography,
    motion,
    semanticColors,
  };
}

export function exportDesignTokensFile({
  cssPath = NATIVE_TOKENS_CSS_PATH,
  outPath = DESIGN_TOKENS_JSON_PATH,
} = {}) {
  const cssText = fs.readFileSync(cssPath, 'utf8');
  const tokens = extractDesignTokensFromCss(cssText);
  fs.writeFileSync(outPath, `${JSON.stringify(tokens, null, 2)}\n`, 'utf8');
  return tokens;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  exportDesignTokensFile();
  console.log(`Design tokens exportados para ${path.relative(ROOT_DIR, DESIGN_TOKENS_JSON_PATH)}.`);
}
