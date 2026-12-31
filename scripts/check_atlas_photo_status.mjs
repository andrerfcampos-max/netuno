// Autoteste da situação da foto dos hidrantes Atlas. Uso: node scripts/check_atlas_photo_status.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createServer } from 'vite';

const vite = await createServer({ server: { middlewareMode: true }, appType: 'custom', logLevel: 'error' });
const { getAtlasPhotoStatus } = await vite.ssrLoadModule('/src/utils/hydrantStatusUtils.js');
await vite.close();

const base = JSON.parse(fs.readFileSync('public/hidrantes_df_oficial.json', 'utf8'));
const { rejeitados } = JSON.parse(fs.readFileSync('public/hidrantes/relatorio_auditoria_sniper_atlas.json', 'utf8'));
const semCobertura = new Set(rejeitados.filter((r) => /^Rua ou localidade sem|^Panorama mais/.test(r.motivo)).map((r) => r.nom));

const total = {};
for (const h of base) {
  const s = getAtlasPhotoStatus(h);
  total[s] = (total[s] || 0) + 1;
  if (s) assert.equal(s, h.fotoPerfil ? 'visto' : semCobertura.has(h.nomHidrante) ? 'sem_cobertura' : 'nao_identificado', h.nomHidrante);
}
assert.equal(getAtlasPhotoStatus(null), null);
assert.equal(getAtlasPhotoStatus({ nomHidrante: 'SAM00011', flgAtivo: true }), null);
console.log('OK', total);
