import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'react-toastify';
import {
  Bug,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudOff,
  Download,
  FileText,
  HelpCircle,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  Mic,
  Paperclip,
  RefreshCw,
  RotateCcw,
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
  deleteDevFeedback,
  deleteDevFeedbackReply,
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
  open: {
    label: 'Em aberto',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
    card: 'border-slate-700/80 border-l-4 border-l-amber-500 bg-amber-950/10',
    dot: 'bg-amber-400',
    order: 1,
  },
  in_progress: {
    label: 'Em correção',
    badge: 'bg-sky-500/15 text-sky-300 border-sky-500/40',
    card: 'border-slate-700/80 border-l-4 border-l-sky-500 bg-sky-950/10',
    dot: 'bg-sky-400',
    order: 2,
  },
  resolved: {
    label: 'Corrigido — Testar',
    badge: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/50',
    card: 'border-emerald-500/40 border-l-4 border-l-emerald-400 bg-emerald-950/20',
    dot: 'bg-emerald-400',
    order: 0,
  },
  approved: {
    label: 'Aprovado',
    badge: 'bg-emerald-600/80 text-white border-emerald-500/60',
    card: 'border-slate-800/90 border-l-4 border-l-slate-600 bg-slate-900/50 opacity-80',
    dot: 'bg-emerald-500',
    order: 3,
  },
  wont_fix: {
    label: 'Arquivado',
    badge: 'bg-slate-800 text-slate-400 border-slate-700',
    card: 'border-slate-800/80 border-l-4 border-l-slate-700 bg-slate-900/40 opacity-65',
    dot: 'bg-slate-500',
    order: 4,
  },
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

const MAX_RECORDING_SECONDS = 300;
const RECORDING_WARNING_SECONDS = 30;

function pickSupportedAudioMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  for (const type of candidates) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}

function extractPastedImages(clipboardData) {
  const items = clipboardData?.items;
  if (!items) return [];
  const pasted = [];
  for (let i = 0; i < items.length; i++) {
    if (items[i].type.startsWith('image/')) {
      const blob = items[i].getAsFile();
      if (blob) {
        const ext = items[i].type.split('/')[1] || 'png';
        pasted.push(new File([blob], `print-${Date.now()}.${ext}`, { type: items[i].type }));
      }
    }
  }
  return pasted;
}

function AttachmentGallery({ attachments, onImageClick, compact = false }) {
  if (!Array.isArray(attachments) || attachments.length === 0) return null;
  const thumbClass = compact ? 'w-12 h-12 object-cover' : 'w-16 h-16 object-cover';
  return (
    <div className="flex flex-wrap gap-2">
      {attachments.map((att) =>
        att.kind === 'image' ? (
          <button
            key={att.id}
            type="button"
            onClick={() => onImageClick({ url: att.url, name: att.name })}
            className="relative group rounded-lg overflow-hidden border border-slate-700 cursor-pointer"
          >
            <img src={att.url} alt={att.name} className={thumbClass} />
            <span className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
              <ZoomIn size={15} className="text-white" />
            </span>
          </button>
        ) : att.kind === 'audio' || (att.mimeType || '').startsWith('audio/') ? (
          <div
            key={att.id}
            className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700"
          >
            <Mic size={13} className="text-emerald-400 shrink-0" />
            <audio controls src={att.url} className="h-7 max-w-[200px]" />
          </div>
        ) : (
          <a
            key={att.id}
            href={att.url}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-[11px] text-slate-200 hover:bg-slate-700"
          >
            <Download size={12} />
            {att.name}
          </a>
        )
      )}
    </div>
  );
}

function RecordedAudioList({ audios, onRemove, compact = false }) {
  if (!Array.isArray(audios) || audios.length === 0) return null;
  return (
    <div className="space-y-1.5">
      {audios.map((aud, idx) => (
        <div
          key={aud.id || `${aud.url}-${idx}`}
          className={`flex items-center justify-between gap-2 bg-emerald-950/40 border border-emerald-500/40 ${
            compact ? 'px-2.5 py-1.5 rounded-lg' : 'px-3 py-2 rounded-xl'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <Mic size={compact ? 13 : 15} className="text-emerald-400 shrink-0" />
            {audios.length > 1 && (
              <span className="text-[10px] font-semibold text-emerald-300 shrink-0">
                #{idx + 1}
              </span>
            )}
            <audio
              controls
              src={aud.url}
              className={compact ? 'h-7 w-full max-w-[220px]' : 'h-8 w-full max-w-xs'}
            />
            {typeof aud.duration === 'number' && aud.duration > 0 && (
              <span className="text-[10px] text-emerald-300/80 font-mono shrink-0">
                {formatDuration(aud.duration)}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onRemove(aud.id)}
            title="Remover este áudio"
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-rose-900/60 text-slate-300 hover:text-rose-300 cursor-pointer shrink-0"
          >
            <Trash2 size={compact ? 13 : 14} />
          </button>
        </div>
      ))}
    </div>
  );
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

  // Gravação de áudio estilo WhatsApp (mensagem principal e secundárias — múltiplos áudios)
  const [recordingTarget, setRecordingTarget] = useState(null); // null | 'compose' | `${id}:reopen` | `${id}:reply`
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordedAudios, setRecordedAudios] = useState([]); // Array<{ id, file, url, duration }>
  const [cardRecordedAudios, setCardRecordedAudios] = useState({}); // { [key]: Array<{ id, file, url, duration }> }
  const recordedAudiosRef = useRef([]);
  const cardRecordedAudiosRef = useRef({});
  const mediaRecorderRef = useRef(null);
  const mediaStreamRef = useRef(null);
  const audioChunksRef = useRef([]);
  const recordingTimerRef = useRef(null);
  const recordingSecondsRef = useRef(0);
  const recordingTargetRef = useRef(null);
  const recordingCancelledRef = useRef(false);
  const isRecording = Boolean(recordingTarget);

  // Abas principais (compacto no mobile), listagem, filtros, respostas e exclusão
  const [activeTab, setActiveTab] = useState('compose'); // 'compose' | 'list'
  const [statusFilter, setStatusFilter] = useState('all');
  const [expandedIds, setExpandedIds] = useState({});
  const [replyDrafts, setReplyDrafts] = useState({});
  const [reopeningId, setReopeningId] = useState(null);
  const [reopenNote, setReopenNote] = useState('');
  const [cardPendingFiles, setCardPendingFiles] = useState({});
  const [sendingReplyKey, setSendingReplyKey] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [confirmDeleteReplyKey, setConfirmDeleteReplyKey] = useState(null);
  const [deletingReplyKey, setDeletingReplyKey] = useState(null);
  const [lightboxImage, setLightboxImage] = useState(null);

  const fileInputRef = useRef(null);
  const cameraInputRef = useRef(null);
  const replyFileInputRef = useRef(null);
  const replyCameraInputRef = useRef(null);
  const replyFileTargetRef = useRef(null);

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

  useEffect(() => {
    recordedAudiosRef.current = recordedAudios;
  }, [recordedAudios]);

  useEffect(() => {
    cardRecordedAudiosRef.current = cardRecordedAudios;
  }, [cardRecordedAudios]);

  // Limpeza ao desmontar gravação
  useEffect(() => {
    return () => {
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current);
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      recordedAudiosRef.current.forEach((aud) => {
        if (aud?.url) URL.revokeObjectURL(aud.url);
      });
      Object.values(cardRecordedAudiosRef.current).forEach((list) => {
        (Array.isArray(list) ? list : []).forEach((aud) => {
          if (aud?.url) URL.revokeObjectURL(aud.url);
        });
      });
    };
  }, []);

  const addFiles = (incoming) => {
    const list = Array.from(incoming || []);
    if (list.length === 0) return;
    setPendingFiles((prev) => [...prev, ...list].slice(0, 8));
  };

  const handlePaste = (e) => {
    const pasted = extractPastedImages(e.clipboardData);
    if (pasted.length > 0) {
      addFiles(pasted);
      toast.info(`${pasted.length} print(s) colado(s)!`);
    }
  };

  const addCardFiles = (key, incoming) => {
    const list = Array.from(incoming || []);
    if (list.length === 0) return;
    setCardPendingFiles((prev) => ({
      ...prev,
      [key]: [...(prev[key] || []), ...list].slice(0, 6),
    }));
  };

  const removeCardFile = (key, idx) => {
    setCardPendingFiles((prev) => ({
      ...prev,
      [key]: (prev[key] || []).filter((_, i) => i !== idx),
    }));
  };

  const triggerCardFilePicker = (key, isCamera = false) => {
    replyFileTargetRef.current = key;
    const ref = isCamera ? replyCameraInputRef : replyFileInputRef;
    ref.current?.click();
  };

  const handleCardPaste = (key, e) => {
    const pasted = extractPastedImages(e.clipboardData);
    if (pasted.length > 0) {
      addCardFiles(key, pasted);
      toast.info(`${pasted.length} print(s) colado(s)!`);
    }
  };

  const uploadFileList = async (files) => {
    const uploaded = [];
    for (const file of files || []) {
      uploaded.push(await uploadFeedbackAttachment(file));
    }
    return uploaded;
  };

  const isLegacyAndroidApk = useMemo(
    () =>
      typeof window !== 'undefined' &&
      Boolean(window.NetunoAndroid) &&
      typeof window.NetunoAndroid.requestAudioPermission !== 'function',
    []
  );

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

  const isMicBlockedByDocumentPolicy = () => {
    if (typeof document === 'undefined') return false;
    const policy = document.permissionsPolicy || document.featurePolicy;
    if (typeof policy?.allowsFeature === 'function') {
      try {
        return !policy.allowsFeature('microphone');
      } catch {
        return false;
      }
    }
    return false;
  };

  const refreshStaleAudioPolicyCache = async () => {
    try {
      const guardKey = 'netuno_audio_policy_refresh_ts';
      const lastTs = Number(sessionStorage.getItem(guardKey) || '0');
      if (Date.now() - lastTs < 30000) {
        return false;
      }
      sessionStorage.setItem(guardKey, String(Date.now()));
    } catch {
      // ignore sessionStorage restrictions
    }
    toast.info('Aplicando liberação de microfone da nova versão... recarregando em 1s.');
    try {
      if (typeof window.__netuno_update_sw === 'function') {
        await window.__netuno_update_sw();
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch {
      // ignore
    }
    setTimeout(() => {
      window.location.replace(`${window.location.origin}${window.location.pathname}?v=${Date.now()}`);
    }, 700);
    return true;
  };

  const clearRecordedAudiosFor = (target = 'compose') => {
    if (target === 'compose') {
      setRecordedAudios((prev) => {
        prev.forEach((aud) => {
          if (aud?.url) URL.revokeObjectURL(aud.url);
        });
        return [];
      });
      return;
    }
    setCardRecordedAudios((prev) => {
      const list = Array.isArray(prev[target]) ? prev[target] : [];
      list.forEach((aud) => {
        if (aud?.url) URL.revokeObjectURL(aud.url);
      });
      const next = { ...prev };
      delete next[target];
      return next;
    });
  };

  const removeRecordedAudio = (target, audioId) => {
    if (target === 'compose') {
      setRecordedAudios((prev) => {
        const removed = prev.find((a) => a.id === audioId);
        if (removed?.url) URL.revokeObjectURL(removed.url);
        return prev.filter((a) => a.id !== audioId);
      });
      return;
    }
    setCardRecordedAudios((prev) => {
      const current = Array.isArray(prev[target]) ? prev[target] : [];
      const removed = current.find((a) => a.id === audioId);
      if (removed?.url) URL.revokeObjectURL(removed.url);
      const nextList = current.filter((a) => a.id !== audioId);
      const next = { ...prev };
      if (nextList.length > 0) {
        next[target] = nextList;
      } else {
        delete next[target];
      }
      return next;
    });
  };

  // Tela ligada só enquanto grava: ponte nativa no APK, Screen Wake Lock no navegador/PWA
  useEffect(() => {
    if (!recordingTarget) return undefined;
    let lock = null;
    let done = false;
    const acquire = async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const next = await navigator.wakeLock?.request('screen');
        if (done) next?.release();
        else lock = next;
      } catch {
        // Sem suporte ou bateria fraca: a gravação segue normalmente
      }
    };
    window.NetunoAndroid?.setKeepScreenOn?.(true);
    acquire();
    // O navegador solta o wake lock ao ocultar a página
    document.addEventListener('visibilitychange', acquire);
    return () => {
      done = true;
      document.removeEventListener('visibilitychange', acquire);
      lock?.release().catch(() => {});
      window.NetunoAndroid?.setKeepScreenOn?.(false);
    };
  }, [recordingTarget]);

  const recordingEndingSoon = recordingSeconds >= MAX_RECORDING_SECONDS - RECORDING_WARNING_SECONDS;
  const recordingClock = recordingEndingSoon
    ? `${formatDuration(recordingSeconds)} (restam ${formatDuration(MAX_RECORDING_SECONDS - recordingSeconds)})`
    : formatDuration(recordingSeconds);

  const startRecording = async (target = 'compose') => {
    if (isLegacyAndroidApk) {
      toast.warning('Atualize o aplicativo Netuno-SEI.apk para a v2.9.3 (botão abaixo) para liberar o microfone no Android.');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      toast.error('Seu navegador não suporta gravação de áudio.');
      return;
    }
    if (recordingTarget) {
      toast.info('Finalize ou cancele a gravação atual antes de iniciar outra.');
      return;
    }
    if (isMicBlockedByDocumentPolicy()) {
      const refreshing = await refreshStaleAudioPolicyCache();
      if (refreshing) return;
    }
    const androidGranted = await requestAndroidAudioPermission();
    if (!androidGranted) {
      toast.error('Permissão do microfone negada no Android. Libere nas configurações do aplicativo.');
      return;
    }
    if (window.NetunoAndroid && !window.NetunoAndroid.setKeepScreenOn) {
      toast.info('Atualize o Netuno-SEI.apk para a v2.9.3 para a tela não apagar durante a gravação.');
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      const mimeType = pickSupportedAudioMime();
      // 32 kbps basta para voz: 5 min ≈ 1,2 MB, cabe na fila offline (1,5 MB)
      const recorder = new MediaRecorder(stream, {
        audioBitsPerSecond: 32000,
        ...(mimeType ? { mimeType } : {}),
      });

      audioChunksRef.current = [];
      recordingCancelledRef.current = false;
      recordingSecondsRef.current = 0;
      recordingTargetRef.current = target;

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
        const finishedTarget = recordingTargetRef.current || 'compose';
        recordingTargetRef.current = null;
        setRecordingTarget(null);

        if (recordingCancelledRef.current || audioChunksRef.current.length === 0) {
          recordingSecondsRef.current = 0;
          setRecordingSeconds(0);
          return;
        }

        const finalMime = recorder.mimeType || mimeType || 'audio/webm';
        const ext = finalMime.includes('mp4') ? 'm4a' : finalMime.includes('ogg') ? 'ogg' : 'webm';
        const uniqueSuffix = Math.random().toString(36).slice(2, 6);
        const blob = new Blob(audioChunksRef.current, { type: finalMime });
        const file = new File([blob], `audio-campo-${Date.now()}-${uniqueSuffix}.${ext}`, { type: finalMime });
        const url = URL.createObjectURL(blob);
        const audioEntry = {
          id: `aud-${Date.now()}-${uniqueSuffix}`,
          file,
          url,
          duration: recordingSecondsRef.current,
        };

        if (finishedTarget === 'compose') {
          setRecordedAudios((prev) => [...prev, audioEntry]);
        } else {
          setCardRecordedAudios((prev) => ({
            ...prev,
            [finishedTarget]: [...(Array.isArray(prev[finishedTarget]) ? prev[finishedTarget] : []), audioEntry],
          }));
        }
        recordingSecondsRef.current = 0;
        setRecordingSeconds(0);
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setRecordingTarget(target);
      setRecordingSeconds(0);

      // Relógio real: com a tela apagada ou o app em segundo plano o setInterval atrasa
      const startedAt = Date.now();
      let warned = false;
      recordingTimerRef.current = setInterval(() => {
        const elapsed = Math.min(MAX_RECORDING_SECONDS, Math.floor((Date.now() - startedAt) / 1000));
        recordingSecondsRef.current = elapsed;
        setRecordingSeconds(elapsed);
        if (!warned && elapsed >= MAX_RECORDING_SECONDS - RECORDING_WARNING_SECONDS) {
          warned = true;
          navigator.vibrate?.(300);
        }
        if (elapsed >= MAX_RECORDING_SECONDS && recorder.state === 'recording') {
          recorder.stop();
          toast.info('Áudio atingiu o limite de 5 minutos.');
        }
      }, 1000);
    } catch (err) {
      recordingTargetRef.current = null;
      setRecordingTarget(null);
      const name = err?.name || '';
      const msg = (err?.message || '').toLowerCase();
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        if (isMicBlockedByDocumentPolicy() || msg.includes('policy')) {
          const refreshing = await refreshStaleAudioPolicyCache();
          if (refreshing) return;
        }
        toast.error('Permissão do microfone negada. Libere o acesso ao microfone nas configurações do app ou navegador.');
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        toast.error('Nenhum microfone encontrado neste dispositivo.');
      } else if (name === 'NotReadableError' || name === 'TrackStartError') {
        toast.error('O microfone está em uso por outro aplicativo (ex.: chamada ou gravador). Feche-o e tente novamente.');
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

  const cancelActiveRecording = (target = 'compose') => {
    if (recordingTarget === target || !target) {
      recordingCancelledRef.current = true;
      if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
        mediaRecorderRef.current.stop();
      }
      setRecordingTarget(null);
      setRecordingSeconds(0);
    }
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
    if (!description.trim() && pendingFiles.length === 0 && recordedAudios.length === 0) {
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

    const allFiles = [...pendingFiles, ...recordedAudios.map((a) => a.file)];
    const now = new Date().toISOString();
    const hasAudio = recordedAudios.length > 0;
    const text =
      description.trim() ||
      (hasAudio
        ? recordedAudios.length > 1
          ? 'Relato enviado por áudios em campo.'
          : 'Relato enviado por áudio em campo.'
        : 'Print / arquivo enviado para análise.');

    const baseMsg = {
      id: `DEV-${Date.now().toString().slice(-6)}`,
      title: deriveTitle(description, hasAudio),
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
      clearRecordedAudiosFor('compose');
      setActiveTab('list');
      toast.success('Mensagem enviada ao desenvolvedor!');
    } catch (err) {
      const msgText = err instanceof Error ? err.message : '';
      if (msgText === 'OFFLINE_OR_UNAVAILABLE' || !navigator.onLine || msgText.includes('Failed to fetch')) {
        const count = await enqueueOfflineFeedback(baseMsg, allFiles);
        setOutboxCount(count);
        setDescription('');
        setPendingFiles([]);
        clearRecordedAudiosFor('compose');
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
    const fileKey = `${msg.id}:reopen`;
    if (recordingTarget === fileKey) {
      toast.info('Pare a gravação de áudio antes de reabrir.');
      return;
    }
    const files = cardPendingFiles[fileKey] || [];
    const reopenAudios = Array.isArray(cardRecordedAudios[fileKey]) ? cardRecordedAudios[fileKey] : [];
    const allFiles = [...files, ...reopenAudios.map((a) => a.file)];
    setSendingReplyKey(fileKey);
    try {
      const note =
        reopenNote.trim() ||
        (reopenAudios.length > 0 ? 'Relato em áudio enviado para ajuste.' : 'Ainda precisa de ajuste após teste em campo.');
      const uploadedAttachments = await uploadFileList(allFiles);
      const nextReplies = await addDevFeedbackReply(msg.id, msg.replies, {
        author: senderName.trim() || currentUser?.name || 'Usuário',
        role: 'tester',
        message: `🔄 Reaberto: ${note}`,
        attachments: uploadedAttachments,
      });
      await updateDevFeedbackStatus(msg.id, 'open', nextReplies);
      setReopeningId(null);
      setReopenNote('');
      setCardPendingFiles((prev) => ({ ...prev, [fileKey]: [] }));
      clearRecordedAudiosFor(fileKey);
      await loadMessages();
      toast.info('Relato reaberto para nova análise.');
    } catch (err) {
      toast.error(err.message || 'Erro ao reabrir.');
    } finally {
      setSendingReplyKey(null);
    }
  };

  const handleSendReply = async (msg) => {
    const fileKey = `${msg.id}:reply`;
    if (recordingTarget === fileKey) {
      toast.info('Pare a gravação de áudio antes de enviar.');
      return;
    }
    const files = cardPendingFiles[fileKey] || [];
    const replyAudios = Array.isArray(cardRecordedAudios[fileKey]) ? cardRecordedAudios[fileKey] : [];
    const allFiles = [...files, ...replyAudios.map((a) => a.file)];
    const text = (replyDrafts[msg.id] || '').trim();
    if (!text && allFiles.length === 0) return;
    setSendingReplyKey(fileKey);
    try {
      const uploadedAttachments = await uploadFileList(allFiles);
      await addDevFeedbackReply(msg.id, msg.replies, {
        author: senderName.trim() || currentUser?.name || 'Usuário',
        role: 'tester',
        message: text || (replyAudios.length > 0 ? '🎤 Áudio enviado' : '📎 Anexo enviado'),
        attachments: uploadedAttachments,
      });
      setReplyDrafts((prev) => ({ ...prev, [msg.id]: '' }));
      setCardPendingFiles((prev) => ({ ...prev, [fileKey]: [] }));
      clearRecordedAudiosFor(fileKey);
      await loadMessages();
      toast.success('Comentário enviado.');
    } catch (err) {
      toast.error(err.message || 'Erro ao responder.');
    } finally {
      setSendingReplyKey(null);
    }
  };

  const handleDeleteMessage = async (msg) => {
    if (!msg?.id || deletingId) return;
    setDeletingId(msg.id);
    try {
      await deleteDevFeedback(msg);
      setMessages((prev) => {
        const next = prev.filter((m) => m.id !== msg.id);
        if (onResolvedCountChange) {
          onResolvedCountChange(next.filter((m) => m.status === 'resolved').length);
        }
        return next;
      });
      setConfirmDeleteId(null);
      setExpandedIds((prev) => {
        const next = { ...prev };
        delete next[msg.id];
        return next;
      });
      toast.success('Mensagem excluída.');
    } catch (err) {
      toast.error(err.message || 'Erro ao excluir mensagem.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleDeleteReply = async (msg, replyId) => {
    const key = `${msg.id}:${replyId}`;
    if (!msg?.id || !replyId || deletingReplyKey) return;
    setDeletingReplyKey(key);
    try {
      const nextReplies = await deleteDevFeedbackReply(msg.id, msg.replies, replyId);
      setMessages((prev) =>
        prev.map((m) => (m.id === msg.id ? { ...m, replies: nextReplies } : m))
      );
      setConfirmDeleteReplyKey(null);
      toast.success('Comentário excluído.');
    } catch (err) {
      toast.error(err.message || 'Erro ao excluir comentário.');
    } finally {
      setDeletingReplyKey(null);
    }
  };

  const filteredMessages = useMemo(() => {
    const filtered = messages.filter((m) => {
      if (statusFilter === 'pending') return m.status === 'open' || m.status === 'in_progress';
      if (statusFilter === 'resolved') return m.status === 'resolved';
      if (statusFilter === 'approved') return m.status === 'approved';
      return true;
    });
    return [...filtered].sort((a, b) => {
      const orderA = (STATUS_META[a.status] || STATUS_META.open).order ?? 9;
      const orderB = (STATUS_META[b.status] || STATUS_META.open).order ?? 9;
      if (orderA !== orderB) return orderA - orderB;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [messages, statusFilter]);

  const pendingCount = useMemo(
    () => messages.filter((m) => m.status === 'open' || m.status === 'in_progress').length,
    [messages]
  );

  const resolvedCount = useMemo(
    () => messages.filter((m) => m.status === 'resolved').length,
    [messages]
  );

  const approvedCount = useMemo(
    () => messages.filter((m) => m.status === 'approved').length,
    [messages]
  );

  const toggleExpand = (id) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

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

        {/* Abas de navegação (Nova Mensagem | Acompanhar) */}
        <div className="px-3 sm:px-4 pt-2 pb-1.5 border-b border-slate-800/80 bg-slate-900/80 flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('compose')}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
              activeTab === 'compose'
                ? 'bg-indigo-600 text-white border-indigo-500 shadow-sm'
                : 'bg-slate-800/60 text-slate-300 border-slate-700/80 hover:bg-slate-800'
            }`}
          >
            <MessageSquarePlus size={14} />
            Nova Mensagem
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('list')}
            className={`flex-1 flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
              activeTab === 'list'
                ? 'bg-indigo-600 text-white border-indigo-500 shadow-sm'
                : 'bg-slate-800/60 text-slate-300 border-slate-700/80 hover:bg-slate-800'
            }`}
          >
            <MessageSquare size={14} />
            <span>Acompanhar ({messages.length})</span>
            {resolvedCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] font-bold leading-none">
                {resolvedCount} testar
              </span>
            )}
          </button>
        </div>

        {/* Corpo rolável */}
        <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3">
          {/* Atalho quando há correções aguardando teste na aba de envio */}
          {activeTab === 'compose' && resolvedCount > 0 && (
            <button
              type="button"
              onClick={() => {
                setActiveTab('list');
                setStatusFilter('resolved');
              }}
              className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-950/50 hover:bg-emerald-950/70 border border-emerald-500/40 text-emerald-200 text-xs transition-colors cursor-pointer"
            >
              <span className="flex items-center gap-2 font-medium">
                <CheckCircle2 size={15} className="text-emerald-400 shrink-0" />
                <span>
                  <strong>{resolvedCount}</strong> {resolvedCount === 1 ? 'correção pronta' : 'correções prontas'} para testar
                </span>
              </span>
              <span className="text-[11px] font-semibold text-emerald-300 underline shrink-0">
                Ver agora
              </span>
            </button>
          )}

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
          {activeTab === 'compose' && (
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
            className={`rounded-2xl border p-2.5 sm:p-3.5 space-y-2.5 transition-colors ${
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
                onClick={() => (recordingTarget === 'compose' ? stopRecording() : startRecording('compose'))}
                disabled={Boolean(recordingTarget && recordingTarget !== 'compose')}
                title={
                  recordingTarget === 'compose'
                    ? 'Parar gravação'
                    : recordedAudios.length > 0
                      ? 'Gravar outro áudio'
                      : 'Gravar áudio explicando'
                }
                className={`absolute right-2.5 bottom-2.5 w-9 h-9 rounded-full flex items-center justify-center transition-all cursor-pointer disabled:opacity-40 ${
                  recordingTarget === 'compose'
                    ? 'bg-rose-600 hover:bg-rose-500 text-white animate-pulse shadow-lg shadow-rose-900/50'
                    : 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-md'
                }`}
              >
                {recordingTarget === 'compose' ? <Square size={15} /> : <Mic size={17} />}
                {recordedAudios.length > 0 && recordingTarget !== 'compose' && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-indigo-500 text-white text-[10px] font-bold flex items-center justify-center border border-slate-900">
                    {recordedAudios.length}
                  </span>
                )}
              </button>
            </div>

            {/* Alerta de atualização obrigatória para APK Android antigo (< v2.9.2) */}
            {isLegacyAndroidApk && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl bg-amber-950/50 border border-amber-500/50 text-amber-100 text-xs">
                <div className="leading-relaxed">
                  <strong className="text-amber-300">Atualização do App disponível (v2.9.3):</strong>{' '}
                  sua versão do <strong>Netuno-SEI.apk</strong> é anterior à correção de áudio e câmera. Baixe e instale a nova versão para gravar áudios e tirar fotos.
                </div>
                <a
                  href="/downloads/Netuno-SEI.apk?v=2.9.3"
                  download="Netuno-SEI.apk"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs transition-colors"
                >
                  <Download size={14} />
                  <span>Atualizar APK (v2.9.3)</span>
                </a>
              </div>
            )}

            {/* Barra de gravação ativa e lista de áudios gravados */}
            {recordingTarget === 'compose' && (
              <div className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-rose-950/60 border border-rose-500/50 text-rose-200 text-xs">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping" />
                  <span className={`font-semibold ${recordingEndingSoon ? 'text-amber-300' : ''}`}>Gravando áudio... {recordingClock}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => cancelActiveRecording('compose')}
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

            {recordedAudios.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] text-emerald-300/90 font-medium px-0.5">
                  {recordedAudios.length === 1
                    ? '1 áudio gravado — toque no microfone para gravar outro se desejar'
                    : `${recordedAudios.length} áudios gravados`}
                </p>
                <RecordedAudioList
                  audios={recordedAudios}
                  onRemove={(audioId) => removeRecordedAudio('compose', audioId)}
                />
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
          )}

          {/* Aba de Acompanhamento (Filtros + Lista compacta) */}
          {activeTab === 'list' && (
          <>
          {/* Filtros do histórico */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'all', label: `Todos (${messages.length})` },
                { id: 'pending', label: `Pendentes (${pendingCount})` },
                { id: 'resolved', label: `Testar (${resolvedCount})` },
                { id: 'approved', label: `Aprovados (${approvedCount})` },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setStatusFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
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

          {/* Lista de mensagens compacta e expansível */}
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
            <div className="space-y-2">
              {filteredMessages.map((msg) => {
                const cat = CATEGORY_MAP[msg.category] || CATEGORY_MAP.bug;
                const st = STATUS_META[msg.status] || STATUS_META.open;
                const isExpanded = Boolean(expandedIds[msg.id]) || reopeningId === msg.id;
                const attachmentsCount = Array.isArray(msg.attachments) ? msg.attachments.length : 0;
                const repliesCount = Array.isArray(msg.replies) ? msg.replies.length : 0;
                const lastDevReply = Array.isArray(msg.replies)
                  ? [...msg.replies].reverse().find((r) => r.role === 'developer')
                  : null;

                return (
                  <div
                    key={msg.id}
                    className={`rounded-xl border p-2.5 sm:p-3 space-y-2 transition-colors ${st.card}`}
                  >
                    {/* Cabeçalho clicável + ações do card */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => toggleExpand(msg.id)}
                          className="flex-1 flex flex-wrap items-center gap-1.5 min-w-0 text-left cursor-pointer"
                        >
                          <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${st.badge}`}>
                            <span className={`w-1.5 h-1.5 rounded-full ${st.dot}`} />
                            {st.label}
                          </span>
                          <span className="text-[10px] font-mono text-slate-400">{msg.id}</span>
                          <span className={`px-1.5 py-0.5 rounded-full text-[10px] border ${cat.badge}`}>
                            {cat.label}
                          </span>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDeleteId((prev) => (prev === msg.id ? null : msg.id))
                            }
                            disabled={deletingId === msg.id}
                            title="Excluir mensagem"
                            aria-label="Excluir mensagem"
                            className="p-1 rounded-md text-slate-400 hover:text-rose-400 hover:bg-rose-950/50 transition-colors cursor-pointer disabled:opacity-40"
                          >
                            <Trash2 size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleExpand(msg.id)}
                            aria-label={isExpanded ? 'Recolher mensagem' : 'Expandir mensagem'}
                            className="text-slate-400 hover:text-slate-200 p-0.5 cursor-pointer"
                          >
                            {isExpanded ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                          </button>
                        </div>
                      </div>

                      {confirmDeleteId === msg.id && (
                        <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-rose-950/60 border border-rose-500/40 text-xs">
                          <span className="text-rose-200 font-medium">
                            Excluir esta mensagem?
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              disabled={deletingId === msg.id}
                              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] cursor-pointer disabled:opacity-50"
                            >
                              Cancelar
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteMessage(msg)}
                              disabled={deletingId === msg.id}
                              className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                            >
                              {deletingId === msg.id && <Loader2 size={11} className="animate-spin" />}
                              Excluir
                            </button>
                          </div>
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => toggleExpand(msg.id)}
                        className="w-full text-left space-y-1.5 cursor-pointer"
                      >
                        <p className={`text-xs sm:text-sm text-slate-100 whitespace-pre-wrap leading-snug ${isExpanded ? '' : 'line-clamp-2'}`}>
                          {msg.description}
                        </p>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-400">
                          <span>
                            {msg.senderName} • {new Date(msg.createdAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                          </span>
                          <div className="flex items-center gap-2">
                            {attachmentsCount > 0 && (
                              <span className="inline-flex items-center gap-1 text-slate-300">
                                <Paperclip size={11} />
                                {attachmentsCount}
                              </span>
                            )}
                            {repliesCount > 0 && (
                              <span className="inline-flex items-center gap-1 text-indigo-300">
                                <MessageSquare size={11} />
                                {repliesCount}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    </div>

                    {/* Resumo da última resposta do dev quando recolhido (para itens p/ testar) */}
                    {!isExpanded && msg.status === 'resolved' && lastDevReply && (
                      <div className="px-2.5 py-1.5 rounded-lg bg-indigo-950/40 border border-indigo-500/30 text-[11px] text-indigo-100 line-clamp-2">
                        <span className="font-semibold text-indigo-300">Dev: </span>
                        {lastDevReply.message}
                      </div>
                    )}

                    {/* Ações rápidas de validação sempre visíveis quando corrigido */}
                    {msg.status === 'resolved' && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => handleApprove(msg)}
                          className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold cursor-pointer"
                        >
                          <CheckCircle2 size={13} />
                          Testei e Aprovo
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setReopeningId(reopeningId === msg.id ? null : msg.id);
                            setExpandedIds((prev) => ({ ...prev, [msg.id]: true }));
                          }}
                          className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-200 cursor-pointer"
                        >
                          <RotateCcw size={12} />
                          Precisa ajuste
                        </button>
                      </div>
                    )}

                    {/* Detalhes expandidos */}
                    {isExpanded && (
                      <div className="space-y-2.5 pt-2 border-t border-slate-800/70">
                        {msg.pageContext && (
                          <p className="text-[10px] text-slate-400 font-mono truncate">
                            {msg.pageContext}
                          </p>
                        )}

                        {/* Anexos */}
                        <AttachmentGallery
                          attachments={msg.attachments}
                          onImageClick={setLightboxImage}
                        />

                        {/* Histórico de respostas */}
                        {repliesCount > 0 && (
                          <div className="space-y-1.5">
                            {msg.replies.map((rep) => {
                              const repDelKey = `${msg.id}:${rep.id}`;
                              const isConfirmingRep = confirmDeleteReplyKey === repDelKey;
                              const isDeletingRep = deletingReplyKey === repDelKey;
                              const canDeleteRep = rep.role !== 'developer' && rep.role !== 'system';
                              return (
                              <div
                                key={rep.id}
                                className={`px-2.5 py-1.5 rounded-lg text-xs space-y-1.5 ${
                                  rep.role === 'developer'
                                    ? 'bg-indigo-950/50 border border-indigo-500/30 text-indigo-100'
                                    : 'bg-slate-800/70 border border-slate-700 text-slate-200'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400">
                                  <span className="font-semibold">{rep.author}</span>
                                  <div className="flex items-center gap-1.5">
                                    <span>{new Date(rep.createdAt).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</span>
                                    {canDeleteRep && !isConfirmingRep && (
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteReplyKey(repDelKey)}
                                        title="Excluir comentário"
                                        aria-label="Excluir comentário"
                                        className="p-0.5 rounded text-slate-400 hover:text-rose-400 cursor-pointer"
                                      >
                                        <Trash2 size={11} />
                                      </button>
                                    )}
                                  </div>
                                </div>
                                {isConfirmingRep && (
                                  <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-rose-950/50 border border-rose-500/40 text-[10px]">
                                    <span className="text-rose-200">Excluir comentário?</span>
                                    <div className="flex items-center gap-1">
                                      <button
                                        type="button"
                                        onClick={() => setConfirmDeleteReplyKey(null)}
                                        disabled={isDeletingRep}
                                        className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 cursor-pointer"
                                      >
                                        Não
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteReply(msg, rep.id)}
                                        disabled={isDeletingRep}
                                        className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-semibold cursor-pointer inline-flex items-center gap-1"
                                      >
                                        {isDeletingRep && <Loader2 size={10} className="animate-spin" />}
                                        Sim
                                      </button>
                                    </div>
                                  </div>
                                )}
                                <p className="whitespace-pre-wrap text-[11px]">{rep.message}</p>
                                <AttachmentGallery
                                  attachments={rep.attachments}
                                  onImageClick={setLightboxImage}
                                  compact
                                />
                              </div>
                              );
                            })}
                          </div>
                        )}

                        {reopeningId === msg.id && (() => {
                          const reopenKey = `${msg.id}:reopen`;
                          const reopenFiles = cardPendingFiles[reopenKey] || [];
                          const reopenAudios = Array.isArray(cardRecordedAudios[reopenKey]) ? cardRecordedAudios[reopenKey] : [];
                          const isRecThis = recordingTarget === reopenKey;
                          const isBusy = sendingReplyKey === reopenKey;
                          return (
                            <div className="space-y-2 p-2.5 rounded-xl bg-rose-950/20 border border-rose-500/30">
                              <div className="flex flex-wrap sm:flex-nowrap gap-1.5">
                                <input
                                  type="text"
                                  value={reopenNote}
                                  onChange={(e) => setReopenNote(e.target.value)}
                                  onPaste={(e) => handleCardPaste(reopenKey, e)}
                                  placeholder="Explique o que ainda falhou (cole print ou grave áudio)..."
                                  className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-xs text-slate-100"
                                />
                                <button
                                  type="button"
                                  onClick={() => (isRecThis ? stopRecording() : startRecording(reopenKey))}
                                  disabled={Boolean(recordingTarget && !isRecThis)}
                                  title={isRecThis ? 'Parar gravação' : reopenAudios.length > 0 ? 'Gravar outro áudio' : 'Gravar áudio'}
                                  className={`px-2 py-1.5 rounded-lg border cursor-pointer shrink-0 disabled:opacity-40 ${
                                    isRecThis
                                      ? 'bg-rose-600 hover:bg-rose-500 border-rose-400 text-white animate-pulse'
                                      : 'bg-emerald-700/80 hover:bg-emerald-600 border-emerald-500/60 text-white'
                                  }`}
                                >
                                  {isRecThis ? <Square size={14} /> : <Mic size={14} />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => triggerCardFilePicker(reopenKey, false)}
                                  title="Anexar print ou arquivo"
                                  className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 cursor-pointer shrink-0"
                                >
                                  <Paperclip size={14} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => triggerCardFilePicker(reopenKey, true)}
                                  title="Tirar foto"
                                  className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 cursor-pointer shrink-0"
                                >
                                  <Camera size={14} />
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy || isRecThis}
                                  onClick={() => handleReopen(msg)}
                                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer shrink-0 inline-flex items-center gap-1"
                                >
                                  {isBusy && <Loader2 size={12} className="animate-spin" />}
                                  Reabrir
                                </button>
                              </div>
                              {isRecThis && (
                                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-rose-950/70 border border-rose-500/50 text-rose-200 text-[11px]">
                                  <div className="flex items-center gap-1.5">
                                    <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
                                    <span className={`font-semibold ${recordingEndingSoon ? 'text-amber-300' : ''}`}>Gravando áudio... {recordingClock}</span>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => cancelActiveRecording(reopenKey)}
                                      className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                                    >
                                      Cancelar
                                    </button>
                                    <button
                                      type="button"
                                      onClick={stopRecording}
                                      className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer"
                                    >
                                      Concluir
                                    </button>
                                  </div>
                                </div>
                              )}
                              <RecordedAudioList
                                audios={reopenAudios}
                                onRemove={(audioId) => removeRecordedAudio(reopenKey, audioId)}
                                compact
                              />
                              {reopenFiles.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                  {reopenFiles.map((f, idx) => (
                                    <span
                                      key={`${f.name}-${idx}`}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-900 border border-slate-700 text-[10px] text-slate-200"
                                    >
                                      <span className="max-w-[120px] truncate">{f.name}</span>
                                      <button
                                        type="button"
                                        onClick={() => removeCardFile(reopenKey, idx)}
                                        className="text-slate-400 hover:text-rose-400 cursor-pointer"
                                      >
                                        <X size={11} />
                                      </button>
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })()}

                        {/* Campo rápido de comentário */}
                        {(() => {
                          const replyKey = `${msg.id}:reply`;
                          const replyFiles = cardPendingFiles[replyKey] || [];
                          const replyAudios = Array.isArray(cardRecordedAudios[replyKey]) ? cardRecordedAudios[replyKey] : [];
                          const isRecThis = recordingTarget === replyKey;
                          const isBusy = sendingReplyKey === replyKey;
                          return (
                            <div className="space-y-1.5">
                              <div className="flex flex-wrap sm:flex-nowrap gap-1.5">
                                <input
                                  type="text"
                                  value={replyDrafts[msg.id] || ''}
                                  onChange={(e) =>
                                    setReplyDrafts((prev) => ({ ...prev, [msg.id]: e.target.value }))
                                  }
                                  onPaste={(e) => handleCardPaste(replyKey, e)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' && !isBusy && !isRecThis) handleSendReply(msg);
                                  }}
                                  placeholder="Adicionar comentário (cole print ou grave áudio)..."
                                  className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded-lg bg-slate-950/70 border border-slate-800 text-xs text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
                                />
                                <button
                                  type="button"
                                  onClick={() => (isRecThis ? stopRecording() : startRecording(replyKey))}
                                  disabled={Boolean(recordingTarget && !isRecThis)}
                                  title={isRecThis ? 'Parar gravação' : replyAudios.length > 0 ? 'Gravar outro áudio' : 'Gravar áudio'}
                                  className={`px-2 py-1.5 rounded-lg border cursor-pointer shrink-0 disabled:opacity-40 ${
                                    isRecThis
                                      ? 'bg-rose-600 hover:bg-rose-500 border-rose-400 text-white animate-pulse'
                                      : 'bg-emerald-700/80 hover:bg-emerald-600 border-emerald-500/60 text-white'
                                  }`}
                                >
                                  {isRecThis ? <Square size={14} /> : <Mic size={14} />}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => triggerCardFilePicker(replyKey, false)}
                                  title="Anexar print ou arquivo"
                                  className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 cursor-pointer shrink-0"
                                >
                                  <Paperclip size={14} />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => triggerCardFilePicker(replyKey, true)}
                                  title="Tirar foto"
                                  className="px-2 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 cursor-pointer shrink-0"
                                >
                                  <Camera size={14} />
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy || isRecThis}
                                  onClick={() => handleSendReply(msg)}
                                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs cursor-pointer shrink-0 inline-flex items-center gap-1"
                                >
                                  {isBusy && <Loader2 size={12} className="animate-spin" />}
                                  Enviar
                                </button>
                              </div>
                              {isRecThis && (
                                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-rose-950/70 border border-rose-500/50 text-rose-200 text-[11px]">
                                  <div className="flex items-center gap-1.5">
                                    <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
                                    <span className={`font-semibold ${recordingEndingSoon ? 'text-amber-300' : ''}`}>Gravando áudio... {recordingClock}</span>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => cancelActiveRecording(replyKey)}
                                      className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
                                    >
                                      Cancelar
                                    </button>
                                    <button
                                      type="button"
                                      onClick={stopRecording}
                                      className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-500 text-white font-semibold cursor-pointer"
                                    >
                                      Concluir
                                    </button>
                                  </div>
                                </div>
                              )}
                              <RecordedAudioList
                                audios={replyAudios}
                                onRemove={(audioId) => removeRecordedAudio(replyKey, audioId)}
                                compact
                              />
                              {replyFiles.length > 0 && (
                                <div className="flex flex-wrap gap-1.5">
                                  {replyFiles.map((f, idx) => (
                                    <span
                                      key={`${f.name}-${idx}`}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-900 border border-slate-700 text-[10px] text-slate-200"
                                    >
                                      <span className="max-w-[120px] truncate">{f.name}</span>
                                      <button
                                        type="button"
                                        onClick={() => removeCardFile(replyKey, idx)}
                                        className="text-slate-400 hover:text-rose-400 cursor-pointer"
                                      >
                                        <X size={11} />
                                      </button>
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
          </>
          )}
        </div>
      </div>

      <input
        ref={replyFileInputRef}
        type="file"
        multiple
        accept="image/*,.pdf,.txt,.log,.json,.csv,.xlsx"
        className="hidden"
        onChange={(e) => {
          const key = replyFileTargetRef.current;
          if (key) addCardFiles(key, e.target.files);
          e.target.value = '';
        }}
      />
      <input
        ref={replyCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const key = replyFileTargetRef.current;
          if (key) addCardFiles(key, e.target.files);
          e.target.value = '';
        }}
      />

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
