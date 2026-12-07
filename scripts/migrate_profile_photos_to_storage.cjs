/**
 * Migra todas as fotos de perfil de hidrantes em public/hidrantes/<ra>/<arquivo>
 * para o bucket 'hidrantes-perfil' no Supabase Storage e atualiza o campo fotoPerfil
 * nas planilhas (public/base-de-dados.xlsx e base-de-dados.xlsx) e no JSON/CSV oficial.
 */
const fs = require('fs');
const path = require('path');
const xlsx = require('xlsx');
const { execSync } = require('child_process');
const { createClient } = require('@supabase/supabase-js');

const ROOT = path.join(__dirname, '..');
const envPath = path.join(ROOT, '.env');
if (fs.existsSync(envPath)) {
  fs.readFileSync(envPath, 'utf8').split('\n').forEach(line => {
    const m = line.match(/^\s*([\w.-]+)\s*=\s*(.*)?\s*$/);
    if (m) process.env[m[1]] = (m[2] || '').trim().replace(/^['"]|['"]$/g, '');
  });
}

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://ixxgleaxmiffflsqaapc.supabase.co';
const SUPABASE_KEY = process.env.VITE_SUPABASE_ANON_KEY || 'sb_publishable_nfAn0i2h5mK-ku2LMuXTYQ_xmdWjNZm';
const BUCKET = 'hidrantes-perfil';
const PUBLIC_BASE = `${SUPABASE_URL}/storage/v1/object/public/${BUCKET}`;

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });

const HIDRANTES_DIR = path.join(ROOT, 'public', 'hidrantes');
const DB_PUBLIC = path.join(ROOT, 'public', 'base-de-dados.xlsx');
const DB_ROOT = path.join(ROOT, 'base-de-dados.xlsx');

function walkImages(dir, base = '') {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkImages(full, rel));
    } else if (/\.(jpe?g|png|webp)$/i.test(entry.name)) {
      results.push({ rel, full, name: entry.name });
    }
  }
  return results;
}

function getContentType(fileName) {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return 'image/jpeg';
}

async function main() {
  const files = walkImages(HIDRANTES_DIR);
  console.log(`Encontrados ${files.length} arquivos de imagem em public/hidrantes/.`);

  const CONCURRENCY = 12;
  let uploaded = 0;
  let failed = 0;
  const uploadedByNom = new Map();

  for (let i = 0; i < files.length; i += CONCURRENCY) {
    const batch = files.slice(i, i + CONCURRENCY);
    await Promise.all(batch.map(async (f) => {
      try {
        const buf = fs.readFileSync(f.full);
        const { error } = await supabase.storage
          .from(BUCKET)
          .upload(f.rel, buf, {
            contentType: getContentType(f.name),
            cacheControl: '31536000',
            upsert: true
          });
        if (error) {
          failed++;
          console.error(`Erro ao subir ${f.rel}: ${error.message}`);
          return;
        }
        uploaded++;
        if (!/_hd\.(jpe?g|png|webp)$/i.test(f.name)) {
          const nom = f.name.replace(/\.(jpe?g|png|webp)$/i, '').toUpperCase();
          uploadedByNom.set(nom, `${PUBLIC_BASE}/${f.rel}`);
        }
      } catch (err) {
        failed++;
        console.error(`Exceção em ${f.rel}: ${err.message}`);
      }
    }));
    if ((i + CONCURRENCY) % 120 === 0 || i + CONCURRENCY >= files.length) {
      console.log(`Progresso: ${Math.min(i + CONCURRENCY, files.length)}/${files.length} (OK: ${uploaded}, Falhas: ${failed})`);
    }
  }

  if (failed > 0) {
    console.error(`Abortando atualização das planilhas porque houve ${failed} falhas no upload.`);
    process.exit(1);
  }

  console.log('Atualizando planilhas public/base-de-dados.xlsx e base-de-dados.xlsx...');
  const wb = xlsx.readFile(DB_PUBLIC);
  const sheetName = wb.SheetNames[0];
  const rows = xlsx.utils.sheet_to_json(wb.Sheets[sheetName]);
  let updatedCount = 0;

  for (const row of rows) {
    const nom = String(row.nomHidrante || '').trim().toUpperCase();
    const cur = String(row.fotoPerfil || '').trim();
    if (uploadedByNom.has(nom)) {
      const nextUrl = uploadedByNom.get(nom);
      if (cur !== nextUrl) {
        row.fotoPerfil = nextUrl;
        updatedCount++;
      }
    } else if (cur.startsWith('/hidrantes/')) {
      row.fotoPerfil = `${PUBLIC_BASE}/${cur.slice('/hidrantes/'.length)}`;
      updatedCount++;
    }
  }

  const newWb = xlsx.utils.book_new();
  xlsx.utils.book_append_sheet(newWb, xlsx.utils.json_to_sheet(rows), sheetName);
  xlsx.writeFile(newWb, DB_PUBLIC);
  xlsx.writeFile(newWb, DB_ROOT);
  console.log(`Planilhas atualizadas (${updatedCount} registros com fotoPerfil migrado para Supabase Storage).`);

  console.log('Regerando public/hidrantes_df_oficial.json e .csv...');
  execSync('node scripts/export_clean_database.cjs', { stdio: 'inherit', cwd: ROOT });
  console.log('Migração concluída com sucesso!');
}

main().catch((err) => {
  console.error('Erro fatal na migração:', err);
  process.exit(1);
});
