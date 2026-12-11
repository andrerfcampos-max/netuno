import React, { useState } from 'react';
import { X, Share2, Smartphone, Globe, Download, Copy, Check, MessageCircle, Laptop } from 'lucide-react';
import { toast } from 'react-toastify';

const APP_WEB_URL = 'https://netuno-eight.vercel.app/';
const APP_APK_URL = 'https://netuno-eight.vercel.app/downloads/Netuno-SEI.apk';

export default function ShareAppModal({ isOpen, onClose }) {
  const [copiedKey, setCopiedKey] = useState(null);

  if (!isOpen) return null;

  const handleCopy = async (text, key, label) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(`${label} copiado!`);
      setTimeout(() => setCopiedKey(null), 2200);
    } catch (_) {
      toast.error('Não foi possível copiar automaticamente.');
    }
  };

  const handleWhatsApp = (message) => {
    const url = `https://wa.me/?text=${encodeURIComponent(message)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 animate-fadeIn">
      <div className="bg-slate-900 border border-slate-700/80 rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Cabeçalho */}
        <div className="px-5 py-4 border-b border-slate-800 bg-slate-950/70 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-400">
              <Share2 size={18} />
            </div>
            <div>
              <h3 className="text-base font-bold text-white leading-tight">
                Compartilhar / Baixar App
              </h3>
              <p className="text-[11px] text-slate-400">
                Links oficiais de acesso e instalação do Netuno
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
            title="Fechar"
          >
            <X size={18} />
          </button>
        </div>

        {/* Conteúdo */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* 1. Netuno Web / PWA */}
          <div className="bg-slate-800/60 border border-slate-700/80 rounded-xl p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-cyan-300 font-bold text-sm">
                <Globe size={16} className="shrink-0" />
                <span>Netuno Web / PWA (Uso Geral)</span>
              </div>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 font-semibold">
                Android • iPhone • PC
              </span>
            </div>

            <p className="text-[11px] text-slate-300 leading-relaxed">
              Ideal para vistorias em campo. Ao abrir no Chrome (Android) ou Safari (iPhone → <em>Compartilhar</em> → <em>Adicionar à Tela de Início</em>), instala como aplicativo e atualiza sozinho.
            </p>

            <div className="bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-2 font-mono text-[11px] text-cyan-300 break-all select-all">
              {APP_WEB_URL}
            </div>

            <div className="flex flex-wrap gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => handleCopy(APP_WEB_URL, 'web', 'Link do Netuno Web')}
                className="flex-1 min-w-[130px] py-2 px-3 bg-slate-700 hover:bg-slate-600 text-white rounded-lg font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                {copiedKey === 'web' ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                <span>{copiedKey === 'web' ? 'Copiado!' : 'Copiar Link'}</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  handleWhatsApp(
                    `Acesse e instale o Netuno (Gestão de Hidrantes CBMDF):\n${APP_WEB_URL}\n\nNo celular, abra o link e toque em "Instalar aplicativo" ou "Adicionar à tela inicial".`
                  )
                }
                className="flex-1 min-w-[140px] py-2 px-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <MessageCircle size={14} />
                <span>Enviar no WhatsApp</span>
              </button>
            </div>
          </div>

          {/* 2. App Android Dedicado (Netuno-SEI.apk) */}
          <div className="bg-slate-800/60 border border-emerald-500/30 rounded-xl p-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-emerald-300 font-bold text-sm">
                <Smartphone size={16} className="shrink-0" />
                <span>App Android Dedicado (Netuno + SEI)</span>
              </div>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-semibold">
                APK Android
              </span>
            </div>

            <p className="text-[11px] text-slate-300 leading-relaxed">
              Para quem vai autuar processos no SEI diretamente pelo celular Android. Ao abrir o arquivo, autorize <em>"Instalar apps de fontes desconhecidas"</em>. O motor do SEI atualiza automaticamente pela rede.
            </p>

            <div className="bg-slate-950/80 border border-slate-800 rounded-lg px-3 py-2 font-mono text-[11px] text-emerald-300 break-all select-all">
              {APP_APK_URL}
            </div>

            <div className="flex flex-wrap gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => handleCopy(APP_APK_URL, 'apk', 'Link do APK')}
                className="flex-1 min-w-[115px] py-2 px-3 bg-slate-700 hover:bg-slate-600 text-white rounded-lg font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                {copiedKey === 'apk' ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                <span>{copiedKey === 'apk' ? 'Copiado!' : 'Copiar Link'}</span>
              </button>
              <a
                href="/downloads/Netuno-SEI.apk"
                download="Netuno-SEI.apk"
                className="flex-1 min-w-[115px] py-2 px-3 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg font-semibold flex items-center justify-center gap-1.5 transition-colors"
              >
                <Download size={14} />
                <span>Baixar APK</span>
              </a>
              <button
                type="button"
                onClick={() =>
                  handleWhatsApp(
                    `Baixe o aplicativo Android Netuno-SEI (com automação do SEI integrada):\n${APP_APK_URL}\n\nAo abrir o arquivo no Android, autorize "Instalar apps desconhecidos".`
                  )
                }
                className="flex-1 min-w-[135px] py-2 px-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <MessageCircle size={14} />
                <span>WhatsApp</span>
              </button>
            </div>
          </div>

          {/* 3. Extensão Chrome/Edge */}
          <div className="bg-slate-800/40 border border-slate-700/60 rounded-xl p-3.5 flex items-start gap-2.5">
            <Laptop size={16} className="text-slate-400 shrink-0 mt-0.5" />
            <div className="text-[11px] text-slate-300 leading-relaxed">
              <strong className="text-white">Automação SEI no Computador (Chrome/Edge):</strong> envie a pasta <code className="text-cyan-300 font-mono">netuno-sei-extension</code> compactada (<code className="font-mono">.zip</code>) e carregue em <code className="text-cyan-300 font-mono">chrome://extensions/</code> com o <em>Modo do desenvolvedor</em> ativo.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
