import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import {
  Bug,
  Camera,
  CheckCircle2,
  CloudOff,
  Download,
  FileText,
  HelpCircle,
  Loader2,
  MessageSquarePlus,
  Mic,
  Paperclip,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Trash2,
  WifiOff,
  X,
  ZoomIn,
} from 'lucide-react';
import {
  addDevFeedbackReply,
  createDevFeedback,
  enqueueOfflineFeedback,
  fetchDevFeedbacks,
  flushOfflineFeedbackOutbox,
  getOfflineFeedbackOutbox,
  loadCachedFeedbacks,
  updateDevFeedbackStatus,
  uploadFeedbackAttachment,
} from '../services/devFeedbackService';

const SENDER_PROFILE_KEY = 'netuno_feedback_sender_v1';

const CATEGORY_OPTIONS = [
  {
    id: 'bug',
    label: 'Erro / Ajuste',
    icon: Bug,
    badge: 'bg-rose-950/60 text-rose-300 border-rose-500/40',
  },
  {
    id: 'improvement',
    label: 'Sugestão',
    icon: Sparkles,
    badge: 'bg-sky-950/60 text-sky-300 border-sky-500/40',
  },
  {
    id: 'question',
    label: 'Dúvida',
    icon: HelpCircle,
    badge: 'bg-slate-800 text-slate-300 border-slate-600',
  },
];

const CATEGORY_MAP = {
  bug: { label: 'Erro / Ajuste', badge: 'bg-rose-950/60 text-rose-300 border-rose-500/40' },
  improvement: { label: 'Sugestão', badge: 'bg-sky-950/60 text-sky-300 border-sky-500/40' },
  data_correction: { label: 'Dados', badge: 'bg-amber-950/60 text-amber-300 border-amber-500/40' },
  question: { label: 'Dúvida', badge: 'bg-slate-800 text-slate-300 border-slate-600' },
};

const STATUS_META = {
  open: { label: 'Em aberto', badge: 'bg-amber-950/70 text-amber-300 border-amber-500/40' },
  in_progress: { label: 'Em correção', badge: 'bg-sky-950/70 text-sky-300 border-sky-500/40' },
  resolved: { label: 'Corrigido — Testar', badge: 'bg-emerald-950/70 text-emerald-300 border-emerald-500/50' },
  approved: { label: 'Aprovado', badge: 'bg-emerald-600 text-white border-emerald-500' },
  wont_fix: { label: 'Arquivado', badge: 'bg-slate-800 text-slate-400 border-slate-700' },
};

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function deriveTitle(text, hasAudio) {
  const firstLine = (text || '').trim().split(/\r?\n/)[0];
  if (firstLine) {
    return firstLine.length > 65 ? `${firstLine.slice(0, 62)}...` : firstLine;
  }
  return hasAudio ? 'Relato por áudio em campo' : 'Relato de campo';
}

function pickSupportedAudioMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/mp4',
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}

export default function DevFeedbackModal({
  isOpen,
  onClose,
  currentUser,
  selectedRA = '',
  activeMissionName = '',
  onResolvedCountChange,
}) {
  const [messages, setMessages] = useState(() => loadCachedFeedbacks());
  const [isLoading, setIsLoading] = useState(false);
  const [senderName, setSenderName] = useState('');
  const [category, setCategory] = useState('bug');
  const [description, setDescription] = useState('');
  const [pendingFiles, setPendingFiles] = useState([]);
  const [previewUrls, setPreviewUrls] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [outboxCount, setOutboxCount] = useState(() => getOfflineFeedbackOutbox().length);
  const [isFlushingOutbox, setIsFlushingOutbox] = useState(false);

  // Gravação de áudio estilo WhatsApp
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordedAudio, setRecordedAudio] = useState(null); // { file, url, duration }
  const mediaRecorderRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const audioChunksRef = useRef([]);
  const recordingTimerRef = useRef(null);
  const recordingCancelledRef = useRef(false);

  // Listagem, filtros e respostas
  const [statusFilter, setStatusFilter] = useState('all');
  const [replyDrafts, setReplyDrafts] = useState({});
  const [reopeningId, setReopeningId] = useState(null);
  const [reopenNote, setReopenNote] = useState('');
  const [lightboxImage, setLightboxImage] = useState(null);

  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(SENDER_PROFILE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed?.name) {
          setSenderName(parsed.name);
          return;
        }
      }
    } catch {
      // ignore
    }
    if (currentUser?.name) {
      setSenderName(currentUser.name);
    }
  }, [currentUser]);

  const loadMessages = useCallback(async () => {
    setIsLoading(true);
    try {
      const list = await fetchDevFeedbacks();
      setMessages(list);
      if (onResolvedCountChange) {
        onResolvedCountChange(list.filter((m) => m.status === 'resolved').length);
      }
    } catch {
      setMessages(loadCachedFeedbacks());
    } finally {
      setIsLoading(false);
    }
  }, [onResolvedCountChange]);

  const handleFlushOutbox = useCallback(async (silent = false) => {
    if (isFlushingOutbox) return;
    setIsFlushingOutbox(true);
    try {
      const res = await flushOfflineFeedbackOutbox();
      setOutboxCount(res.remaining);
      if (res.sent > 0) {
        toast.success(`${res.sent} relato(s) offline enviado(s) com sucesso!`);
        await loadMessages();
      } else if (!silent && res.remaining > 0) {
        toast.info('Ainda sem conexão para reenviar os relatos pendentes.');
      }
    } finally {
      setIsFlushingOutbox(false);
    }
  }, [isFlushingOutbox, loadMessages]);

  useEffect(() => {
    if (!isOpen) return;
    loadMessages();
    if (navigator.onLine && getOfflineFeedbackOutbox().length > 0) {
      handleFlushOutbox(true);
    }
  }, [isOpen, loadMessages, handleFlushOutbox]);

  useEffect(() => {
    const onOnline = () => {
      if (getOfflineFeedbackOutbox().length > 0) {
        handleFlushOutbox(true);
      }
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [handleFlushOutbox]);

  // Previews de imagens pendentes
  useEffect(() => {
    const urls = {};
    pendingFiles.forEach((f, idx) => {
      if (f.type.startsWith('image/')) {
        urls[idx] = URL.createObjectURL(f);
      }
    });
    setPreviewUrls(urls);
    return () => {
      Object.values(urls).forEach((u) => URL.revokeObjectURL(u));
    };
  }, [pendingFiles]);

  // Limpeza ao desmontar gravação
  useEffect(() => {
    return () => {
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (recordedAudio?.url) {
        URL.revokeObjectURL(recordedAudio.url);
      }
    };
  }, [recordedAudio]);

  const addFiles = (incoming) => {
    const list = Array.from(incoming || []);
    if (list.length === 0) return;
    setPendingFiles((prev) => [...prev, ...list].slice(0, 8));
  };

  const handlePaste = (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const pasted = [];
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) {
        const blob = items[i].getAsFile();
        if (blob) {
          const ext = items[i].type.split('/')[1] || 'png';
          pasted.push(
            new File([blob], `print-${Date.now()}.${ext}`, { type: items[i].type })
          );
        }
      }
    }
    if (pasted.length > 0) {
      addFiles(pasted);
      toast.info(`${pasted.length} print(s) colado(s)!`);
    }
  };

  const requestAndroidAudioPermission = () => {
    if (typeof window === 'undefined' || !window.NetunoAndroid?.requestAudioPermission) {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      let settled = false;
      const cleanup = () => {
        window.removeEventListener('netuno-audio-permission-result', onResult);
        clearTimeout(timer);
      };
      const onResult = (ev) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(Boolean(ev?.detail?.granted));
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(true);
      }, 20000);
      window.addEventListener('netuno-audio-permission-result', onResult);
      try {
        window.NetunoAndroid.requestAudioPermission();
      } catch {
        settled = true;
        cleanup();
        resolve(true);
      }
    });
  };

  const startRecording = async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      toast.error('Seu navegador não suporta gravação de áudio.');
      return;
    }
    const androidGranted = await requestAndroidAudioPermission();
    if (!androidGranted) {
      toast.error('Permissão do microfone negada no Android. Libere nas configurações do aplicativo.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const mimeType = pickSupportedAudioMime();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      audioChunksRef.current = [];
      recordingCancelledRef.current = false;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          audioChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        if (recordingTimerRef.current) {
          clearInterval(recordingTimerRef.current);
          recordingTimerRef.current = null;
        }
        setIsRecording(false);

        if (recordingCancelledRef.current || audioChunksRef.current.length === 0) {
          setRecordingSeconds(0);
          return;
        }

        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const ext = finalMime.includes('mp4') ? 'm4a' : finalMime.includes('ogg') ? 'ogg' : 'webm';
        const blob = new Blob(audioChunksRef.current, { type: finalMime });
        const file = new File([blob], `audio-campo-${Date.now()}.${ext}`, { type: finalMime });
        const url = URL.createObjectURL(blob);
        setRecordedAudio({ file, url, duration: recordingSeconds });
        setRecordingSeconds(0);
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecording(true);
      setRecordingSeconds(0);

      recordingTimerRef.current = setInterval(() => {
        setRecordingSeconds((prev) => {
          if (prev >= 119) {
            if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
              mediaRecorderRef.current.stop();
            }
            toast.info('Áudio atingiu o limite de 2 minutos.');
            return 120;
          }
          return prev + 1;
        });
      }, 1000);
    } catch (err) {
      const name = err?.name || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        toast.error('Permissão do microfone negada. Libere o acesso ao microfone nas configurações do app ou navegador.');
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        toast.error('Nenhum microfone encontrado neste dispositivo.');
      } else {
        toast.error('Não foi possível acessar o microfone. Verifique as permissões do aplicativo.');
      }
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
  };

  const cancelRecording = () => {
    recordingCancelledRef.current = true;
    if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
      mediaRecorderRef.current.stop();
    }
    if (recordedAudio?.url) URL.revokeObjectURL(recordedAudio.url);
    setRecordedAudio(null);
    setRecordingSeconds(0);
  };

  const buildPageContext = () => {
    const parts = [
      currentUser?.name ? `Usuário: ${currentUser.name} (${currentUser.role || 'campo'})` : '',
      selectedRA ? `RA: ${selectedRA}` : '',
      activeMissionName ? `Missão: ${activeMissionName}` : '',
      `Tela: ${window.innerWidth}x${window.innerHeight}`,
    ].filter(Boolean);
    return parts.join(' | ');
  };

  const handleSubmit = async () => {
    if (isRecording) {
      toast.info('Pare a gravação de áudio antes de enviar.');
      return;
    }
    if (!description.trim() && pendingFiles.length === 0 && !recordedAudio) {
      toast.warning('Escreva uma mensagem, grave um áudio ou anexe um print.');
      return;
    }

    setIsSubmitting(true);
    const finalName = senderName.trim() || currentUser?.name || 'Usuário de Campo';
    try {
      localStorage.setItem(
        SENDER_PROFILE_KEY,
        JSON.stringify({ name: finalName, role: currentUser?.role || 'campo' })
      );
    } catch {
      // ignore
    }

    const allFiles = [...pendingFiles, ...(recordedAudio ? [recordedAudio.file] : [])];
    const now = new Date().toISOString();
    const text =
      description.trim() ||
      (recordedAudio ? 'Relato enviado por áudio em campo.' : 'Print / arquivo enviado para análise.');

    const baseMsg = {
      id: `DEV-${Date.now().toString().slice(-6)}`,
      title: deriveTitle(description, Boolean(recordedAudio)),
      category,
      priority: 'medium',
      status: 'open',
      description: text,
      senderName: finalName,
      senderRole: currentUser?.role || 'Equipe / Campo',
      pageContext: buildPageContext(),
      attachments: [],
      replies: [],
      createdAt: now,
      updatedAt: now,
    };

    try {
      if (!navigator.onLine) {
        throw new Error('OFFLINE_OR_UNAVAILABLE');
      }
      const uploadedAttachments = [];
      for (const file of allFiles) {
        uploadedAttachments.push(await uploadFeedbackAttachment(file));
      }
      const created = await createDevFeedback({ ...baseMsg, attachments: uploadedAttachments });
      setMessages((prev) => [created, ...prev]);
      setDescription('');
      setPendingFiles([]);
      if (recordedAudio?.url) URL.revokeObjectURL(recordedAudio.url);
      setRecordedAudio(null);
      toast.success('Mensagem enviada ao desenvolvedor!');
    } catch (err) {
      const msgText = err instanceof Error ? err.message : '';
      if (msgText === 'OFFLINE_OR_UNAVAILABLE' || !navigator.onLine || msgText.includes('Failed to fetch')) {
        const count = await enqueueOfflineFeedback(baseMsg, allFiles);
        setOutboxCount(count);
        setDescription('');
        setPendingFiles([]);
        if (recordedAudio?.url) URL.revokeObjectURL(recordedAudio.url);
        setRecordedAudio(null);
        toast.info('Sem sinal agora — relato salvo na fila offline para envio automático.');
      } else {
        toast.error(msgText || 'Erro ao enviar mensagem.');
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleApprove = async (msg) => {
    try {
      const nextReplies = await addDevFeedbackReply(msg.id, msg.replies, {
        author: senderName.trim() || currentUser?.name || 'Usuário',
        role: 'tester',
        message: '✅ Testado em campo e aprovado!',
      });
      await updateDevFeedbackStatus(msg.id, 'approved', nextReplies);
      await loadMessages();
      toast.success('Correção aprovada!');
    } catch (err) {
      toast.error(err.message || 'Erro ao aprovar.');
    }
  };

  const handleReopen = async (msg) => {
    try {
      const note = reopenNote.trim() || 'Ainda precisa de ajuste após teste em campo.';
      const nextReplies = await addDevFeedbackReply(msg.id, msg.replies, {
        author: senderName.trim() || currentUser?.name || 'Usuário',
        role: 'tester',
        message: `🔄 Reaberto: ${note}`,
      });
      await updateDevFeedbackStatus(msg.id, 'open', nextReplies);
      setReopeningId(null);
      setReopenNote('');
      await loadMessages();
      toast.info('Relato reaberto para nova análise.');
    } catch (err) {
      toast.error(err.message || 'Erro ao reabrir.');
    }
  };

  const handleSendReply = async (msg) => {
    const text = (replyDrafts[msg.id] || '').trim();
    if (!text) return;
    try {
      await addDevFeedbackReply(msg.id, msg.replies, {
        author: senderName.trim() || currentUser?.name || 'Usuário',
        role: 'tester',
        message: text,
      });
      setReplyDrafts((prev) => ({ ...prev, [msg.id]: '' }));
      await loadMessages();
      toast.success('Comentário enviado.');
    } catch (err) {
      toast.error(err.message || 'Erro ao responder.');
    }
  };

  const filteredMessages = useMemo(() => {
    return messages.filter((m) => {
      if (statusFilter === 'pending') return m.status === 'open' || m.status === 'in_progress';
      if (statusFilter === 'resolved') return m.status === 'resolved';
      if (statusFilter === 'approved') return m.status === 'approved';
      return true;
    });
  }, [messages, statusFilter]);

  const resolvedCount = useMemo(
    () => messages.filter((m) => m.status === 'resolved').length,
    [messages]
  );

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[9999] bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
      <div className="w-full max-w-3xl max-h-[94vh] bg-slate-900 border border-slate-700/80 rounded-2xl shadow-2xl flex flex-col overflow-hidden text-slate-100">
        {/* Cabeçalho */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-800 bg-slate-900/95 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-950/70 border border-indigo-500/40 flex items-center justify-center text-indigo-400 shrink-0">
              <MessageSquarePlus size={18} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-white truncate">
                Mensagem ao Desenvolvedor
              </h2>
              <p className="text-[11px] text-slate-400 truncate">
                Reporte bugs, sugestões, prints ou áudio direto de campo
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={loadMessages}
              disabled={isLoading}
              title="Atualizar relatos"
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-colors cursor-pointer"
            >
              <RefreshCw size={15} className={isLoading ? 'animate-spin' : ''} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-colors cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Corpo rolável */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-4">
          {/* Banner de fila offline */}
          {outboxCount > 0 && (
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-950/50 border border-amber-500/40 text-amber-200 text-xs">
              <div className="flex items-center gap-2">
                {navigator.onLine ? <CloudOff size={15} /> : <WifiOff size={15} />}
                <span>
                  <strong>{outboxCount}</strong> relato(s) aguardando conexão na fila offline.
                </span>
              </div>
              <button
                type="button"
                onClick={() => handleFlushOutbox(false)}
                disabled={isFlushingOutbox}
                className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold text-[11px] cursor-pointer disabled:opacity-50"
              >
                {isFlushingOutbox ? 'Enviando...' : 'Reenviar agora'}
              </button>
            </div>
          )}

          {/* Formulário de Novo Relato */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer?.files?.length) addFiles(e.dataTransfer.files);
            }}
            className={`rounded-2xl border p-3 sm:p-4 space-y-3 transition-colors ${
              isDragging
                ? 'border-indigo-400 bg-indigo-950/30'
                : 'border-slate-700/80 bg-slate-800/50'
            }`}
          >
            {/* Identificação + Categoria */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <input
                type="text"
                value={senderName}
                onChange={(e) => setSenderName(e.target.value)}
                placeholder="Seu nome / posto (ex: Sgt Silva)"
                className="w-full sm:w-56 px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
              />
              <div className="flex flex-wrap gap-1.5">
                {CATEGORY_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const active = category === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setCategory(opt.id)}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border transition-all cursor-pointer ${
                        active
                          ? 'bg-indigo-600 text-white border-indigo-500 shadow-sm'
                          : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800'
                      }`}
                    >
                      <Icon size={13} />
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Caixa de texto + Microfone WhatsApp */}
            <div className="relative">
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                onPaste={handlePaste}
                placeholder="Descreva o que aconteceu, cole um print (Ctrl+V) ou clique no microfone para gravar um áudio..."
                className="w-full px-3 py-2.5 pr-12 rounded-xl bg-slate-900 border border-slate-700 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:border-indigo-500 resize-y"
              />
              <button
                type="button"
                onClick={isRecording ? stopRecording : startRecording}
                title={isRecording ? 'Parar gravação' : 'Gravar áudio explicando'}
                className={`absolute right-2.5 bottom-2.5 w-9 h-9 rounded-full flex items-center justify-center transition-all cursor-pointer ${
                  isRecording
                    ? 'bg-rose-600 hover:bg-rose-500 text-white animate-pulse shadow-lg shadow-rose-900/50'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-md'
                }`}
              >
                {isRecording ? <Square size={15} /> : <Mic size={17} />}
              </button>
            </div>

            {/* Barra de gravação ativa ou pré-escuta de áudio */}
            {isRecording && (
              <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-rose-950/60 border border-rose-500/50 text-rose-200 text-xs">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping" />
                  <span className="font-semibold">Gravando áudio... {formatDuration(recordingSeconds)}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={cancelRecording}
                    className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={stopRecording}
                    className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer"
                  >
                    Concluir
                  </button>
                </div>
              </div>
            )}

            {recordedAudio && !isRecording && (
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-950/40 border border-emerald-500/40">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <Mic size={15} className="text-emerald-400 shrink-0" />
                  <audio controls src={recordedAudio.url} className="h-8 w-full max-w-xs" />
                </div>
                <button
                  type="button"
                  onClick={cancelRecording}
                  title="Remover áudio"
                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/60 text-slate-300 hover:text-rose-300 cursor-pointer"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            )}

            {/* Pré-visualização de anexos */}
            {pendingFiles.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {pendingFiles.map((file, idx) => (
                  <div
                    key={`${file.name}-${idx}`}
                    className="relative group flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs"
                  >
                    {previewUrls[idx] ? (
                      <img
                        src={previewUrls[idx]}
                        alt={file.name}
                        className="w-10 h-10 object-cover rounded-lg"
                      />
                    ) : (
                      <FileText size={16} className="text-slate-400" />
                    )}
                    <div className="max-w-[140px] truncate">
                      <p className="truncate text-slate-200">{file.name}</p>
                      <p className="text-[10px] text-slate-500">{formatBytes(file.size)}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setPendingFiles((prev) => prev.filter((_, i) => i !== idx))}
                      className="p-1 rounded-md text-slate-400 hover:text-rose-400 cursor-pointer"
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Ações de anexo e envio */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*,audio/*,.pdf,.txt,.csv,.xlsx"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) addFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) addFiles(e.target.files);
                    e.target.value = '';
                  }}
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 cursor-pointer"
                >
                  <Paperclip size={14} />
                  Anexar Print/Arquivo
                </button>
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-slate-200 cursor-pointer sm:hidden"
                >
                  <Camera size={14} />
                  Foto
                </button>
              </div>

              <button
                type="button"
                onClick={handleSubmit}
                disabled={isSubmitting || isRecording}
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold shadow-sm cursor-pointer disabled:opacity-50"
              >
                {isSubmitting ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                {isSubmitting ? 'Enviando...' : 'Enviar Mensagem'}
              </button>
            </div>
          </div>

          {/* Filtros do histórico */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'all', label: `Todos (${messages.length})` },
                { id: 'pending', label: 'Em aberto' },
                { id: 'resolved', label: `Corrigidos (${resolvedCount})` },
                { id: 'approved', label: 'Aprovados' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-3 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                    statusFilter === tab.id
                      ? 'bg-indigo-600 text-white border-indigo-500'
                      : 'bg-slate-800/70 text-slate-300 border-slate-700 hover:bg-slate-800'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Lista de mensagens */}
          {isLoading && messages.length === 0 ? (
            <div className="py-8 flex items-center justify-center gap-2 text-slate-400 text-sm">
              <Loader2 size={16} className="animate-spin" />
              Carregando mensagens...
            </div>
          ) : filteredMessages.length === 0 ? (
            <div className="py-8 text-center text-slate-500 text-sm border border-dashed border-slate-800 rounded-2xl">
              Nenhuma mensagem nesta categoria.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredMessages.map((msg) => {
                const cat = CATEGORY_MAP[msg.category] || CATEGORY_MAP.bug;
                const st = STATUS_META[msg.status] || STATUS_META.open;
                return (
                  <div
                    key={msg.id}
                    className="rounded-2xl border border-slate-800 bg-slate-900/80 p-3 sm:p-4 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-mono text-slate-400">{msg.id}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[11px] border ${cat.badge}`}>
                          {cat.label}
                        </span>
                        <span className={`px-2 py-0.5 rounded-full text-[11px] border ${st.badge}`}>
                          {st.label}
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-500">
                        {msg.senderName} • {new Date(msg.createdAt).toLocaleString('pt-BR')}
                      </span>
                    </div>

                    <p className="text-sm text-slate-200 whitespace-pre-wrap">{msg.description}</p>

                    {msg.pageContext && (
                      <p className="text-[11px] text-slate-500 font-mono truncate">
                        {msg.pageContext}
                      </p>
                    )}

                    {/* Anexos */}
                    {Array.isArray(msg.attachments) && msg.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {msg.attachments.map((att) =>
                          att.kind === 'image' ? (
                            <button
                              key={att.id}
                              type="button"
                              onClick={() => setLightboxImage({ url: att.url, name: att.name })}
                              className="relative group rounded-xl overflow-hidden border border-slate-700 cursor-pointer"
                            >
                              <img
                                src={att.url}
                                alt={att.name}
                                className="w-20 h-20 object-cover"
                              />
                              <span className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                                <ZoomIn size={16} className="text-white" />
                              </span>
                            </button>
                          ) : att.kind === 'audio' || (att.mimeType || '').startsWith('audio/') ? (
                            <div
                              key={att.id}
                              className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-slate-800 border border-slate-700"
                            >
                              <Mic size={14} className="text-emerald-400 shrink-0" />
                              <audio controls src={att.url} className="h-8 max-w-[220px]" />
                            </div>
                          ) : (
                            <a
                              key={att.id}
                              href={att.url}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-xs text-slate-200 hover:bg-slate-700"
                            >
                              <Download size={13} />
                              {att.name}
                            </a>
                          )
                        )}
                      </div>
                    )}

                    {/* Histórico de respostas */}
                    {Array.isArray(msg.replies) && msg.replies.length > 0 && (
                      <div className="space-y-1.5 pt-2 border-t border-slate-800/80">
                        {msg.replies.map((rep) => (
                          <div
                            key={rep.id}
                            className={`px-3 py-2 rounded-xl text-xs ${
                              rep.role === 'developer'
                                ? 'bg-indigo-950/50 border border-indigo-500/30 text-indigo-100'
                                : 'bg-slate-800/70 border border-slate-700 text-slate-200'
                            }`}
                          >
                            <div className="flex justify-between text-[10px] text-slate-400 mb-0.5">
                              <span className="font-semibold">{rep.author}</span>
                              <span>{new Date(rep.createdAt).toLocaleString('pt-BR')}</span>
                            </div>
                            <p className="whitespace-pre-wrap">{rep.message}</p>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Ações de validação quando corrigido */}
                    {msg.status === 'resolved' && (
                      <div className="pt-2 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleApprove(msg)}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
                        >
                          <CheckCircle2 size={14} />
                          Testei e Aprovo
                        </button>
                        <button
                          type="button"
                          onClick={() => setReopeningId(reopeningId === msg.id ? null : msg.id)}
                          className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 cursor-pointer"
                        >
                          Ainda precisa de ajuste
                        </button>
                      </div>
                    )}

                    {reopeningId === msg.id && (
                      <div className="flex gap-2 pt-1">
                        <input
                          type="text"
                          value={reopenNote}
                          onChange={(e) => setReopenNote(e.target.value)}
                          placeholder="Explique o que ainda falhou..."
                          className="flex-1 px-3 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() => handleReopen(msg)}
                          className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer"
                        >
                          Reabrir
                        </button>
                      </div>
                    )}

                    {/* Campo rápido de comentário */}
                    <div className="flex gap-2 pt-1">
                      <input
                        type="text"
                        value={replyDrafts[msg.id] || ''}
                        onChange={(e) =>
                          setReplyDrafts((prev) => ({ ...prev, [msg.id]: e.target.value }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleSendReply(msg);
                        }}
                        placeholder="Adicionar comentário..."
                        className="flex-1 px-3 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                      />
                      <button
                        type="button"
                        onClick={() => handleSendReply(msg)}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs cursor-pointer"
                      >
                        Enviar
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Lightbox de imagem */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-[10000] bg-black/90 flex items-center justify-center p-4 cursor-pointer"
        >
          <img
            src={lightboxImage.url}
            alt={lightboxImage.name}
            className="max-w-full max-h-[90vh] rounded-xl shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
