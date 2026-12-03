import { useState, useMemo } from 'react';
import { X, Sparkles, Loader2, ImagePlus, Trash2, CheckCircle2, AlertTriangle, Info, XCircle, ChevronLeft } from 'lucide-react';
import { PROBLEMAS_OFICIAIS } from '../utils/problemUtils';
import {
  buildReviewItems, validateItemForCommit, getMotivoInoperante, buildProblemList, hasInspectionOnDate,
  listRegionPrefixes,
  Q1_OPTIONS, Q2_OPTIONS, Q3_OPTIONS, Q4_OPTIONS
} from '../utils/batchInspectionCore';

const MAX_SIDE = 1600;
const MAX_TOTAL_BYTES = 3.6 * 1024 * 1024; // margem abaixo do limite de 4,5MB da Vercel

const MAX_RAW_BYTES = 1.5 * 1024 * 1024; // fallback: envia o arquivo original se a compressão falhar
const REQUEST_TIMEOUT_MS = 70 * 1000; // o celular nunca fica "Interpretando..." para sempre
const CONCURRENCY = 3;

/** Executa as tarefas com no máximo `limit` simultâneas, preservando a ordem dos resultados. */
const runPool = async (tasks, limit, onDone) => {
  const results = new Array(tasks.length);
  let next = 0;
  const worker = async () => {
    while (next < tasks.length) {
      const i = next++;
      try { results[i] = { ok: true, value: await tasks[i]() }; } catch (e) { results[i] = { ok: false, error: e }; }
      onDone?.();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker));
  return results;
};

const readAsDataUrl = (blob) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onerror = () => reject(new Error('Falha ao ler imagem'));
  reader.onload = () => resolve(reader.result);
  reader.readAsDataURL(blob);
});

const dataUrlBytes = (dataUrl) => Math.round((dataUrl.length - dataUrl.indexOf(',') - 1) * 0.75);

/** Decodifica a imagem: createImageBitmap (mais confiável no Android) ou <img> via object URL. */
const decodeImage = async (file) => {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file); } catch { /* fallback abaixo */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await (img.decode ? img.decode() : new Promise((res, rej) => { img.onload = res; img.onerror = rej; }));
    return img;
  } catch {
    throw new Error('Imagem inválida');
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
};

/** Detecta canvas "em branco" (todo preto ou cor única) — falha silenciosa de GPU/memória no celular. */
const isBlankCanvas = (canvas) => {
  try {
    const s = document.createElement('canvas');
    s.width = 32; s.height = 32;
    const ctx = s.getContext('2d');
    ctx.drawImage(canvas, 0, 0, 32, 32);
    const d = ctx.getImageData(0, 0, 32, 32).data;
    let min = 255, max = 0;
    for (let i = 0; i < d.length; i += 4) {
      const v = (d[i] + d[i + 1] + d[i + 2]) / 3;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return max - min < 4;
  } catch {
    return false;
  }
};

/** Comprime imagem no celular: lado máximo 1600px, JPEG ~0.8. Se o resultado sair em branco, usa o original. */
const compressImage = async (file, quality = 0.8) => {
  const rawFallback = async () => {
    const mimeType = /^image\/(jpeg|png|webp)$/.test(file.type) ? file.type : null;
    if (!mimeType || file.size > MAX_RAW_BYTES) {
      throw new Error(`Não foi possível processar "${file.name}" neste aparelho. Tente outro print ou cole o texto.`);
    }
    const dataUrl = await readAsDataUrl(file);
    return { name: file.name, dataUrl, mimeType, bytes: dataUrlBytes(dataUrl) };
  };

  let src;
  try { src = await decodeImage(file); } catch { return rawFallback(); }
  const w = src.width, h = src.height;
  if (!w || !h) return rawFallback();
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; // PNG com transparência não vira preto no JPEG
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(src, 0, 0, canvas.width, canvas.height);
  if (typeof src.close === 'function') src.close();

  if (isBlankCanvas(canvas)) return rawFallback();
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  if (!dataUrl.startsWith('data:image/jpeg')) return rawFallback();
  return { name: file.name, dataUrl, mimeType: 'image/jpeg', bytes: dataUrlBytes(dataUrl) };
};

const alertStyle = {
  error: 'bg-red-950/50 border-red-500/40 text-red-300',
  warn: 'bg-amber-950/40 border-amber-500/40 text-amber-300',
  info: 'bg-sky-950/40 border-sky-500/30 text-sky-300'
};
const AlertIcon = ({ level }) => level === 'error' ? <XCircle size={13} className="shrink-0 mt-0.5" /> : level === 'warn' ? <AlertTriangle size={13} className="shrink-0 mt-0.5" /> : <Info size={13} className="shrink-0 mt-0.5" />;

const Select = ({ label, value, options, onChange }) => (
  <label className="flex flex-col gap-0.5 text-[11px] text-slate-400">
    {label}
    <select value={value || ''} onChange={e => onChange(e.target.value)} className="bg-slate-800 border border-slate-600 rounded-lg px-2 py-1.5 text-xs text-slate-100">
      {options.map(o => <option key={o} value={o}>{o}</option>)}
    </select>
  </label>
);

export default function BatchInspectionModal({ isOpen, onClose, hidrantes = [], currentUser, onCommit }) {
  const [step, setStep] = useState('input'); // input | review | done
  const [text, setText] = useState('');
  const [images, setImages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [items, setItems] = useState([]);
  const [avisosIA, setAvisosIA] = useState('');
  const [result, setResult] = useState(null);
  const [extraction, setExtraction] = useState(null);
  const [regiaoPrefix, setRegiaoPrefix] = useState(''); // '' = automático (cabeçalho/contexto)
  const [progress, setProgress] = useState('');
  const [partialFailures, setPartialFailures] = useState([]);

  const regions = useMemo(() => listRegionPrefixes(hidrantes), [hidrantes]);

  const totalBytes = images.reduce((s, i) => s + i.bytes, 0);

  const summary = useMemo(() => {
    const isDup = (i) => i.hydrantIdx !== undefined && i.hydrantIdx !== null && hasInspectionOnDate(hidrantes[i.hydrantIdx], i.date);
    const included = items.filter(i => i.include);
    const withErrors = included.filter(i => validateItemForCommit(i).length > 0);
    return {
      total: items.length,
      included: included.length,
      withErrors: withErrors.length,
      duplicates: items.filter(isDup).length,
      includedDuplicates: included.filter(isDup)
    };
  }, [items, hidrantes]);

  if (!isOpen || currentUser?.role !== 'admin') return null;

  const handleAddImages = async (fileList) => {
    setError('');
    const files = Array.from(fileList || []).slice(0, 10 - images.length);
    const out = [];
    for (const f of files) {
      try {
        let c = await compressImage(f, 0.8);
        if (c.mimeType === 'image/jpeg' && c.bytes > 900 * 1024) c = await compressImage(f, 0.6);
        out.push(c);
      } catch (e) { setError(e.message); }
    }
    const merged = [...images, ...out];
    if (merged.reduce((s, i) => s + i.bytes, 0) > MAX_TOTAL_BYTES) {
      setError('As imagens ultrapassam o limite de envio (~3,6 MB). Envie menos prints por vez.');
      return;
    }
    setImages(merged);
  };

  const callInterpret = async (payload) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
    try {
      const resp = await fetch('/api/vistorias/interpretar', {
        method: 'POST',
        signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'x-netuno-matricula': String(currentUser?.matricula || '') },
        body: JSON.stringify(payload)
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(data.error || (resp.status === 504 ? 'Tempo esgotado no servidor (504)' : `Erro HTTP ${resp.status}`));
      return data.extraction || { lotes: [] };
    } catch (e) {
      if (e?.name === 'AbortError') throw new Error('Tempo esgotado (sem resposta em 70s)');
      throw e;
    } finally {
      clearTimeout(timer);
    }
  };

  const rebuild = (ext, prefix) => buildReviewItems(ext, hidrantes, { regiaoPrefix: prefix });

  const handleInterpret = async () => {
    setError('');
    setPartialFailures([]);
    if (!text.trim() && images.length === 0) { setError('Cole o texto das vistorias ou anexe prints.'); return; }
    setLoading(true);
    try {
      try { localStorage.removeItem('netuno_batch_admin_code'); } catch { /* ignore */ }
      // Uma requisição por foto: cada folha manuscrita leva ~20-40s na IA; juntas estouravam o limite (HTTP 504).
      // O texto digitado vai como CONTEXTO de cada foto (região, vistoriador) e só é extraído à parte se tiver vistorias.
      const jobs = [];
      const textHasItems = /\d/.test(text);
      if (text.trim() && (images.length === 0 || textHasItems)) jobs.push({ label: 'Texto', payload: { text, images: [] } });
      images.forEach((img, i) => jobs.push({
        label: `Foto ${i + 1}`,
        payload: { text: '', contexto: text, images: [{ mimeType: img.mimeType || 'image/jpeg', data: img.dataUrl }] }
      }));
      let done = 0;
      setProgress(`0/${jobs.length}`);
      const results = await runPool(jobs.map(j => () => callInterpret(j.payload).catch((e) => (/demorou demais|Tempo esgotado/i.test(e?.message || '') ? callInterpret(j.payload) : Promise.reject(e)))), CONCURRENCY, () => { done += 1; setProgress(`${done}/${jobs.length}`); });

      const merged = { lotes: [], avisos: '', regiao: '' };
      const avisos = [];
      const failures = [];
      results.forEach((r, i) => {
        const label = jobs[i].label;
        if (!r.ok) { failures.push(`${label}: ${r.error.message}`); return; }
        const ext = r.value;
        (ext.lotes || []).forEach(l => merged.lotes.push({ ...l, origem: label, regiao: l.regiao || ext.regiao || '' }));
        if (ext.regiao && !merged.regiao) merged.regiao = ext.regiao;
        if (ext.avisos) avisos.push(jobs.length > 1 ? `${label}: ${ext.avisos}` : ext.avisos);
      });
      merged.avisos = avisos.join('\n');
      if (failures.length === jobs.length) throw new Error(failures.join(' · '));

      const built = rebuild(merged, regiaoPrefix);
      if (built.length === 0) {
        throw new Error(failures.length ? `Nada identificado. Falhas: ${failures.join(' · ')}` : (!text.trim() && images.length > 0
          ? 'Nenhuma vistoria identificada nas imagens. Confira se a miniatura mostra o print legível, ou cole o texto do WhatsApp.'
          : 'Nenhuma vistoria identificada no conteúdo enviado.'));
      }
      setExtraction(merged);
      setItems(built);
      setAvisosIA(merged.avisos);
      setPartialFailures(failures);
      setStep('review');
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
      setProgress('');
    }
  };

  const handleRegionChange = (prefix) => {
    setRegiaoPrefix(prefix);
    if (extraction) setItems(rebuild(extraction, prefix));
  };

  const updateItem = (key, patch) => setItems(prev => prev.map(it => {
    if (it.key !== key) return it;
    const next = { ...it, ...patch };
    // Regra oficial: defeito inativador força INOPERANTE
    if (getMotivoInoperante(next)) next.status = 'INOPERANTE';
    next.q5 = next.status === 'OPERANTE' ? 'SIM' : next.status === 'INOPERANTE' ? 'NÃO' : null;
    return next;
  }));

  const handleConfirm = async () => {
    const toSave = items.filter(i => i.include);
    const blocking = toSave.map(i => ({ i, errs: validateItemForCommit(i) })).filter(x => x.errs.length);
    if (blocking.length) {
      setError(`Corrija ${blocking.length} item(ns) antes de gravar: ${blocking.slice(0, 3).map(b => `${b.i.code} (${b.errs[0]})`).join('; ')}`);
      return;
    }
    if (!toSave.length) { setError('Nenhum item selecionado para gravação.'); return; }
    const dups = summary.includedDuplicates;
    const dupMsg = dups.length
      ? `\n\nATENÇÃO: ${dups.length} já está(ão) cadastrada(s) nessa data e será(ão) SUBSTITUÍDA(S): ${dups.slice(0, 8).map(d => d.code).join(', ')}${dups.length > 8 ? '…' : ''}`
      : '';
    if (!window.confirm(`Confirmar o cadastro de ${toSave.length} vistoria(s) no banco de dados?${dupMsg}`)) return;
    setLoading(true);
    setError('');
    try {
      const r = await onCommit(toSave);
      setResult(r);
      setStep('done');
    } catch (e) {
      setError(`Falha ao gravar: ${e.message}`);
    } finally {
      setLoading(false);
    }
  };

  const reset = () => { setStep('input'); setText(''); setImages([]); setItems([]); setResult(null); setError(''); setAvisosIA(''); setExtraction(null); setPartialFailures([]); };

  const regionSelect = (
    <label className="flex flex-col gap-1 text-xs text-slate-400">
      Região dos códigos anotados só com número (ex: "45" → SUD00045)
      <select value={regiaoPrefix} onChange={e => handleRegionChange(e.target.value)}
        className="bg-slate-800 border border-slate-600 rounded-lg px-2 py-2 text-sm text-slate-100">
        <option value="">Automático (cabeçalho da folha / texto)</option>
        {regions.map(r => <option key={r.prefix} value={r.prefix}>{r.prefix} — {r.localidade} ({r.count})</option>)}
      </select>
    </label>
  );

  return (
    <div className="fixed inset-0 z-[9999] bg-black/80 backdrop-blur-sm flex items-stretch sm:items-center justify-center sm:p-4">
      <div className="bg-slate-900 border border-slate-700 sm:rounded-2xl w-full max-w-3xl flex flex-col max-h-full sm:max-h-[92vh] text-slate-100 shadow-2xl">
        {/* Cabeçalho */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-700 shrink-0">
          {step === 'review' && (
            <button type="button" onClick={() => setStep('input')} className="p-1.5 rounded-lg hover:bg-slate-800" title="Voltar"><ChevronLeft size={18} /></button>
          )}
          <div className="w-9 h-9 rounded-xl bg-violet-950/50 border border-violet-500/40 flex items-center justify-center text-violet-300"><Sparkles size={18} /></div>
          <div className="flex-1 min-w-0">
            <h2 className="font-bold text-base leading-tight">Vistorias em Lote (IA)</h2>
            <p className="text-[11px] text-slate-400">
              {step === 'input' && 'Cole o texto do WhatsApp ou anexe prints — a IA organiza, você confere.'}
              {step === 'review' && `${summary.included}/${summary.total} selecionadas · ${summary.withErrors} com pendência`}
              {step === 'done' && 'Cadastro concluído'}
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-2 rounded-lg hover:bg-slate-800" title="Fechar"><X size={18} /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
          {error && (
            <div className="flex gap-2 items-start text-xs p-2.5 rounded-lg border bg-red-950/50 border-red-500/40 text-red-300"><XCircle size={14} className="shrink-0 mt-0.5" />{error}</div>
          )}

          {step === 'input' && (
            <>
              <label className="flex flex-col gap-1 text-xs text-slate-400">
                Texto das vistorias
                <textarea value={text} onChange={e => setText(e.target.value)} rows={10}
                  className="bg-slate-800 border border-slate-600 rounded-lg px-3 py-2 text-sm text-slate-100 font-mono"
                  placeholder={'[18:52, 23/11/2026] Honorato: Hidrantes TAG 00135 operante falta luva\n[18:55, 23/11/2026] Honorato: TAG 00137 inoperante caixa lacrada\n...\nSgt Honorato sgt Freitas sgt Santiago pttc\nData 23/11/2026'} />
              </label>
              <div className="flex flex-col gap-2">
                <label className="flex items-center justify-center gap-2 py-2.5 rounded-xl border border-dashed border-slate-600 hover:border-violet-500/60 text-sm text-slate-300 cursor-pointer">
                  <ImagePlus size={16} /> Anexar fotos / prints ({images.length}/10)
                  <input type="file" accept="image/*" multiple className="hidden" onChange={e => { handleAddImages(e.target.files); e.target.value = ''; }} />
                </label>
                {images.length > 0 && (
                  <div className="grid grid-cols-4 sm:grid-cols-6 gap-2">
                    {images.map((img, i) => (
                      <div key={i} className="relative aspect-square rounded-lg overflow-hidden border border-slate-700">
                        <img src={img.dataUrl} alt={img.name} className="w-full h-full object-cover" />
                        <button type="button" onClick={() => setImages(images.filter((_, j) => j !== i))} className="absolute top-1 right-1 bg-black/70 rounded p-1 text-red-300"><Trash2 size={12} /></button>
                      </div>
                    ))}
                  </div>
                )}
                {images.length > 0 && <p className="text-[11px] text-slate-500">Tamanho total: {(totalBytes / 1024 / 1024).toFixed(2)} MB</p>}
              </div>
              {regionSelect}
            </>
          )}

          {step === 'review' && (
            <>
              {regionSelect}
              {partialFailures.length > 0 && (
                <div className={`flex gap-2 text-xs p-2.5 rounded-lg border ${alertStyle.error}`}>
                  <XCircle size={14} className="shrink-0 mt-0.5" />
                  <span>Não foi possível ler: {partialFailures.join(' · ')}. Volte e reenvie só essa(s) foto(s).</span>
                </div>
              )}
              {summary.duplicates > 0 && (
                <div className={`flex gap-2 text-xs p-2.5 rounded-lg border ${alertStyle.warn}`}>
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  {summary.duplicates === summary.total
                    ? `Todas as ${summary.total} vistorias já estão cadastradas nessas datas — nada novo para gravar.`
                    : `${summary.duplicates} de ${summary.total} vistoria(s) já estão cadastradas nessa data e foram desmarcadas.`}
                </div>
              )}
              {avisosIA && <div className="flex gap-2 text-xs p-2.5 rounded-lg border bg-sky-950/40 border-sky-500/30 text-sky-300 whitespace-pre-line"><Info size={14} className="shrink-0 mt-0.5" />IA: {avisosIA}</div>}
              {items.map(it => {
                const errs = it.include ? validateItemForCommit(it) : [];
                const motivo = getMotivoInoperante(it);
                return (
                  <div key={it.key} className={`rounded-xl border p-3 flex flex-col gap-2 ${!it.include ? 'opacity-50 border-slate-800' : errs.length ? 'border-red-500/50 bg-red-950/10' : 'border-slate-700 bg-slate-800/30'}`}>
                    <div className="flex items-center gap-2">
                      <input type="checkbox" checked={it.include} onChange={e => updateItem(it.key, { include: e.target.checked })} className="w-4 h-4 accent-violet-500" />
                      <div className="flex-1 min-w-0">
                        <div className="font-bold text-sm">{it.code || it.codigoOriginal}</div>
                        <div className="text-[11px] text-slate-400 truncate">{it.hydrantLabel || 'Fora da base'}{it.local ? ` · ${it.local}` : ''} · “{it.relato}”</div>
                      </div>
                      <div className="flex rounded-lg overflow-hidden border border-slate-600 text-[11px] font-bold">
                        <button type="button" disabled={Boolean(motivo)} onClick={() => updateItem(it.key, { status: 'OPERANTE' })}
                          className={`px-2 py-1 ${it.status === 'OPERANTE' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-400'} disabled:opacity-40`}>OPER.</button>
                        <button type="button" onClick={() => updateItem(it.key, { status: 'INOPERANTE' })}
                          className={`px-2 py-1 ${it.status === 'INOPERANTE' ? 'bg-red-600 text-white' : 'bg-slate-800 text-slate-400'}`}>INOP.</button>
                      </div>
                    </div>

                    {it.alerts.map((a, i) => (
                      <div key={i} className={`flex gap-1.5 text-[11px] px-2 py-1 rounded-md border ${alertStyle[a.level]}`}><AlertIcon level={a.level} />{a.msg}</div>
                    ))}
                    {errs.map((e, i) => (
                      <div key={`e${i}`} className={`flex gap-1.5 text-[11px] px-2 py-1 rounded-md border ${alertStyle.error}`}><XCircle size={13} className="shrink-0 mt-0.5" />Impede gravação: {e}</div>
                    ))}

                    {it.include && (
                      <>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          <Select label="Q1 Luva" value={it.q1} options={Q1_OPTIONS} onChange={v => updateItem(it.key, { q1: v })} />
                          <Select label="Q2 Registro" value={it.q2} options={Q2_OPTIONS} onChange={v => updateItem(it.key, { q2: v })} />
                          <Select label="Q3 Tampa" value={it.q3} options={Q3_OPTIONS} onChange={v => updateItem(it.key, { q3: v })} />
                          <Select label="Q4 Tampões" value={it.q4} options={Q4_OPTIONS} onChange={v => updateItem(it.key, { q4: v })} />
                        </div>
                        <div className="flex flex-wrap gap-1.5 items-center">
                          {it.q6.map(p => (
                            <span key={p} className="text-[11px] bg-orange-950/50 border border-orange-500/40 text-orange-200 rounded-full pl-2 pr-1 py-0.5 flex items-center gap-1">
                              {p}<button type="button" onClick={() => updateItem(it.key, { q6: it.q6.filter(x => x !== p) })} className="hover:text-white"><X size={11} /></button>
                            </span>
                          ))}
                          <select value="" onChange={e => e.target.value && updateItem(it.key, { q6: [...it.q6, e.target.value] })}
                            className="bg-slate-800 border border-slate-600 rounded-lg px-2 py-1 text-[11px] text-slate-300 max-w-full">
                            <option value="">+ Defeito (lista oficial)</option>
                            {PROBLEMAS_OFICIAIS.filter(p => !it.q6.includes(p)).map(p => <option key={p} value={p}>{p}</option>)}
                          </select>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                          <label className="flex flex-col gap-0.5 text-[11px] text-slate-400">Data (dd/mm/aaaa)
                            <input value={it.date} onChange={e => updateItem(it.key, { date: e.target.value })} className="bg-slate-800 border border-slate-600 rounded-lg px-2 py-1.5 text-xs text-slate-100" />
                          </label>
                          <label className="flex flex-col gap-0.5 text-[11px] text-slate-400">Vistoriador
                            <input value={it.vistoriadorNome} onChange={e => updateItem(it.key, { vistoriadorNome: e.target.value })} className="bg-slate-800 border border-slate-600 rounded-lg px-2 py-1.5 text-xs text-slate-100" />
                          </label>
                          <label className="flex flex-col gap-0.5 text-[11px] text-slate-400">Equipe
                            <input value={it.equipeVistoria} onChange={e => updateItem(it.key, { equipeVistoria: e.target.value })} className="bg-slate-800 border border-slate-600 rounded-lg px-2 py-1.5 text-xs text-slate-100" />
                          </label>
                        </div>
                        <label className="flex flex-col gap-0.5 text-[11px] text-slate-400">Observação (Q7)
                          <input value={it.q7} onChange={e => updateItem(it.key, { q7: e.target.value })} className="bg-slate-800 border border-slate-600 rounded-lg px-2 py-1.5 text-xs text-slate-100" />
                        </label>
                        <p className="text-[10px] text-slate-500">Será gravado: {buildProblemList(it) || 'Sem defeitos'}</p>
                      </>
                    )}
                  </div>
                );
              })}
            </>
          )}

          {step === 'done' && result && (
            <div className="flex flex-col items-center text-center gap-3 py-6">
              <CheckCircle2 size={44} className="text-emerald-400" />
              <h3 className="font-bold text-lg">{result.saved} vistoria(s) cadastrada(s)</h3>
              <p className="text-sm text-slate-400">
                {result.hydrants} hidrante(s) atualizados · {result.missionsUpdated} missão(ões) com andamento atualizado
              </p>
              {result.missionLines?.length > 0 && (
                <ul className="text-xs text-slate-300">{result.missionLines.map(l => <li key={l}>🎯 {l}</li>)}</ul>
              )}
            </div>
          )}
        </div>

        {/* Rodapé */}
        <div className="p-3 border-t border-slate-700 shrink-0 flex gap-2">
          {step === 'input' && (
            <button type="button" onClick={handleInterpret} disabled={loading}
              className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-60 font-bold text-sm">
              {loading ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />} {loading ? `Interpretando${progress ? ` ${progress}` : ''}...` : 'Interpretar com IA'}
            </button>
          )}
          {step === 'review' && (
            <button type="button" onClick={handleConfirm} disabled={loading || summary.included === 0}
              className="flex-1 flex items-center justify-center gap-2 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 font-bold text-sm">
              {loading ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />} Confirmar e cadastrar ({summary.included})
            </button>
          )}
          {step === 'done' && (
            <>
              <button type="button" onClick={reset} className="flex-1 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 font-bold text-sm">Novo lote</button>
              <button type="button" onClick={onClose} className="flex-1 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 font-bold text-sm">Fechar</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
